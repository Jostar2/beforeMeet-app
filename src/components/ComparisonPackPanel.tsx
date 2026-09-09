"use client";

import { comparisonPackCurrent, formatComparisonPack, parseComparisonReply, type ComparisonPack } from "@/core/comparison-exchange";
import type { Project } from "@/core/model";
import ExchangePanel from "./ExchangePanel";
import s from "./workspace.module.css";

type Props = {
  pack: ComparisonPack; project: Project; disabled: boolean; initialOpen?: boolean;
  onApply: (pack: ComparisonPack, replyText: string, sourceLabel: string) => Promise<boolean>;
  onDiscard: () => Promise<boolean>;
};
const labels = { common: "공통점", difference: "이견", open: "미결정 사항" };

export default function ComparisonPackPanel({ pack, project, onApply, ...props }: Props) {
  const describe = (sourceId: string, versionId: string) => {
    const source = project.sources.find((item) => item.id === sourceId);
    const version = (source?.versions.findIndex((item) => item.id === versionId) ?? -1) + 1;
    return `${source?.path ?? "이전 원문"} · 버전 ${version}`;
  };
  return <ExchangePanel key={pack.request.requestId} {...props} requestId={pack.request.requestId}
    packName="비교팩" itemName="비교 초안" titleText="여러 자료를, 하나의 질문으로." regionName="AI 비교 답변 가져오기"
    sourceCaption={`${pack.request.sources.length}개 자료 · ${pack.request.question}`}
    current={comparisonPackCurrent(project, pack)}
    alreadyApplied={(project.comparisons ?? []).some((comparison) => comparison.provenance?.requestId === pack.request.requestId)}
    formattedText={formatComparisonPack(pack)}
    scope={<>
      <dl className={s.aiScope}>
        <div><dt>결정할 질문</dt><dd>{pack.request.question}</dd></div>
        {pack.request.sources.map((source) => <div key={source.sourceKey}><dt>{source.sourceKey} 원문</dt><dd>{describe(source.sourceId, source.versionId)}<br />{source.startLine}–{source.endLine}행 · {new TextEncoder().encode(source.text).length.toLocaleString()}바이트</dd></div>)}
      </dl>
      <p className={s.fieldHelp}>공통점·이견·미결정 사항은 자료 간 관계를 검토하기 위한 분류입니다. 자료가 서로 다른 사람을 뜻하거나, 당사자의 합의를 확인한 것은 아닙니다.</p>
    </>}
    onValidate={async (raw) => {
      const reply = await parseComparisonReply(pack, raw);
      return { count: reply.comparisons.length, body: reply.comparisons.map((comparison, index) => <article key={index}>
        <span className={s.eyebrow}>{labels[comparison.kind]}</span><p>{comparison.text}</p>
        <div className={s.comparisonPreviewEvidence}>{comparison.evidence.map((reference) => {
          const source = pack.request.sources.find((item) => item.sourceKey === reference.sourceKey)!;
          return <blockquote key={reference.sourceKey}><span>{describe(source.sourceId, source.versionId)} · {reference.sourceLine}행</span>{source.text.split("\n")[reference.sourceLine - source.startLine]}</blockquote>;
        })}</div>
      </article>) };
    }} onApply={(raw, sourceLabel) => onApply(pack, raw, sourceLabel)} />;
}
