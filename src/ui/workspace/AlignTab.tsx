"use client";
// 정렬 탭. 명세: 재설계/설계/화면설계.md "정렬 탭", 아키텍처.md 4.1.
// 수집 현황(참여율·미제출자) → 세 덩어리 목록(이미 맞음 / 정보 공유로 풀림 / 회의에서 정할 것) → 처리됨.
// 여는 사람만 수락·기각한다. 참석자는 accepted만 본다(뷰가 이미 거른다).
import { useState } from "react";
import type { Alignment } from "@/domain/types";
import type { CollectionAgendaProgress } from "@/domain/view-types";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { TextArea } from "../kit/Field";
import { List } from "../kit/List";
import { Meta } from "../kit/Meta";
import { useAction } from "./cases/hooks";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";

type Bucket = Alignment["bucket"];

const BUCKET_TITLE: Record<Bucket, string> = {
  agreed: "이미 맞는 것",
  share: "정보 공유로 풀리는 것",
  decide: "회의에서 정할 것",
};

/** 회의에서 정할 것을 먼저 보여 준다(화면설계.md 순서). */
const BUCKET_ORDER: readonly Bucket[] = ["decide", "share", "agreed"];

function collectionNotice(p: CollectionAgendaProgress): string | null {
  return p.mode === "full" ? null : p.message;
}

export function AlignTab(props: TabProps) {
  if (!props.view.me.submitted) return <SubmitLock navigate={props.navigate} />;
  return <Align {...props} />;
}

function Align({ view, send }: TabProps) {
  const { pending, error, clearError, run } = useAction();
  const [openId, setOpenId] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);

  const isOrganizer = view.me.isOrganizer;
  const byAgenda = new Map<string, (Alignment & { agendaQuestion: string })[]>();
  for (const a of view.alignments) {
    const list = byAgenda.get(a.agendaId) ?? [];
    list.push(a);
    byAgenda.set(a.agendaId, list);
  }

  return (
    <div>
      {error && <Alert tone="error" onDismiss={clearError}>{error}</Alert>}

      <h2>정렬</h2>
      <Meta items={[
        isOrganizer
          ? "제출된 답변을 세 덩어리로 묶었습니다. 수락한 항목만 브리프에 들어갑니다."
          : "여는 사람이 수락한 항목만 보입니다.",
      ]} />

      {view.collection.agendas.length === 0 && <EmptyState message="아직 안건이 없습니다." />}

      {view.collection.agendas.map((progress) => {
        const items = byAgenda.get(progress.agendaId) ?? [];
        const question = view.agenda.find((a) => a.id === progress.agendaId)?.question ?? "";
        const notice = collectionNotice(progress);
        const showRun = isOrganizer && progress.canRunAlign && items.length === 0;
        const lowRate = progress.mode === "insufficient";

        return (
          <section key={progress.agendaId} id={progress.agendaId} tabIndex={-1}>
            <h3>{question}</h3>
            <Meta items={[
              `답변 제출 ${progress.submitterCount} / ${progress.participantCount}명`,
              progress.missingNames.length > 0 ? `미제출: ${progress.missingNames.join(", ")}` : null,
            ]} />

            {notice && (
              <Alert tone={lowRate ? "warn" : "info"} announce={false}>{notice}</Alert>
            )}

            {showRun && (
              <div>
                <p>
                  {lowRate
                    ? "참여율이 낮아 정렬을 실행하지 않았습니다. 강제로 실행하면 결과에 그 사실이 표시됩니다."
                    : "아직 정렬하지 않았습니다."}
                </p>
                <Button
                  variant="primary"
                  loading={pending}
                  onClick={() => run(() => send({ type: "run-align", agendaId: progress.agendaId }))}
                >
                  {lowRate ? "그래도 정렬 실행" : "정렬 실행"}
                </Button>
              </div>
            )}

            {items.length === 0 && !showRun && <EmptyState message="정렬 결과가 아직 없습니다." />}

            {BUCKET_ORDER.map((bucket) => {
              const group = items.filter((a) => a.bucket === bucket);
              if (group.length === 0) return null;
              return (
                <section key={bucket}>
                  <h4>{`${BUCKET_TITLE[bucket]} ${group.length}`}</h4>
                  <List label={`${BUCKET_TITLE[bucket]} 항목`}>
                    {group.map((a) => (
                      <li key={a.id} id={a.id} tabIndex={-1}>
                        <button type="button" onClick={() => setOpenId(openId === a.id ? null : a.id)}>
                          {a.summary}
                        </button>
                        <Meta items={[
                          a.status === "accepted" ? "수락됨" : "제안",
                          a.confidence === "low" ? "참여율 낮음" : "AI 제안",
                          a.note,
                        ]} />
                        {openId === a.id && <AlignmentDetail alignment={a} />}
                        {isOrganizer && a.status === "proposed" && (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
                              loading={pending}
                              onClick={() => run(() => send({ type: "accept-alignment", alignmentId: a.id }))}
                            >
                              수락
                            </Button>{" "}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setDismissing(dismissing === a.id ? null : a.id)}
                            >
                              기각
                            </Button>
                            {dismissing === a.id && (
                              <DismissForm
                                pending={pending}
                                onCancel={() => setDismissing(null)}
                                onSubmit={async (reason) => {
                                  const ok = await run(() => send({ type: "dismiss-alignment", alignmentId: a.id, reason }));
                                  if (ok) setDismissing(null);
                                }}
                              />
                            )}
                          </>
                        )}
                      </li>
                    ))}
                  </List>
                </section>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function AlignmentDetail({ alignment }: { alignment: Alignment & { agendaQuestion: string } }) {
  return (
    <div>
      <p>{alignment.summary}</p>
      <Meta items={[
        `관련 참석자 ${alignment.participantIds.length}명`,
        `근거 ${alignment.citations.length}개`,
        alignment.category,
      ]} />
      {alignment.inform && (
        <Meta items={[`${alignment.inform.fromId} → ${alignment.inform.toIds.join(", ")}: ${alignment.inform.what}`]} />
      )}
    </div>
  );
}

/** 기각 사유 입력. 사유가 있어야 한다(서버도 요구한다). */
function DismissForm({ pending, onCancel, onSubmit }: {
  pending: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <div>
      <TextArea
        label="기각 사유"
        hint="나중에 왜 뺐는지 남습니다. 회의에서 다시 꺼낼 근거가 됩니다."
        value={reason}
        maxLength={500}
        rows={2}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button
        size="sm"
        variant="danger"
        loading={pending}
        disabled={reason.trim() === ""}
        onClick={() => void onSubmit(reason.trim())}
      >
        기각
      </Button>{" "}
      <Button size="sm" onClick={onCancel}>취소</Button>
    </div>
  );
}
