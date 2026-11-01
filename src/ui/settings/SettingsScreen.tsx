"use client";
// /settings 화면. 담당: B3. 명세: docs/spec/screens.md "/settings", docs/spec/ai.md
// 키 값은 서버가 내려주지 않는다(keyPresent만). 저장 가능 여부는 서버가 정하고, 거부 문장은 그대로 보인다.
// 관리자가 아니면(BM_ADMIN=1 실행이 아님) 관리자 토큰을 넣고 다시 확인할 수 있다. 토큰은 api.ts가 x-admin-token으로 보낸다.
import { PlugZap, Save, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { AiStage, Effort } from "@/domain/types";
import type { SettingsView, StageSetting } from "@/domain/view-types";
import { errorMessage, getSettings, isApiError, putSettings, testGateway, type GatewayTestResult } from "../api";
import { AdminTokenForm, ForgetAdminToken } from "../admin/AdminToken";
import { formatLatency, formatUsd } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Badge } from "../kit/Badge";
import { Button } from "../kit/Button";
import { Card, Section } from "../kit/Card";
import { Select, TextField } from "../kit/Field";
import { PageHeader, Property, PropertyList } from "../kit/PageHeader";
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
      <PageHeader title="설정" eyebrow="이 컴퓨터" />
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

function SettingsBody({ settings, onSaved }: { settings: SettingsView; onSaved: (s: SettingsView) => void }) {
  const [askToken, setAskToken] = useState<string | null>(null);
  const reload = async () => {
    try { onSaved(await getSettings()); } catch { /* 화면은 그대로 */ }
  };
  const [ping, setPing] = useState<GatewayTestResult | null>(null);
  const [pinging, setPinging] = useState(false);
  const [pingError, setPingError] = useState<string | null>(null);

  async function runTest() {
    setPinging(true);
    setPingError(null);
    try {
      setPing(await testGateway());
    } catch (e) {
      setPing(null);
      setPingError(errorMessage(e));
      if (isApiError(e) && e.code === "forbidden") setAskToken(e.message);
    } finally {
      setPinging(false);
    }
  }

  return (
    <>
      {!settings.admin || askToken ? (
        <AdminTokenForm
          title={settings.admin ? "관리자 토큰을 다시 확인하세요" : "읽기 전용: 바꾸려면 관리자 토큰"}
          reason={askToken ?? "설정은 관리자만 바꿉니다. 이 서버는 관리자 모드(npm run start)로 떠 있지 않습니다."}
          onAdmin={(s) => { setAskToken(null); onSaved(s); }}
        />
      ) : null}

      <Section title="게이트웨이" description="모든 AI 호출은 이 주소로만 갑니다.">
        <Card>
          <PropertyList label="게이트웨이 상태">
            <Property label="주소"><code className={styles.code}>{settings.gatewayBaseUrl}</code></Property>
            <Property label="키">
              {settings.keyPresent ? <Badge tone="success">있음</Badge> : <Badge tone="danger">없음</Badge>}
            </Property>
            <Property label="권한">
              {settings.adminVia ? ADMIN_VIA_LABEL[settings.adminVia] : settings.admin ? "관리자" : "읽기 전용"}
              {settings.adminVia === "token" ? <> <ForgetAdminToken onForget={() => void reload()} /></> : null}
            </Property>
            {settings.testMode ? <Property label="모드"><Badge tone="warn">테스트 모드: 고정 AI 응답</Badge></Property> : null}
          </PropertyList>
          {!settings.keyPresent ? (
            <p className={styles.note}>키가 없으면 AI 단계가 실패합니다. 서버를 띄우는 셸에 LAB_API_KEY를 넣거나 macOS 키체인 aitestbed-team-key에 저장하세요.</p>
          ) : null}
          {settings.admin ? (
            <div className={styles.testRow}>
              <Button icon={<PlugZap size={14} aria-hidden="true" />} onClick={runTest} loading={pinging} loadingLabel="시험 중">연결 시험</Button>
              <span className={styles.muted}>모델 목록을 받아 와 아래 선택지에 넣습니다.</span>
            </div>
          ) : null}
          <LiveRegion>
            {pingError ? <Alert tone="error" announce={false} title="연결 시험을 보내지 못했습니다">{pingError}</Alert> : null}
            {ping && !ping.ok ? (
              <Alert tone="error" announce={false} title="게이트웨이에 연결하지 못했습니다">
                {ping.error ?? "오류 문장이 없습니다."}
                {ping.latencyMs !== null ? ` (${formatLatency(ping.latencyMs)} 걸림)` : ""}
              </Alert>
            ) : null}
            {ping?.ok ? (
              <Alert tone="success" announce={false} title="연결됨">
                지연 {ping.latencyMs !== null ? formatLatency(ping.latencyMs) : "모름"}
                {" · "}누적 사용액 {ping.spendUsd !== null ? formatUsd(ping.spendUsd) : "헤더 없음"}
                {" · "}모델 {ping.models.length}개
              </Alert>
            ) : null}
          </LiveRegion>
        </Card>
      </Section>

      <StageForm settings={settings} models={ping?.ok ? ping.models : []} onSaved={onSaved} onForbidden={setAskToken} />
    </>
  );
}

function StageForm({ settings, models, onSaved, onForbidden }: { settings: SettingsView; models: string[]; onSaved: (s: SettingsView) => void; onForbidden: (message: string) => void }) {
  const saved = useMemo(() => toDraft(settings.stages), [settings.stages]);
  const [draft, setDraft] = useState<Draft>(saved);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const readOnly = !settings.admin;

  const changed = settings.stages.filter((s) => draft[s.stage].model.trim() !== s.model || draft[s.stage].effort !== s.effort);

  function setStage(stage: AiStage, patch: Partial<Draft[AiStage]>) {
    setDraft((d) => ({ ...d, [stage]: { ...d[stage], ...patch } }));
    setMessage(null);
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const next = await putSettings(changed.map((s) => ({ stage: s.stage, model: draft[s.stage].model.trim(), effort: draft[s.stage].effort })));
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
      title="단계별 모델"
      description={models.length > 0 ? "연결 시험으로 받은 모델 목록에서 고릅니다." : "연결 시험을 하면 게이트웨이의 모델 목록에서 고를 수 있습니다. 그 전에는 이름을 직접 적습니다."}
    >
      <Card padding="none">
        <ul className={styles.stages}>
          {settings.stages.map((s) => (
            <StageRow
              key={s.stage}
              stage={s.stage}
              value={draft[s.stage]}
              savedModel={s.model}
              models={models}
              readOnly={readOnly}
              onChange={(patch) => setStage(s.stage, patch)}
            />
          ))}
        </ul>
      </Card>
      {!readOnly ? (
        <div className={styles.saveRow}>
          <Button variant="primary" icon={<Save size={14} aria-hidden="true" />} onClick={save} loading={saving} loadingLabel="저장 중" disabled={changed.length === 0}>
            저장
          </Button>
          <span className={styles.muted}>{changed.length === 0 ? "바꾼 것이 없습니다." : `바꾼 단계 ${changed.length}개`}</span>
        </div>
      ) : null}
      <LiveRegion>
        {message ? <Alert tone={message.tone} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </Section>
  );
}

function StageRow({ stage, value, savedModel, models, readOnly, onChange }: {
  stage: AiStage;
  value: { model: string; effort: Effort };
  savedModel: string;
  models: string[];
  readOnly: boolean;
  onChange: (patch: Partial<{ model: string; effort: Effort }>) => void;
}) {
  const info = modelInfo(value.model);
  const options = useMemo(() => {
    const names = [...new Set([savedModel, value.model, ...models].filter((m) => m.trim()))];
    return names.map((m) => ({ value: m, label: modelInfo(m) ? m : `${m} (호출 방식 모름)` }));
  }, [models, savedModel, value.model]);
  const headingId = `stage-${stage}-title`;

  return (
    <li className={styles.stage}>
      <div className={styles.stageHead}>
        <h3 id={headingId}>{STAGE_LABEL[stage]}</h3>
        <p className={styles.muted}>{STAGE_HINT[stage]}</p>
      </div>
      <div className={styles.stageFields}>
        {models.length > 0 ? (
          <Select label="모델" value={value.model} options={options} disabled={readOnly} onChange={(e) => onChange({ model: e.target.value })} />
        ) : (
          <TextField
            label="모델"
            value={value.model}
            readOnly={readOnly}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onChange({ model: e.target.value })}
          />
        )}
        <Select
          label="추론 강도"
          value={value.effort}
          disabled={readOnly}
          options={EFFORTS.map((e) => ({ value: e, label: EFFORT_LABEL[e] }))}
          onChange={(e) => onChange({ effort: e.target.value as Effort })}
        />
      </div>
      <div className={styles.stageInfo}>
        {info ? (
          <>
            <p>
              <Badge>{info.label}</Badge>{" "}
              <span className={styles.muted}>구조화 방식</span> <code className={styles.code}>{info.structured}</code>
            </p>
            <p className={styles.muted}>호출 <code className={styles.code}>{info.endpoint}</code> · 추론 강도 <code className={styles.code}>{info.effortParam}</code></p>
            {info.warning ? <p className={styles.warn}><TriangleAlert size={14} aria-hidden="true" />{info.warning}</p> : null}
          </>
        ) : (
          <p className={styles.warn}>
            <TriangleAlert size={14} aria-hidden="true" />
            {value.model.trim() ? "호출 방식을 모르는 모델입니다. gpt-*, codex, claude-*, anthropic/*, gemini-* 중에서 고르세요." : "모델 이름을 적으세요."}
          </p>
        )}
      </div>
    </li>
  );
}
