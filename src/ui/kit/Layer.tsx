"use client";
import { useLayoutEffect, useRef, useState, type HTMLAttributes, type RefObject } from "react";
import { createPortal } from "react-dom";
import styles from "./Layer.module.css";

export interface AnchoredLayerProps extends HTMLAttributes<HTMLDivElement> {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: (restoreFocus?: boolean) => void;
  align?: "start" | "end";
  matchWidth?: boolean;
  contentRef?: RefObject<HTMLDivElement | null>;
  maxHeight?: number;
  maxWidth?: number;
  popoverMode?: "auto" | "manual";
}

const activeLayers: HTMLElement[] = [];

/** Shared top-layer geometry. A modal's popup stays inside its non-inert subtree. */
export function AnchoredLayer({ open, ...props }: AnchoredLayerProps) {
  return open ? <LayerContent {...props} /> : null;
}

function LayerContent({ anchorRef, onClose, align = "start", matchWidth = true, maxHeight = 360, maxWidth, popoverMode = "auto", contentRef, className, children, ...rest }: Omit<AnchoredLayerProps, "open">) {
  const internalRef = useRef<HTMLDivElement>(null);
  const ref = contentRef ?? internalRef;
  const [host, setHost] = useState<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    // The portal's DOM host is only known after the anchor mounts, before paint.
    setHost(anchorRef.current?.closest("dialog") ?? document.body);
  }, [anchorRef]);

  useLayoutEffect(() => {
    const layer = ref.current;
    const anchor = anchorRef.current;
    if (!layer || !anchor) return;
    let disposed = false;
    function place() {
      if (!layer || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const edge = 12;
      const gap = 8;
      const viewport = window.visualViewport;
      const width = viewport?.width ?? document.documentElement.clientWidth;
      const height = viewport?.height ?? window.innerHeight;
      const x = viewport?.offsetLeft ?? 0;
      const y = viewport?.offsetTop ?? 0;
      const widthLimit = Math.max(0, Math.min(maxWidth ?? Infinity, width - edge * 2));
      layer.style.maxWidth = `${widthLimit}px`;
      if (matchWidth) layer.style.width = `${Math.min(rect.width, widthLimit)}px`;
      const below = y + height - rect.bottom - gap - edge;
      const above = rect.top - y - gap - edge;
      const desired = Math.min(layer.scrollHeight + 2, maxHeight);
      const upward = below < desired && above > below;
      // If neither side fits, shift the whole popup into the viewport before
      // making its contents scroll (especially a calendar's Apply footer).
      const available = Math.max(above, below) < desired ? height - edge * 2 : upward ? above : below;
      layer.style.maxHeight = `${Math.max(80, Math.min(maxHeight, available))}px`;
      const box = layer.getBoundingClientRect();
      const left = align === "end" ? rect.right - box.width : rect.left;
      layer.style.left = `${Math.max(x + edge, Math.min(left, x + width - box.width - edge))}px`;
      const top = upward ? rect.top - box.height - gap : rect.bottom + gap;
      layer.style.top = `${Math.max(y + edge, Math.min(top, y + height - box.height - edge))}px`;
      layer.dataset.side = upward ? "top" : "bottom";
      layer.style.visibility = "visible";
    }
    const onToggle = (event: Event) => {
      if (!disposed && (event as ToggleEvent).newState === "closed") closeRef.current(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (activeLayers.at(-1) !== layer) return;
      const target = event.target as Node;
      if (!layer.contains(target) && !anchor.contains(target)) closeRef.current(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || activeLayers.at(-1) !== layer) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current(true);
    };
    layer.addEventListener("toggle", onToggle);
    activeLayers.push(layer);
    if (typeof layer.showPopover === "function") layer.showPopover();
    else layer.setAttribute("data-fallback-open", "true");
    place();
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(layer);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      disposed = true;
      const index = activeLayers.indexOf(layer);
      if (index >= 0) activeLayers.splice(index, 1);
      observer.disconnect();
      layer.removeEventListener("toggle", onToggle);
      if (typeof layer.hidePopover === "function" && layer.matches(":popover-open")) layer.hidePopover();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [host, anchorRef, ref, align, matchWidth, maxHeight, maxWidth, popoverMode]);

  if (!host) return null;
  return createPortal(<div {...rest} ref={ref} popover={popoverMode} className={[styles.layer, className].filter(Boolean).join(" ")}>{children}</div>, host);
}
