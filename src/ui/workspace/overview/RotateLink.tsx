"use client";
// 여는 사람: 참석자 링크 재발급(rotate-link). 새 토큰은 응답에서 한 번만 오므로 이 탭의 발급 링크 저장소에 둔다.
import type { ParticipantView } from "@/domain/view-types";
import { ApiError } from "../../api";
import type { TabProps } from "../types";
import { Alert } from "../../kit/Alert";
import { Dialog } from "../../kit/Dialog";
import { saveIssuedLinks } from "../../store";
import { useAction } from "./hooks";

export function RotateLinkDialog({ target, meetingId, send, onClose, onRotated }: {
  target: ParticipantView | null;
  meetingId: string;
  send: TabProps["send"];
  onClose: () => void;
  /** 재발급 성공. 새 토큰은 이미 저장됐다. */
  onRotated?: (p: ParticipantView, token: string) => void;
}) {
  const rotate = useAction();
  return (
    <Dialog
      open={target !== null}
      tone="danger"
      title="링크 재발급"
      description={<>{target?.name} 님의 지금 링크는 바로 열리지 않게 됩니다. 새 링크를 다시 보내야 합니다. 제출하지 않은 작업물·후보·초안은 지워지고, 공유한 입장과 제출한 답은 남습니다.</>}
      confirmLabel="재발급"
      loading={rotate.pending}
      onCancel={() => { rotate.clear(); onClose(); }}
      onConfirm={async () => {
        if (!target) return;
        const p = target;
        let token: string | null = null;
        const ok = await rotate.run(async () => {
          const result = await send<{ token?: string }>({ type: "rotate-link", participantId: p.id });
          token = typeof result?.token === "string" ? result.token : null;
          if (!token) throw new ApiError("internal", "새 링크를 받지 못했습니다. 다시 재발급하세요.", 200);
          saveIssuedLinks(meetingId, { [p.id]: token });
        });
        if (!ok || !token) return;
        onClose();
        onRotated?.(p, token);
      }}
    >
      {rotate.error ? <Alert tone="error">{rotate.error}</Alert> : null}
    </Dialog>
  );
}
