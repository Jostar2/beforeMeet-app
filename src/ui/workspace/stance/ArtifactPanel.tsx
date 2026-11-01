"use client";
// 1칸: 내 작업물 · 나만 보임. 붙여넣기·파일 올리기(add-artifact), 목록·삭제(remove-artifact), 입장 후보 뽑기(run-extraction).
import { FileUp, ClipboardPaste, Sparkles, Trash2, X } from "lucide-react";
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { Artifact, ArtifactKind } from "@/domain/types";
import type { TabProps } from "../types";
import { latestRun } from "../../format";
import { ARTIFACT_KIND_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { EmptyState } from "../../kit/EmptyState";
import { Select, TextArea, TextField } from "../../kit/Field";
import { PrivateZone } from "../../kit/PrivateZone";
import { RunStatus } from "../../kit/RunStatus";
import { useAction } from "../overview/hooks";
import { ACCEPT_ATTR, MAX_FILE_BYTES, byteLength, formatBytes, guessKind, isTextFileName, lineLabel } from "./stance";
import styles from "./Stance.module.css";

const KIND_OPTIONS = (Object.keys(ARTIFACT_KIND_LABEL) as ArtifactKind[]).map((k) => ({ value: k, label: ARTIFACT_KIND_LABEL[k] }));

interface PendingFile { key: string; name: string; kind: ArtifactKind; content: string; bytes: number }

export function ArtifactPanel({ view, send }: Pick<TabProps, "view" | "send">) {
  const [mode, setMode] = useState<"paste" | "file">("paste");
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState<Artifact | null>(null);
  const extract = useAction();
  const remove = useAction();

  const artifacts = view.artifacts;
  const selected = artifacts.filter((a) => !deselected.has(a.id));
  const run = latestRun(view.runs, "extract");
  const running = !!run && (run.status === "queued" || run.status === "running");

  const toggle = (id: string, on: boolean) => setDeselected((s) => {
    const next = new Set(s);
    if (on) next.delete(id); else next.add(id);
    return next;
  });

  const runExtraction = () => extract.run(() => send({ type: "run-extraction", artifactIds: selected.map((a) => a.id) }));

  return (
    <PrivateZone title="내 작업물" level={2} id="stance-artifacts">
      <p className={styles.help}>문서, 코드, 설정, 디자인 메모, AI 대화 내보내기를 올리면 AI가 안건별 입장 후보를 원문 줄과 함께 뽑습니다. 원문은 나만 봅니다.</p>

      <div className={styles.segment} role="group" aria-label="올리는 방법">
        <button type="button" aria-pressed={mode === "paste"} onClick={() => setMode("paste")}><ClipboardPaste size={14} aria-hidden="true" />붙여넣기</button>
        <button type="button" aria-pressed={mode === "file"} onClick={() => setMode("file")}><FileUp size={14} aria-hidden="true" />파일 올리기</button>
      </div>
      {mode === "paste" ? <PasteForm send={send} /> : <FileForm send={send} />}
      <p className={styles.secretNote}>파일 이름으로 비밀 파일(.env, *.pem, id_rsa 등)을 막지만, 내용 속 비밀까지 찾지는 못합니다. 올리기 전에 키·비밀번호를 지우세요.</p>

      <div className={styles.subHead}>
        <h3>올린 작업물 <span className={styles.count}>{artifacts.length}</span></h3>
      </div>
      {artifacts.length === 0 ? (
        <EmptyState message="아직 올린 작업물이 없습니다. 위에서 붙여 넣거나 파일을 고르세요." />
      ) : (
        <ul className={styles.artifactList}>
          {artifacts.map((a) => {
            const cbId = `art-sel-${a.id}`;
            return (
              <li key={a.id}>
                <input type="checkbox" id={cbId} checked={!deselected.has(a.id)} onChange={(e) => toggle(a.id, e.target.checked)} />
                <label htmlFor={cbId} className={styles.artifactName}>
                  <span className={styles.artifactTitle}>{a.name}</span>
                  <span className={styles.artifactMeta}>{ARTIFACT_KIND_LABEL[a.kind]} · {lineLabel(a.lineCount)}</span>
                </label>
                <Button variant="ghost" size="sm" className={styles.iconBtn} aria-label={`${a.name} 지우기`} icon={<Trash2 size={14} aria-hidden="true" />}
                  onClick={() => { remove.clear(); setRemoving(a); }} />
              </li>
            );
          })}
        </ul>
      )}

      <div className={styles.extract}>
        <Button variant="primary" icon={<Sparkles size={14} aria-hidden="true" />} onClick={() => void runExtraction()}
          disabled={selected.length === 0 || running} loading={extract.pending} loadingLabel="요청 중…">
          입장 후보 뽑기{artifacts.length > 0 ? ` (${selected.length}개)` : ""}
        </Button>
        {artifacts.length > 0 && selected.length === 0 ? <span className={styles.help}>작업물을 하나 이상 고르세요.</span> : null}
      </div>
      {extract.error ? <Alert tone="error" onDismiss={extract.clear}>{extract.error}</Alert> : null}
      <RunStatus run={run} onRetry={selected.length > 0 ? () => void runExtraction() : undefined} retrying={extract.pending} />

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
    </PrivateZone>
  );
}

function PasteForm({ send }: Pick<TabProps, "send">) {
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
      document.getElementById(next.name ? `${id}-name` : `${id}-content`)?.focus();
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
      <div className={styles.form2}>
        <TextField id={`${id}-name`} label="이름" required maxLength={200} value={name} autoComplete="off"
          onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} error={errors.name} />
        <Select label="종류" value={kind} options={KIND_OPTIONS} onChange={(e) => setKind(e.target.value as ArtifactKind)} />
      </div>
      <TextArea id={`${id}-content`} label="내용" required rows={5} value={content} spellCheck={false} className={styles.mono}
        onChange={(e) => { setContent(e.target.value); setErrors((x) => ({ ...x, content: undefined })); }} error={errors.content} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      {done ? <Alert tone="success" onDismiss={() => setDone(null)}>{done}</Alert> : null}
      <div><Button type="submit" loading={action.pending}>올리기</Button></div>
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

function FileForm({ send }: Pick<TabProps, "send">) {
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
      if (!isTextFileName(f.name)) { bad.push(`${f.name}: 텍스트 파일 형식이 아닙니다.`); continue; }
      if (f.size > MAX_FILE_BYTES) { bad.push(`${f.name}: 1MB를 넘습니다(${formatBytes(f.size)}).`); continue; }
      try {
        const content = await readText(f);
        if (!content.trim()) { bad.push(`${f.name}: 내용이 비어 있습니다.`); continue; }
        good.push({ key: `${f.name}:${f.size}:${f.lastModified}`, name: f.name, kind: guessKind(f.name), content, bytes: f.size });
      } catch {
        bad.push(`${f.name}: 파일을 읽지 못했습니다.`);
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

  return (
    <div className={styles.form}>
      <div className={styles.fileRow}>
        <input ref={inputRef} id="artifact-file" type="file" multiple accept={ACCEPT_ATTR} className="sr-only" onChange={(e) => void onPick(e)} />
        <Button icon={<FileUp size={14} aria-hidden="true" />} onClick={() => inputRef.current?.click()} aria-describedby="artifact-file-hint">파일 고르기</Button>
        <span id="artifact-file-hint" className={styles.help}>텍스트 파일(.md .txt .json .yaml .ts .py .sql .css .html 등), 파일당 1MB까지</span>
      </div>
      {rejected.length > 0 ? (
        <Alert tone="warn" title="올리지 않은 파일" onDismiss={() => setRejected([])}>
          <ul className={styles.plainList}>{rejected.map((r) => <li key={r}>{r}</li>)}</ul>
        </Alert>
      ) : null}
      {files.length > 0 ? (
        <>
          <ul className={styles.pendingFiles} aria-label="올릴 파일">
            {files.map((f) => (
              <li key={f.key}>
                <span className={styles.artifactName}>
                  <span className={styles.artifactTitle}>{f.name}</span>
                  <span className={styles.artifactMeta}>{formatBytes(f.bytes)}</span>
                </span>
                <label className="sr-only" htmlFor={`kind-${f.key}`}>{f.name} 종류</label>
                <select id={`kind-${f.key}`} value={f.kind} onChange={(e) => setFiles((prev) => prev.map((p) => (p.key === f.key ? { ...p, kind: e.target.value as ArtifactKind } : p)))}>
                  {KIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <Button variant="ghost" size="sm" className={styles.iconBtn} aria-label={`${f.name} 빼기`} icon={<X size={14} aria-hidden="true" />}
                  onClick={() => setFiles((prev) => prev.filter((p) => p.key !== f.key))} />
              </li>
            ))}
          </ul>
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
}
