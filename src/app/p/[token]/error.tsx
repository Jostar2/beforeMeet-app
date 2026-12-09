"use client";
// 회의 작업공간 오류 경계(Next.js 16 규약: retry 우선, 폴백으로 reset). 경로 토큰이나 내부 스택은 노출하지 않는다.
import Link from "next/link";
import { useEffect } from "react";
import { AppShell } from "@/ui/kit/AppShell";
import buttonStyles from "@/ui/kit/Button.module.css";
import { FailureNote } from "@/ui/kit/FailureNote";
import { FRAME_TEXT } from "@/ui/labels";

interface WorkspaceErrorProps {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}

export default function WorkspaceError({ error, retry, reset }: WorkspaceErrorProps) {
  useEffect(() => {
    console.error("[workspace-error]", error.digest ?? "unknown");
  }, [error]);

  return (
    <AppShell>
      <FailureNote
        size="page"
        headingLevel={1}
        title="화면을 표시하는 중 문제가 생겼습니다"
        cause="회의 화면을 여는 중 일시적인 문제가 생겼습니다. 다시 시도하거나 내 회의로 돌아가 주세요."
        detail={error.digest ? `오류 확인 코드: ${error.digest}` : undefined}
        retryable
        retryLabel="다시 시도"
        onRetry={() => (retry ? retry() : reset())}
        action={<Link href="/" className={[buttonStyles.button, buttonStyles.primary].join(" ")}>{FRAME_TEXT.goHome}</Link>}
      />
    </AppShell>
  );
}
