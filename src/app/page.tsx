import { getRuntime } from "@/server/runtime";
import { HomePage } from "@/ui/home/HomePage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readTestMode(): boolean | undefined {
  try {
    return getRuntime().testMode;
  } catch {
    return undefined;
  }
}

export default function Page() {
  // 테스트 모드 띠는 첫 그림부터 그려 초기 레이아웃 밀림(CLS)을 없앤다.
  return <HomePage testMode={readTestMode()} />;
}
