"use client";
// 쓰임새: 되돌리기 어려운 동작의 확인(강제 공개, 기각, 삭제)과 짧은 입력. 네이티브 <dialog>.
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useId, useRef } from "react";
import { Button } from "./Button";
import styles from "./Dialog.module.css";

export interface DialogProps {
  open: boolean;
  title: string;
  /** 무슨 일이 일어나는지 한두 문장 */
  description?: ReactNode;
  /** 사유 입력 등 추가 내용 */
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** danger: 되돌리기 어려운 동작(강제 공개, 기각, 삭제). 확인 버튼이 빨간 테두리가 되고 처음 포커스는 취소에 간다. */
  tone?: "default" | "danger";
  confirmDisabled?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  /** Esc, 바깥 누름, 취소 버튼. 진행 중(loading)에는 부르지 않는다. */
  onCancel: () => void;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 확인 대화상자. 네이티브 <dialog>.showModal()을 써서 바깥을 inert로 만들고, Tab은 안에서 돈다.
 * 닫히면 연 요소로 포커스를 돌려준다.
 */
export function Dialog({ open, title, description, children, confirmLabel, cancelLabel = "취소", tone = "default", confirmDisabled, loading, onConfirm, onCancel }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const backdropDown = useRef(false);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      backdropDown.current = false;
      dlg.showModal();
      if (tone === "danger") {
        cancelRef.current?.focus();
      } else {
        const auto = dlg.querySelector<HTMLElement>("[autofocus]");
        const first = auto ?? Array.from(dlg.querySelectorAll<HTMLElement>(FOCUSABLE)).find((el) => el.getClientRects().length > 0) ?? cancelRef.current ?? dlg;
        if (document.activeElement !== first) first.focus();
      }
    } else if (!open && dlg.open) {
      backdropDown.current = false;
      dlg.close();
      opener.current?.focus();
      opener.current = null;
    }
  }, [open, tone]);

  // 열린 채로 사라지면(화면 이동) 포커스만 돌려준다.
  useEffect(() => () => { opener.current?.focus(); }, []);

  // Keep the focused field above the fixed action row after a viewport resize.
  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body) return;
    function revealFocus() {
      const active = document.activeElement;
      if (!body || !(active instanceof HTMLElement) || !body.contains(active)) return;
      const field = active.getBoundingClientRect();
      const viewport = body.getBoundingClientRect();
      if (field.top < viewport.top + 8) body.scrollTop -= viewport.top + 8 - field.top;
      else if (field.bottom > viewport.bottom - 8) body.scrollTop += field.bottom - viewport.bottom + 8;
    }
    const observer = new ResizeObserver(revealFocus);
    observer.observe(body);
    body.addEventListener("focusin", revealFocus);
    return () => { observer.disconnect(); body.removeEventListener("focusin", revealFocus); };
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.key !== "Tab" || !ref.current) return;
    const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => { e.preventDefault(); if (!loading) onCancel(); }}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => { backdropDown.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const isBackdrop = backdropDown.current && e.target === e.currentTarget;
        backdropDown.current = false;
        if (isBackdrop && !loading) onCancel();
      }}
    >
      {open ? (
        <>
          <div ref={bodyRef} className={styles.body}>
            <h2 id={titleId}>{title}</h2>
            {description ? <div id={descId} className={styles.desc}>{description}</div> : null}
            {children}
          </div>
          <div className={styles.footer}>
            <Button ref={cancelRef} variant="ghost" onClick={onCancel} disabled={loading} autoFocus={tone === "danger"}>{cancelLabel}</Button>
            <Button variant={tone === "danger" ? "danger" : "primary"} onClick={onConfirm} disabled={confirmDisabled} loading={loading}>{confirmLabel}</Button>
          </div>
        </>
      ) : null}
    </dialog>
  );
}
