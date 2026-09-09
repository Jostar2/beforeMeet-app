import type { ImportResult, Project, Source, SourceInput, SourceVersion } from "./model";

export const IMPORT_LIMITS = Object.freeze({ maxFiles: 200, maxFileBytes: 1024 * 1024, maxTotalBytes: 5 * 1024 * 1024 });

function pathInfo(input: string): { path: string; reason: string | null } {
  if (typeof input !== "string" || !input.trim()) return { path: "(경로 없음)", reason: "파일의 상대 경로가 없습니다." };
  const path = input.replace(/\\/g, "/");
  if (path.startsWith("/") || /^[a-z][a-z\d+.-]*:/i.test(path) || /[\x00-\x1f\x7f]/.test(path)) {
    return { path, reason: "안전한 상대 경로가 아니어서 읽지 않았습니다." };
  }
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  for (const part of parts) {
    let decoded = part;
    try { decoded = decodeURIComponent(part); } catch { /* A literal percent sign is a valid filename. */ }
    if (decoded === ".." || /[/\\\x00-\x1f\x7f]/.test(decoded)) {
      return { path, reason: "상위 폴더로 벗어나는 경로는 읽지 않습니다." };
    }
    const name = decoded.toLowerCase();
    if ([".git", "node_modules", ".ssh", ".aws", ".azure", ".gnupg"].includes(name) || name.startsWith(".env") ||
        /(?:^|[._-])(?:secrets?|credentials?)(?:[._-]|$)/.test(name) || /^(?:id_rsa|id_ed25519)(?:[._-]|$)/.test(name) ||
        /\.(?:pem|key|p12|pfx|keystore)$/.test(name)) {
      return { path, reason: "환경변수·키·비밀정보 또는 제외 대상 폴더의 경로여서 읽지 않았습니다." };
    }
  }
  return parts.length ? { path: parts.join("/"), reason: null } : { path, reason: "파일의 상대 경로가 없습니다." };
}

function emptyVersion(input: SourceInput, status: "excluded" | "error", reason: string): SourceVersion {
  const extension = input.path.toLowerCase().match(/\.(md|txt)$/)?.[1];
  return {
    id: crypto.randomUUID(), hash: null, createdAt: new Date().toISOString(),
    bytes: Number.isSafeInteger(input.size) && input.size >= 0 ? input.size : 0,
    format: extension === "md" || extension === "txt" ? extension : null,
    status, reason, text: "", lines: [], totalLines: 0, readLines: 0,
  };
}

function equivalent(a: SourceVersion, b: SourceVersion): boolean {
  return a.hash === b.hash && a.status === b.status && a.reason === b.reason && a.bytes === b.bytes && a.format === b.format;
}

export async function importSources(project: Project, inputs: SourceInput[]): Promise<ImportResult> {
  if (inputs.length > IMPORT_LIMITS.maxFiles) throw new Error(`한 번에 최대 ${IMPORT_LIMITS.maxFiles}개 파일을 가져올 수 있습니다. 폴더 범위를 줄여 주세요.`);
  const summary = { added: 0, updated: 0, unchanged: 0, excluded: 0 };
  const sources = [...project.sources];
  const changedSourceIds = new Set<string>();
  let readBudget = 0;

  for (const input of inputs) {
    const location = pathInfo(input.path);
    let version: SourceVersion;
    const extension = location.path.toLowerCase().match(/\.(md|txt)$/)?.[1];
    if (location.reason) version = emptyVersion(input, "excluded", location.reason);
    else if (!extension) version = emptyVersion(input, "excluded", "이번 버전은 UTF-8 MD와 TXT 파일만 읽습니다.");
    else if (!Number.isSafeInteger(input.size) || input.size < 0) version = emptyVersion(input, "error", "파일 크기 정보를 확인할 수 없습니다.");
    else if (input.size > IMPORT_LIMITS.maxFileBytes) version = emptyVersion(input, "excluded", "파일당 1 MiB 제한을 넘어 읽지 않았습니다.");
    else if (readBudget >= IMPORT_LIMITS.maxTotalBytes || readBudget + input.size > IMPORT_LIMITS.maxTotalBytes) {
      version = emptyVersion(input, "excluded", "이번 가져오기의 전체 읽기 예산 5 MiB를 넘어 읽지 않았습니다.");
    } else {
      readBudget += input.size;
      try {
        const bytes = await input.read();
        if (!(bytes instanceof ArrayBuffer)) throw new Error("invalid-buffer");
        readBudget += Math.max(0, bytes.byteLength - input.size);
        if (bytes.byteLength !== input.size) {
          version = emptyVersion({ ...input, size: bytes.byteLength }, "error", "파일 크기가 선택할 때와 달라졌습니다. 다시 선택해 주세요.");
        } else {
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
          try {
            const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/\r\n?/g, "\n");
            if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error("binary-content");
            const lines = text.length ? text.split("\n") : [];
            version = {
              id: crypto.randomUUID(), hash, createdAt: new Date().toISOString(), bytes: bytes.byteLength,
              format: extension === "md" ? "md" : "txt", status: text.length ? "ready" : "excluded",
              reason: text.length ? null : "본문이 없는 빈 파일입니다.", text, lines, totalLines: lines.length, readLines: lines.length,
            };
          } catch {
            version = { ...emptyVersion(input, "error", "UTF-8 텍스트로 읽을 수 없거나 바이너리 내용이 포함되어 있습니다."), hash };
          }
        }
      } catch {
        version = emptyVersion(input, "error", "파일을 읽지 못했습니다. 원본을 확인한 뒤 다시 가져와 주세요.");
      }
    }

    const index = sources.findIndex((source) => source.path === location.path);
    const existing = index >= 0 ? sources[index] : undefined;
    const current = existing?.versions.find((entry) => entry.id === existing.currentVersionId);
    if (current && equivalent(current, version)) {
      if (version.status === "ready") summary.unchanged += 1;
      else summary.excluded += 1;
      continue;
    }
    if (version.status !== "ready") summary.excluded += 1;
    else if (existing) summary.updated += 1;
    else summary.added += 1;
    const source: Source = existing ? {
      ...existing, included: version.status === "ready" && existing.included,
      currentVersionId: version.id, versions: [...existing.versions, version],
    } : {
      id: crypto.randomUUID(), path: location.path, included: version.status === "ready",
      currentVersionId: version.id, versions: [version],
    };
    if (existing) sources[index] = source;
    else sources.push(source);
    changedSourceIds.add(source.id);
  }

  if (changedSourceIds.size === 0) return { project, summary };
  const updatedAt = new Date().toISOString();
  return {
    project: {
      ...project, sources, revision: project.revision + 1, updatedAt,
      findings: project.findings.map((finding) => finding.review === "confirmed" && finding.evidence.some((reference) => changedSourceIds.has(reference.sourceId))
        ? { ...finding, review: "pending", updatedAt } : finding),
      ...(project.comparisons ? { comparisons: project.comparisons.map((comparison) => comparison.review === "confirmed" && comparison.basis.some((reference) => changedSourceIds.has(reference.sourceId))
        ? { ...comparison, review: "pending" as const, updatedAt } : comparison) } : {}),
    },
    summary,
  };
}
