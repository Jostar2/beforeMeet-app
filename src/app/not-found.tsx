// 없는 주소(예: /nope): 앱 틀(사이드바·주 메뉴) 안에서 한국어로 알리고 내 회의로 보낸다.
// 다시 시도로 풀리지 않는 실패라 다시 시도 버튼은 두지 않는다(FailureNote retryable=false).
import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/ui/kit/AppShell";
import buttonStyles from "@/ui/kit/Button.module.css";
import { FailureNote } from "@/ui/kit/FailureNote";
import { FRAME_TEXT } from "@/ui/labels";

export const metadata: Metadata = { title: "찾는 화면이 없습니다 — beforeMeet" };

export default function NotFound() {
  return (
    <AppShell>
      <FailureNote
        size="page"
        headingLevel={1}
        title={FRAME_TEXT.notFound.title}
        cause={FRAME_TEXT.notFound.cause}
        retryable={false}
        action={<Link href="/" className={[buttonStyles.button, buttonStyles.primary].join(" ")}>{FRAME_TEXT.goHome}</Link>}
      />
    </AppShell>
  );
}
