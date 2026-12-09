"use client";
// 루트 레이아웃 포함 전체 오류 경계(Next.js 16 규약: 자체 <html><body> 필수). 내부 스택·토큰은 노출하지 않는다.
import Link from "next/link";
import { useEffect } from "react";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}

export default function GlobalError({ error, retry, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error("[global-error]", error.digest ?? "unknown");
  }, [error]);

  const onRecover = () => (retry ? retry() : reset());

  return (
    <html lang="ko">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          backgroundColor: "#ffffff",
          color: "#1d1d1f",
          fontFamily: '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif',
        }}
      >
        <main
          style={{
            width: "100%",
            maxWidth: "520px",
            backgroundColor: "#f5f5f7",
            borderRadius: "18px",
            padding: "28px",
            display: "grid",
            gap: "16px",
          }}
        >
          <h1 style={{ margin: 0, fontSize: "24px", lineHeight: "31px", fontWeight: 700, letterSpacing: "-0.02em" }}>
            화면을 표시하는 중 문제가 생겼습니다
          </h1>
          <p style={{ margin: 0, fontSize: "17px", lineHeight: "27px", color: "#6e6e73" }}>
            일시적인 오류일 수 있습니다. 다시 시도하거나 내 회의로 돌아가 주세요.
          </p>
          {error.digest ? (
            <p style={{ margin: 0, fontSize: "13px", lineHeight: "18px", color: "#6e6e73" }}>
              오류 확인 코드: {error.digest}
            </p>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", marginTop: "4px" }}>
            {/* Next global-error는 앱 레이아웃 CSS 밖이므로 최소 인라인 알약 버튼·링크를 사용한다 */}
            <button
              type="button"
              onClick={onRecover}
              style={{
                minHeight: "44px",
                padding: "0 20px",
                border: 0,
                borderRadius: "980px",
                backgroundColor: "#0071e3",
                color: "#ffffff",
                fontSize: "16px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              다시 시도
            </button>
            <Link
              href="/"
              style={{
                minHeight: "44px",
                padding: "0 20px",
                borderRadius: "980px",
                backgroundColor: "#e8e8ed",
                color: "#1d1d1f",
                fontSize: "16px",
                fontWeight: 600,
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              내 회의로
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
