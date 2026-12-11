"use client";
// 1단계 작업물: 붙여넣기(add-artifact), 파일 고르기, 목록·지우기(remove-artifact, ⋯), 입장 후보 뽑기(run-extraction).
import { FileArchive, FileSearch, FileUp, FolderGit2, FolderUp, MessageSquareText, X, Check, Copy } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { Artifact, ArtifactKind } from "@/domain/types";
import type { TabProps } from "../types";
import { ADMIN_TOKEN_HEADER, errorMessage, getAdminToken, importGithubFolder } from "../../api";
import { latestRun } from "../../format";
import { ARTIFACT_KIND_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Dialog } from "../../kit/Dialog";
import { DoneNote } from "../../kit/DoneNote";
import { Select, TextArea, TextField } from "../../kit/Field";
import { SelectControl } from "../../kit/SelectControl";
import { List, ListRow } from "../../kit/List";
import { Overflow } from "../../kit/Overflow";
import { useAction } from "../overview/hooks";
import { UPLOAD_LIMITS } from "@/domain/plan";
import type { PlanView } from "@/domain/view-types";
import { ACCEPT_ATTR, TEXT_ACCEPT_ATTR, byteLength, formatBytes, lineLabel } from "./stance";
import { TEXT_MAX_BYTES, artifactName, batches, intake, type IntakeEntry, type IntakeItem } from "./intake";
import { SAMPLE_AI_CHAT_STANCE, copySampleText, fetchSampleZipFile } from "../../samples/sample-kits";
import styles from "./Stance.module.css";

const KIND_OPTIONS = (Object.keys(ARTIFACT_KIND_LABEL) as ArtifactKind[]).map((k) => ({ value: k, label: ARTIFACT_KIND_LABEL[k] }));


/** 작업물 고르기와 후보 뽑기 상태. 다시 시도 버튼이 어느 단계에 있든 같은 선택으로 뽑게 위에서 한 번 만든다. */
export function useExtraction(view: TabProps["view"], send: TabProps["send"]) {
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set());
  const action = useAction();
  const selected = view.artifacts.filter((a) => !deselected.has(a.id) && a.purgedAt === null);
  const run = latestRun(view.runs, "extract");
  const running = !!run && (run.status === "queued" || run.status === "running");
  const toggle = useCallback((id: string, on: boolean) => setDeselected((s) => {
    const next = new Set(s);
    if (on) next.delete(id); else next.add(id);
    return next;
  }), []);
  const ids = selected.map((a) => a.id);
  const start = () => action.run(() => send({ type: "run-extraction", artifactIds: ids }));
  return { deselected, selected, run, running, toggle, start, action };
}
export type Extraction = ReturnType<typeof useExtraction>;

export function ArtifactPanel({ view, token, send, ex, runStatus }: Pick<TabProps, "view" | "token" | "send"> & { ex: Extraction; /** 이 단계가 지금 단계일 때 AI 실행 상태 */ runStatus?: ReactNode }) {
  const [removing, setRemoving] = useState<Artifact | null>(null);
  const remove = useAction();
  const picker = useFilePicker(send, view, token);
  const artifacts = view.artifacts;
  // 제출하면 서버가 원문을 지운다. 그 뒤에는 올리기·다시 뽑기를 제공하지 않는다.
  const submitted = view.me.submitted;
  const purged = artifacts.some((a) => a.purgedAt !== null);

  return (
    <div className={styles.stepBody}>
      {purged ? (
        <Alert tone="info" announce={false}>제출할 때 작업물 원문을 서버에서 지웠습니다. 지운 내용은 되살릴 수 없고, 다시 뽑으려면 파일을 다시 올려야 합니다.</Alert>
      ) : null}
      {artifacts.length > 0 ? (
        <>
          <List label="올린 작업물">
            {artifacts.map((a) => {
              const cbId = `art-sel-${a.id}`;
              return (
                <ListRow
                  key={a.id}
                  leading={<input type="checkbox" id={cbId} checked={!ex.deselected.has(a.id) && a.purgedAt === null} disabled={a.purgedAt !== null} onChange={(e) => ex.toggle(a.id, e.target.checked)} />}
                  title={<label htmlFor={cbId} className={styles.rowLabel}>{a.name}</label>}
                  meta={[ARTIFACT_KIND_LABEL[a.kind], lineLabel(a.lineCount), ...(a.purgedAt !== null ? ["원문 지움"] : [])]}
                  actions={<Overflow label={`${a.name} 동작`} items={[{ label: "지우기", tone: "danger", onSelect: () => { remove.clear(); setRemoving(a); } }]} />}
                />
              );
            })}
          </List>
          {submitted ? null : (
            <div className={styles.actionsRow}>
              <Button variant="primary" icon={<FileSearch size={14} aria-hidden="true" />} onClick={() => void ex.start()}
                disabled={ex.selected.length === 0 || ex.running} loading={ex.action.pending} loadingLabel="요청 중…">
                입장 후보 뽑기 ({ex.selected.length}개)
              </Button>
              {ex.selected.length === 0 ? <span className={styles.help}>작업물을 하나 이상 고르세요.</span> : null}
            </div>
          )}
          {ex.action.error ? <Alert tone="error" onDismiss={ex.action.clear}>{ex.action.error}</Alert> : null}
          {runStatus}
        </>
      ) : null}

      {submitted ? null : <PasteForm send={send} compact={artifacts.length > 0} primary={artifacts.length === 0} extra={picker.trigger} onSampleZip={picker.addSampleZip} sampleBusy={picker.reading} />}
      {submitted ? null : <GithubImportFold view={view} token={token} send={send} />}
      {submitted ? null : picker.list}

      <Dialog
        open={removing !== null}
        tone="danger"
        title="작업물 지우기"
        description={<>&ldquo;{removing?.name}&rdquo;을(를) 지웁니다. 이미 뽑은 후보의 근거 인용은 남지만 원문 위치는 &ldquo;지운 작업물&rdquo;로 보입니다.</>}
        confirmLabel="지우기"
        loading={remove.pending}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await remove.run(() => send({ type: "remove-artifact", artifactId: removing.id }));
          if (ok) setRemoving(null);
        }}
      >
        {remove.error ? <Alert tone="error">{remove.error}</Alert> : null}
      </Dialog>
    </div>
  );
}

function PasteForm({ send, compact, primary, extra, onSampleZip, sampleBusy }: Pick<TabProps, "send"> & {
  compact: boolean; primary: boolean; /** 올리기 옆의 다른 입력 방식(파일 고르기) */ extra?: ReactNode;
  /** "샘플 ZIP 바로 첨부": 올릴 파일 목록에 실제 샘플 ZIP을 넣는다 */ onSampleZip: () => void; sampleBusy: boolean;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ArtifactKind>("doc");
  const [content, setContent] = useState("");
  const [errors, setErrors] = useState<{ name?: string; content?: string }>({});
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const action = useAction();
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function fillSample() {
    setName("샘플 AI 대화(예시).txt");
    setKind("ai-chat");
    setContent(SAMPLE_AI_CHAT_STANCE);
    setErrors({});
    setDone(null);
  }

  async function copySample() {
    const ok = await copySampleText(SAMPLE_AI_CHAT_STANCE);
    setCopied(ok);
    setCopyFailed(!ok);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setDone(null);
    const next = {
      name: name.trim() ? undefined : "이름을 적으세요. 예: 운영-검토안.txt, 예산-메모",
      content: !content.trim() ? "내용을 붙여 넣으세요." : byteLength(content) > TEXT_MAX_BYTES ? `2MB를 넘습니다(${formatBytes(byteLength(content))}). 나눠서 올리세요.` : undefined,
    };
    setErrors(next);
    if (next.name || next.content) {
      document.getElementById(next.content ? `${id}-content` : `${id}-name`)?.focus();
      return;
    }
    const ok = await action.run(() => send({ type: "add-artifact", name: name.trim(), kind, content }));
    if (ok) {
      setDone(`"${name.trim()}"을(를) 올렸습니다.`);
      setName("");
      setContent("");
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="붙여넣기로 올리기">
      <p className={styles.help}>Claude·ChatGPT 대화(JSON·텍스트)나 에이전트 작업물을 넣으면 핵심 의도 후보만 뽑습니다. 원문은 제출 즉시 파기됩니다.</p>
      {/* 샘플로 바로 시험하기: 자료가 없어도 실제 ZIP·대화로 입장 후보 뽑기까지 해 본다(합성 예시). */}
      <div className={styles.actionsRow} role="group" aria-label="샘플로 바로 시험하기">
        <span className={styles.help}>샘플로 바로 시험하기</span>
        <Button size="sm" variant="ghost" icon={<FileArchive size={14} aria-hidden="true" />} loading={sampleBusy} loadingLabel="읽는 중…" onClick={onSampleZip}>샘플 ZIP 바로 첨부</Button>
        <Button size="sm" variant="ghost" icon={<MessageSquareText size={14} aria-hidden="true" />} onClick={fillSample}>AI 대화 예시 채우기</Button>
        <Button size="sm" variant="ghost" icon={copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} onClick={() => void copySample()}>{copied ? "복사됨" : "AI 대화 복사"}</Button>
      </div>
      {copyFailed ? <Alert tone="warn" onDismiss={() => setCopyFailed(false)}>클립보드에 복사하지 못했습니다. 「AI 대화 예시 채우기」를 눌러 칸에서 직접 복사하세요.</Alert> : null}
      <span className="sr-only" role="status">{copied ? "AI 대화 예시를 복사했습니다." : ""}</span>
      {/* 붙여 넣을 내용이 먼저, 이름·종류는 그 아래 보조 칸 */}
      <TextArea id={`${id}-content`} label="내용" required rows={compact ? 3 : 5} value={content} spellCheck={false} className={styles.mono}
        onChange={(e) => { setContent(e.target.value); setErrors((x) => ({ ...x, content: undefined })); }} error={errors.content} />
      <div className={styles.form2}>
        <TextField id={`${id}-name`} label="이름" required maxLength={200} value={name} autoComplete="off"
          onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} error={errors.name} />
        <Select label="종류" value={kind} options={KIND_OPTIONS} onValueChange={(nextValue) => setKind(nextValue as ArtifactKind)} />
      </div>
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      {done ? <DoneNote announce>{done}</DoneNote> : null}
      <div className={styles.actionsRow}>
        <Button type="submit" variant={primary ? "primary" : "secondary"} loading={action.pending}>올리기</Button>
        {extra}
      </div>
      <p className={styles.help}>텍스트 파일당 2MB. 폴더·ZIP은 빌드 폴더·잠금·바이너리·중복 파일과 비밀 값이 든 설정 파일을 자동으로 뺍니다. 알려진 API 키·개인키·주민번호 패턴은 본문에서도 자동 차단되지만, 그 외 민감정보는 직접 지우고 올리세요.</p>
    </form>
  );
}

function GithubImportFold({ view, token, send }: Pick<TabProps, "view" | "token" | "send">) {
  const id = useId();
  const meetingRepo = view.meeting.githubRepo ?? "";
  const meetingBranch = view.meeting.githubBaseBranch ?? "main";
  const [repo, setRepo] = useState(meetingRepo);
  const [repoTouched, setRepoTouched] = useState(false);
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState(meetingBranch);
  const [branchTouched, setBranchTouched] = useState(false);
  const [repoError, setRepoError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [emptyNotice, setEmptyNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Excluded[]>([]);

  const [seenRepo, setSeenRepo] = useState(meetingRepo);
  const [seenBranch, setSeenBranch] = useState(meetingBranch);
  if (seenRepo !== meetingRepo) {
    setSeenRepo(meetingRepo);
    if (!repoTouched) setRepo(meetingRepo);
  }
  if (seenBranch !== meetingBranch) {
    setSeenBranch(meetingBranch);
    if (!branchTouched) setBranch(meetingBranch);
  }

  async function submitGithub(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmedRepo = repo.trim();
    if (!trimmedRepo) {
      setRepoError("GitHub 저장소(owner/repo)를 입력하세요.");
      document.getElementById(`${id}-gh-repo`)?.focus();
      return;
    }
    setRepoError(undefined);
    setDone(null);
    setEmptyNotice(null);
    setError(null);
    setExcluded([]);
    setBusy(true);
    try {
      const imported = await importGithubFolder(
        {
          repo: trimmedRepo,
          path: path.trim() || undefined,
          branch: branch.trim() || undefined,
        },
        { token },
      );
      setExcluded(imported.excluded);
      if (imported.files.length === 0) {
        setEmptyNotice(`${imported.repo} (${imported.branch})에서 가져올 수 있는 텍스트 작업물이 없습니다.`);
        return;
      }
      const prepared = imported.files.map((f) => ({
        name: artifactName(f.name),
        kind: f.kind,
        content: f.content,
        bytes: byteLength(f.content),
      }));
      let addedCount = 0;
      let skippedCount = 0;
      let batchError: string | null = null;
      for (const batch of batches(prepared)) {
        try {
          const r = await send<{ artifactIds: string[]; skipped: string[] }>({
            type: "add-artifacts",
            items: batch.map((f) => ({ name: f.name, kind: f.kind, content: f.content })),
          });
          addedCount += r.artifactIds.length;
          skippedCount += r.skipped.length;
        } catch (err) {
          batchError = errorMessage(err);
          break;
        }
      }
      if (batchError) {
        const prefix = addedCount > 0 || skippedCount > 0
          ? `${addedCount}개를 올렸으나${skippedCount > 0 ? `(중복 ${skippedCount}개 건너뜀)` : ""} 나머지 묶음 전송 중 오류가 났습니다: `
          : "";
        setError(`${prefix}${batchError}`);
        return;
      }
      setDone(
        `${imported.repo} (${imported.branch})에서 작업물 ${addedCount}개를 올렸습니다.${
          skippedCount > 0 ? ` 이미 올린 ${skippedCount}개는 건너뛰었습니다.` : ""
        }`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-tour="stance-github-import">
    <Collapsible
      title="GitHub 폴더·파일에서 불러오기"
      summary={view.meeting.githubRepo ? `연동됨 · ${view.meeting.githubRepo}` : "프로젝트 문서·코드 가져오기"}
      defaultOpen={false}
    >
      <form className={styles.form} onSubmit={(e) => void submitGithub(e)} noValidate aria-label="GitHub 폴더·파일에서 불러오기">
        <p className={styles.help}>공개 저장소는 토큰 없이 바로 읽고, 비공개 저장소는 서버에 등록된 GitHub 토큰으로 가져옵니다. 가져온 원문은 나만 보며 제출 즉시 파기됩니다.</p>
        <TextField
          id={`${id}-gh-repo`}
          label="저장소 (owner/repo)"
          required
          value={repo}
          error={repoError}
          disabled={busy}
          placeholder="예: owner/repo"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => { setRepoTouched(true); setRepo(e.target.value); setRepoError(undefined); }}
        />
        <div className={styles.form2}>
          <TextField
            id={`${id}-gh-path`}
            label="폴더/파일 경로"
            optional
            value={path}
            disabled={busy}
            placeholder="예: docs"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setPath(e.target.value)}
          />
          <TextField
            id={`${id}-gh-branch`}
            label="브랜치"
            optional
            value={branch}
            disabled={busy}
            placeholder="기본 main"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => { setBranchTouched(true); setBranch(e.target.value); }}
          />
        </div>
        <div className={styles.actionsRow}>
          <Button
            type="submit"
            variant="secondary"
            icon={<FolderGit2 size={14} aria-hidden="true" />}
            loading={busy}
            loadingLabel="불러오는 중…"
          >
            불러오기
          </Button>
        </div>
        {done ? <DoneNote announce>{done}</DoneNote> : null}
        {emptyNotice ? <Alert tone="warn" onDismiss={() => setEmptyNotice(null)}>{emptyNotice}</Alert> : null}
        {error ? <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert> : null}
        {excluded.length > 0 ? (
          <Alert tone="warn" title={`자동으로 뺀 파일 ${excluded.length.toLocaleString("ko-KR")}개`} onDismiss={() => setExcluded([])}>
            <ul className={styles.plainList}>
              {excluded.slice(0, MAX_SHOWN).map((r, i) => <li key={`${r.path}:${i}`}>{r.path}: {r.reason}</li>)}
              {excluded.length > MAX_SHOWN ? <li>외 {(excluded.length - MAX_SHOWN).toLocaleString("ko-KR")}개</li> : null}
            </ul>
          </Alert>
        ) : null}
      </form>
    </Collapsible>
    </div>
  );
}

/** DOCX·PDF·AI 대화 JSON을 서버에서 텍스트로 바꾼다. 원문 바이너리는 서버에 남지 않는다. */
async function parseFile(name: string, bytes: Uint8Array, token: string): Promise<string> {
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], name.split("/").pop() ?? name));
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const adminToken = getAdminToken();
  if (adminToken) headers[ADMIN_TOKEN_HEADER] = adminToken;
  const res = await fetch("/api/parse", { method: "POST", headers, body: form, credentials: "same-origin" });
  const body: unknown = await res.json().catch(() => null);
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (!res.ok || !isObj(body) || body.ok !== true) {
    const err = isObj(body) && isObj(body.error) ? body.error : null;
    throw new Error(typeof err?.message === "string" && err.message ? err.message : `변환에 실패했습니다(HTTP ${res.status}).`);
  }
  if (typeof body.text !== "string") throw new Error("서버 응답에 텍스트가 없습니다.");
  return body.text;
}

const fileEntry = (f: File): IntakeEntry => ({
  path: f.webkitRelativePath || f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()),
});

type Excluded = { path: string; reason: string };

/** ZIP 안의 파일을 스트리밍으로 꺼낸다. 실제 ZIP을 풀 때만 ./zip 모듈을 동적 로드한다. */
async function zipEntries(file: File, plan: PlanView, excluded: Excluded[]): Promise<IntakeEntry[]> {
  const [{ extractZipBytes }, buf] = await Promise.all([import("./zip"), file.arrayBuffer()]);
  return extractZipBytes(new Uint8Array(buf), plan, excluded);
}

const MAX_SHOWN = 100;

/** 파일·폴더·ZIP 고르기: 버튼(붙여넣기 폼의 올리기 옆)과 고른 파일·자동 제외 목록(폼 아래)을 따로 돌려준다. */
function useFilePicker(send: TabProps["send"], view: TabProps["view"], token: string) {
  const plan = view.plan;
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<IntakeItem[]>([]);
  const [excluded, setExcluded] = useState<Excluded[]>([]);
  const [reading, setReading] = useState(false);
  const readingRef = useRef(false);
  const [results, setResults] = useState<{ ok: number; skipped: number; failed: string | null } | null>(null);
  const action = useAction();

  /** 샘플 ZIP(public/samples)을 받아 직접 고른 ZIP과 같은 길로 올릴 파일 목록에 넣는다. */
  async function addSampleZip() {
    if (readingRef.current || reading) return;
    readingRef.current = true;
    setReading(true);
    let zip: File;
    try {
      zip = await fetchSampleZipFile("stance");
    } catch (e) {
      setExcluded([{ path: "sample-stance-pack.zip", reason: e instanceof Error ? e.message : "샘플을 받지 못했습니다." }]);
      readingRef.current = false;
      setReading(false);
      return;
    }
    await take((out) => zipEntries(zip, plan, out));
  }

  async function take(get: (excluded: Excluded[]) => Promise<IntakeEntry[]>) {
    readingRef.current = true;
    setResults(null);
    setReading(true);
    const out: Excluded[] = [];
    try {
      const entries = await get(out);
      const known = new Set([...view.artifacts.map((a) => a.sha256), ...files.map((f) => f.sha256)]);
      const r = await intake(entries, plan, known, async (e) => parseFile(e.path, await e.read(), token));
      out.push(...r.excluded);
      setFiles((prev) => [...prev, ...r.accepted]);
    } catch (e) {
      out.push({ path: "(전체)", reason: e instanceof Error ? e.message : "파일을 읽지 못했습니다." });
    } finally {
      setExcluded(out);
      readingRef.current = false;
      setReading(false);
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    e.target.value = "";
    void take(async () => list.map(fileEntry));
  }

  function onZip(e: ChangeEvent<HTMLInputElement>) {
    const zip = e.target.files?.[0];
    e.target.value = "";
    if (!zip) return;
    if (zip.size > UPLOAD_LIMITS.zipMaxBytes) {
      setExcluded([{ path: zip.name, reason: `ZIP은 ${UPLOAD_LIMITS.zipMaxBytes / 1024 / 1024}MB까지입니다(${formatBytes(zip.size)}).` }]);
      return;
    }
    void take((out) => zipEntries(zip, plan, out));
  }

  async function upload() {
    let ok = 0;
    let skipped = 0;
    let failed: string | null = null;
    const sent = new Set<string>();
    await action.run(async () => {
      for (const batch of batches(files)) {
        try {
          const r = await send<{ artifactIds: string[]; skipped: string[] }>({ type: "add-artifacts", items: batch.map((f) => ({ name: f.name, kind: f.kind, content: f.content })) });
          ok += r.artifactIds.length;
          skipped += r.skipped.length;
          for (const f of batch) sent.add(f.key);
        } catch (e) {
          failed = e instanceof Error ? e.message : String(e);
          break; // 남은 묶음은 목록에 둔다
        }
      }
    });
    setFiles((prev) => prev.filter((p) => !sent.has(p.key)));
    setResults({ ok, skipped, failed });
  }

  const mb = (n: number) => `${n / 1024 / 1024}MB`;
  const formatsHelp = plan.formats.includes("docx")
    ? `텍스트 파일·DOCX·PDF·AI 대화 JSON, 파일당 ${mb(plan.fileMaxBytes)}. 폴더·ZIP은 한 번에 ${UPLOAD_LIMITS.filesPerUpload.toLocaleString("ko-KR")}개, ZIP ${mb(UPLOAD_LIMITS.zipMaxBytes)}까지`
    : `${plan.label} 요금제: 텍스트 파일만(txt, md 등 UTF-8), 파일당 ${mb(plan.fileMaxBytes)}`;
  const accept = plan.formats.includes("docx") ? ACCEPT_ATTR : TEXT_ACCEPT_ATTR;
  const trigger = (
    <>
      <input ref={fileRef} id="artifact-file" type="file" multiple accept={accept} className="sr-only" tabIndex={-1} aria-label="올릴 파일 고르기" onChange={onPick} />
      <input ref={folderRef} id="artifact-folder" type="file" multiple className="sr-only" tabIndex={-1} aria-label="올릴 폴더 고르기" onChange={onPick} {...{ webkitdirectory: "" }} />
      <input ref={zipRef} id="artifact-zip" type="file" accept=".zip,application/zip" className="sr-only" tabIndex={-1} aria-label="올릴 ZIP 고르기" onChange={onZip} />
      <Button variant="ghost" icon={<FileUp size={14} aria-hidden="true" />} onClick={() => fileRef.current?.click()} title={formatsHelp}>파일 고르기</Button>
      <Button variant="ghost" icon={<FolderUp size={14} aria-hidden="true" />} onClick={() => folderRef.current?.click()} title={formatsHelp}>폴더 고르기</Button>
      <Button variant="ghost" icon={<FileArchive size={14} aria-hidden="true" />} onClick={() => zipRef.current?.click()} title={formatsHelp}>ZIP 고르기</Button>
    </>
  );
  const empty = excluded.length === 0 && files.length === 0 && !results && !reading;
  const totalBytes = files.reduce((n, f) => n + f.bytes, 0);
  const list = empty ? null : (
    <div className={styles.form}>
      {reading ? <p className={styles.help} role="status">파일을 읽는 중…</p> : null}
      {excluded.length > 0 ? (
        <Alert tone="warn" title={`자동으로 뺀 파일 ${excluded.length.toLocaleString("ko-KR")}개`} onDismiss={() => setExcluded([])}>
          <ul className={styles.plainList}>
            {excluded.slice(0, MAX_SHOWN).map((r, i) => <li key={`${r.path}:${i}`}>{r.path}: {r.reason}</li>)}
            {excluded.length > MAX_SHOWN ? <li>외 {(excluded.length - MAX_SHOWN).toLocaleString("ko-KR")}개</li> : null}
          </ul>
        </Alert>
      ) : null}
      {files.length > 0 ? (
        <>
          <List label="올릴 파일">
            {files.slice(0, MAX_SHOWN).map((f) => (
              <ListRow
                key={f.key}
                title={f.name}
                meta={[formatBytes(f.bytes)]}
                actions={
                  <>
                    <label id={`kind-${f.key}-label`} className="sr-only" htmlFor={`kind-${f.key}`}>{f.name} 종류</label>
                    <SelectControl id={`kind-${f.key}`} aria-labelledby={`kind-${f.key}-label`} className={styles.inlineSelect} value={f.kind} options={KIND_OPTIONS}
                      onValueChange={(kind) => setFiles((prev) => prev.map((p) => (p.key === f.key ? { ...p, kind: kind as ArtifactKind } : p)))} />
                    <Button variant="ghost" size="sm" aria-label={`${f.name} 빼기`} icon={<X size={14} aria-hidden="true" />}
                      onClick={() => setFiles((prev) => prev.filter((p) => p.key !== f.key))} />
                  </>
                }
              />
            ))}
          </List>
          {files.length > MAX_SHOWN ? <p className={styles.help}>외 {(files.length - MAX_SHOWN).toLocaleString("ko-KR")}개는 목록에서 줄였습니다.</p> : null}
          <div className={styles.actionsRow}>
            <Button onClick={() => void upload()} loading={action.pending} loadingLabel="올리는 중…">{files.length.toLocaleString("ko-KR")}개 올리기 ({formatBytes(totalBytes)})</Button>
            <Button variant="ghost" onClick={() => setFiles([])} disabled={action.pending}>모두 빼기</Button>
          </div>
        </>
      ) : null}
      {results && results.ok + results.skipped > 0 ? (
        <DoneNote announce>{results.ok}개를 올렸습니다.{results.skipped ? ` 이미 올린 ${results.skipped}개는 건너뛰었습니다.` : ""}</DoneNote>
      ) : null}
      {results?.failed ? <Alert tone="error" title="올리지 못한 묶음이 있습니다">{results.failed} 남은 파일은 목록에 있습니다.</Alert> : null}
    </div>
  );
  return { trigger, list, addSampleZip: () => void addSampleZip(), reading };
}
