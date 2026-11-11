"use client";
// 1단계 작업물: 붙여넣기(add-artifact), 파일 고르기, 목록·지우기(remove-artifact, ⋯), 입장 후보 뽑기(run-extraction).
import { FileUp, Sparkles, X } from "lucide-react";
import { useCallback, useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { Artifact, ArtifactKind } from "@/domain/types";
import type { TabProps } from "../types";
import { latestRun } from "../../format";
import { ARTIFACT_KIND_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea, TextField } from "../../kit/Field";
import { List, ListRow } from "../../kit/List";
import { Overflow } from "../../kit/Overflow";
import { useAction } from "../overview/hooks";
import { ACCEPT_ATTR, MAX_FILE_BYTES, byteLength, formatBytes, guessKind, isParseFileName, isTextFileName, lineLabel } from "./stance";
import styles from "./Stance.module.css";

const KIND_OPTIONS = (Object.keys(ARTIFACT_KIND_LABEL) as ArtifactKind[]).map((k) => ({ value: k, label: ARTIFACT_KIND_LABEL[k] }));

interface PendingFile { key: string; name: string; kind: ArtifactKind; content: string; bytes: number }

/** 작업물 고르기와 후보 뽑기 상태. 다시 시도 버튼이 어느 단계에 있든 같은 선택으로 뽑게 위에서 한 번 만든다. */
export function useExtraction(view: TabProps["view"], send: TabProps["send"]) {
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set());
  const action = useAction();
  const selected = view.artifacts.filter((a) => !deselected.has(a.id));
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

export function ArtifactPanel({ view, send, ex, runStatus }: Pick<TabProps, "view" | "send"> & { ex: Extraction; /** 이 단계가 지금 단계일 때 AI 실행 상태 */ runStatus?: ReactNode }) {
  const [removing, setRemoving] = useState<Artifact | null>(null);
  const remove = useAction();
  const picker = useFilePicker(send);
  const artifacts = view.artifacts;

  return (
    <div className={styles.stepBody}>
      {artifacts.length > 0 ? (
        <>
          <List label="올린 작업물">
            {artifacts.map((a) => {
              const cbId = `art-sel-${a.id}`;
              return (
                <ListRow
                  key={a.id}
                  leading={<input type="checkbox" id={cbId} checked={!ex.deselected.has(a.id)} onChange={(e) => ex.toggle(a.id, e.target.checked)} />}
                  title={<label htmlFor={cbId} className={styles.rowLabel}>{a.name}</label>}
                  meta={[ARTIFACT_KIND_LABEL[a.kind], lineLabel(a.lineCount)]}
                  actions={<Overflow label={`${a.name} 동작`} items={[{ label: "지우기", tone: "danger", onSelect: () => { remove.clear(); setRemoving(a); } }]} />}
                />
              );
            })}
          </List>
          <div className={styles.actionsRow}>
            <Button variant="primary" icon={<Sparkles size={14} aria-hidden="true" />} onClick={() => void ex.start()}
              disabled={ex.selected.length === 0 || ex.running} loading={ex.action.pending} loadingLabel="요청 중…">
              입장 후보 뽑기 ({ex.selected.length}개)
            </Button>
            {ex.selected.length === 0 ? <span className={styles.help}>작업물을 하나 이상 고르세요.</span> : null}
          </div>
          {ex.action.error ? <Alert tone="error" onDismiss={ex.action.clear}>{ex.action.error}</Alert> : null}
          {runStatus}
        </>
      ) : null}

      <PasteForm send={send} compact={artifacts.length > 0} primary={artifacts.length === 0} extra={picker.trigger} />
      {picker.list}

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

function PasteForm({ send, compact, primary, extra }: Pick<TabProps, "send"> & { compact: boolean; primary: boolean; /** 올리기 옆의 다른 입력 방식(파일 고르기) */ extra?: ReactNode }) {
  const id = useId();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ArtifactKind>("doc");
  const [content, setContent] = useState("");
  const [errors, setErrors] = useState<{ name?: string; content?: string }>({});
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setDone(null);
    const next = {
      name: name.trim() ? undefined : "이름을 적으세요. 예: 결제-정책.md",
      content: !content.trim() ? "내용을 붙여 넣으세요." : byteLength(content) > MAX_FILE_BYTES ? `1MB를 넘습니다(${formatBytes(byteLength(content))}). 나눠서 올리세요.` : undefined,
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
      {/* 붙여 넣을 내용이 먼저, 이름·종류는 그 아래 보조 칸 */}
      <TextArea id={`${id}-content`} label="내용" required rows={compact ? 3 : 5} value={content} spellCheck={false} className={styles.mono}
        onChange={(e) => { setContent(e.target.value); setErrors((x) => ({ ...x, content: undefined })); }} error={errors.content} />
      <div className={styles.form2}>
        <TextField id={`${id}-name`} label="이름" required maxLength={200} value={name} autoComplete="off"
          onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} error={errors.name} />
        <Select label="종류" value={kind} options={KIND_OPTIONS} onChange={(e) => setKind(e.target.value as ArtifactKind)} />
      </div>
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      {done ? <Alert tone="success" onDismiss={() => setDone(null)}>{done}</Alert> : null}
      <div className={styles.actionsRow}>
        <Button type="submit" variant={primary ? "primary" : "secondary"} loading={action.pending}>올리기</Button>
        {extra}
      </div>
      <p className={styles.help}>텍스트 파일 1MB까지. .env·*.pem 같은 비밀 파일은 막지만 내용 속 키·비밀번호는 못 찾으니 지우고 올리세요.</p>
    </form>
  );
}

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsText(file);
  });
}

/** DOCX·PDF를 서버에서 텍스트로 바꾼다. 원문 바이너리는 서버에 남지 않는다. */
async function parseFile(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/parse", { method: "POST", body: form });
  const body: unknown = await res.json().catch(() => null);
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (!res.ok || !isObj(body) || body.ok !== true) {
    const err = isObj(body) && isObj(body.error) ? body.error : null;
    throw new Error(typeof err?.message === "string" && err.message ? err.message : `변환에 실패했습니다(HTTP ${res.status}).`);
  }
  if (typeof body.text !== "string") throw new Error("서버 응답에 텍스트가 없습니다.");
  return body.text;
}

/** 파일 고르기: 버튼(붙여넣기 폼의 올리기 옆)과 고른 파일 목록(폼 아래)을 따로 돌려준다. */
function useFilePicker(send: TabProps["send"]) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [results, setResults] = useState<{ ok: string[]; failed: { name: string; message: string }[] } | null>(null);
  const action = useAction();

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    e.target.value = "";
    setResults(null);
    const bad: string[] = [];
    const good: PendingFile[] = [];
    for (const f of list) {
      const isText = isTextFileName(f.name);
      const isParse = isParseFileName(f.name);
      if (!isText && !isParse) { bad.push(`${f.name}: 지원하지 않는 형식입니다.`); continue; }
      // DOCX·PDF는 서버 사이드 파싱 (바이너리 원본 10 MiB까지)
      const sizeLimit = isParse ? 10 * 1024 * 1024 : MAX_FILE_BYTES;
      if (f.size > sizeLimit) {
        bad.push(`${f.name}: ${isParse ? "10MB" : "1MB"}를 넘습니다(${formatBytes(f.size)}).`);
        continue;
      }
      try {
        const content = isParse ? await parseFile(f) : await readText(f);
        if (!content.trim()) { bad.push(`${f.name}: 내용이 비어 있습니다.`); continue; }
        // 파싱 결과 텍스트 크기가 add-artifact 한도(1 MiB)를 초과하면 거부
        const bytes = new Blob([content]).size;
        if (bytes > MAX_FILE_BYTES) {
          bad.push(`${f.name}: 추출된 텍스트가 1MB를 넘습니다(${formatBytes(bytes)}). 나눠서 올리세요.`);
          continue;
        }
        good.push({ key: `${f.name}:${f.size}:${f.lastModified}`, name: f.name, kind: guessKind(f.name), content, bytes });
      } catch (err) {
        bad.push(`${f.name}: ${err instanceof Error ? err.message : "파일을 읽지 못했습니다."}`);
      }
    }
    setRejected(bad);
    setFiles((prev) => [...prev, ...good.filter((g) => !prev.some((p) => p.key === g.key))]);
  }

  async function upload() {
    const ok: string[] = [];
    const failed: { name: string; message: string }[] = [];
    await action.run(async () => {
      for (const f of files) {
        try {
          await send({ type: "add-artifact", name: f.name, kind: f.kind, content: f.content });
          ok.push(f.key);
        } catch (e) {
          failed.push({ name: f.name, message: e instanceof Error ? e.message : String(e) });
        }
      }
    });
    setFiles((prev) => prev.filter((p) => !ok.includes(p.key)));
    setResults({ ok: files.filter((f) => ok.includes(f.key)).map((f) => f.name), failed });
  }

  const trigger = (
    <>
      <input ref={inputRef} id="artifact-file" type="file" multiple accept={ACCEPT_ATTR} className="sr-only" tabIndex={-1} aria-label="올릴 파일 고르기" onChange={(e) => void onPick(e)} />
      <Button variant="ghost" icon={<FileUp size={14} aria-hidden="true" />} onClick={() => inputRef.current?.click()}
        title="텍스트 파일(.md .txt .json .yaml .ts .py .sql 등)은 1MB까지, DOCX·PDF는 10MB까지">파일 고르기</Button>
    </>
  );
  const empty = rejected.length === 0 && files.length === 0 && !results;
  const list = empty ? null : (
    <div className={styles.form}>
      {rejected.length > 0 ? (
        <Alert tone="warn" title="올리지 않은 파일" onDismiss={() => setRejected([])}>
          <ul className={styles.plainList}>{rejected.map((r) => <li key={r}>{r}</li>)}</ul>
        </Alert>
      ) : null}
      {files.length > 0 ? (
        <>
          <List label="올릴 파일">
            {files.map((f) => (
              <ListRow
                key={f.key}
                title={f.name}
                meta={[formatBytes(f.bytes)]}
                actions={
                  <>
                    <label className="sr-only" htmlFor={`kind-${f.key}`}>{f.name} 종류</label>
                    <select id={`kind-${f.key}`} className={styles.inlineSelect} value={f.kind} onChange={(e) => setFiles((prev) => prev.map((p) => (p.key === f.key ? { ...p, kind: e.target.value as ArtifactKind } : p)))}>
                      {KIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                    <Button variant="ghost" size="sm" aria-label={`${f.name} 빼기`} icon={<X size={14} aria-hidden="true" />}
                      onClick={() => setFiles((prev) => prev.filter((p) => p.key !== f.key))} />
                  </>
                }
              />
            ))}
          </List>
          <div><Button onClick={() => void upload()} loading={action.pending} loadingLabel="올리는 중…">{files.length}개 올리기</Button></div>
        </>
      ) : null}
      {results && results.ok.length > 0 ? <Alert tone="success" onDismiss={() => setResults(null)}>{results.ok.length}개를 올렸습니다.</Alert> : null}
      {results && results.failed.length > 0 ? (
        <Alert tone="error" title="올리지 못한 파일">
          <ul className={styles.plainList}>{results.failed.map((f) => <li key={f.name}>{f.name}: {f.message}</li>)}</ul>
        </Alert>
      ) : null}
    </div>
  );
  return { trigger, list };
}