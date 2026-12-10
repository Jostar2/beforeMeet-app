"use client";

import { ArrowRight, Check, Copy, Layers, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Alert } from "../kit/Alert";
import { ApprovedMark } from "../kit/ApprovedMark";
import { Button } from "../kit/Button";
import { Card, Section } from "../kit/Card";
import { Collapsible } from "../kit/Collapsible";
import { Counter } from "../kit/Counter";
import { DateTimeField } from "../kit/DateTimeField";
import { Dialog } from "../kit/Dialog";
import { DoneNote } from "../kit/DoneNote";
import { EmptyState } from "../kit/EmptyState";
import { FailureNote } from "../kit/FailureNote";
import { Checkbox, Select, TextArea, TextField } from "../kit/Field";
import { KeyHint } from "../kit/KeyHint";
import { Label, StateLabel } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { NextAction } from "../kit/NextAction";
import { Overflow } from "../kit/Overflow";
import { PageHeader } from "../kit/PageHeader";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { QuoteCard } from "../kit/QuoteCard";
import { RoleCard, RoleCardRow, type RoleCardState } from "../kit/RoleCard";
import { RoleToken } from "../kit/RoleToken";
import { Skeleton } from "../kit/Skeleton";
import { StageLead } from "../kit/StageLead";
import { Tabs } from "../kit/Tabs";
import { Timeline, TimelineItem } from "../kit/Timeline";
import { ROLE_TEXT } from "../labels";
import { roleInitial, roleTone } from "../role";
import styles from "./DesignSystemScreen.module.css";

const COLORS = [
  { name: "Canvas", hex: "#FFFFFF", token: "--bg", role: "순백 캔버스" },
  { name: "Band", hex: "#F5F5F7", token: "--band", role: "교차 밴드 · 보조 면" },
  { name: "Card", hex: "#FFFFFF", token: "--card-elevated", role: "부상 카드 · 시트" },
  { name: "Apple Blue", hex: "#0071E3", token: "--cta", role: "주요 행동 (CTA)" },
  { name: "Brand Coral", hex: "#E75746", token: "--brand-coral", role: "브랜드 · 갈림 표식" },
  { name: "Ink", hex: "#1D1D1F", token: "--ink", role: "제목과 본문" },
] as const;
const TYPE = [
  { size: 64, name: "Hero", sample: "회의 전, 입장 맞춤", weight: 700 },
  { size: 56, name: "Display", sample: "생각은 각자. 결정은 함께.", weight: 700 },
  { size: 32, name: "Page title", sample: "대화 전, 생각을 나란히.", weight: 700 },
  { size: 28, name: "Headline", sample: "좋은 결정을 위한 시작", weight: 700 },
  { size: 21, name: "Section", sample: "안건별로 갈린 지점을 확인합니다", weight: 700 },
  { size: 17, name: "Body", sample: "화면에서 가장 먼저 해야 할 일을 분명하게 안내합니다.", weight: 400 },
  { size: 14, name: "Sub", sample: "보조 설명과 탭·작은 버튼에 쓰는 크기입니다.", weight: 400 },
  { size: 13, name: "Meta", sample: "도움말과 상태는 필요한 순간에, 읽을 수 있는 크기로.", weight: 400 },
  { size: 12, name: "Chip", sample: "제출함 · 공개됨 · 갈림", weight: 600 },
] as const;
/** 역할 카드 예시(합성). 참석자 순서대로 톤 1..6, 7명째부터 되풀이. 내용은 예시 문장이며 실제 회의가 아니다. */
const ROLE_PEOPLE = [
  { id: "ds-pm", roleLabel: "기획", name: "가람", answer: "10초가 지나면 '결제 실패' 화면과 다시 결제 버튼을 보여 준다.", before: "locked" },
  { id: "ds-de", roleLabel: "디자인", name: "나래", answer: "'결제 확인 중' 화면을 띄우고 다시 결제 버튼은 숨긴다.", before: "locked" },
  { id: "ds-be", roleLabel: "백엔드", name: "다온", answer: "실패로 끊지 않고 30초까지 승인 결과를 기다린다.", before: "pending" },
  { id: "ds-cs", roleLabel: "CS 운영", name: "라온", answer: "'실패' 대신 결과를 확인해 알려 준다고 안내한다.", before: "locked", synthetic: true },
  { id: "ds-in", roleLabel: "인프라", name: "마루", answer: "게이트웨이 재시도는 한 번만 두고 주문 키로 중복을 막는다.", before: "mine" },
] as const satisfies readonly { id: string; roleLabel: string; name: string; answer: string; before: RoleCardState; synthetic?: boolean }[];
const TONE_SAMPLES = ["기획", "디자인", "백엔드", "CS 운영", "인프라", "QA", "법무"].map((roleLabel, i) => ({ id: `tone-${i}`, roleLabel }));
const LONG_QUOTE = "결제사 승인 응답은 최대 30초까지 늦게 올 수 있다. 10초에 실패로 끊으면 이미 승인된 결제를 실패로 보여 주게 되고, 사용자가 다시 결제를 누르면 같은 주문이 두 번 승인될 수 있다. 그래서 30초까지는 '결제 확인 중' 상태로 두고, 다시 결제 요청은 같은 주문 키로만 받아 중복 승인을 막아야 한다. 이 제약은 화면과 안내 문구 모두에 들어가야 하며, 지연 안내에는 예상 대기 시간과 재조회 기준을 함께 적어 고객 문의가 중복 접수되지 않게 해야 한다.";

const OPTIONS = [
  { value: "draft", label: "초안 검토" },
  { value: "prepare", label: "각자 준비" },
  { value: "compare", label: "입장 비교" },
  { value: "complete", label: "완료 · 비활성 예시", disabled: true },
];

const STATES = [
  { value: "empty", label: "빈 상태" },
  { value: "loading", label: "불러오는 중" },
  { value: "failed", label: "실패" },
  { value: "operator", label: "실패(운영자 조치)" },
  { value: "done", label: "완료" },
] as const;

/** Local, interactive component examples. No meeting commands or external writes. */
export function DesignSystemScreen() {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [role, setRole] = useState("");
  const [selection, setSelection] = useState("draft");
  const [date, setDate] = useState("");
  const [dialogSelection, setDialogSelection] = useState("draft");
  const [dialogDate, setDialogDate] = useState("");
  const [checked, setChecked] = useState(true);
  const [tab, setTab] = useState("prepare");
  const [dialog, setDialog] = useState<"confirm" | "danger" | null>(null);
  const [feedback, setFeedback] = useState("버튼과 메뉴를 눌러 상태를 확인해 보세요.");
  const [notice, setNotice] = useState(true);
  const [stateExample, setStateExample] = useState<(typeof STATES)[number]["value"]>("empty");
  const [revealed, setRevealed] = useState(false);

  return <div className={styles.catalog}>
    <PageHeader title="디자인 시스템" eyebrow="beforeMeet · Component library" divider={false}
      meta={<p className={styles.intro}>실제 화면을 구성하는 색, 글자, 입력과 피드백을 한곳에서 확인합니다.</p>} />
    <div className={styles.reviewNote}><Layers size={18} aria-hidden="true" /><p>컴포넌트 미리보기입니다. 아래 조작은 이 페이지에만 적용되며 회의나 공유 결과를 만들지 않습니다.</p></div>
    <nav className={styles.contents} aria-label="디자인 시스템 구성">
      <a href="#foundation"><span>01</span>기본 규칙</a><a href="#controls"><span>02</span>입력과 상태</a>
      <a href="#surfaces"><span>03</span>표면과 피드백</a><a href="#layers"><span>04</span>선택과 레이어</a>
      <a href="#roles"><span>05</span>역할 카드</a>
    </nav>

    <Section id="foundation" title="기본 규칙" description="순백(#FFFFFF)과 #F5F5F7 교차 캔버스, Apple Blue(#0071E3) 주 행동, Warm Brand Coral(#E75746) 브랜드·갈림 표식.">
      <div className={styles.swatches}>{COLORS.map(color => <div key={color.token} className={styles.swatch}>
        <div className={styles.swatchColor} style={{ background: `var(${color.token})` }} />
        <div className={styles.swatchText}><strong>{color.name}</strong><span>{color.role}</span><code>{color.hex} · {color.token}</code></div>
      </div>)}</div>
      <Card className={styles.typeSheet}>
        <div className={styles.specimenHead}><h3>시스템 글꼴 · Pretendard</h3><span>Regular 400 · Semibold 600 · Bold 700(제목·핵심 수치)</span></div>
        <div className={styles.typeRows}>{TYPE.map(type => <div className={styles.typeRow} key={type.size}>
          <div className={styles.typeMeta}><strong>{type.size}px</strong><span>{type.name}</span></div>
          <p style={{ "--sample-size": `${type.size}px`, "--sample-weight": type.weight } as CSSProperties} className={type.size >= 21 ? (type.size >= 56 ? styles.typeDisplay : styles.typeHeading) : styles.typeBody}>{type.sample}</p>
        </div>)}</div>
      </Card>
      <div className={styles.geometry}>
        <p><strong>12px</strong><span>입력과 선택 칸</span></p><p><strong>24px</strong><span>순백 부상 카드</span></p><p><strong>980px</strong><span>알약 버튼</span></p>
        <p><strong>44px</strong><span>기본 조작 높이</span></p>
      </div>
    </Section>

    <Section id="controls" title="입력과 상태" description="주요 행동은 선명하게, 보조 행동은 조용하게. 입력과 결과의 상태를 구분합니다.">
      <Card className={styles.specimen}>
        <div className={styles.specimenHead}><h3>버튼</h3><span>기본 · 보조 · 위험 · 비활성 · 처리 중</span></div>
        <div className={styles.inline}>
          <Button variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => setFeedback("주요 버튼을 눌렀습니다. 실제 작업은 실행하지 않습니다.")}>주요 행동</Button>
          <Button onClick={() => setFeedback("보조 버튼을 눌렀습니다.")}>보조 행동</Button>
          <Button variant="ghost" onClick={() => setFeedback("글자형 버튼을 눌렀습니다.")}>글자형 행동</Button>
          <Button variant="danger" onClick={() => setDialog("danger")}>위험 동작 예시</Button>
          <Button disabled>비활성 상태</Button><Button loading loadingLabel="로딩 예시">로딩 예시</Button>
        </div>
        <p className={styles.feedback} role="status">{feedback}</p>
      </Card>
      <div className={styles.twoColumns}>
        <Card className={styles.specimen}>
          <h3>텍스트 입력</h3>
          <TextField id="ds-name" label="기본 입력 예시" value={name} onChange={event => setName(event.target.value)} placeholder="직접 입력해 보세요" hint="라벨, 입력값, 도움말이 한 묶음으로 이어집니다." />
          <TextArea id="ds-note" label="여러 줄 입력 예시" optional rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="줄이 긴 내용도 편하게 작성할 수 있습니다." />
          <Checkbox id="ds-check" label="체크박스 예시" checked={checked} onChange={event => setChecked(event.target.checked)} hint="클릭하거나 Space 키로 선택을 바꿉니다." />
        </Card>
        <Card className={styles.specimen}>
          <h3>검증과 비활성</h3>
          <TextField id="ds-invalid" label="오류 상태 예시" required value="" readOnly error="입력 오류를 보여 주는 예시입니다." />
          <TextField id="ds-disabled" label="비활성 입력 예시" value="지금은 수정할 수 없습니다" disabled />
          <Checkbox id="ds-check-disabled" label="비활성 체크박스 예시" checked disabled />
          <div className={styles.inline}><KeyHint keys={["Tab"]} label="다음 조작으로 이동" /><KeyHint keys={["Esc"]} label="열린 레이어 닫기" /></div>
        </Card>
      </div>
      <div className={styles.statusStrip}>
        <div><h3>항목 상태 예시</h3><div className={styles.inline}><Label>대기</Label><Label tone="accent">검토 필요</Label><Label tone="coral">갈림</Label><Label tone="success" icon={<Check size={12} aria-hidden="true" />}>확인됨</Label><Label tone="attention">주의</Label><Label tone="danger">오류</Label></div></div>
        <div><h3>화면 상태와 수량 예시</h3><div className={styles.inline}><StateLabel tone="accent">준비 중</StateLabel><span className={styles.countExample}>할 일<Counter count={3} label="수량 예시 3개" /></span></div></div>
      </div>
    </Section>

    <Section id="surfaces" title="표면과 피드백" description="정보는 문서처럼 읽히고, 필요한 순간에만 상태와 행동이 강조됩니다.">
      <Tabs idPrefix="ds-stages" label="탭 컴포넌트 예시" value={tab} onChange={setTab} items={[{ value: "prepare", label: "준비", count: 3 }, { value: "compare", label: "비교" }, { value: "decide", label: "결정" }]}>
        <NextAction tone={tab === "decide" ? "done" : "human"} icon={tab === "decide" ? <Check size={20} /> : <ArrowRight size={20} />}
          status={tab === "prepare" ? "다음 행동을 안내하는 영역입니다" : tab === "compare" ? "현재 상태에 맞는 내용을 보여 줍니다" : "마친 단계는 차분하게 표시합니다"}
          detail="탭과 안내 영역의 상호작용 예시입니다." action={tab === "decide" ? undefined : <Button size="sm" onClick={() => setTab(tab === "prepare" ? "compare" : "decide")}>다음 예시 보기</Button>} />
      </Tabs>
      <div className={styles.twoColumns}>
        <div className={styles.stack}>
          <Alert tone="success" title="완료 알림 예시" announce={false}>방금 끝난 작업의 결과를 짧게 알려줍니다.</Alert>
          <Alert tone="warn" title="확인 안내 예시" announce={false}>다음 행동 전에 확인할 내용을 표시합니다.</Alert>
          <Alert tone="error" title="오류와 복구 예시" announce={false}>문제의 원인과 다시 시도할 방법을 함께 안내합니다.</Alert>
          {notice ? <Alert tone="info" title="닫을 수 있는 알림 예시" announce={false} onDismiss={() => setNotice(false)} action={<Button size="sm" onClick={() => setFeedback("복구 행동의 배치 예시입니다. 실제 요청은 보내지 않았습니다.")}>복구 행동 예시</Button>}>긴 안내 문구와 복구 버튼이 함께 있어도 본문을 읽고 알림을 닫을 수 있어야 합니다.</Alert> : <Button variant="ghost" size="sm" onClick={() => setNotice(true)}>알림 예시 다시 보기</Button>}
          <Card id="ds-alert-card" tone="alert" padding="sm" className={styles.stack}>
            <h3>복구 안내 카드 예시</h3>
            <p className={styles.bodyText}>문제를 설명하고 다음 행동을 안내합니다. 굵은 장식선 없이 제목과 내용으로 구분합니다.</p>
          </Card>
        </div>
        <Card className={styles.specimen}>
          <h3>문서 속성 예시</h3>
          <PropertyPanel label="디자인 시스템 속성 예시"><PropertyField name="화면">컴포넌트 미리보기</PropertyField><PropertyField name="서체">시스템 글꼴 · Pretendard</PropertyField><PropertyField name="기본 조작 높이">44px</PropertyField></PropertyPanel>
          <Collapsible title="접기와 펼치기 예시" summary="보조 정보">
            <p className={styles.bodyText}>지금 필요하지 않은 내용은 접고, 필요할 때 같은 자리에서 확인합니다.</p>
            <Meta items={["메타 정보 예시", "출처와 상태"]} />
          </Collapsible>
        </Card>
      </div>
      <div className={styles.stack} id="ds-states">
        <h3 className={styles.smallHeading}>탭 머리 예시</h3>
        <StageLead level={3} eyebrow="지금" title="큰 문장 하나가 먼저 읽힙니다" description="한 줄 설명과 다음 행동 하나만 둡니다."
          action={<Button variant="primary" icon={<ArrowRight size={16} aria-hidden="true" />} onClick={() => setFeedback("탭 머리의 다음 행동 예시입니다.")}>다음 행동 예시</Button>} />
        <div className={styles.statePicker}>
          <h3 className={styles.smallHeading}>상태 4종 예시</h3>
          <div className={styles.inline} role="group" aria-label="상태 예시 고르기">
            {STATES.map((st) => <Button key={st.value} size="sm" variant={stateExample === st.value ? "primary" : "secondary"} aria-pressed={stateExample === st.value} onClick={() => setStateExample(st.value)}>{st.label}</Button>)}
          </div>
        </div>
        <div className={styles.stateStage}>
          {stateExample === "empty" ? <EmptyState title="빈 상태 예시" message="아직 표시할 항목이 없습니다. 다음에 할 수 있는 일을 안내합니다." action={<Button size="sm" onClick={() => setFeedback("빈 상태의 다음 행동 예시입니다.")}>다음 행동 예시</Button>} />
            : stateExample === "loading" ? <Skeleton label="불러오는 중 예시…" shape="list" />
            : stateExample === "failed" ? <FailureNote announce={false} title="실패 예시" cause="원인을 한 문장으로 알리고 다음 행동을 둡니다." onRetry={() => setFeedback("다시 시도 예시입니다. 실제 요청은 보내지 않았습니다.")} />
            : stateExample === "operator" ? <FailureNote announce={false} title="운영자 조치 실패 예시" cause="다시 시도로 풀리지 않는 실패는 다시 시도 없이 원인과 다음 행동만 둡니다." retryable={false} onRetry={() => setFeedback("이 버튼은 보이지 않아야 합니다.")} />
            : <div className={styles.stack}><DoneNote>완료 예시 · 끝난 일은 상자 없이 확인 한 줄로 알립니다.</DoneNote><p><ApprovedMark code="BM-0000" /></p></div>}
        </div>
      </div>
      <div className={styles.twoColumns}>
        <div><h3 className={styles.smallHeading}>진행 기록 예시</h3><Timeline label="진행 기록 컴포넌트 예시"><TimelineItem actor="예시" time="첫 단계">작업을 시작한 상태입니다.</TimelineItem><TimelineItem actor="예시" icon={<Check size={14} />} time="다음 단계">변경을 확인한 상태입니다.</TimelineItem></Timeline></div>
      </div>
    </Section>

    <Section id="layers" title="선택과 레이어" description="선택 목록, 자동 완성, 달력과 메뉴를 마우스와 키보드로 직접 확인해 보세요.">
      <Card className={styles.specimen}>
        <div className={styles.twoColumns}>
          <Select id="ds-select" label="선택 목록 예시" value={selection} onValueChange={setSelection} options={OPTIONS} hint="방향키로 이동하고 Enter로 선택합니다." />
          <TextField id="ds-role" label="자동 완성 예시" value={role} suggestions={["기획", "디자인", "프론트엔드", "백엔드", "프로젝트 관리"]} onValueChange={setRole} placeholder="역할을 입력하거나 골라 보세요" hint="목록에 없는 값도 직접 작성할 수 있습니다." />
          <DateTimeField id="ds-date" label="날짜와 시간 예시" value={date} onValueChange={setDate} optional hint="달력에서 날짜를 고르고 시간을 정합니다." />
          <Select id="ds-select-disabled" label="비활성 선택 예시" value="draft" onValueChange={() => {}} options={OPTIONS} disabled />
        </div>
        <output className={styles.selectionOutput} aria-live="polite">선택 예시 · {OPTIONS.find(option => option.value === selection)?.label}{role ? ` · ${role}` : ""}{date ? ` · ${date.replace("T", " ")}` : ""}</output>
        <div className={styles.layerActions}>
          <div><h3>행 메뉴 예시</h3><p className={styles.bodyText}>연관된 보조 동작을 한곳에 모읍니다.</p></div>
          <Overflow label="컴포넌트 예시 메뉴" size="md" items={[
            { label: "수정 예시", icon: <Pencil size={16} />, onSelect: () => setFeedback("메뉴에서 수정 예시를 선택했습니다.") },
            { label: "복사 예시", icon: <Copy size={16} />, hint: "클립보드에는 쓰지 않습니다", onSelect: () => setFeedback("메뉴에서 복사 예시를 선택했습니다. 실제 복사는 하지 않았습니다.") },
            { label: "비활성 항목", disabled: true, onSelect: () => {} },
            { label: "삭제 확인 예시", icon: <Trash2 size={16} />, tone: "danger", onSelect: () => setDialog("danger") },
          ]}>메뉴 열기</Overflow>
        </div>
        <div className={styles.layerActions}>
          <div><h3>확인 대화상자 예시</h3><p className={styles.bodyText}>확인과 취소, 닫힌 뒤의 포커스 복귀를 확인합니다.</p></div>
          <Button onClick={() => setDialog("confirm")}>대화상자 열기</Button>
        </div>
        <div className={styles.layerActions}>
          <div><h3>도움말 예시</h3><p className={styles.bodyText}>긴 설명도 적당한 너비로 줄을 나누고 화면 안에 표시합니다.</p></div>
          <Button variant="secondary" title="파일을 추가하면 회의의 배경과 목표를 초안으로 정리합니다. 공유하기 전에 내용과 근거를 직접 확인하고 필요한 부분을 수정하세요. 이름이 긴 작업물이나 공백이 없는 식별자(beforeMeet_reference_document_2026_participant_preparation_notes)도 화면 밖으로 넘치지 않도록 줄을 나누어 보여줍니다.">긴 도움말 예시</Button>
        </div>
        <p className={styles.feedback}>{feedback}</p>
      </Card>
    </Section>

    <Section id="roles" title="역할 카드" description="역할 톤 6색은 참석자 순서대로 배정하고 7명째부터 되풀이합니다. 색만으로 구분하지 않고 머리글자·역할·이름을 함께 씁니다.">
      <ul className={styles.toneList} aria-label="역할 톤 예시">{TONE_SAMPLES.map((p) => {
        const tone = roleTone(TONE_SAMPLES, p.id);
        return <li key={p.id} className={styles.toneItem}>
          <RoleToken tone={tone} initial={roleInitial(p.roleLabel, p.roleLabel)} />
          <span><strong>{p.roleLabel}</strong><code>--role-{tone}</code></span>
        </li>;
      })}</ul>
      <div className={styles.inline}>
        <RoleToken tone={1} initial="기" size="sm" label={ROLE_TEXT.tokenLabel("기획", "가람")} />
        <RoleToken tone={1} initial="기" label={ROLE_TEXT.tokenLabel("기획", "가람")} />
        <span className={styles.bodyText}>토큰 24px · 32px</span>
      </div>
      <div className={styles.layerActions}>
        <div><h3>카드 상태</h3><p className={styles.bodyText}>{revealed ? "공개 뒤: 역할별 답이 같은 높이로 나란히 보입니다." : "공개 전: 낸 사람은 비공개로 냈음, 안 낸 사람은 아직. 남의 내용은 화면에 없습니다."}</p></div>
        <Button aria-pressed={revealed} onClick={() => setRevealed((v) => !v)}>{revealed ? "공개 전으로 보기" : "공개 뒤로 보기"}</Button>
      </div>
      <RoleCardRow label="역할 카드 예시" className={revealed ? "enter-rise" : undefined}>
        {ROLE_PEOPLE.map((p) => {
          const state: RoleCardState = p.before === "mine" ? "mine" : revealed ? (p.before === "pending" ? "pending" : "revealed") : p.before;
          return <RoleCard key={p.id} state={state} tone={roleTone(ROLE_PEOPLE, p.id)} initial={roleInitial(p.roleLabel, p.name)} roleLabel={p.roleLabel} name={p.name}
            synthetic={"synthetic" in p ? p.synthetic : false} mark={revealed && p.id === "ds-pm" ? <Label tone="coral">갈림</Label> : undefined}
            footer={p.before === "mine" ? <>{ROLE_TEXT.locked}</> : undefined}>
            {/* 본보기: 내용은 보이는 상태(공개됨·내 것)에만 넘긴다. 잠김·아직 카드에는 넘기지 않는다(ui-rules 10절). */}
            {state === "revealed" || state === "mine" ? <p className={styles.roleAnswer}>{p.answer}</p> : null}
          </RoleCard>;
        })}
      </RoleCardRow>
      <div className={styles.quoteGrid}>
        <QuoteCard tone={3} roleLabel="백엔드" name="다온" source="card">&ldquo;결제사 승인 응답은 최대 30초까지 늦게 올 수 있다.&rdquo;</QuoteCard>
        <QuoteCard tone={2} roleLabel="디자인" name="나래" source="answer">{LONG_QUOTE}</QuoteCard>
      </div>
    </Section>
    <footer className={styles.footer}><span>beforeMeet · Design system</span><Button variant="ghost" size="sm" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={() => { setName(""); setNote(""); setRole(""); setDate(""); setDialogDate(""); setDialogSelection("draft"); setSelection("draft"); setChecked(true); setTab("prepare"); setNotice(true); setStateExample("empty"); setFeedback("입력 예시를 초기화했습니다."); }}>입력 예시 초기화</Button></footer>
    <Dialog open={dialog !== null} title={dialog === "danger" ? "삭제 확인 예시" : "확인 대화상자 예시"} tone={dialog === "danger" ? "danger" : "default"}
      description="컴포넌트 동작을 확인하는 예시입니다. 실제 자료를 바꾸거나 삭제하지 않습니다." confirmLabel="예시 확인" onCancel={() => setDialog(null)} onConfirm={() => { setFeedback("대화상자에서 예시를 확인했습니다."); setDialog(null); }}>
      <p className={styles.bodyText}>Tab으로 버튼을 이동하고, Esc로 닫을 수 있습니다. 닫으면 대화상자를 연 버튼으로 돌아갑니다.</p>
      {dialog === "confirm" ? <div className={styles.stack}>
        <Select id="ds-dialog-select" label="대화상자 선택 예시" value={dialogSelection} onValueChange={setDialogSelection} options={OPTIONS} />
        <DateTimeField id="ds-dialog-date" label="대화상자 날짜 예시" value={dialogDate} onValueChange={setDialogDate} withTime={false} optional hint="날짜만 고르는 예시입니다. Esc는 가장 위에 열린 레이어부터 닫습니다." />
      </div> : null}
    </Dialog>
  </div>;
}
