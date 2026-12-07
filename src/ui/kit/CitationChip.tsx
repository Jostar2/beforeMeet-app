"use client";
// 쓰임새: 근거 인용 "역할 · 이름 · #번호". 상자 없는 작은 링크 글자이고, 누르면 공유된 문장만 펼친다.
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import type { RefView } from "@/domain/view-types";
import { CARD_KIND_LABEL } from "../labels";
import styles from "./CitationChip.module.css";

export interface CitationChipProps {
  /** view.refIndex[refKey(ref)]. 없으면(지워졌거나 볼 수 없음) "인용 대상 없음"으로 그린다. */
  citation: RefView | undefined;
  /**
   * 원문 링크. 그 카드의 소유자에게만 넘긴다(작업물은 소유자만 본다). 다른 사람에게는 넘기지 않는다.
   */
  sourceLink?: ReactNode;
  /** 펼친 문장 아래 출처 표시(OriginTag, 확정한 사람·시각). 공유 카드일 때 넘긴다. */
  origin?: ReactNode;
  defaultOpen?: boolean;
}

const KIND_LABEL: Record<RefView["kind"], string> = { ...CARD_KIND_LABEL, answer: "사례 답", paraphrase: "바꿔 말하기" };

/**
 * 인용 칩: "역할 · 이름 · 라벨". 누르면 공유된 문장만 펼친다(disclosure).
 * 인용 뒤 카드가 바뀌었으면 "내용 바뀜", 철회됐으면 "[철회됨]"을 칩에 바로 보인다.
 */
export function CitationChip({ citation, sourceLink, origin, defaultOpen = false }: CitationChipProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  if (!citation) {
    return (
      <span className={styles.wrap}>
        <span className={[styles.chip, styles.missing].join(" ")}>인용 대상 없음</span>
      </span>
    );
  }

  const who = `${citation.roleLabel} · ${citation.authorName} · ${citation.label}`;
  return (
    <span className={styles.wrap}>
      <button
        type="button"
        className={styles.chip}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.who}>{citation.roleLabel} · {citation.authorName} · <span className={styles.label}>{citation.label}</span></span>
        <Flags withdrawn={citation.withdrawn} stale={citation.stale} />
        <ChevronDown size={12} className={styles.chevron} aria-hidden="true" />
      </button>
      <span id={panelId} className={styles.panel} hidden={!open} role="group" aria-label={`${who} ${KIND_LABEL[citation.kind]}`}>
        <CitationBody citation={citation} />
        {origin ? <span className={styles.source}>{origin}</span> : null}
        {sourceLink ? <span className={styles.source}>{sourceLink}</span> : null}
      </span>
    </span>
  );
}

/** 펼친 문장(종류는 보조기기에만) + 인용 뒤 바뀌었으면 판 안내. CitationChip·OwnCitations가 같이 쓴다. */
function CitationBody({ citation }: { citation: RefView }) {
  return (
    <>
      <span className="sr-only">{KIND_LABEL[citation.kind]}: </span>
      <q className={styles.quote}>{citation.text}</q>
      {!citation.withdrawn && citation.stale ? (
        <span className={styles.note}>
          인용한 때(판 {citation.ref.revision}) 뒤로 내용이 바뀌었습니다. 지금 문장은 판 {citation.currentRevision}입니다.
        </span>
      ) : null}
    </>
  );
}

function Flags({ withdrawn, stale }: { withdrawn: boolean; stale: boolean }) {
  return (
    <>
      {withdrawn ? <span className={[styles.flag, styles.withdrawn].join(" ")}>[철회됨]</span> : null}
      {!withdrawn && stale ? <span className={[styles.flag, styles.stale].join(" ")}>내용 바뀜</span> : null}
    </>
  );
}

export interface OwnCitationsProps {
  /** 카드 주인(답한 사람) 자신의 카드 인용들. 모두 같은 사람(authorId)이고 볼 수 있는 것만 넘긴다. */
  citations: RefView[];
  /** 보이는 글자: 하나면 "근거 카드 #3", 여럿이면 "근거 카드 2장" */
  summary: string;
}

/**
 * 카드 주인 자신의 카드를 가리키는 인용(사례 답 카드 안). 카드 머리에 역할·이름이 이미 있으니 보이는 글자에서 빼고
 * 무엇을 여는지만 회색 밑줄 글자 버튼 하나로 둔다(코랄은 행동·갈림에만). 여럿이면 한 줄을 펼쳐 모두 보인다.
 * 펼친 문장·판 안내·[철회됨]/내용 바뀜은 CitationChip과 같고, 접근 가능한 이름은 "역할 · 이름 · …"을 그대로 앞에 둔다.
 * 원문 링크·출처는 넘기지 않는다(쓰는 곳인 사례 답 카드의 칩도 넘기지 않았다).
 */
export function OwnCitations({ citations, summary }: OwnCitationsProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const first = citations[0];
  if (!first) return null;
  const owner = `${first.roleLabel} · ${first.authorName} · `;
  const many = citations.length > 1;
  return (
    <span className={styles.wrap}>
      <button
        type="button"
        className={[styles.chip, styles.own].join(" ")}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sr-only">{owner}</span>
        <span className={styles.ownText}>{summary}</span>
        <Flags withdrawn={citations.some((x) => x.withdrawn)} stale={citations.some((x) => !x.withdrawn && x.stale)} />
        <ChevronDown size={12} className={styles.chevron} aria-hidden="true" />
      </button>
      <span id={panelId} className={styles.ownPanels} hidden={!open}>
        {citations.map((citation) => (
          <span key={citation.ref.id} className={styles.panel} role="group" aria-label={`${owner}${citation.label} ${KIND_LABEL[citation.kind]}`}>
            {many ? (
              <span className={styles.ownLabel}>
                <span className={styles.label}>{citation.label}</span>
                <Flags withdrawn={citation.withdrawn} stale={citation.stale} />
              </span>
            ) : null}
            <CitationBody citation={citation} />
          </span>
        ))}
      </span>
    </span>
  );
}

/** 칩 여러 개를 줄 바꿈하며 나열 */
export function CitationList({ children, label = "근거" }: { children: ReactNode; label?: string }) {
  return <span role="group" aria-label={label} className={styles.list}>{children}</span>;
}
