"use client";
// 분류 항목 직접 추가(create-divergence). 여는 사람이 만든 항목은 바로 "수락"이 된다.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { DivergenceCategory, DivergenceRoute, Ref } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Checkbox, Select, TextArea } from "../../kit/Field";
import { CARD_KIND_LABEL } from "../../labels";
import { useAction } from "../cases/hooks";
import { answerRef, cardRef, personLabel, personOf, visibleSharedCards } from "../cases/model";
import type { TabProps } from "../types";
import { CATEGORY_OPTIONS, InformFields, informDraftOf, informPayload, informValid, ROUTE_OPTIONS, type InformDraft } from "./forms";
import type { DivergencePrefill } from "./prefill";
import styles from "./triage.module.css";

interface Pickable { key: string; ref: Ref; authorId: string; caseId: string | null; kind: string; text: string }

/** 고를 수 있는 인용: 그 안건의 shared 카드와 공개된 사례 답. 안건이 없으면 목적 이해 카드. revision은 지금 값. */
function pickables(view: MeetingView, agendaId: string | null): { cards: Pickable[]; answers: Pickable[] } {
  const cards = visibleSharedCards(view, agendaId).map((c) => ({
    key: `card:${c.id}`, ref: cardRef(c), authorId: c.participantId, caseId: null, kind: CARD_KIND_LABEL[c.kind], text: c.text,
  }));
  const answers = agendaId === null ? [] : view.cases
    .filter((c) => c.agendaId === agendaId && c.status === "revealed")
    .flatMap((c) => (c.answers ?? []).map((a) => ({
      key: `answer:${a.id}`, ref: answerRef(a), authorId: a.participantId, caseId: c.id,
      kind: `사례 답 · ${c.question.length > 40 ? `${c.question.slice(0, 40)}…` : c.question}`,
      text: a.stance === "not-mine" ? "내 소관 아님" : a.answer,
    })));
  return { cards, answers };
}

export function CreateDivergence({ view, send, onDone, onCancel, initial }: {
  view: MeetingView; send: TabProps["send"]; onDone: (message: string, id: string | null) => void; onCancel: () => void;
  /** 바꿔 말하기 거절 신호에서 연 초안(분류 term, 안건, 카드 인용, 관련 참석자, 요지) */
  initial?: DivergencePrefill | null;
}) {
  const [agendaId, setAgendaId] = useState<string>(initial ? initial.agendaId ?? "" : view.agenda[0]?.id ?? "");
  const [category, setCategory] = useState<DivergenceCategory | "">(initial?.category ?? "");
  const [route, setRoute] = useState<DivergenceRoute | "">("");
  const [summary, setSummary] = useState(initial?.summary ?? "");
  const [picked, setPicked] = useState<string[]>(initial?.picked ?? []);
  const [people, setPeople] = useState<string[]>(initial?.participantIds ?? []);
  const [inform, setInform] = useState<InformDraft>(informDraftOf(null));
  const [tried, setTried] = useState(false);
  const action = useAction();
  const id = useId();
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => { first.current?.focus(); }, []);

  const scope = agendaId || null;
  const { cards, answers } = pickables(view, scope);
  const all = [...cards, ...answers];
  const chosen = all.filter((p) => picked.includes(p.key));

  const errors = {
    category: !category ? "분류를 고르세요." : null,
    route: !route ? "경로를 고르세요." : null,
    summary: !summary.trim() ? "요지를 적으세요." : null,
    citations: chosen.length === 0 ? "근거로 인용할 카드나 답을 1개 이상 고르세요." : null,
    people: people.length === 0 ? "관련 참석자를 1명 이상 고르세요." : null,
  };
  const show = (k: keyof typeof errors) => (tried ? errors[k] : null);

  function togglePick(p: Pickable, on: boolean) {
    setPicked((xs) => (on ? [...xs, p.key] : xs.filter((x) => x !== p.key)));
    if (on) setPeople((xs) => (xs.includes(p.authorId) ? xs : [...xs, p.authorId]));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean) || (route === "inform" && !informValid(inform)) || !category || !route) return;
    let newId: string | null = null;
    const ok = await action.run(async () => {
      const r = await send<{ divergenceId?: string }>({
        type: "create-divergence", agendaId: scope, category, route, summary: summary.trim(), participantIds: people,
        caseIds: [...new Set(chosen.map((p) => p.caseId).filter((x): x is string => !!x))],
        citations: chosen.map((p) => p.ref),
        inform: route === "inform" ? informPayload(inform) : null,
      });
      newId = r?.divergenceId ?? null;
    });
    if (ok) onDone("직접 추가했습니다. 직접 만든 항목은 바로 수락되어 처리됨에 들어갑니다.", newId);
  }

  const group = (title: string, list: Pickable[]) => (
    <div className={styles.citeGroup}>
      <p className={styles.legend}>{title} <span className={styles.muted}>{list.length}개</span></p>
      {list.length === 0 ? <p className={styles.muted}>고를 것이 없습니다.</p> : list.map((p) => (
        <Checkbox key={p.key} id={`${id}-${p.key}`} checked={picked.includes(p.key)} onChange={(e) => togglePick(p, e.target.checked)}
          label={<span className={styles.citeText}><Badge tone="neutral">{p.kind}</Badge> {personLabel(personOf(view, p.authorId))}: {p.text}</span>} />
      ))}
    </div>
  );

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className={styles.formTitle}>{initial ? "같은 말, 다른 뜻으로 직접 추가" : "분류 항목 직접 추가"}</p>
      {initial ? <p className={styles.muted}>바꿔 말하기 거절 신호로 채운 초안입니다. 요지와 경로를 확인한 뒤 추가하세요.</p> : null}
      <div className={styles.row2}>
        <Select ref={first} id={`${id}-agenda`} label="안건" value={agendaId} placeholder="회의 목적(안건 없음)"
          options={view.agenda.map((a, i) => ({ value: a.id, label: `안건 ${i + 1}. ${a.question}` }))}
          onChange={(e) => { setAgendaId(e.target.value); setPicked([]); }}
          hint="안건을 바꾸면 고른 인용이 비워집니다." />
        <Select id={`${id}-cat`} label="분류" required placeholder="고르세요" value={category} error={show("category")} options={CATEGORY_OPTIONS}
          onChange={(e) => setCategory(e.target.value as DivergenceCategory | "")} />
        <Select id={`${id}-route`} label="경로" required placeholder="고르세요" value={route} error={show("route")} options={ROUTE_OPTIONS}
          onChange={(e) => setRoute(e.target.value as DivergenceRoute | "")} />
      </div>
      <TextArea id={`${id}-summary`} label="요지" required rows={2} maxLength={1000} value={summary} error={show("summary")} onChange={(e) => setSummary(e.target.value)} />

      <fieldset className={styles.sub} aria-describedby={show("citations") ? `${id}-cite-error` : `${id}-cite-hint`}>
        <legend className={styles.legend}>인용 <span aria-hidden="true" className={styles.fieldError}>*</span></legend>
        <p id={`${id}-cite-hint`} className={styles.muted}>지금 문장으로 인용합니다. 답을 고르면 그 사례가 함께 연결되고, 쓴 사람이 관련 참석자에 더해집니다.</p>
        {group(scope ? "공유된 입장 카드" : "목적 이해 카드", cards)}
        {scope ? group("공개된 사례 답", answers) : null}
        {show("citations") ? <p id={`${id}-cite-error`} className={styles.fieldError}>{show("citations")}</p> : null}
      </fieldset>

      <fieldset aria-describedby={show("people") ? `${id}-people-error` : undefined}>
        <legend className={styles.legend}>관련 참석자 <span aria-hidden="true" className={styles.fieldError}>*</span></legend>
        <div className={styles.checkGrid}>
          {view.participants.map((p) => (
            <Checkbox key={p.id} id={`${id}-p-${p.id}`} label={personLabel(p)} checked={people.includes(p.id)}
              onChange={(e) => setPeople((xs) => (e.target.checked ? [...xs, p.id] : xs.filter((x) => x !== p.id)))} />
          ))}
        </div>
        {show("people") ? <p id={`${id}-people-error`} className={styles.fieldError}>{show("people")}</p> : null}
      </fieldset>

      {route === "inform" ? <InformFields view={view} value={inform} onChange={setInform} showErrors={tried} /> : null}
      {action.error ? <Alert tone="error" onDismiss={action.clearError}>{action.error}</Alert> : null}
      <div className={styles.actions}>
        <Button type="submit" variant="primary" loading={action.pending}>추가</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
