import type { EvidenceRef, Project, SourceVersion } from "./model";

const DATABASE = "beforemeet-projects";
const STORE = "projects";
const ACTIVE_KEY = "active";

export class StorageConflictError extends Error {
  constructor() {
    super("다른 탭에서 이 작업이 변경됐습니다. 저장된 작업을 다시 불러온 뒤 이어서 편집해 주세요.");
    this.name = "StorageConflictError";
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const string = (value: unknown): value is string => typeof value === "string";
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
function evidence(value: unknown): value is EvidenceRef {
  return record(value) && string(value.sourceId) && string(value.versionId) &&
    integer(value.startLine) && value.startLine > 0 && integer(value.endLine) &&
    value.endLine >= value.startLine && string(value.quote);
}
function version(value: unknown): value is SourceVersion {
  return record(value) && string(value.id) && (value.hash === null || string(value.hash)) &&
    string(value.createdAt) && integer(value.bytes) && ["md", "txt", null].includes(value.format as string | null) &&
    ["ready", "excluded", "error"].includes(String(value.status)) && (value.reason === null || string(value.reason)) &&
    string(value.text) && Array.isArray(value.lines) && value.lines.every(string) &&
    integer(value.totalLines) && integer(value.readLines) && value.readLines <= value.totalLines &&
    value.lines.length === value.readLines;
}

/** Reject incompatible/corrupt saved data instead of silently resetting user work. */
function assertProject(value: unknown): asserts value is Project {
  const valid = record(value) && value.schemaVersion === 1 && string(value.id) &&
    string(value.title) && string(value.question) && integer(value.revision) &&
    string(value.createdAt) && string(value.updatedAt) &&
    Array.isArray(value.sources) && value.sources.every((source) => record(source) &&
      string(source.id) && string(source.path) && typeof source.included === "boolean" &&
      string(source.currentVersionId) && Array.isArray(source.versions) && source.versions.every(version) &&
      source.versions.some((v: SourceVersion) => v.id === source.currentVersionId)) &&
    Array.isArray(value.findings) && value.findings.every((finding) => record(finding) &&
      string(finding.id) && ["fact", "interpretation", "question"].includes(String(finding.kind)) &&
      string(finding.text) && string(finding.updatedAt) && Array.isArray(finding.evidence) && finding.evidence.every(evidence) &&
      ["pending", "confirmed", "dismissed"].includes(String(finding.review))) &&
    (value.approval === null || (record(value.approval) && string(value.approval.id) &&
      integer(value.approval.revision) && string(value.approval.createdAt) &&
      string(value.approval.title) && string(value.approval.question) &&
      Array.isArray(value.approval.sources) && value.approval.sources.every((source) => record(source) &&
        string(source.sourceId) && string(source.path) && string(source.versionId) && string(source.hash)) &&
      Array.isArray(value.approval.findings) && value.approval.findings.every((finding) => record(finding) &&
        string(finding.id) && string(finding.text) && ["fact", "interpretation", "question"].includes(String(finding.kind)) &&
        Array.isArray(finding.evidence) && finding.evidence.every(evidence))));
  if (!valid) throw new Error("저장된 작업의 형식을 읽을 수 없습니다. 기존 데이터를 덮어쓰지 않았습니다.");
}

function storageError(error: unknown): Error {
  if (error instanceof StorageConflictError) return error;
  if (error instanceof Error && error.name === "QuotaExceededError") {
    return new Error("브라우저 저장 공간이 부족합니다. 사이트 저장 공간을 확보한 뒤 다시 저장해 주세요.");
  }
  return error instanceof Error ? error : new Error("브라우저에 저장하지 못했습니다. 저장 공간과 브라우저 설정을 확인해 주세요.");
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("이 브라우저에서 로컬 저장소를 사용할 수 없습니다. IndexedDB를 지원하는 브라우저로 열어 주세요."));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("다른 탭이 저장소를 사용 중입니다. beforeMeet 탭을 닫은 뒤 다시 열어 주세요."));
    };
    request.onerror = () => reject(storageError(request.error));
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

export async function loadProject(): Promise<Project | null> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, "readonly");
    const request = transaction.objectStore(STORE).get(ACTIVE_KEY);
    let result: Project | null = null;
    let failure: unknown;
    request.onsuccess = () => {
      if (request.result === undefined) return;
      try { assertProject(request.result); result = request.result; }
      catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => { database.close(); resolve(result); };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(failure ?? transaction.error));
    };
  });
}

/** Compare and write happen in one IndexedDB transaction, including across tabs. */
async function writeProject(project: Project | null, expectedRevision: number | null, expectedId?: string): Promise<void> {
  if (project) assertProject(project);
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const request = store.get(ACTIVE_KEY);
    let failure: unknown;
    request.onsuccess = () => {
      try {
        const previous: unknown = request.result;
        if (previous !== undefined) assertProject(previous);
        if (expectedRevision === null ? previous !== undefined :
          !previous || (previous as Project).revision !== expectedRevision ||
          (expectedId !== undefined && (previous as Project).id !== expectedId)) throw new StorageConflictError();
        if (project && previous) {
          const existing = previous as Project;
          if (existing.id !== project.id || project.revision <= existing.revision) throw new StorageConflictError();
        }
        if (project) store.put(project, ACTIVE_KEY);
        else store.delete(ACTIVE_KEY);
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(failure ?? transaction.error));
    };
  });
}

export const saveProject = (project: Project, expectedRevision: number | null): Promise<void> => writeProject(project, expectedRevision);
export const deleteProject = (projectId: string, expectedRevision: number): Promise<void> => writeProject(null, expectedRevision, projectId);
