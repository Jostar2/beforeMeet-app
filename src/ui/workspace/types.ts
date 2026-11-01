// 작업공간 탭 컴포넌트의 공용 계약. Workspace.tsx(B1)가 만들고 각 탭이 받는다.
import type { Command } from "@/domain/commands";
import type { MeetingView } from "@/domain/view-types";
import type { WorkspaceTab } from "../format";

export interface TabProps {
  view: MeetingView;
  token: string;
  /** 명령을 보내고 응답 뷰로 화면을 바꾼다. 실패하면 ApiError를 던진다(탭이 잡아서 Alert로 보인다). */
  send: <R = unknown>(command: Command) => Promise<R>;
  /** 다른 탭으로 옮긴다. targetId가 있으면 그 항목으로 스크롤·포커스한다(id 속성 = targetId). */
  navigate: (tab: WorkspaceTab, targetId?: string | null) => void;
  /** navigate로 들어온 항목 id. 탭은 마운트 뒤 그 요소를 보이게 한다. */
  focusId: string | null;
}
