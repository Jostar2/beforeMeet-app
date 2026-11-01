"use client";
// "/" 내 회의. 명세: docs/spec/screens.md "/ 내 회의". 서버에 회의 목록 API가 없어 이 브라우저에 저장된 링크로 그린다.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, getView, isApiError } from "../api";
import { formatDateTime, meetingPath, participantIdFromToken, readinessLabel, tokenFromLink } from "../format";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Badge } from "../kit/Badge";
import { Button } from "../kit/Button";
import { Card, Section } from "../kit/Card";
import { Dialog } from "../kit/Dialog";
import { EmptyState } from "../kit/EmptyState";
import { TextField } from "../kit/Field";
import { PageHeader } from "../kit/PageHeader";
import { refreshLinkMeta, removeLink, saveLink, useSavedLinks, type SavedLink } from "../store";
import buttonStyles from "../kit/Button.module.css";
import styles from "./Home.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary].join(" ");
const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");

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
        actions={<Link href="/new" className={primaryLink}><Plus size={15} aria-hidden="true" />새 회의</Link>}
      />
      <p className={styles.lead}>이 브라우저에 저장된 회의 링크입니다. 다른 브라우저에서 열려면 받은 링크를 다시 붙여 넣으세요.</p>

      <Section title="저장된 회의" level={2}>
        {!hydrated ? (
          <p className={styles.muted} role="status">불러오는 중…</p>
        ) : links.length === 0 ? (
          <EmptyState message="저장된 회의가 없습니다. 새 회의를 만들거나 받은 링크를 아래에 붙여 넣으세요." />
        ) : (
          <ul className={styles.list}>
            {links.map((link) => <SavedRow key={link.token} link={link} onRemove={() => setRemoving(link)} />)}
          </ul>
        )}
      </Section>

      <OpenByLink />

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
function SavedRow({ link, onRemove }: { link: SavedLink; onRemove: () => void }) {
  const [state, setState] = useState<RowState>({ status: "loading" });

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
  const titleId = `saved-${participantIdFromToken(link.token)}`;
  const todoCount = view?.todos.length ?? 0;

  return (
    <li className={styles.row}>
      <div className={styles.rowMain}>
        <p id={titleId} className={styles.rowTitle}>{view?.meeting.title ?? link.title}</p>
        <p className={styles.rowMeta}>
          <span>내 역할 {view?.me.roleLabel ?? link.roleLabel}</span>
          {view?.meeting.scheduledAt ? <span>회의 {formatDateTime(view.meeting.scheduledAt)}</span> : null}
          <span>저장 {formatDateTime(link.savedAt)}</span>
        </p>
        <div className={styles.rowBadges}>
          {state.status === "loading" ? <span className={styles.muted}>상태 확인 중…</span> : null}
          {view ? <Badge tone="info">{readinessLabel(view.readiness, view.brief.published)}</Badge> : null}
          {view ? <Badge tone={todoCount > 0 ? "warn" : "neutral"}>{todoCount > 0 ? `내 할 일 ${todoCount}` : "내 할 일 없음"}</Badge> : null}
          {state.status === "error" ? <Badge tone="danger">{state.dead ? "열 수 없는 링크" : "불러오지 못함"}</Badge> : null}
        </div>
        {state.status === "error" ? <p className={styles.rowError}>{state.message}</p> : null}
      </div>
      <div className={styles.rowActions}>
        <Link href={meetingPath(link.token)} className={secondaryLink} aria-describedby={titleId}>열기</Link>
        <Button variant="ghost" size="sm" onClick={onRemove} aria-describedby={titleId}>지우기</Button>
      </div>
    </li>
  );
}

/** 받은 링크를 붙여 넣어 연다. 서버가 링크를 받아 줘야(getView 성공) 저장한다. */
function OpenByLink() {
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

  return (
    <Section title="링크로 열기" level={2} description="여는 사람에게 받은 개인 링크를 붙여 넣으면 이 브라우저에 저장하고 엽니다.">
      <Card padding="sm">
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
          <Button type="submit" variant="primary" loading={pending} loadingLabel="확인 중…">열기</Button>
        </form>
        {serverError ? <div className={styles.openAlert}><Alert tone="error">{serverError}</Alert></div> : null}
      </Card>
    </Section>
  );
}
