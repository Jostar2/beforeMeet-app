"use client";
import { useEffect, useId, useRef, useState, type HTMLAttributes } from "react";
import { AnchoredLayer } from "./Layer";
import styles from "./Tooltip.module.css";

/** 별도 레이아웃 wrapper 없이 기존 트리거에 연결한다. */
export function useTooltip<T extends HTMLElement>(content?: string, describedBy?: string, describe = true) {
  const anchorRef = useRef<T>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const visible = !!content && open;
  function clearTimer() { if (timer.current) clearTimeout(timer.current); timer.current = null; }
  function close() { clearTimer(); setOpen(false); }
  function show(delayed = false) {
    clearTimer();
    if (!content) return;
    if (delayed) timer.current = setTimeout(() => setOpen(true), 300);
    else setOpen(true);
  }
  function scheduleClose() { clearTimer(); timer.current = setTimeout(() => setOpen(false), 120); }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const triggerProps: HTMLAttributes<T> = {
    "aria-describedby": [describedBy, visible && describe ? id : undefined].filter(Boolean).join(" ") || undefined,
    onPointerEnter: () => show(true),
    onPointerLeave: scheduleClose,
    onFocus: () => show(),
    onBlur: close,
    onPointerDown: close,
  };
  const tooltip = <AnchoredLayer open={visible} anchorRef={anchorRef} onClose={close} id={id} role="tooltip"
    popoverMode="manual" matchWidth={false} maxWidth={320} className={styles.tooltip}
    onPointerEnter={() => { clearTimer(); setOpen(true); }} onPointerLeave={scheduleClose}>
    {content}
  </AnchoredLayer>;
  return { anchorRef, triggerProps, tooltip };
}

/** 기존 span의 자리에 사용한다. 설명이 있는 글자만 키보드로 접근할 수 있다. */
export function TooltipText({ title, children, className, tabIndex, describe = title !== children, ...rest }: HTMLAttributes<HTMLSpanElement> & { describe?: boolean }) {
  const { anchorRef, triggerProps, tooltip } = useTooltip<HTMLSpanElement>(title, rest["aria-describedby"], describe);
  return <>
    <span {...rest} {...triggerProps} ref={anchorRef} className={className} tabIndex={tabIndex ?? (title ? 0 : undefined)}>{children}</span>
    {tooltip}
  </>;
}
