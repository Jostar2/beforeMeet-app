// 쓰임새: 불러오는 중 자리 표시(ui-rules 11절 상태 4종의 "불러오는 중"). 받은 뒤 그려질 화면과 같은 높이의 고정 모양을
// 먼저 그려 자리가 튀지 않게 한다. 회색 면은 장식이며 길이·개수는 실제 내용에서 나오지 않는다(고정). 움직이지 않는다.
// 상태 문장(label)은 화면에 보이는 12px 한 줄로 두고 낭독기에 읽힌다(role="status"). 작업공간 모양에서는 제목 줄(받은 뒤 주 상태·"회의 정보" 자리)에 둔다.
import styles from "./Skeleton.module.css";

export type SkeletonShape =
  /** 작업공간: 머리 한 줄(제목 + 상태 문장, 1279px 이하는 AI 안내 자리 한 줄 더) → 단계·탭 줄 → 탭 머리 큰 문장 → 본문 줄. 받은 뒤 머리와 같은 자리·높이. */
  | "workspace"
  /** 목록: 행 3개(제목 줄 + 메타 줄) */
  | "list"
  /** 문서: 큰 문장 → 본문 줄 3개 */
  | "doc";

export interface SkeletonProps {
  /** 지금 무엇을 불러오는지 한 문장(예: "회의를 불러오는 중…") */
  label: string;
  shape?: SkeletonShape;
  /** 작업공간 모양만: 체험 회의면 탭 머리 위 체험 안내 한 줄 자리(개요 탭의 안내 높이)를 함께 잡는다. */
  guide?: boolean;
  className?: string;
}

/** 고정 모양의 장식 줄. 폭은 모양마다 정해 둔 값이다. */
function Bar({ w, h = "line" }: { w: string; h?: "title" | "lead" | "line" | "meta" | "tab" | "row" | "goal" }) {
  return <span className={[styles.bar, styles[h]].join(" ")} style={{ width: w }} aria-hidden="true" />;
}

export function Skeleton({ label, shape = "doc", guide = false, className }: SkeletonProps) {
  const status = <p className={styles.label} role="status">{label}</p>;
  if (shape === "workspace") {
    return (
      <div className={[styles.skeleton, styles.workspace, className ?? ""].filter(Boolean).join(" ")} aria-busy="true">
        <div className={styles.wsHead}>
          <Bar w="min(420px, 80%)" h="title" />
          {status}
          <Bar w="min(560px, 95%)" h="goal" />
        </div>
        <div className={styles.wsRail} aria-hidden="true">
          <div className={styles.wsStages}>{["96px", "112px", "88px"].map((w, i) => <Bar key={i} w={w} h="meta" />)}</div>
          <div className={styles.tabs}>{["40px", "56px", "40px", "52px", "48px", "40px"].map((w, i) => <Bar key={i} w={w} h="tab" />)}</div>
        </div>
        {guide ? <div className={styles.wsGuide} aria-hidden="true"><Bar w="min(560px, 70%)" /></div> : null}
        <div className={styles.group} aria-hidden="true"><Bar w="min(520px, 90%)" h="lead" /><Bar w="min(640px, 100%)" /><Bar w="min(480px, 85%)" /></div>
      </div>
    );
  }
  return (
    <div className={[styles.skeleton, styles[shape], className ?? ""].filter(Boolean).join(" ")} aria-busy="true">
      {status}
      <div className={styles.shape} aria-hidden="true">
        {shape === "list" ? (
          <div className={styles.rows}>
            {[0, 1, 2].map((i) => (
              <div key={i} className={styles.row}><Bar w={["72%", "58%", "66%"][i]} /><Bar w={["40%", "32%", "36%"][i]} h="meta" /></div>
            ))}
          </div>
        ) : (
          <div className={styles.group}><Bar w="min(520px, 90%)" h="lead" /><Bar w="100%" /><Bar w="92%" /><Bar w="64%" /></div>
        )}
      </div>
    </div>
  );
}
