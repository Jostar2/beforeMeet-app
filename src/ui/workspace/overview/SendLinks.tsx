"use client";
// 여는 사람: 아직 제출하지 않은 참석자에게 보낼 링크 복사 표. 링크는 view.participants[].link(여는 사람에게만 값이 있다).
import { Check, Copy } from "lucide-react";
import type { MeetingView } from "@/domain/view-types";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { absoluteUrl, useCopy } from "./hooks";
import styles from "./Overview.module.css";

export function SendLinks({ view }: { view: MeetingView }) {
  const { copied, failed, copy } = useCopy();
  const targets = view.participants.filter((p) => !p.isOrganizer && p.link && !p.submittedAt);
  if (!view.me.isOrganizer || targets.length === 0) return null;
  const all = targets.map((p) => `${p.name}(${p.roleLabel}): ${absoluteUrl(p.link!)}`).join("\n");
  const failedName = targets.find((p) => p.id === failed)?.name;

  return (
    <Card as="section" aria-labelledby="send-links-title" className={styles.send}>
      <div className={styles.sendHead}>
        <h2 id="send-links-title" className={styles.sendTitle}>참석자에게 링크를 보내세요</h2>
        <Button size="sm" icon={copied === "all" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} onClick={() => void copy("all", all)}>
          {copied === "all" ? "모두 복사함" : `${targets.length}개 모두 복사`}
        </Button>
      </div>
      <p className={styles.muted}>
        링크마다 그 참석자로 행동합니다. 본인에게만 따로 보내세요. 아직 입장을 내지 않은 {targets.length}명입니다.
      </p>
      <ul className={styles.linkRows}>
        {targets.map((p) => {
          const url = absoluteUrl(p.link!);
          const inputId = `send-link-${p.id}`;
          return (
            <li key={p.id} className={styles.linkRow}>
              <label htmlFor={inputId} className={styles.linkWho}><strong>{p.name}</strong> · {p.roleLabel}</label>
              <input id={inputId} className={styles.linkInput} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
              <Button size="sm" onClick={() => void copy(p.id, url)} aria-label={`${p.name} 링크 복사`}
                icon={copied === p.id ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}>
                {copied === p.id ? "복사함" : "복사"}
              </Button>
            </li>
          );
        })}
      </ul>
      <LiveRegion>
        {copied ? <span className="sr-only">링크를 복사했습니다.</span> : null}
        {failed ? <Alert tone="warn" announce={false}>{failed === "all" ? "링크를" : `${failedName ?? "참석자"} 링크를`} 복사하지 못했습니다. 칸을 눌러 직접 복사하세요.</Alert> : null}
      </LiveRegion>
    </Card>
  );
}
