// 처음 써 보는 사람(심사위원·테스터)이 자료 없이도 한 번에 시험하게 하는 샘플 키트.
// 합성 예시 자료이며 실제 조직·인물과 무관하다. 모든 문서 첫 줄에 "[샘플 예시 자료]"를 둔다.
// public/samples/*.zip은 이 파일의 SAMPLE_AI_CHAT_STANCE와 같은 대화 기록을 담는다(브라우저 전용 함수는 이 파일 맨 아래).

export const SAMPLE_MARK = "[샘플 예시 자료]";

/** 새 회의 초안용: 신규 취소·환불 기준 개편을 AI와 미리 정리한 대화. */
export const SAMPLE_AI_CHAT_MEETING = [
  SAMPLE_MARK,
  "나: 다음 달부터 신규 신청 건의 취소·환불 기준을 바꾸려고 해. 팀마다 말이 달라서 회의 전에 정리하고 싶어.",
  "AI: 좋아요. 먼저 확인할게요. 무엇을 바꾸는 건가요? 그리고 어떤 팀이 걸려 있나요?",
  "나: 취소 후 환불 가능 기간과 사용분 공제 기준이야. 재무팀, 운영팀, 고객지원팀이 관련돼 있어.",
  "AI: 각 팀이 지금까지 한 말을 아는 대로 알려 주세요.",
  "나: 재무팀은 환불 누수가 커서 다음 주부터 바로 새 기준을 적용하자고 해. 운영팀은 신규 신청 건부터 순서대로 적용하고 기존 건은 지금 기준을 유지하자는 쪽이고.",
  "나: 고객지원팀은 공지 없이 바꾸면 민원이 몰리니까 최소 2주 유예와 사전 공지가 필요하다고 해.",
  "AI: 정리하면 쟁점은 세 가지로 보여요. 첫째 적용 시점(다음 주 즉시 vs 2주 유예), 둘째 적용 대상(신규 건만 vs 기존 건 포함), 셋째 사전 공지 방식과 범위예요. 맞나요?",
  "나: 맞아. 그리고 환불 누수 규모는 재무팀이 월 단위로 집계한 숫자가 있는데 아직 다른 팀과 공유가 안 됐어.",
  "AI: 그러면 '누수 규모를 공유하면 정보 차이로 풀리는 부분'과 '시점처럼 누군가 정해야 하는 부분'이 섞여 있겠네요. 결정권자는 누구인가요?",
  "나: 서비스 운영 총괄이 정해. 아직 이 안건으로 모인 적은 없어.",
  "AI: 회의 전에 각자 입장을 먼저 받아 보면 이미 맞는 것과 갈리는 것을 가를 수 있어요. 안건은 이렇게 잡아 볼게요.",
  "AI: 1) 새 기준은 언제부터 적용할까요? 2) 기존 신청 건에도 적용할까요? 3) 사전 공지는 언제, 어떤 방식으로 할까요?",
  "나: 좋아. 이 세 개로 회의를 준비해 줘. 결정은 회의에서 사람이 할 거야.",
].join("\n");

/** 내 입장용: 운영 담당자가 AI와 입장을 미리 정리한 대화(public/samples/sample-stance-pack.zip 안의 대화 기록과 같다). */
export const SAMPLE_AI_CHAT_STANCE = [
  SAMPLE_MARK,
  "나: 신규 취소·환불 기준 개편 회의가 곧 열려. 운영팀 입장을 정리하고 싶어. 우리는 현장에서 바로 처리하는 쪽이야.",
  "AI: 좋아요. 현장에서 가장 걱정되는 점부터 말씀해 주세요.",
  "나: 한꺼번에 바뀌면 진행 중인 건에서 혼선이 생겨. 어떤 건은 옛 기준, 어떤 건은 새 기준으로 안내하게 되면 상담 창구가 흔들려.",
  "AI: 그래서 어떤 방식을 원하시나요?",
  "나: 신규 신청 건부터 순서대로 새 기준을 적용하고, 이미 접수된 기존 건은 현행을 유지하는 거야. 기준이 섞이지 않게.",
  "AI: 재무팀은 다음 주부터 바로 적용하자는 입장인데, 그 부분은 어떻게 보세요?",
  "나: 환불 누수를 막으려는 이유는 이해해. 다만 다음 주는 현장 안내문과 시스템 문구를 바꿀 시간이 부족해. 신규 건 기준이라면 적용 시점은 양보할 수 있어.",
  "AI: 양보 가능한 조건을 정리해 볼게요. 신규 건에 한해 재무팀이 원하는 시점에 가깝게 적용하는 것은 괜찮다는 거죠?",
  "나: 맞아. 대신 두 가지는 지켜져야 해. 하나는 기존 건에는 소급하지 않는 것, 다른 하나는 시행 전에 현장 안내 문구를 확정해서 받는 것.",
  "AI: 고객지원팀은 2주 유예와 사전 공지를 요구하고 있어요.",
  "나: 사전 공지 자체는 필요하다고 봐. 다만 2주 전체를 유예하는 대신 공지일 이후 신규 신청 건부터 적용하면 비슷한 효과가 있다고 생각해.",
  "AI: 그러면 운영팀 입장은 이렇게 정리할 수 있어요. 핵심은 신규 건부터 순차 적용과 기존 건 현행 유지입니다. 제약은 현장 안내 준비 시간이에요. 양보 가능한 것은 적용 시점입니다.",
  "나: 맞아. 이대로 내 입장 후보로 써도 돼. 최종 제출은 내가 확인하고 할게.",
].join("\n");

export type SampleZipKind = "meeting" | "stance";

const SAMPLE_ZIP: Record<SampleZipKind, { url: string; filename: string }> = {
  meeting: { url: "/samples/sample-meeting-pack.zip", filename: "sample-meeting-pack.zip" },
  stance: { url: "/samples/sample-stance-pack.zip", filename: "sample-stance-pack.zip" },
};

/** public/samples의 실제 ZIP을 받아 File로 돌려준다. 사용자가 직접 고른 ZIP과 같은 길(ZIP 풀기 → 거르기 → 올리기)로 쓴다. */
export async function fetchSampleZipFile(kind: SampleZipKind): Promise<File> {
  const { url, filename } = SAMPLE_ZIP[kind];
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  } catch {
    throw new Error("샘플 파일을 받지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.");
  }
  if (!response.ok) throw new Error(`샘플 파일을 받지 못했습니다(HTTP ${response.status}).`);
  const blob = await response.blob();
  return new File([blob], filename, { type: "application/zip" });
}

/** 클립보드에 쓴다. 보안 문맥이 아니면(LAN http) 옛 방식으로 되돌린다. 실패하면 false. */
export async function copySampleText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof window !== "undefined" && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 아래 폴백 */ }
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  area.style.opacity = "0";
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(area);
  try {
    area.focus();
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(area);
    previous?.focus();
  }
}
