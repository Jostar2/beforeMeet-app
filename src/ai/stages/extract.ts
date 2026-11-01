// 입장 후보 추출. 본인 작업물만 받는 유일한 단계. 결과는 StanceCandidate pending(privateTo 본인).
import type { AgendaItem, Artifact, ArtifactKind, Evidence, Id, Meeting, StanceKind } from "@/domain/types";
import type { StageSetting } from "@/domain/view-types";
import { splitLines } from "@/server/limits";
import type { AiTransport } from "../transport";
import { OUTPUT_LIMITS, SCHEMAS, cleanText } from "../schemas";
import { extractPrompt } from "../prompts/extract";
import { callValidated, type MeetingPurpose, type SharedAgenda, type StageOptions, type StageResult } from "./shared";

export const MAX_QUOTE_LINES = 20;
export const MAX_QUOTE_CHARS = 2000;

export interface ExtractInput {
  purpose: MeetingPurpose;
  agenda: SharedAgenda[];
  me: { participantId: Id; roleLabel: string };
  artifacts: { id: Id; name: string; kind: ArtifactKind; lines: string[] }[];
}

export interface ExtractedCandidate {
  agendaId: Id | null;
  kind: StanceKind;
  text: string;
  evidence: Evidence[];
  needsConfirmation: boolean;
}

/** 순수 조립. artifacts는 호출자가 본인 것만 골라 넘긴다. */
export function buildExtractInput(
  meeting: Pick<Meeting, "goal" | "nonGoals" | "successCriteria">,
  agenda: Pick<AgendaItem, "id" | "question" | "context">[],
  me: { participantId: Id; roleLabel: string },
  artifacts: Pick<Artifact, "id" | "name" | "kind" | "content">[],
): ExtractInput {
  return {
    purpose: { goal: meeting.goal, nonGoals: meeting.nonGoals, successCriteria: meeting.successCriteria },
    agenda: agenda.map((a) => ({ id: a.id, question: a.question, context: a.context })),
    me: { participantId: me.participantId, roleLabel: me.roleLabel },
    artifacts: artifacts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, lines: splitLines(a.content) })),
  };
}

/** [start, end] 줄을 잘라 인용을 만든다. 최대 20줄·2000자. 넘치면 끝 줄을 당긴다. */
export function cutQuote(lines: string[], startLine: number, endLine: number): { endLine: number; quote: string } {
  const last = Math.min(endLine, startLine + MAX_QUOTE_LINES - 1);
  const picked: string[] = [];
  let length = 0;
  let end = startLine - 1;
  for (let n = startLine; n <= last; n++) {
    const text = lines[n - 1];
    const add = (picked.length ? 1 : 0) + text.length;
    if (length + add > MAX_QUOTE_CHARS) {
      if (picked.length === 0) {
        // 첫 줄 하나가 2000자를 넘으면 그 줄을 자른다(서로게이트 쌍을 가르지 않게).
        let cut = text.slice(0, MAX_QUOTE_CHARS);
        if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
        picked.push(cut);
        end = n;
      }
      break;
    }
    picked.push(text);
    length += add;
    end = n;
  }
  return { endLine: end, quote: picked.join("\n") };
}

export async function runExtract(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: ExtractInput,
  options: StageOptions = {},
): Promise<StageResult<ExtractedCandidate[]>> {
  const { value, usage, model, calls } = await callValidated(transport, setting, extractPrompt(input), SCHEMAS.extract, input, options);
  const agendaIds = new Set(input.agenda.map((a) => a.id));
  const artifacts = new Map(input.artifacts.map((a) => [a.id, a]));
  let dropped = Math.max(0, value.candidates.length - OUTPUT_LIMITS.candidates);
  const output: ExtractedCandidate[] = [];
  for (const c of value.candidates.slice(0, OUTPUT_LIMITS.candidates)) {
    const text = cleanText(c.text, OUTPUT_LIMITS.textChars);
    if (text === null) {
      dropped++; // 빈 문장·너무 긴 문장
      continue;
    }
    let agendaId = c.agendaId;
    if (agendaId !== null && !agendaIds.has(agendaId)) {
      agendaId = null; // 없는 안건 id는 버리고 "안건 미지정"으로 남긴다
      dropped++;
    }
    const evidence: Evidence[] = [];
    const seen = new Set<string>();
    dropped += Math.max(0, c.evidence.length - OUTPUT_LIMITS.evidence);
    for (const e of c.evidence.slice(0, OUTPUT_LIMITS.evidence)) {
      const art = artifacts.get(e.artifactId);
      if (!art || e.startLine < 1 || e.endLine < e.startLine || e.endLine > art.lines.length) {
        dropped++;
        continue;
      }
      const { endLine, quote } = cutQuote(art.lines, e.startLine, e.endLine);
      const key = `${art.id}:${e.startLine}:${endLine}`;
      if (!quote.trim() || seen.has(key)) {
        dropped++; // 빈 줄만 가리키거나 같은 근거가 겹침
        continue;
      }
      seen.add(key);
      // 20줄·2000자 제한으로 끝 줄을 당겼으면 모델이 고른 원래 끝 줄을 남긴다.
      evidence.push(endLine < e.endLine
        ? { artifactId: art.id, startLine: e.startLine, endLine, quote, requestedEndLine: e.endLine }
        : { artifactId: art.id, startLine: e.startLine, endLine, quote });
    }
    output.push({ agendaId, kind: c.kind, text, evidence, needsConfirmation: c.needsConfirmation || evidence.length === 0 });
  }
  return { output, dropped, usage, model, calls };
}
