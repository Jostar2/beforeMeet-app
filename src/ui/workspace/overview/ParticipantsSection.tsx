"use client";
// 개요의 참석자 목록(List: 행 = 이름 · 역할, 오른쪽 = 입장 제출 여부 글자). 제출 수는 접기 줄 요약에 한 번만.
// 참석자에게는 접어 둔다(제출 수는 다음 행동 줄에도 있다). 여는 사람은 링크를 관리하므로 아직 안 낸 사람이 있을 때만 펼쳐 둔다
// (모두 냈으면 요약 "n명 · 입장 제출 n"으로 충분하다).
// 행을 고르면 공유 카드·답한 사례 수가 펼쳐지고, 여는 사람에게는 그 행의 ⋯ 메뉴(링크 복사·재발급(rotate-link)·이름 수정·빼기)가 보인다(ui-rules 6절).
// 링크는 뷰에 없다. 발급 응답(회의 생성·추가·재발급)을 이 탭에 저장한 것만 복사할 수 있다(SendLinks와 같은 저장소).
// 참석자 추가는 머리 ⋯ 메뉴("회의 동작")에서 연다.
import { Check, Copy } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import type { MeetingView, ParticipantView } from "@/domain/view-types";
import type { TabProps } from "../types";
import { formatDateTime, meetingPath } from "../../format";
import { RoleCategoryBar } from "../../kit/RoleCategoryBar";
import { useAllRoleSuggestions } from "../../roles-catalog";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { Dialog } from "../../kit/Dialog";
import { DoneNote } from "../../kit/DoneNote";
import { TextField } from "../../kit/Field";
import { List, ListRow } from "../../kit/List";
import { RoleToken } from "../../kit/RoleToken";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { TooltipText } from "../../kit/Tooltip";
import { roleAvatarSrc, rolePerson } from "../../role";
import { noticeStage, useStageNotice } from "../stageNotice";
import { saveIssuedLinks } from "../../store";
import { absoluteUrl, useAction, useCopy } from "./hooks";
import { useFocusAfterAction } from "../navFocus";
import { INTENT_ADD_PERSON } from "./intents";
import { RotateLinkDialog } from "./RotateLink";
import { buildNudgeMessage, inviteContext, LINK_ONCE_NOTICE, useIssuedUrl } from "./SendLinks";
import { OVERVIEW_PEOPLE_ID } from "./lead";
import { formatKRW } from "@/domain/plan";
import styles from "./Overview.module.css";
import { isSynthetic } from "../../demo/model";
import { SyntheticMark } from "../../demo/SyntheticMark";

/** 새로 받은 링크(추가·재발급 뒤). 이 화면에서만 들고 있다. */
interface FreshLink { participantId: string; name: string; url: string; kind: "added" | "rotated" }

/** 추가·재발급 성공 줄의 "새 링크 복사" 버튼 id(사람마다 다르다) */
const freshCopyId = (participantId: string) => `fresh-copy-${participantId}`;

const focusRowAction = (participantId: string) => requestAnimationFrame(() => {
  document.getElementById(participantId)?.querySelector<HTMLButtonElement>("button[aria-haspopup='menu']")?.focus();
});

/** 요금제 기본 인원과 추가 요금(표시만). */
function participantPlanLine(plan: TabProps["view"]["plan"]): string {
  const base = `${plan.label} 요금제 기본 ${plan.includedParticipants}명(여는 사람 포함)`;
  if (plan.extraParticipants === 0) return plan.extraParticipantKRW === null ? `${base}까지 넣을 수 있습니다.` : `${base}, 넘으면 1명당 ${formatKRW(plan.extraParticipantKRW)}입니다.`;
  return `${base}을 ${plan.extraParticipants}명 넘었습니다. 추가 요금 ${formatKRW(plan.extraParticipantFeeKRW)}(지금은 청구하지 않습니다).`;
}

export function ParticipantsSection({ view, send, adding, onAddingChange, links = null }: Pick<TabProps, "view" | "send"> & {
  /** 추가 양식 열림(머리 ⋯ 메뉴 "참석자 추가"로 연다) */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
  /** 접힘 안 맨 위에 둘 링크 보내기(여는 사람). E4 6차: 개요 첫 화면에서 내려 참석자 접힘 안으로 */
  links?: ReactNode;
}) {
  const isOrganizer = view.me.isOrganizer;
  const { copied, failed, copy } = useCopy();
  const [editing, setEditing] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const urlOf = useIssuedUrl(view);
  // 기본은 접힘(E4 6차). 만든 직후처럼 이 탭에 아직 안 낸 참석자의 발급 링크가 있으면 링크 보내기가 다음 일이라 펼쳐 둔다.
  const [peopleOpen, setPeopleOpen] = useState(() => isOrganizer && !view.demo && view.participants.some((p) => !p.isOrganizer && !p.submittedAt && urlOf(p)));
  const [rotating, setRotating] = useState<ParticipantView | null>(null);
  const [removing, setRemoving] = useState<ParticipantView | null>(null);
  // 추가·재발급 성공은 상자 없이 한 줄(DoneNote + 새 링크 복사), 단계가 바뀌면 그리지 않는다(성공 알림 공통 규칙)
  const [fresh, setFresh] = useStageNotice<FreshLink>(noticeStage(view));
  // 참석자를 추가하면 양식(누른 "추가")이 사라진다: 성공 줄의 "새 링크 복사"(다음 조작)로 포커스를 옮긴다.
  // 포커스를 잃었을 때만(응답을 기다리는 동안 다른 칸으로 옮겨 타자 중이면 빼앗지 않는다, navFocus.useFocusAfterAction).
  const focusAfter = useFocusAfterAction();
  const [copiedName, setCopiedName] = useState<string | null>(null);
  const remove = useAction();
  const editingPerson = view.participants.find((p) => p.id === editing) ?? null;
  const submittedCount = view.participants.filter((p) => p.submittedAt).length;

  // 개요 탭 머리 "참석자 보기"(lead.ts)가 이 접기 줄로 포커스를 옮기면 펼쳐서 링크 보내기·독촉 문구가 바로 보이게 한다.
  // 접기 줄 안의 버튼을 누른 것(대상이 안쪽 요소)은 펼침 토글이 맡으므로 여기서는 묶음 자체로 온 포커스만 본다.
  useEffect(() => {
    const el = document.getElementById(OVERVIEW_PEOPLE_ID);
    if (!el) return;
    const onFocus = (e: FocusEvent) => { if (e.target === el) setPeopleOpen(true); };
    el.addEventListener("focusin", onFocus);
    return () => el.removeEventListener("focusin", onFocus);
  }, []);

  function menu(p: ParticipantView): OverflowItem[] {
    const isMe = p.id === view.me.participantId;
    const url = isMe ? null : urlOf(p);
    const items: OverflowItem[] = [];
    if (!isMe) {
      items.push({
        label: "링크 복사",
        disabled: !url,
        hint: url ? undefined : LINK_ONCE_NOTICE,
        onSelect: () => { if (url) { setCopiedName(p.name); void copy(p.id, url); } },
      });
      // 아직 안 낸 사람: 링크를 새로 만들지 않고 이미 받은 링크로 내 달라고 알리는 문구(재발급과 따로)
      if (!p.submittedAt && !p.isOrganizer) {
        items.push({
          label: "독촉 문구 복사",
          onSelect: () => { setCopiedName(p.name); void copy(`nudge:${p.id}`, buildNudgeMessage(view.meeting.title, p, url, inviteContext(view))); },
        });
      }
      items.push({ label: "링크 재발급", onSelect: () => setRotating(p) });
    }
    items.push({ label: "이름·역할 고치기", onSelect: () => { onAddingChange(false); setEditing(p.id); } });
    if (!p.isOrganizer) items.push({ label: "참석자에서 빼기", tone: "danger", onSelect: () => { remove.clear(); setRemoving(p); } });
    return items;
  }

  return (
    <Collapsible
      id={OVERVIEW_PEOPLE_ID}
      level={2}
      title="참석자"
      summary={`${view.participants.length}명 · 입장 제출 ${submittedCount}`}
      open={peopleOpen || adding || editing !== null}
      onOpenChange={setPeopleOpen}
      className={styles.peopleFold}
    >
      {links}
      <LiveRegion>
        {fresh ? (
          <DoneNote action={
            <Button id={freshCopyId(fresh.participantId)} size="sm" onClick={() => void copy(`fresh-${fresh.participantId}`, fresh.url)}
              icon={copied === `fresh-${fresh.participantId}` ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}>
              {copied === `fresh-${fresh.participantId}` ? "복사함" : "새 링크 복사"}
            </Button>
          }>
            {fresh.kind === "added" ? `${fresh.name} 님을 추가했습니다. ` : `${fresh.name} 님의 링크를 재발급했습니다. 예전 링크는 더 이상 열리지 않습니다. `}새 링크를 본인에게만 보내세요.
          </DoneNote>
        ) : null}
      </LiveRegion>

      <List label="참석자">
        {view.participants.map((p) => {
          const isMe = p.id === view.me.participantId;
          return (
            <ListRow
              key={p.id}
              id={p.id}
              // 역할 토큰(다른 탭과 같은 역할 톤·머리글자). 입장을 낸 사람은 채운 원, 아직이면 속이 빈 원. 글자 상태는 오른쪽에 그대로
              leading={<ParticipantToken view={view} id={p.id} submitted={!!p.submittedAt} />}
              title={`${p.name} · ${p.roleLabel}`}
              meta={p.isOrganizer || isMe || isSynthetic(view, p.id)
                ? [p.isOrganizer ? "여는 사람" : null, isMe ? "나" : null, isSynthetic(view, p.id) ? <SyntheticMark key="synthetic" bare /> : null]
                : undefined}
              status={p.submittedAt
                ? <TooltipText className={styles.done} title={`제출 ${formatDateTime(p.submittedAt)}`}>입장 제출함</TooltipText>
                : <span>제출 전</span>}
              onSelect={() => setPicked((x) => (x === p.id ? null : p.id))}
              selected={picked === p.id}
              className={styles.pickRow}
              // 체험 회의: 합성 참석자의 링크·정보·제외는 서버가 거부하고, 방문자 혼자라 링크를 다시 받을 일이 없다. 행 메뉴를 두지 않는다.
              actions={isOrganizer && !view.demo ? <Overflow label={`${p.name} 참석자 동작`} items={menu(p)} /> : undefined}
            >
              {picked === p.id ? (
                <span className={styles.rowDetail}>
                  {[
                    p.submittedAt ? `제출 ${formatDateTime(p.submittedAt)}` : "아직 입장을 내지 않았습니다",
                    `공유 카드 ${p.sharedCardCount}`,
                    `답한 사례 ${p.answeredCaseCount}`,
                  ].join(" · ")}
                </span>
              ) : null}
            </ListRow>
          );
        })}
      </List>
      {isOrganizer && !view.demo ? <p className={styles.muted}>{participantPlanLine(view.plan)}</p> : null}
      <LiveRegion>
        {copied && copied !== "all" && !copied.startsWith("fresh-") ? <p className={styles.muted}>{copiedName ?? "참석자"} {copied.startsWith("nudge:") ? "독촉 문구를" : "링크를"} 복사했습니다.</p> : null}
        {copied?.startsWith("fresh-") ? <span className="sr-only">링크를 복사했습니다.</span> : null}
        {failed ? <Alert tone="warn" announce={false}>링크를 복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다.</Alert> : null}
      </LiveRegion>

      {editingPerson ? (
        <PersonForm
          key={editingPerson.id}
          title={`${editingPerson.name} 고치기`}
          submitLabel="저장"
          initial={editingPerson}
          onCancel={() => { setEditing(null); focusRowAction(editingPerson.id); }}
          onSubmit={async (v) => { await send({ type: "update-participant", participantId: editingPerson.id, ...v }); setEditing(null); focusRowAction(editingPerson.id); }}
        />
      ) : null}
      {adding && isOrganizer && !view.demo ? (
        <PersonForm
          id={INTENT_ADD_PERSON}
          title="참석자 추가"
          submitLabel="추가"
          onCancel={() => onAddingChange(false)}
          onSubmit={async (v) => {
            const result = await send<{ participantId?: string; token?: string }>({ type: "add-participant", ...v });
            // 양식이 닫혀도 접기 줄은 펼친 채 둔다: 성공 줄·"새 링크 복사"가 이 접힘 안에 있다(모두 제출해 접혀 있던 회의에서도 보이고 읽히게).
            setPeopleOpen(true);
            onAddingChange(false);
            if (result?.token && result.participantId) {
              saveIssuedLinks(view.meeting.id, { [result.participantId]: result.token });
              setFresh({ participantId: result.participantId, name: v.name, url: absoluteUrl(meetingPath(result.token)), kind: "added" });
              focusAfter(freshCopyId(result.participantId));
            }
          }}
        />
      ) : null}

      <RotateLinkDialog target={rotating} meetingId={view.meeting.id} send={send} onClose={() => setRotating(null)}
        onRotated={(p, token) => setFresh({ participantId: p.id, name: p.name, url: absoluteUrl(meetingPath(token)), kind: "rotated" })} />

      <Dialog
        open={removing !== null}
        tone="danger"
        title="참석자 빼기"
        description={<>{removing?.name}({removing?.roleLabel}) 님을 참석자에서 뺍니다. 그 링크는 더 이상 열리지 않습니다. 결정권자인 안건이 있으면 먼저 결정권자를 바꿔야 합니다.</>}
        confirmLabel="빼기"
        loading={remove.pending}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await remove.run(() => send({ type: "remove-participant", participantId: removing.id }));
          if (ok) setRemoving(null);
        }}
      >
        {remove.error ? <Alert tone="error">{remove.error}</Alert> : null}
      </Dialog>
    </Collapsible>
  );
}

function PersonForm({ id: formId, title, submitLabel, initial, onCancel, onSubmit }: {
  id?: string; title: string; submitLabel: string; initial?: ParticipantView;
  onCancel: () => void; onSubmit: (v: { name: string; roleLabel: string }) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.roleLabel ?? "");
  const [errors, setErrors] = useState<{ name?: string; role?: string }>({});
  const roleSuggestions = useAllRoleSuggestions();
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = { name: name.trim() ? undefined : "이름을 적으세요.", role: role.trim() ? undefined : "역할을 적으세요." };
    setErrors(next);
    if (next.name || next.role) {
      document.getElementById(next.name ? `${id}-name` : `${id}-role`)?.focus();
      return;
    }
    await action.run(() => onSubmit({ name: name.trim(), roleLabel: role.trim() }));
  }

  return (
    <form id={formId} className={styles.form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`} onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onCancel(); }}>
      <h3 id={`${id}-title`}>{title}</h3>
      <div className={styles.form2}>
        <TextField id={`${id}-name`} label="이름" required maxLength={60} value={name} autoFocus autoComplete="off"
          onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} error={errors.name} />
        <TextField id={`${id}-role`} label="역할" required maxLength={40} value={role} suggestions={roleSuggestions} autoComplete="off"
          onValueChange={(nextValue) => { setRole(nextValue); setErrors((x) => ({ ...x, role: undefined })); }} error={errors.role}
          hint="분야에서 고르거나 새 역할을 직접 입력·추가할 수 있습니다." />
      </div>
      <RoleCategoryBar compact selectedRole={role} onSelectRole={(picked) => { setRole(picked); setErrors((x) => ({ ...x, role: undefined })); }} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.formButtons}>
        <Button type="submit" variant="primary" loading={action.pending}>{submitLabel}</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}

/** 참석자 행 앞 역할 토큰(sm 24px). 이름·역할은 행 제목에 있어 토큰은 장식으로 숨긴다. */
function ParticipantToken({ view, id, submitted }: { view: MeetingView; id: string; submitted: boolean }) {
  const who = rolePerson(view, id);
  return <RoleToken tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} size="sm" hollow={!submitted} />;
}
