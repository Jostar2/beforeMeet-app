// 처음 써 보는 사람(심사위원·테스터)이 자료 없이도 한 번에 시험하게 하는 샘플 키트.
// 체험용 예시 자료이며 실제 조직·인물과 무관하다. 모든 문서 첫 줄에 "[샘플 예시 자료]"를 둔다.
// public/samples/*.zip과 같은 시나리오(신규 취소·환불 기준 개편)의 AI 에이전트 사전 정리 대화다(브라우저 전용 함수는 맨 아래).

export const SAMPLE_MARK = "[샘플 예시 자료]";

/** 새 회의 초안용: 여는 사람이 각 팀의 AI 검토안 뒤에 숨은 진짜 의도·제약·결정 안건을 자기 AI 에이전트와 정리한 대화. */
export const SAMPLE_AI_CHAT_MEETING = [
  SAMPLE_MARK,
  "나: 다음 달 신규 취소·환불 기준 개편 회의를 열어야 해. 재무·운영·고객지원팀이 각자 Claude랑 ChatGPT로 정리한 검토안을 보내왔는데, 문서마다 결론만 매끈하고 서로 정면으로 부딪혀서 회의 전에 진짜 의도부터 맞추고 싶어.",
  "AI: 좋은 출발점이에요. 각 팀이 보낸 문서의 표면 결론 말고, 실제로 지키려는 기준과 숨은 제약이 무엇인지 아는 대로 짚어 볼까요?",
  "나: 재무팀 검토안은 '다음 주 월요일부터 즉시 새 공제 기준 적용'이야. 속내를 들어보면 최근 3개월간 사용분 공제 없이 전액 환불된 누수가 커서 이번 분기 정산 마감 전에 반드시 끊어야 한다는 거고. 다만 월간 누수 집계 숫자는 아직 다른 팀에 공유가 안 됐어.",
  "나: 운영팀은 '신규 신청 건부터 순차 적용, 기존 접수 건은 현행 유지' 입장이야. 한 상담 창구에서 옛 기준과 새 기준이 섞이면 현장 응대가 멈추고, 안내 스크립트·화면 문구를 고칠 물리적 시간도 필요하다고 해.",
  "나: 고객지원팀은 '최소 2주 사전 공지와 유예 기간'을 요구해. 예고 없이 환불액이 줄면 첫 주에 항의 민원이 폭주해서 현재 상담 인력으로는 감당이 안 된다는 제약이 있어. 단, 기존 완료 건 소급 환수는 법무 검토가 없어서 세 팀 모두 이번 범위에서는 빼자는 전제야.",
  "AI: 핵심이 또렷해졌어요. 매끈한 보고서끼리는 '즉시 vs 순차 vs 2주 유예'로 싸우는 것처럼 보이지만, 실제로는 두 갈래가 섞여 있습니다.",
  "AI: 첫째는 '정보 공유로 풀릴 제약'이에요. 재무팀의 최근 3개월 환불 누수 집계를 사전 공유하고, 운영팀에 확정 안내 문구를 며칠 전에 넘겨 줄지만 맞추면 상당 부분 좁혀집니다.",
  "AI: 둘째는 '결정권자가 우선순위를 정해야 할 쟁점'이에요. 이 안건의 최종 결정권자와 성공 기준은 어떻게 되나요?",
  "나: 최종 결정권자는 서비스 운영 총괄이야. 이번 회의 목표는 분기 마감 전에 현장 혼선과 민원 급증 없이 작동할 환불 적용 기준을 확정하는 거고, 시행 첫 주 민원 급증 없이 상담 창구가 단일 기준으로 안내하는 게 성공 기준이야.",
  "AI: 그러면 각 참석자가 자기 AI 에이전트와 작업한 대화·메모에서 '진짜 요구·넘을 수 없는 제약·양보 가능한 조건'만 뽑아 비공개로 먼저 제출하게 하고, 회의 안건은 아래 세 가지로 좁혀 볼게요.",
  "AI: 1) 신규 취소·환불 기준의 시행 시점을 언제(다음 주 즉시 vs 사전 공지·유예 후)로 정할까요? 2) 적용 대상을 신규 신청 건으로 한정할까요, 기존 접수 건까지 포함할까요? 3) 고객 사전 공지와 현장 안내 문구 확정 일정을 어떻게 맞출까요?",
  "나: 좋아. 이 세 안건으로 회의 초안을 만들어 줘. AI는 갈린 지점 정리까지만 돕고, 최종 결정과 승인은 회의에서 사람이 직접 할 거야.",
].join("\n");

/** 내 입장용: 운영 담당자가 자기 AI 에이전트와 나눈 대화에서 진짜 의도·현장 제약·양보 조건을 정리한 기록(sample-stance-pack.zip과 같은 시나리오). */
export const SAMPLE_AI_CHAT_STANCE = [
  SAMPLE_MARK,
  "나: 신규 취소·환불 기준 개편 회의 링크가 왔어. 재무팀이 AI로 정리해 돌린 개편안에는 '다음 주 월요일 전면 즉시 적용'만 적혀 있더라. 나도 반박 보고서를 따로 쓰기보다, 회의 전에 운영팀의 진짜 의도랑 양보 가능한 조건을 너랑 먼저 또렷하게 정리하고 싶어.",
  "AI: 반박 문서 대신 기준과 양보선을 먼저 발라내는 게 훨씬 빠릅니다. 현장에서 절대 양보할 수 없는 핵심 요구부터 말씀해 주세요.",
  "나: 첫째로 '적용'의 뜻부터 분명히 해야 해. 우리 운영 기준에서 새 환불 기준 적용이란 '시행일 이후 새로 들어오는 신청 건부터 새 공제표를 태우고, 이미 접수돼 진행 중인 기존 건은 현행 기준으로 마무리하는 것(비소급)'이야. 한 창구에서 같은 시점에 두 기준이 뒤섞이면 상담 사고가 나.",
  "AI: 용어 기준이 명확하네요. 재무팀이 원하는 '다음 주 월요일 즉시 적용'에서 가장 걸리는 현실적인 제약은 무엇인가요?",
  "나: 물리적인 준비 시간이야. 환불 정산 누수를 막아야 한다는 재무팀 취지는 공감하지만, 현장 상담 스크립트와 시스템 안내 문구를 확정받아 반영하고 담당자 교육을 마치는 데 최소 영업일 3일은 꼭 확보돼야 해. 내일 당장 문구도 없이 시행할 수는 없어.",
  "AI: 그렇다면 그 제약만 지켜질 때 운영팀이 양보할 수 있는 조건(트레이드오프)도 있나요?",
  "나: 있어. ① 기존 접수 건에는 소급하지 않고 신규 신청 건부터 적용한다는 원칙, ② 시행 최소 영업일 3일 전에 확정된 현장 안내 문구를 전달받는다는 조건, 이 두 가지만 보장되면 적용 시점 자체는 재무팀 일정에 맞춰 앞당기는 걸 수용할 수 있어.",
  "AI: 고객지원팀이 요구하는 '2주 사전 공지 및 전면 유예'와도 연결할 지점이 있을까요?",
  "나: 사전 공지가 선행돼야 한다는 고객지원팀 우려에는 동의해. 다만 모든 신청을 2주 동안 통째로 미루는 대신, '사전 공지 게시 시점 이후의 신규 신청 건부터 새 기준 적용'으로 절충하면 민원 방어와 분기 정산 마감을 둘 다 잡을 수 있다고 봐.",
  "AI: 회의 전에 다른 팀이나 결정권자에게 꼭 확인해야 할 질문도 하나 남겨 둘까요?",
  "나: 응. 재무팀이 집계한 최근 3개월 사용분 미공제 환불 누수 수치를 회의 전에 공유해 줄 수 있는지, 그리고 시행일·적용 대상 한 줄 기준을 서비스 운영 총괄이 언제 확정해 줄지 확인하고 싶어.",
  "AI: 운영팀의 진짜 의도를 네 장의 후보로 추렸어요. [요구] 신규 신청 건 순차 적용 및 기존 진행 건 현행 유지(비소급) / [제약] 시행 최소 영업일 3일 전 안내·시스템 문구 확정 필수 / [양보 조건] 비소급과 사전 문구 확정 보장 시 공지 직후 조기 시행 수용 / [질문] 최근 3개월 환불 누수 집계 사전 공유 및 총괄 확정 일정 확인.",
  "나: 딱 내 속내 그대로야. 솔직한 내부 사정이 적힌 이 AI 대화 원문은 제출 즉시 파기되게 하고, 지금 뽑은 의도 후보만 내가 직접 검수해서 제출할게.",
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
