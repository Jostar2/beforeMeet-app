"use client";
// "/" 내 회의. 명세: docs/spec/screens.md "/ 내 회의". 서버에 회의 목록 API가 없어 이 브라우저에 저장된 링크로 그린다.
// 구조(ui-rules 4·5절): 목록 1개(바깥 테두리 + 행 구분선). 행 = 제목, 메타(내 역할 · 일시), 오른쪽 상태 1개, ⋯(지우기).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, getView, isApiError } from "../api";
import { formatDateTime, meetingPath, readinessLabel, tokenFromLink } from "../format";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Section } from "../kit/Card";
import { Collapsible } from "../kit/Collapsible";
import { Dialog } from "../kit/Dialog";
import { TextField } from "../kit/Field";
import { Label } from "../kit/Label";
import { List, ListEmpty, ListRow } from "../kit/List";
import { Overflow } from "../kit/Overflow";
import { PageHeader } from "../kit/PageHeader";
import { refreshLinkMeta, removeLink, saveLink, useSavedLinks, type SavedLink } from "../store";
import buttonStyles from "../kit/Button.module.css";
import styles from "./Home.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary].join(" ");

const noop = () => () => {};
/** 첫 hydration이 끝났는지. 저장된 링크는 브라우저에만 있어서, 그 전에는 빈 상태 문장을 보이지 않는다. */
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

export function HomePage() {
  const links = useSavedLinks();
  const hydrated = useHydrated();
  const [removing, setRemoving] = useState<SavedLink | null>(null);

  return (
    <AppShell>
      <PageHeader
        title="내 회의"
        divider={false}
        actions={<Link href="/new" className={primaryLink}><Plus size={16} aria-hidden="true" />새 회의</Link>}
      />

      <div className={styles.body}>
        {!hydrated ? (
          <p className={styles.muted} role="status">불러오는 중…</p>
        ) : (
          <List label="이 브라우저에 저장된 회의">
            {links.length === 0
              ? <ListEmpty>저장된 회의가 없습니다. 새 회의를 만들거나 받은 링크를 아래에 붙여 넣으세요.</ListEmpty>
              : links.map((link, i) => <SavedRow key={link.token} link={link} index={i} onRemove={() => setRemoving(link)} />)}
          </List>
        )}
        {hydrated ? <OpenByLink folded={links.length > 0} /> : null}
      </div>

      <Dialog
        open={removing !== null}
        title="저장된 링크 지우기"
        tone="danger"
        description={
          <>
            <p>&ldquo;{removing?.title}&rdquo; 링크를 이 브라우저 목록에서 지웁니다. 회의와 내 입장은 그대로 남습니다.</p>
            <p>링크를 따로 적어 두지 않았다면 다시 열 수 없습니다. 여는 사람에게 다시 받아야 합니다.</p>
          </>
        }
        confirmLabel="지우기"
        onConfirm={() => { if (removing) removeLink(removing.token); setRemoving(null); }}
        onCancel={() => setRemoving(null)}
      />
    </AppShell>
  );
}

type RowState = { status: "loading" } | { status: "ok"; view: MeetingView } | { status: "error"; message: string; dead: boolean };

/** 저장된 링크 한 줄. 저장해 둔 제목·역할은 낡았을 수 있어 뷰를 불러와 고쳐 쓴다. */
function SavedRow({ link, index, onRemove }: { link: SavedLink; index: number; onRemove: () => void }) {
  const [state, setState] = useState<RowState>({ status: "loading" });
  // 같은 해면 연도를 뺀다. 기준 시각은 처음 그릴 때 한 번.
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const ac = new AbortController();
    getView(link.token, ac.signal).then(
      (view) => {
        setState({ status: "ok", view });
        refreshLinkMeta(link.token, { meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
      },
      (e: unknown) => {
        if (ac.signal.aborted) return;
        const dead = isApiError(e) && (e.code === "unauthorized" || e.code === "forbidden" || e.code === "not_found");
        setState({ status: "error", message: errorMessage(e), dead });
      },
    );
    return () => ac.abort();
  }, [link.token]);

  const view = state.status === "ok" ? state.view : null;
  const title = view?.meeting.title ?? link.title;
  const todoCount = view?.todos.length ?? 0;

  // 오른쪽 한 칸: 내 할 일 수(중립 Label, 사람의 행동이 필요할 때만) 또는 회의 단계 글자. 빨강은 열 수 없는 링크에만.
  let status = null;
  if (state.status === "loading") status = <span>상태 확인 중…</span>;
  else if (state.status === "error") status = <Label tone="danger" title={state.message}>{state.dead ? "열 수 없는 링크" : "불러오지 못함"}</Label>;
  else if (view) status = todoCount > 0
    ? <Label>내 할 일 {todoCount}</Label>
    : <span>{readinessLabel(view.readiness, view.brief.published)}</span>;

  return (
    <ListRow
      href={meetingPath(link.token)}
      title={title}
      meta={[
        view?.meeting.scheduledAt ? formatDateTime(view.meeting.scheduledAt, now) : null,
        `내 역할 ${view?.me.roleLabel ?? link.roleLabel}`,
        view && todoCount > 0 ? readinessLabel(view.readiness, view.brief.published) : null,
        state.status === "error" ? state.message : null,
      ]}
      status={status}
      revealActions="hover"
      actions={<Overflow label={`${index + 1}번째 회의 동작: ${title}`} items={[{ label: "이 브라우저 목록에서 지우기", tone: "danger", onSelect: onRemove }]} />}
    />
  );
}

/** 받은 링크를 붙여 넣어 연다. 서버가 링크를 받아 줘야(getView 성공) 저장한다. */
/** folded: 저장된 회의가 있으면 한 줄로 접어 둔다(보조 진입). 없으면 바로 보인다. */
function OpenByLink({ folded }: { folded: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    const token = tokenFromLink(value);
    if (!token) {
      setFieldError(value.trim() ? "회의 링크 형식이 아닙니다. 받은 링크 전체(…/p/…)를 붙여 넣으세요." : "받은 링크를 붙여 넣으세요.");
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      const view = await getView(token);
      saveLink({ token, meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
      router.push(meetingPath(token));
    } catch (err) {
      setServerError(errorMessage(err));
      setPending(false);
    }
  }

  const form = (
    <>
      <form className={styles.openForm} onSubmit={onSubmit} noValidate>
        <TextField
          label="받은 링크"
          name="link"
          value={value}
          onChange={(e) => { setValue(e.target.value); setFieldError(null); }}
          placeholder="http://…/p/…"
          autoComplete="off"
          spellCheck={false}
          error={fieldError}
          className={styles.openField}
        />
        <Button type="submit" loading={pending} loadingLabel="확인 중…">열기</Button>
      </form>
      {serverError ? <Alert tone="error">{serverError}</Alert> : null}
    </>
  );
  const desc = "여는 사람에게 받은 개인 링크를 붙여 넣으면 이 브라우저에 저장하고 엽니다. 다른 브라우저에서도 같은 링크로 엽니다.";
  if (folded) {
    return (
      <Collapsible level={2} title="링크로 열기" summary="받은 개인 링크 붙여 넣기" className={styles.openFold}>
        <p className={styles.note}>{desc}</p>
        {form}
      </Collapsible>
    );
  }
  return <Section title="링크로 열기" description={desc}>{form}</Section>;
}
