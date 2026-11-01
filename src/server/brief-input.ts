// DB에서 BriefInput을 모은다. 담당: A2.
import type { Db } from "./db";
import type { BriefInput } from "@/domain/brief";
import type { BriefContent } from "@/domain/view-types";
import { compileBrief } from "@/domain/brief";

export function loadBriefInput(db: Db, meetingId: string): BriefInput {
  void db; void meetingId;
  throw new Error("loadBriefInput: 아직 구현되지 않음");
}

export function computeDraftBrief(db: Db, meetingId: string): BriefContent {
  return compileBrief(loadBriefInput(db, meetingId));
}
