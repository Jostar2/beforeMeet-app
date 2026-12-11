"use client";
// /settings 화면. 명세: docs/spec/screens.md "/settings", docs/spec/ai.md. 규칙: docs/spec/ui-rules.md 8절(칸 목록, 카드 없음).
// 서버에 설정된 AI 서비스(기본: 로컬 Claude 구독 CLI, 배포 서버: Anthropic/OpenAI API) 연결 상태를 확인한다.
// 관리자가 아니면(BM_ADMIN=1 실행이 아님) 관리자 토큰을 넣고 다시 확인할 수 있다. 토큰은 api.ts가 x-admin-token으로 보낸다.
import { CircleCheck, KeyRound, PlugZap, Save, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import type { AiStage, Effort } from "@/domain/types";
import type { SettingsView, StageSetting } from "@/domain/view-types";
import { PLANS, formatChars, formatKRW, type PlanId } from "@/domain/plan";
import {
  errorMessage, getSettings, getSlack, isApiError, putSettings, putSlack,
  saveGithubSettings, testClaudeAuth, testGithubSettings, testSlack,
  type ClaudeAuthStatus, type GithubStatusView, type SlackStatusView,
} from "../api";
import { AdminTokenForm, ForgetAdminToken } from "../admin/AdminToken";
import { formatLatency } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Section } from "../kit/Card";
import { TooltipText } from "../kit/Tooltip";
import { Collapsible } from "../kit/Collapsible";
import { DoneNote } from "../kit/DoneNote";
import { TextField } from "../kit/Field";
import { SelectControl } from "../kit/SelectControl";
import { Label } from "../kit/Label";
import { PageHeader } from "../kit/PageHeader";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { EFFORT_LABEL, STAGE_LABEL } from "../labels";
import { modelInfo } from "../models";
import { setKnownTestMode } from "../store";
import styles from "./Settings.module.css";

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh"];
const STAGE_HINT: Record<AiStage, string> = {
  extract: "작업물에서 안건별 입장 후보를 뽑습니다.",
  cases: "공유된 입장 카드로 역할마다 답이 갈릴 사례를 만듭니다.",
  compare: "공개된 답과 입장 카드를 비교해 갈린 지점 후보를 냅니다.",
  "decision-draft": "결정권자가 요청하면 결정문 초안을 씁니다.",
  compress: "붙여넣은 자료를 안건 기준으로 2줄로 압축합니다.",
  align: "제출된 답변을 이미 맞음·정보 공유·회의에서 정할 것으로 정렬합니다.",
};

type Draft = Record<AiStage, { model: string; effort: Effort }>;

const toDraft = (stages: StageSetting[]): Draft =>
  Object.fromEntries(stages.map((s) => [s.stage, { model: s.model, effort: s.effort }])) as Draft;

export function SettingsScreen() {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    getSettings(ac.signal).then(
      (s) => { setSettings(s); setKnownTestMode(s.testMode); },
      (e) => { if (!ac.signal.aborted) setLoadError(errorMessage(e)); },
    );
    return () => ac.abort();
  }, []);

  return (
    <>
      <PageHeader title="설정" meta={<p className={styles.lead}>요금제와 AI를 관리합니다. 바꾼 설정은 다음 실행부터 적용됩니다.</p>} />
      {loadError ? <Alert tone="error" title="설정을 불러오지 못했습니다">{loadError}</Alert> : null}
      {!settings && !loadError ? <p className={styles.muted} role="status">설정을 불러오는 중입니다.</p> : null}
      {settings ? <SettingsBody settings={settings} onSaved={setSettings} /> : null}
    </>
  );
}

const ADMIN_VIA_LABEL: Record<NonNullable<SettingsView["adminVia"]>, string> = {
  local: "관리자(이 컴퓨터에서 관리자 모드로 실행)",
  token: "관리자(관리자 토큰)",
};

const PROVIDER_LABEL: Record<NonNullable<ClaudeAuthStatus["provider"]>, string> = {
  anthropic: "Anthropic API",
  openai: "OpenAI API",
};

const PROVIDER_KEY_ENV: Record<NonNullable<ClaudeAuthStatus["provider"]>, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
};

type AiProviderMode = "claude-cli" | "anthropic" | "openai";

function activeProviderOf(settings: SettingsView): AiProviderMode {
  const p = (settings as SettingsView & { aiProvider?: string }).aiProvider;
  if (p === "anthropic" || p === "openai") return p;
  return "claude-cli";
}

function SettingsBody({ settings, onSaved }: { settings: SettingsView; onSaved: (s: SettingsView) => void }) {
  const aiProvider = activeProviderOf(settings);
  const directProvider = aiProvider === "claude-cli" ? null : aiProvider;
  const [askToken, setAskToken] = useState<string | null>(null);
  const reload = async () => {
    try { onSaved(await getSettings()); } catch { /* 화면은 그대로 */ }
  };
  const [authStatus, setAuthStatus] = useState<ClaudeAuthStatus | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  async function runTest() {
    setCheckingAuth(true);
    setAuthError(null);
    try {
      setAuthStatus(await testClaudeAuth());
    } catch (e) {
      setAuthStatus(null);
      setAuthError(errorMessage(e));
      if (isApiError(e) && e.code === "forbidden") setAskToken(e.message);
    } finally {
      setCheckingAuth(false);
    }
  }

  return (
    <div className={styles.body}>
      <div className={styles.overview} aria-label="현재 설정 요약">
        <div>
          <span className={styles.overviewName}>실행 모드</span>
          <strong>{settings.testMode ? "테스트 모드" : directProvider ? PROVIDER_LABEL[directProvider] : "Claude 구독 CLI"}</strong>
          <span className={styles.muted}>
            {settings.testMode ? "고정 응답으로 흐름을 확인합니다" : directProvider ? `${PROVIDER_KEY_ENV[directProvider]} 직접 호출로 처리합니다` : "공식 Claude Code 구독으로 처리합니다"}
          </span>
        </div>
        <div><span className={styles.overviewName}>현재 요금제</span><strong>{PLANS[settings.plan.id].label}</strong><span className={styles.muted}>이번 달 {formatChars(settings.plan.monthChars)} 사용</span></div>
        <div>
          <span className={styles.overviewName}>설정 권한</span>
          <strong>{settings.admin ? "관리자" : "읽기 전용"}</strong>
          <span className={styles.muted}>{directProvider ? `${PROVIDER_LABEL[directProvider]} 활성` : settings.cliPresent ? "Claude CLI 설치됨" : "Claude CLI 확인 필요"}</span>
        </div>
      </div>
      <div className={styles.layout}>
        <nav className={styles.sectionNav} aria-label="설정 항목">
          <a href="#settings-plan">요금제와 사용량</a>
          <a href="#settings-models">AI 모델</a>
          <a href="#settings-connection">연결과 권한</a>
          <a href="#settings-privacy">자료와 공유</a>
          <a href="#settings-slack">Slack 연결</a>
          <a href="#settings-github">GitHub 연결</a>
        </nav>
        <div className={styles.sections}>
          {!settings.admin || askToken ? (
            <AdminTokenForm
              title={settings.admin ? "관리자 토큰을 다시 확인하세요" : "읽기 전용: 바꾸려면 관리자 토큰"}
              reason={askToken ?? "설정은 관리자만 바꿉니다. 관리자 토큰을 입력해 잠금을 해제하세요."}
              onAdmin={(s) => { setAskToken(null); onSaved(s); }}
            />
          ) : null}

          <PlanSection settings={settings} onSaved={onSaved} onForbidden={setAskToken} />
          <StageForm settings={settings} models={settings.selectableModels} onSaved={onSaved} onForbidden={setAskToken} />

          <Section id="settings-connection" className={styles.settingSection} title="연결과 권한">
            <PropertyPanel label={directProvider ? `${PROVIDER_LABEL[directProvider]} 연결 상태` : "Claude 구독 CLI 연결 상태"} className={styles.panel}>
              <PropertyField name="호출 방식">
                <code className={styles.code}>
                  {directProvider === "anthropic" ? "Messages API (@anthropic-ai/sdk)" : directProvider === "openai" ? "Responses API (OpenAI)" : "claude -p --output-format json"}
                </code>
              </PropertyField>
              <PropertyField name={directProvider ? "연결 상태" : "CLI 상태"}>
                {directProvider ? (
                  <span className={styles.inlineStatus}><KeyRound size={16} aria-hidden="true" />{PROVIDER_LABEL[directProvider]} 직접 호출 모드 (<code className={styles.code}>{PROVIDER_KEY_ENV[directProvider]}</code> 사용)</span>
                ) : settings.cliPresent ? (
                  <span className={styles.inlineStatus}><CircleCheck size={16} aria-hidden="true" />설치 확인됨 · 로컬 Claude 구독(claude.ai) 전용</span>
                ) : (
                  <span className={styles.warn}><TriangleAlert size={16} aria-hidden="true" />Claude Code CLI를 찾지 못했습니다. 설치 뒤 <code className={styles.code}>claude auth login</code>으로 로그인하세요.</span>
                )}
              </PropertyField>
              <PropertyField
                name="권한"
                action={settings.adminVia === "token" ? <ForgetAdminToken onForget={() => void reload()} /> : undefined}
              >
                {settings.adminVia ? ADMIN_VIA_LABEL[settings.adminVia] : settings.admin ? "관리자" : "읽기 전용"}
              </PropertyField>
              {settings.testMode ? <PropertyField name="모드"><span><Label tone="attention">테스트 모드</Label> 고정 AI 응답</span></PropertyField> : null}
              {settings.admin ? (
                <PropertyField name="연결 시험">
                  <span className={styles.testRow}>
                    <Button size="sm" icon={<PlugZap size={14} aria-hidden="true" />} onClick={runTest} loading={checkingAuth} loadingLabel="확인 중">
                      {directProvider ? "API 키 설정 확인" : "구독 상태 확인"}
                    </Button>
                    <span className={styles.muted}>
                      {directProvider ? (
                        <>환경변수 <code className={styles.code}>{PROVIDER_KEY_ENV[directProvider]}</code>가 비어 있지 않은지 확인합니다.</>
                      ) : (
                        <>로컬 <code className={styles.code}>claude auth status</code>로 구독 로그인과 플랜을 확인합니다.</>
                      )}
                    </span>
                  </span>
                  <LiveRegion>
                    {authError ? <Alert tone="error" announce={false} title={directProvider ? "API 키 확인을 실행하지 못했습니다" : "구독 상태 확인을 실행하지 못했습니다"}>{authError}</Alert> : null}
                    {authStatus && !authStatus.ok ? (
                      <Alert tone="error" announce={false} title={authStatus.provider ? `${PROVIDER_LABEL[authStatus.provider]} 키가 설정되지 않았습니다` : "Claude 구독 연결을 확인하지 못했습니다"}>
                        {authStatus.error ?? "로그인 상태를 확인해 주세요."}
                        {authStatus.latencyMs !== null ? ` (${formatLatency(authStatus.latencyMs)} 걸림)` : ""}
                      </Alert>
                    ) : null}
                    {authStatus?.ok && authStatus.provider ? (
                      <DoneNote>
                        {PROVIDER_LABEL[authStatus.provider]} 키 설정됨 · {authStatus.authMethod} 환경변수가 있습니다(실제 키 유효성은 AI 실행에서 확인됩니다).
                      </DoneNote>
                    ) : null}
                    {authStatus?.ok && !authStatus.provider ? (
                      <DoneNote>
                        Claude 구독 연결됨 · 인증 {authStatus.authMethod ?? "claude.ai"}
                        {authStatus.subscriptionType ? ` · 구독 ${authStatus.subscriptionType}` : ""}
                        {authStatus.planTier ? ` (${authStatus.planTier})` : ""}
                        {authStatus.email ? ` · ${authStatus.email}` : ""}
                        {authStatus.latencyMs !== null ? ` · 지연 ${formatLatency(authStatus.latencyMs)}` : ""}
                      </DoneNote>
                    ) : null}
                  </LiveRegion>
                </PropertyField>
              ) : null}
            </PropertyPanel>
          </Section>

          <Section id="settings-privacy" className={styles.settingSection} title="자료와 공유">
            <div className={styles.privacyRows}>
              <div><ShieldCheck size={20} aria-hidden="true" /><div><h3>원문과 입장 후보는 본인만</h3><p className={styles.muted}>팀에 공유되는 것은 직접 제출한 입장입니다. AI가 만든 제안은 본인이 확인한 뒤 제출합니다.</p></div></div>
              <div>
                <KeyRound size={20} aria-hidden="true" />
                <div>
                  <h3>AI 처리 경로</h3>
                  <p className={styles.muted}>
                    {directProvider
                      ? `서버에 설정된 AI 서비스로 처리합니다. 현재 ${PROVIDER_LABEL[directProvider]} 직접 호출 모드(${PROVIDER_KEY_ENV[directProvider]})를 사용하며, 비밀값이나 공유할 수 없는 자료는 입력하지 마세요.`
                      : "서버에 설정된 AI 서비스로 처리합니다. 기본 모드는 로컬 Claude 구독 CLI로 연결하며, 서버 환경에 따라 Anthropic API 또는 OpenAI API 직접 호출 모드로 전환해 운영할 수 있습니다. 비밀값이나 공유할 수 없는 자료는 입력하지 마세요."}
                  </p>
                </div>
              </div>
            </div>
          </Section>
          <Collapsible id="settings-slack" title="Slack 연결" summary="알림 채널과 연결 정보" level={2} className={styles.advanced}>
            <SlackSection admin={settings.admin} onForbidden={setAskToken} />
          </Collapsible>
          <Collapsible
            id="settings-github"
            title="GitHub 연결"
            summary={
              settings.admin && settings.github?.defaultRepo
                ? `${settings.github.defaultRepo}${settings.github.configured ? " · 토큰 연결됨" : ""}`
                : settings.github?.configured
                  ? "토큰 연결됨"
                  : "후속 작업 PR 자동 생성·비공개 저장소 연동"
            }
            level={2}
            className={styles.advanced}
          >
            <GithubSection
              admin={settings.admin}
              github={settings.github ?? { configured: false, via: null, defaultRepo: null }}
              onGithubChange={(github) => onSaved({ ...settings, github })}
              onForbidden={setAskToken}
            />
          </Collapsible>
        </div>
      </div>
    </div>
  );
}

const PLAN_OPTIONS: PlanId[] = ["free", "team"];

/** 요금제 고르기(v0: 결제 없음)와 이번 달 처리량. 값은 src/domain/plan.ts. */
function PlanSection({ settings, onSaved, onForbidden }: { settings: SettingsView; onSaved: (s: SettingsView) => void; onForbidden: (message: string) => void }) {
  const id = useId();
  const plan = settings.plan;
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function choose(next: PlanId) {
    if (next === plan.id) return;
    setSaving(true);
    setMessage(null);
    try {
      const saved = await putSettings({ plan: next });
      onSaved(saved);
      setMessage({ tone: "success", text: `${PLANS[next].label} 요금제로 바꿨습니다.` });
    } catch (e) {
      setMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section id="settings-plan" className={styles.settingSection} title="요금제와 사용량">
      <fieldset className={styles.planGroup} disabled={!settings.admin || saving}>
        <legend className="sr-only">요금제</legend>
        {PLAN_OPTIONS.map((p) => {
          const v = PLANS[p];
          return (
            <label key={p} className={[styles.planOption, plan.id === p ? styles.selectedPlan : ""].join(" ")} htmlFor={`${id}-${p}`}>
              <input type="radio" id={`${id}-${p}`} name={`${id}-plan`} value={p} checked={plan.id === p} onChange={() => void choose(p)} />
              <span className={styles.planContent}>
                <span className={styles.planTitle}><strong>{v.label}</strong>{plan.id === p ? <span className={styles.selectedText}>사용 중</span> : null}</span>
                <span className={styles.planPrice}>{v.priceKRW ? formatKRW(v.priceKRW) : "0원"}<span>/ 월</span></span>
                <span className={styles.planAllowance}>참석자 {v.includedParticipants}명 · 월 {formatChars(v.monthlyChars)}</span>
                <span className={styles.muted}>회의당 {formatChars(v.perMeetingChars)} · 파일당 {v.fileMaxBytes / 1024 / 1024}MB</span>
                <span className={styles.muted}>{v.formats.includes("docx") ? "텍스트·DOCX·PDF·AI 대화 JSON" : "텍스트 파일"}</span>
                <span className={styles.planExtra}>{v.extraParticipantKRW !== null ? `추가 1명 ${formatKRW(v.extraParticipantKRW)} · 초과 1만 자당 ${formatKRW(v.overagePer10kCharsKRW ?? 0)}` : "포함된 인원과 처리량 안에서 사용"}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <div className={styles.usage}>
        <div className={styles.usageHead}><span>{plan.month} 처리량</span><strong>{formatChars(plan.monthChars)} <span className={styles.muted}>/ {formatChars(plan.monthlyChars)}</span></strong></div>
        <progress aria-label="이번 달 포함 처리량 사용" value={Math.min(plan.monthChars, plan.monthlyChars)} max={plan.monthlyChars} />
        <p className={styles.muted}>포함 처리량(AI에 보낸 입력 글자 수) {formatChars(plan.monthRemaining)} 남음{plan.overagePer10kCharsKRW !== null ? ` · 초과 요금 ${formatKRW(plan.monthOverageKRW)} (표시만, 청구 없음)` : ""}</p>
      </div>
      <LiveRegion>
        {message?.tone === "success" ? <DoneNote>{message.text}</DoneNote> : null}
        {message?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </Section>
  );
}

function StageForm({ settings, models, onSaved, onForbidden }: { settings: SettingsView; models: string[]; onSaved: (s: SettingsView) => void; onForbidden: (message: string) => void }) {
  const saved = useMemo(() => toDraft(settings.stages), [settings.stages]);
  const [draft, setDraft] = useState<Draft>(saved);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const readOnly = !settings.admin;

  const changed = settings.stages.filter((s) => draft[s.stage].model.trim() !== s.model || draft[s.stage].effort !== s.effort);
  // 모든 단계가 같은 호출 계열이면 호출 방식 설명은 표 아래에 한 번만 쓴다(단계마다 같은 문장을 되풀이하지 않는다).
  const families = new Set(settings.stages.map((s) => modelInfo(draft[s.stage].model)?.family ?? null));
  const shared = families.size === 1 && !families.has(null) ? modelInfo(draft[settings.stages[0].stage].model) : null;

  function setStage(stage: AiStage, patch: Partial<Draft[AiStage]>) {
    setDraft((d) => ({ ...d, [stage]: { ...d[stage], ...patch } }));
    setMessage(null);
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const next = await putSettings({ stages: changed.map((s) => ({ stage: s.stage, model: draft[s.stage].model.trim(), effort: draft[s.stage].effort })) });
      onSaved(next);
      setDraft(toDraft(next.stages));
      setMessage({ tone: "success", text: `${changed.length}개 단계를 저장했습니다. 다음 AI 실행부터 적용됩니다.` });
    } catch (e) {
      setMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section
      id="settings-models"
      className={styles.settingSection}
      title="단계별 모델"
      description="제품 AI는 Claude Sonnet 5.5 이상을 사용합니다."
    >
      <div className={styles.stages} role="group" aria-label="단계별 모델과 추론 강도">
        <div className={styles.stageHeader} aria-hidden="true">
          <span>단계</span>
          <span>모델</span>
          <span>추론 강도</span>
        </div>
        {settings.stages.map((s) => (
          <StageRow
            key={s.stage}
            stage={s.stage}
            value={draft[s.stage]}
            savedModel={s.model}
            models={models}
            readOnly={readOnly}
            sharedInfo={!!shared}
            onChange={(patch) => setStage(s.stage, patch)}
          />
        ))}
      </div>
      {shared ? <Collapsible title="AI 연결 상세" summary="호출 방식과 추론 강도 안내"><CallInfo info={shared} lead="모든 단계: " /></Collapsible> : null}
      {!readOnly ? (
        <div className={styles.saveRow}>
          <Button variant="primary" icon={<Save size={14} aria-hidden="true" />} onClick={save} loading={saving} loadingLabel="저장 중" disabled={changed.length === 0}>
            저장
          </Button>
          <span className={styles.muted}>{changed.length === 0 ? "바꾼 것이 없습니다." : `바꾼 단계 ${changed.length}개`}</span>
        </div>
      ) : null}
      <LiveRegion>
        {message?.tone === "success" ? <DoneNote>{message.text}</DoneNote> : null}
        {message?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </Section>
  );
}

/** 단계 한 줄: 단계 이름·설명 | 모델 | 추론 강도, 아래 회색 한 줄(호출 계열·구조화 방식). 칸 이름은 머리 줄에 한 번만 보이고 입력칸은 "단계 + 칸 이름"으로 읽힌다. */
function StageRow({ stage, value, savedModel, models, readOnly, sharedInfo, onChange }: {
  stage: AiStage;
  value: { model: string; effort: Effort };
  savedModel: string;
  models: string[];
  readOnly: boolean;
  /** 호출 방식이 모든 단계에서 같아 표 아래에 한 번만 쓰는지(그러면 이 줄에는 쓰지 않는다) */
  sharedInfo: boolean;
  onChange: (patch: Partial<{ model: string; effort: Effort }>) => void;
}) {
  const id = useId();
  const info = modelInfo(value.model);
  const options = useMemo(() => {
    const names = [...new Set([savedModel, value.model, ...models].filter((m) => m.trim()))];
    return names.map((m) => ({ value: m, label: modelInfo(m) ? m : `${m} (호출 방식 모름)` }));
  }, [models, savedModel, value.model]);
  const name = STAGE_LABEL[stage];

  return (
    <div className={styles.stage} role="group" aria-labelledby={`${id}-name`}>
      <div className={styles.stageHead}>
        <h3 id={`${id}-name`}><TooltipText title={STAGE_HINT[stage]}>{name}</TooltipText></h3>
      </div>
      <label className={styles.control} htmlFor={`${id}-model`}>
        <span id={`${id}-model-label`} className={styles.controlName}>모델<span className="sr-only"> ({name})</span></span>
        {models.length > 0 ? (
          <SelectControl id={`${id}-model`} aria-labelledby={`${id}-model-label`} value={value.model} disabled={readOnly} options={options} onValueChange={(model) => onChange({ model })} />
        ) : (
          <input id={`${id}-model`} value={value.model} readOnly={readOnly} spellCheck={false} autoComplete="off" onChange={(e) => onChange({ model: e.target.value })} />
        )}
      </label>
      <label className={styles.control} htmlFor={`${id}-effort`}>
        <span id={`${id}-effort-label`} className={styles.controlName}>추론 강도<span className="sr-only"> ({name})</span></span>
        <SelectControl id={`${id}-effort`} aria-labelledby={`${id}-effort-label`} value={value.effort} disabled={readOnly}
          options={EFFORTS.map((effort) => ({ value: effort, label: EFFORT_LABEL[effort] }))} onValueChange={(effort) => onChange({ effort: effort as Effort })} />
      </label>
      {info && sharedInfo ? null : (
        <div className={styles.stageInfo}>
          {info ? <CallInfo info={info} /> : (
            <p className={styles.warn}>
              <TriangleAlert size={14} aria-hidden="true" />
              {value.model.trim() ? "호출 방식을 모르는 모델입니다. gpt-*, codex, claude-*, anthropic/*, gemini-* 중에서 고르세요." : "모델 이름을 적으세요."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SlackSection({ admin, onForbidden }: { admin: boolean; onForbidden: (message: string) => void }) {
  const [status, setStatus] = useState<SlackStatusView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ webhookUrl: "", botToken: "", signingSecret: "" });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [testMessage, setTestMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!admin) return;
    const ac = new AbortController();
    getSlack(ac.signal).then(
      (s) => setStatus(s),
      (e) => { if (!ac.signal.aborted) setLoadError(errorMessage(e)); },
    );
    return () => ac.abort();
  }, [admin]);

  async function save() {
    setSaving(true);
    setSaveMessage(null);
    try {
      const patch: { webhookUrl?: string | null; botToken?: string | null; signingSecret?: string | null } = {};
      if (draft.webhookUrl.trim()) patch.webhookUrl = draft.webhookUrl.trim();
      if (draft.botToken.trim()) patch.botToken = draft.botToken.trim();
      if (draft.signingSecret.trim()) patch.signingSecret = draft.signingSecret.trim();
      const next = await putSlack(patch);
      setStatus(next);
      setDraft({ webhookUrl: "", botToken: "", signingSecret: "" });
      setSaveMessage({ tone: "success", text: "저장했습니다. 다음 발송부터 적용됩니다." });
    } catch (e) {
      setSaveMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setTestMessage(null);
    try {
      const { slack, result } = await testSlack();
      setStatus(slack);
      if (result.sent) {
        setTestMessage({ tone: "success", text: "테스트 메시지를 보냈습니다." });
      } else {
        setTestMessage({ tone: "error", text: result.error ?? "발송 실패. 오류 문장이 없습니다." });
      }
    } catch (e) {
      setTestMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setTesting(false);
    }
  }

  const anyDraft = draft.webhookUrl.trim() || draft.botToken.trim() || draft.signingSecret.trim();

  return (
    <Section title="Slack" level={3} description="알림을 받을 Slack 연결 정보를 관리합니다. 연결 시험은 Slack에 테스트 메시지를 보냅니다.">
      {loadError ? <Alert tone="error" title="Slack 설정을 불러오지 못했습니다">{loadError}</Alert> : null}
      {status ? (
        <PropertyPanel label="현재 상태" className={styles.panel}>
          <PropertyField name="Webhook">
            {status.webhookHost ? <code className={styles.code}>{status.webhookHost}</code> : <span className={styles.muted}>없음</span>}
          </PropertyField>
          <PropertyField name="Bot Token">{status.hasBotToken ? "있음" : <span className={styles.muted}>없음</span>}</PropertyField>
          <PropertyField name="Signing Secret">{status.hasSigningSecret ? "있음" : <span className={styles.muted}>없음</span>}</PropertyField>
        </PropertyPanel>
      ) : null}
      {admin ? (
        <div className={styles.slackFields}>
          <TextField
            type="password"
            label="Incoming Webhook URL"
            hint="https://hooks.slack.com/ 로 시작해야 합니다."
            value={draft.webhookUrl}
            onChange={(e) => { setDraft((d) => ({ ...d, webhookUrl: e.target.value })); setSaveMessage(null); }}
            placeholder="https://hooks.slack.com/services/…"
            autoComplete="off"
            spellCheck={false}
          />
          <TextField
            type="password"
            label="Bot Token"
            hint="xoxb- 로 시작하는 Bot User OAuth Token"
            value={draft.botToken}
            onChange={(e) => { setDraft((d) => ({ ...d, botToken: e.target.value })); setSaveMessage(null); }}
            placeholder="xoxb-…"
            autoComplete="off"
            spellCheck={false}
          />
          <TextField
            type="password"
            label="Signing Secret"
            hint="Slack 앱 설정 Basic Information의 32자리 16진수"
            value={draft.signingSecret}
            onChange={(e) => { setDraft((d) => ({ ...d, signingSecret: e.target.value })); setSaveMessage(null); }}
            placeholder="32자리 16진수"
            autoComplete="off"
            spellCheck={false}
          />
          <div className={styles.saveRow}>
            <Button
              variant="secondary"
              icon={<Save size={14} aria-hidden="true" />}
              onClick={save}
              loading={saving}
              loadingLabel="저장 중"
              disabled={!anyDraft}
            >
              저장
            </Button>
            <Button
              icon={<PlugZap size={14} aria-hidden="true" />}
              onClick={runTest}
              loading={testing}
              loadingLabel="시험 중"
              disabled={!status?.configured}
            >
              연결 시험
            </Button>
            <span className={styles.muted}>{!status?.configured ? "Webhook URL이나 Bot Token을 넣어야 시험할 수 있습니다." : ""}</span>
          </div>
          <LiveRegion>
            {saveMessage?.tone === "success" ? <DoneNote>{saveMessage.text}</DoneNote> : null}
            {saveMessage?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setSaveMessage(null)}>{saveMessage.text}</Alert> : null}
            {testMessage?.tone === "success" ? <DoneNote>{testMessage.text}</DoneNote> : null}
            {testMessage?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setTestMessage(null)}>{testMessage.text}</Alert> : null}
          </LiveRegion>
        </div>
      ) : null}
    </Section>
  );
}

function GithubSection({ admin, github, onGithubChange, onForbidden }: {
  admin: boolean;
  github: GithubStatusView;
  onGithubChange: (next: GithubStatusView) => void;
  onForbidden: (message: string) => void;
}) {
  const savedRepo = github.defaultRepo ?? "";
  const [tokenInput, setTokenInput] = useState("");
  const [repoInput, setRepoInput] = useState(savedRepo);
  const [seenRepo, setSeenRepo] = useState(savedRepo);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [testMessage, setTestMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  if (seenRepo !== savedRepo) {
    setSeenRepo(savedRepo);
    setRepoInput(savedRepo);
  }

  const tokenChanged = tokenInput.trim().length > 0;
  const repoChanged = repoInput.trim() !== savedRepo;
  const canSave = tokenChanged || repoChanged;
  const canTest = tokenChanged || github.configured;
  const canClearToken = github.configured && github.via !== "env";
  const busyAny = saving || testing || clearing;

  async function save() {
    if (!canSave || busyAny) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const patch: { token?: string | null; defaultRepo?: string | null } = {};
      if (tokenChanged) patch.token = tokenInput.trim();
      if (repoChanged) patch.defaultRepo = repoInput.trim() || null;
      const next = await saveGithubSettings(patch);
      onGithubChange(next);
      setTokenInput("");
      setRepoInput(next.defaultRepo ?? "");
      setSeenRepo(next.defaultRepo ?? "");
      setSaveMessage({ tone: "success", text: "GitHub 설정을 저장했습니다." });
    } catch (e) {
      setSaveMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    if (!canTest || busyAny) return;
    setTesting(true);
    setTestMessage(null);
    try {
      const { login } = await testGithubSettings(tokenChanged ? tokenInput.trim() : undefined);
      setTestMessage({
        tone: "success",
        text: login ? `@${login} 연결 확인됨` : "GitHub 연결 확인됨",
      });
    } catch (e) {
      setTestMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setTesting(false);
    }
  }

  async function clearToken() {
    if (!canClearToken || busyAny) return;
    setClearing(true);
    setSaveMessage(null);
    setTestMessage(null);
    try {
      const next = await saveGithubSettings({ token: null });
      onGithubChange(next);
      setTokenInput("");
      setSaveMessage({
        tone: "success",
        text: next.via === "env"
          ? "관리자 저장 토큰을 지웠습니다(서버 환경변수 토큰이 계속 사용됩니다)."
          : "저장된 GitHub 토큰을 지웠습니다.",
      });
    } catch (e) {
      setSaveMessage({ tone: "error", text: errorMessage(e) });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      setClearing(false);
    }
  }

  const statusText = !github.configured
    ? <span className={styles.muted}>미설정</span>
    : !admin
      ? <span className={styles.inlineStatus}><CircleCheck size={16} aria-hidden="true" />설정됨</span>
      : github.via === "env"
        ? <span className={styles.inlineStatus}><CircleCheck size={16} aria-hidden="true" />설정됨 (서버 환경변수)</span>
        : <span className={styles.inlineStatus}><CircleCheck size={16} aria-hidden="true" />설정됨 (관리자 저장)</span>;

  return (
    <Section title="GitHub" level={3} description="비공개 저장소 폴더 읽기 및 결정 노트 후속 작업 Pull Request 자동 생성을 위한 GitHub 토큰과 기본 저장소를 관리합니다. 토큰이 없어도 공개 저장소 읽기와 웹 PR 작성 링크는 동작합니다.">
      <PropertyPanel label="GitHub 현재 상태" className={styles.panel}>
        <PropertyField name="토큰 상태">{statusText}</PropertyField>
        {admin ? (
          <PropertyField name="기본 저장소">
            {github.defaultRepo ? <code className={styles.code}>{github.defaultRepo}</code> : <span className={styles.muted}>없음</span>}
          </PropertyField>
        ) : null}
      </PropertyPanel>
      {admin ? (
        <div className={styles.githubFields}>
          <TextField
            type="password"
            label="Personal Access Token (ghp_… / github_pat_…)"
            hint="repo(Contents·Pull requests 쓰기) 권한이 있는 토큰을 넣습니다. 비워 두고 저장하면 기존 토큰을 유지합니다."
            value={tokenInput}
            onChange={(e) => { setTokenInput(e.target.value); setSaveMessage(null); setTestMessage(null); }}
            placeholder="ghp_… 또는 github_pat_…"
            autoComplete="off"
            spellCheck={false}
          />
          <TextField
            label="기본 저장소 (owner/repo)"
            optional
            hint="새 회의에서 GitHub 자료를 불러올 때 기본값으로 채워집니다. 비우고 저장하면 해제됩니다."
            value={repoInput}
            onChange={(e) => { setRepoInput(e.target.value); setSaveMessage(null); setTestMessage(null); }}
            placeholder="예: owner/repo"
            autoComplete="off"
            spellCheck={false}
          />
          <div className={styles.saveRow}>
            <Button
              variant="secondary"
              icon={<Save size={14} aria-hidden="true" />}
              onClick={() => void save()}
              loading={saving}
              loadingLabel="저장 중"
              disabled={!canSave || busyAny}
            >
              저장
            </Button>
            <Button
              icon={<PlugZap size={14} aria-hidden="true" />}
              onClick={() => void runTest()}
              loading={testing}
              loadingLabel="시험 중"
              disabled={!canTest || busyAny}
            >
              연결 시험
            </Button>
            <Button
              variant="danger"
              icon={<Trash2 size={14} aria-hidden="true" />}
              onClick={() => void clearToken()}
              loading={clearing}
              loadingLabel="지우는 중"
              disabled={!canClearToken || busyAny}
            >
              토큰 지우기
            </Button>
            {github.via === "env" ? (
              <span className={styles.muted}>서버 환경변수로 설정된 토큰은 서버 환경에서 변경·해제합니다.</span>
            ) : !canTest ? (
              <span className={styles.muted}>토큰을 입력하거나 먼저 저장하면 연결을 시험할 수 있습니다.</span>
            ) : null}
          </div>
          <LiveRegion>
            {saveMessage?.tone === "success" ? <DoneNote>{saveMessage.text}</DoneNote> : null}
            {saveMessage?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setSaveMessage(null)}>{saveMessage.text}</Alert> : null}
            {testMessage?.tone === "success" ? <DoneNote>{testMessage.text}</DoneNote> : null}
            {testMessage?.tone === "error" ? <Alert tone="error" announce={false} onDismiss={() => setTestMessage(null)}>{testMessage.text}</Alert> : null}
          </LiveRegion>
        </div>
      ) : null}
    </Section>
  );
}

/** 호출 계열·구조화 방식·엔드포인트·추론 강도 파라미터 한 줄과(있으면) 경고. */
function CallInfo({ info, lead }: { info: NonNullable<ReturnType<typeof modelInfo>>; lead?: string }) {
  return (
    <div className={styles.callInfo}>
      <p className={styles.muted}>
        {lead}{info.label} · 구조화 방식 <code className={styles.code}>{info.structured}</code> · 호출 <code className={styles.code}>{info.endpoint}</code> · 추론 강도 <code className={styles.code}>{info.effortParam}</code>
      </p>
      {info.warning ? <p className={styles.warn}><TriangleAlert size={14} aria-hidden="true" />{info.warning}</p> : null}
    </div>
  );
}
