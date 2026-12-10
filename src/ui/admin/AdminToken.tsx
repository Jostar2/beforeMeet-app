"use client";
// 관리자 토큰 입력. 회의 만들기·설정 쓰기는 관리자만 한다(서버가 BM_ADMIN=1로 떠 있거나 x-admin-token이 맞을 때).
// 값은 이 탭의 sessionStorage에만 두고(api.ts), 회의 만들기·설정 요청에 x-admin-token으로 보낸다.
import { KeyRound } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { SettingsView } from "@/domain/view-types";
import { errorMessage, getSettings, setAdminToken } from "../api";
import { Button } from "../kit/Button";
import { TextField } from "../kit/Field";
import styles from "./AdminToken.module.css";

export const ADMIN_TOKEN_HINT = "관리자에게 토큰을 받아 입력해 주세요.";

/**
 * 토큰을 저장하고 GET /api/settings로 관리자인지 다시 확인한다. 맞으면 onAdmin(settings).
 * 틀리면 저장한 값을 지우고 이유를 보인다.
 */
export function AdminTokenForm({ title, reason, onAdmin, autoFocus }: { title: string; reason: string; onAdmin: (s: SettingsView) => void; autoFocus?: boolean }) {
  const id = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (!v) {
      setError("관리자 토큰을 넣으세요.");
      document.getElementById(`${id}-token`)?.focus();
      return;
    }
    setPending(true);
    setError(null);
    setAdminToken(v);
    try {
      const s = await getSettings();
      if (s.admin) {
        setValue("");
        onAdmin(s);
      } else {
        setAdminToken(null);
        setError("관리자 토큰이 맞지 않습니다. 관리자에게 받은 토큰을 그대로 붙여 넣으세요.");
      }
    } catch (err) {
      setAdminToken(null);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className={styles.card}>
      <h2 id={`${id}-title`} className={styles.title}><KeyRound size={16} aria-hidden="true" />{title}</h2>
      <p className={styles.reason}>{reason}</p>
      <form className={styles.form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`}>
        <TextField id={`${id}-token`} label="관리자 토큰" type="password" autoComplete="off" spellCheck={false} value={value} autoFocus={autoFocus}
          onChange={(e) => { setValue(e.target.value); setError(null); }} error={error}
          hint={`${ADMIN_TOKEN_HINT} 이 탭을 닫으면 잊습니다.`} />
        <details>
          <summary>서버 운영자 확인 방법</summary>
          <p>서버 데이터 폴더의 admin-token 파일 값이 관리자 토큰입니다. Docker로 실행했다면 docker exec beforemeet cat /app/.data/admin-token 으로 확인합니다.</p>
        </details>
        <div>
          <Button type="submit" variant="primary" loading={pending} loadingLabel="확인 중">확인하고 다시 시도</Button>
        </div>
      </form>
    </section>
  );
}

/** 저장된 관리자 토큰을 지운다. 토큰으로 관리자가 됐을 때(adminVia "token")만 그린다. */
export function ForgetAdminToken({ onForget }: { onForget: () => void }) {
  return <Button size="sm" variant="ghost" onClick={() => { setAdminToken(null); onForget(); }}>관리자 토큰 지우기</Button>;
}
