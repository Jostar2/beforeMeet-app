"use client";

import { formatReviewPack, parseReviewReply, reviewPackCurrent, type ReviewPack } from "@/core/exchange";
import type { Project } from "@/core/model";
import ExchangePanel from "./ExchangePanel";
import s from "./workspace.module.css";

type Props = {
  pack: ReviewPack; project: Project; disabled: boolean; initialOpen?: boolean;
  onApply: (pack: ReviewPack, replyText: string, sourceLabel: string) => Promise<boolean>;
  onDiscard: () => Promise<boolean>;
};
const kindLabels = { fact: "자료 내용", interpretation: "해석", question: "확인할 질문" };

export default function ReviewPackPanel({ pack, project, onApply, ...props }: Props) {
  const source = project.sources.find((item) => item.id === pack.request.sourceId);
  const versionIndex = source?.versions.findIndex((item) => item.id === pack.request.versionId) ?? -1;
  const sourcePath = source?.path ?? "원본 자료를 찾을 수 없습니다";
  const lines = pack.request.text.split("\n");
  return <ExchangePanel key={pack.request.requestId} {...props} requestId={pack.request.requestId}
    sourceCaption={`${sourcePath} · ${pack.request.startLine}–${pack.request.endLine}행`}
    current={reviewPackCurrent(project, pack)}
    alreadyApplied={project.findings.some((finding) => finding.provenance?.provider === "user-exchange" && finding.provenance.requestId === pack.request.requestId)}
    formattedText={formatReviewPack(pack)}
    scope={<dl className={s.aiScope}>
      <div><dt>선택한 자료</dt><dd>{sourcePath}{versionIndex >= 0 && ` · 버전 ${versionIndex + 1}`}</dd></div>
      <div><dt>포함한 원문</dt><dd>{pack.request.startLine}–{pack.request.endLine}행 · {new TextEncoder().encode(pack.request.text).length.toLocaleString()}바이트</dd></div>
      <div><dt>보관한 질문</dt><dd>{pack.request.question || "질문 없이 원문을 검토합니다."}</dd></div>
    </dl>}
    onValidate={async (raw) => {
      const reply = await parseReviewReply(pack, raw);
      return { count: reply.findings.length, body: reply.findings.map((finding, index) => <article key={index}>
        <span className={s.eyebrow}>{kindLabels[finding.kind]}</span><p>{finding.text}</p>
        <blockquote><span>원문 인용 · {sourcePath}{versionIndex >= 0 && ` · 버전 ${versionIndex + 1}`} · {finding.sourceLine}행</span>{lines[finding.sourceLine - pack.request.startLine]}</blockquote>
      </article>) };
    }} onApply={(raw, sourceLabel) => onApply(pack, raw, sourceLabel)} />;
}
