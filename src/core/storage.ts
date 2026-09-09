import { isFindingProvenance } from "./provenance";
import { InvalidReviewPackError, isReviewPack, validateReviewPack, type ReviewPack } from "./exchange";
import { isComparisonPack, validateComparisonPack, type ComparisonPack } from "./comparison-exchange";
import { isApprovalComparison, isComparison } from "./comparison";
import type { EvidenceRef, Project, SourceVersion } from "./model";

const DATABASE = "beforemeet-projects";
const STORE = "projects";
const ACTIVE_KEY = "active";
const reviewPackKey = (projectId: string) => `review-pack:${projectId}`;
export type StoredReviewPack = ReviewPack | ComparisonPack;

function isStoredReviewPack(value: unknown): value is StoredReviewPack {
  return isReviewPack(value) || isComparisonPack(value);
}

async function validateStoredReviewPack(value: unknown): Promise<void> {
  if (isReviewPack(value)) { await validateReviewPack(value); return; }
  if (isComparisonPack(value)) { await validateComparisonPack(value); return; }
  throw new InvalidReviewPackError("보관한 검토팩의 형식을 확인할 수 없습니다.");
}

export class StorageConflictError extends Error {
  constructor() {
    super("다른 탭에서 이 작업이 변경됐습니다. 저장된 작업을 다시 불러온 뒤 이어서 편집해 주세요.");
    this.name = "StorageConflictError";
  }
}

type RecoveryDownload = Readonly<{ token: string; download: string; fileName: string }>;

/** A recoverable format failure, not a browser/storage access failure. */
export class RecoveryRequiredError extends Error {
  readonly recovery: RecoveryDownload;

  constructor(recovery: RecoveryDownload) {
    super("저장된 작업의 형식을 읽을 수 없습니다. 원본을 다운로드한 뒤 새 작업을 시작할 수 있습니다. 기존 데이터는 아직 그대로 보존되어 있습니다.");
    this.name = "RecoveryRequiredError";
    this.recovery = recovery;
  }
}

class InvalidProjectError extends Error {
  constructor() {
    super("저장된 작업의 형식을 읽을 수 없습니다. 기존 데이터를 덮어쓰지 않았습니다.");
    this.name = "InvalidProjectError";
  }
}

/** A damaged exchange request never prevents restoring the source project. */
export class ReviewPackRecoveryRequiredError extends Error {
  readonly recovery: RecoveryDownload;
  readonly projectId: string;

  constructor(projectId: string, recovery: RecoveryDownload) {
    super("저장된 검토팩을 읽을 수 없습니다. 원본을 다운로드하고 보관 여부를 확인한 뒤 이 검토팩만 지울 수 있습니다. 자료와 검토 기록은 그대로 사용할 수 있습니다.");
    this.name = "ReviewPackRecoveryRequiredError";
    this.projectId = projectId;
    this.recovery = recovery;
  }
}

export class ReviewPackUnavailableError extends Error {
  constructor() {
    super("검토팩 원본을 손실 없이 JSON으로 내보낼 수 없어 삭제를 중단했습니다. 원본은 브라우저에 보존했습니다. 자료와 검토 기록은 계속 사용할 수 있습니다.");
    this.name = "ReviewPackUnavailableError";
  }
}

// Only the last unreadable snapshot needs a recovery capability in this tab.
// Repeated reads reuse it; a different snapshot invalidates its predecessor.
let pendingRecovery: RecoveryDownload | null = null;
let pendingPackRecovery: { projectId: string; recovery: RecoveryDownload } | null = null;

/**
 * JSON must preserve every stored value, not silently drop or convert it.
 * Non-JSON structured-clone data (cycles, BigInt, Map, Blob, undefined, etc.)
 * stays in IndexedDB and receives no reset capability. A dedicated exporter
 * for those formats is required before destructive recovery can be offered.
 */
function serializeRecovery(value: unknown): string {
  const seen = new WeakSet<object>();
  function inspect(part: unknown): void {
    if (part === null || typeof part === "string" || typeof part === "boolean") return;
    if (typeof part === "number" && Number.isFinite(part) && !Object.is(part, -0)) return;
    if (typeof part !== "object" || part === null || seen.has(part)) throw new Error("non-JSON value");
    seen.add(part);
    if (!Array.isArray(part) && Object.getPrototypeOf(part) !== Object.prototype) throw new Error("non-JSON object");
    const keys = Reflect.ownKeys(part);
    if (Array.isArray(part)) {
      if (keys.length !== part.length + 1) throw new Error("sparse array or additional properties");
      for (let index = 0; index < part.length; index++) {
        if (!Object.hasOwn(part, index)) throw new Error("sparse array");
        inspect(part[index]);
      }
      return;
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(part, key);
      if (typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor)) throw new Error("non-JSON property");
      inspect(descriptor.value);
    }
  }
  try {
    inspect(value);
    const download = JSON.stringify(value, null, 2);
    if (download === undefined) throw new Error("missing JSON");
    return download;
  } catch {
    throw new Error("저장된 원본을 손실 없이 JSON으로 내보낼 수 없어 초기화를 중단했습니다. 원본은 브라우저에 그대로 보존되어 있습니다. 사이트 데이터를 지우지 말고 원본 복구를 요청해 주세요.");
  }
}

function recoveryError(value: unknown): RecoveryRequiredError {
  const download = serializeRecovery(value);
  if (pendingRecovery?.download !== download) {
    pendingRecovery = Object.freeze({
      token: crypto.randomUUID(),
      download,
      fileName: `beforeMeet-recovery-${new Date().toISOString().replaceAll(":", "-")}.json`,
    });
  }
  return new RecoveryRequiredError(pendingRecovery);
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
    string(value.status) && ["ready", "excluded", "error"].includes(value.status) && (value.reason === null || string(value.reason)) &&
    string(value.text) && Array.isArray(value.lines) && value.lines.every(string) &&
    integer(value.totalLines) && integer(value.readLines) && value.readLines <= value.totalLines &&
    value.lines.length === value.readLines;
}

/** Reject incompatible/corrupt saved data instead of silently resetting user work. */
function assertProject(value: unknown): asserts value is Project {
  const valid = record(value) && (value.schemaVersion === 1 || value.schemaVersion === 2) && string(value.id) &&
    string(value.title) && string(value.question) && integer(value.revision) &&
    string(value.createdAt) && string(value.updatedAt) &&
    (value.schemaVersion === 1 ? !Object.hasOwn(value, "comparisons") && (!record(value.approval) || !Object.hasOwn(value.approval, "comparisons")) :
      Array.isArray(value.comparisons) && value.comparisons.every(isComparison) &&
      new Set(value.comparisons.map((comparison) => comparison.id)).size === value.comparisons.length) &&
    Array.isArray(value.sources) && value.sources.every((source) => record(source) &&
      string(source.id) && string(source.path) && typeof source.included === "boolean" &&
      string(source.currentVersionId) && Array.isArray(source.versions) && source.versions.every(version) &&
      source.versions.some((v: SourceVersion) => v.id === source.currentVersionId)) &&
    Array.isArray(value.findings) && value.findings.every((finding) => record(finding) &&
      (finding.provenance === undefined || isFindingProvenance(finding.provenance)) &&
      string(finding.id) && string(finding.kind) && ["fact", "interpretation", "question"].includes(finding.kind) &&
      string(finding.text) && string(finding.updatedAt) && Array.isArray(finding.evidence) && finding.evidence.every(evidence) &&
      string(finding.review) && ["pending", "confirmed", "dismissed"].includes(finding.review)) &&
    (value.approval === null || (record(value.approval) && string(value.approval.id) &&
      integer(value.approval.revision) && string(value.approval.createdAt) &&
      string(value.approval.title) && string(value.approval.question) &&
      (value.approval.comparisons === undefined || (Array.isArray(value.approval.comparisons) && value.approval.comparisons.every(isApprovalComparison) &&
        new Set(value.approval.comparisons.map((comparison) => comparison.id)).size === value.approval.comparisons.length)) &&
      Array.isArray(value.approval.sources) && value.approval.sources.every((source) => record(source) &&
        string(source.sourceId) && string(source.path) && string(source.versionId) && string(source.hash)) &&
      Array.isArray(value.approval.findings) && value.approval.findings.every((finding) => record(finding) &&
      (finding.provenance === undefined || isFindingProvenance(finding.provenance)) &&
        string(finding.id) && string(finding.text) && string(finding.kind) && ["fact", "interpretation", "question"].includes(finding.kind) &&
        Array.isArray(finding.evidence) && finding.evidence.every(evidence))));
  if (!valid) throw new InvalidProjectError();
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
  const saved = await new Promise<{ exists: boolean; value: unknown }>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readonly");
    // A cursor distinguishes a stored undefined value from an absent record.
    const request = transaction.objectStore(STORE).openCursor(ACTIVE_KEY);
    let result: { exists: boolean; value: unknown } = { exists: false, value: undefined };
    request.onsuccess = () => {
      if (request.result) result = { exists: true, value: request.result.value };
    };
    transaction.oncomplete = () => { database.close(); resolve(result); };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(transaction.error));
    };
  });
  if (!saved.exists) { pendingRecovery = null; return null; }
  // Serialization and token generation happen after the read transaction ends.
  try { assertProject(saved.value); }
  catch (error) {
    if (error instanceof InvalidProjectError) throw recoveryError(saved.value);
    throw error;
  }
  pendingRecovery = null;
  return saved.value;
}

/** Remove only the unreadable value the user was offered for download. */
export async function resetRecoveredProject(token: string): Promise<void> {
  const snapshot = pendingRecovery;
  if (!snapshot || snapshot.token !== token) throw new StorageConflictError();
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    const request = transaction.objectStore(STORE).openCursor(ACTIVE_KEY);
    let failure: unknown;
    request.onsuccess = () => {
      try {
        const cursor = request.result;
        if (!cursor || pendingRecovery?.token !== token) throw new StorageConflictError();
        try {
          assertProject(cursor.value);
          throw new StorageConflictError(); // A valid project is never recover-resettable.
        } catch (error) {
          if (!(error instanceof InvalidProjectError)) throw error;
        }
        let current: string;
        try { current = serializeRecovery(cursor.value); }
        catch { throw new StorageConflictError(); }
        if (current !== snapshot.download) throw new StorageConflictError();
        // No await inside this transaction: compare and delete stay atomic.
        cursor.delete();
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => {
      database.close();
      if (pendingRecovery?.token === token) pendingRecovery = null;
      resolve();
    };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(failure ?? transaction.error));
    };
  });
}

type StoredValue = { exists: boolean; value: unknown };

async function readStoredValue(key: string): Promise<StoredValue> {
  const database = await openDatabase();
  return new Promise<StoredValue>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readonly");
    const request = transaction.objectStore(STORE).openCursor(key);
    let result: StoredValue = { exists: false, value: undefined };
    request.onsuccess = () => {
      if (request.result) result = { exists: true, value: request.result.value };
    };
    transaction.oncomplete = () => { database.close(); resolve(result); };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(transaction.error));
    };
  });
}

function reviewPackRecoveryError(projectId: string, value: unknown): ReviewPackRecoveryRequiredError {
  let download: string;
  try { download = serializeRecovery(value); }
  catch { throw new ReviewPackUnavailableError(); }
  if (pendingPackRecovery?.projectId !== projectId || pendingPackRecovery.recovery.download !== download) {
    pendingPackRecovery = { projectId, recovery: Object.freeze({
      token: crypto.randomUUID(), download,
      fileName: `beforeMeet-review-pack-recovery-${new Date().toISOString().replaceAll(":", "-")}.json`,
    }) };
  }
  return new ReviewPackRecoveryRequiredError(projectId, pendingPackRecovery.recovery);
}

/** Loading an exchange request is separate from loading the user's actual work. */
export async function loadReviewPack(projectId: string): Promise<StoredReviewPack | null> {
  const saved = await readStoredValue(reviewPackKey(projectId));
  if (!saved.exists) {
    if (pendingPackRecovery?.projectId === projectId) pendingPackRecovery = null;
    return null;
  }
  // WebCrypto runs after the IndexedDB transaction closes; no async gaps in writes.
  if (!isStoredReviewPack(saved.value) || saved.value.request.projectId !== projectId) {
    throw reviewPackRecoveryError(projectId, saved.value);
  }
  try {
    await validateStoredReviewPack(saved.value);
  } catch (error) {
    if (error instanceof InvalidReviewPackError) throw reviewPackRecoveryError(projectId, saved.value);
    // A temporary crypto/runtime failure is not evidence that the saved request is corrupt.
    if (pendingPackRecovery?.projectId === projectId) pendingPackRecovery = null;
    throw error;
  }
  if (pendingPackRecovery?.projectId === projectId) pendingPackRecovery = null;
  return saved.value;
}

/** Preflight hash validation is paired with an exact snapshot comparison in the write transaction. */
async function expectedReviewPack(projectId: string, expectedPackId: string | null): Promise<StoredReviewPack | null> {
  const pack = await loadReviewPack(projectId);
  if ((pack?.request.requestId ?? null) !== expectedPackId) throw new StorageConflictError();
  return pack;
}

function matchesReviewPack(cursor: IDBCursorWithValue | null, expected: StoredReviewPack | null): boolean {
  if (!expected) return cursor === null;
  if (!cursor || !isStoredReviewPack(cursor.value)) return false;
  try { return JSON.stringify(cursor.value) === JSON.stringify(expected); }
  catch { return false; }
}

function requireStoredProject(value: unknown, projectId: string, expectedRevision: number): void {
  if (!value) throw new StorageConflictError();
  assertProject(value);
  if (value.id !== projectId || value.revision !== expectedRevision) throw new StorageConflictError();
}

/** Pack metadata has its own key and identity CAS, so preparation does not stale an approval. */
async function writeReviewPack(pack: StoredReviewPack | null, projectId: string, expectedPackId: string | null, expectedProjectRevision: number): Promise<void> {
  const candidate = pack ? structuredClone(pack) : null;
  if (candidate) {
    await validateStoredReviewPack(candidate);
    if (candidate.request.projectId !== projectId) throw new StorageConflictError();
  }
  const expected = await expectedReviewPack(projectId, expectedPackId);
  if (candidate && expected?.request.requestId === candidate.request.requestId && JSON.stringify(candidate) !== JSON.stringify(expected)) {
    throw new StorageConflictError(); // An existing request identity is immutable.
  }
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const projectRequest = store.get(ACTIVE_KEY);
    let failure: unknown;
    projectRequest.onsuccess = () => {
      try {
        requireStoredProject(projectRequest.result, projectId, expectedProjectRevision);
        const packRequest = store.openCursor(reviewPackKey(projectId));
        packRequest.onsuccess = () => {
          try {
            if (!matchesReviewPack(packRequest.result, expected)) throw new StorageConflictError();
            if (candidate) store.put(candidate, reviewPackKey(projectId));
            else if (packRequest.result) packRequest.result.delete();
          } catch (error) { failure = error; transaction.abort(); }
        };
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(failure ?? transaction.error));
    };
  });
}

export const saveReviewPack = (pack: StoredReviewPack, expectedPackId: string | null, expectedProjectRevision: number): Promise<void> =>
  writeReviewPack(pack, pack.request.projectId, expectedPackId, expectedProjectRevision);

export const deleteReviewPack = (projectId: string, expectedPackId: string, expectedProjectRevision: number): Promise<void> =>
  writeReviewPack(null, projectId, expectedPackId, expectedProjectRevision);

/** Delete only the exact invalid pack offered for backup, without touching sources or findings. */
export async function resetRecoveredReviewPack(projectId: string, token: string, expectedProjectRevision: number): Promise<void> {
  const pending = pendingPackRecovery;
  if (!pending || pending.projectId !== projectId || pending.recovery.token !== token) throw new StorageConflictError();
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const projectRequest = store.get(ACTIVE_KEY);
    let failure: unknown;
    projectRequest.onsuccess = () => {
      try {
        requireStoredProject(projectRequest.result, projectId, expectedProjectRevision);
        const packRequest = store.openCursor(reviewPackKey(projectId));
        packRequest.onsuccess = () => {
          try {
            if (!packRequest.result || pendingPackRecovery !== pending) throw new StorageConflictError();
            let snapshot: string;
            try { snapshot = serializeRecovery(packRequest.result.value); }
            catch { throw new StorageConflictError(); }
            // This exact snapshot already failed the complete shape/hash validation in loadReviewPack.
            if (snapshot !== pending.recovery.download) throw new StorageConflictError();
            packRequest.result.delete();
          } catch (error) { failure = error; transaction.abort(); }
        };
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => {
      database.close();
      if (pendingPackRecovery === pending) pendingPackRecovery = null;
      resolve();
    };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(failure ?? transaction.error));
    };
  });
}

/** Compare and write happen in one IndexedDB transaction, including across tabs. */
async function writeProject(project: Project | null, expectedRevision: number | null, expectedId?: string, requiredPackId?: string): Promise<void> {
  if (project) assertProject(project);
  const requiredPack = requiredPackId !== undefined && project
    ? await expectedReviewPack(project.id, requiredPackId) : null;
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const request = store.openCursor(ACTIVE_KEY);
    let failure: unknown;
    request.onsuccess = () => {
      try {
        const exists = request.result !== null;
        const previous: unknown = request.result?.value;
        if (exists) assertProject(previous);
        if (expectedRevision === null ? exists :
          !previous || (previous as Project).revision !== expectedRevision ||
          (expectedId !== undefined && (previous as Project).id !== expectedId)) throw new StorageConflictError();
        if (project && previous) {
          const existing = previous as Project;
          if (existing.id !== project.id || project.revision <= existing.revision) throw new StorageConflictError();
        }
        if (project && requiredPackId !== undefined) {
          const packRequest = store.openCursor(reviewPackKey(project.id));
          packRequest.onsuccess = () => {
            try {
              if (!matchesReviewPack(packRequest.result, requiredPack)) throw new StorageConflictError();
              store.put(project, ACTIVE_KEY);
            } catch (error) { failure = error; transaction.abort(); }
          };
        } else if (project) store.put(project, ACTIVE_KEY);
        else {
          store.delete(ACTIVE_KEY);
          store.delete(reviewPackKey((previous as Project).id));
        }
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onabort = transaction.onerror = () => {
      database.close(); reject(storageError(failure ?? transaction.error));
    };
  });
}

export const saveProject = (project: Project, expectedRevision: number | null, requiredPackId?: string): Promise<void> =>
  writeProject(project, expectedRevision, undefined, requiredPackId);
export const deleteProject = (projectId: string, expectedRevision: number): Promise<void> => writeProject(null, expectedRevision, projectId);
