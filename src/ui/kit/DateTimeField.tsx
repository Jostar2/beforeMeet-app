"use client";

import { CalendarDays, ChevronLeft, ChevronRight, CircleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "./Button";
import { AnchoredLayer } from "./Layer";
import field from "./Field.module.css";
import styles from "./DateTimeField.module.css";

type CalendarDate = { year: number; month: number; day: number };
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (value: number) => String(value).padStart(2, "0");
const dateKey = ({ year, month, day }: CalendarDate) => `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
const sameDate = (a: CalendarDate | null, b: CalendarDate) => a !== null && dateKey(a) === dateKey(b);
const daysInMonth = (year: number, month: number) => [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

// Calendar arithmetic uses UTC only; it never interprets the user's wall-clock time.
function utcDate(date: CalendarDate) {
  const result = new Date(0);
  result.setUTCFullYear(date.year, date.month - 1, date.day);
  result.setUTCHours(0, 0, 0, 0);
  return result;
}
function fromDate(date: Date): CalendarDate {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}
function addDays(date: CalendarDate, offset: number): CalendarDate {
  const result = utcDate(date);
  result.setUTCDate(result.getUTCDate() + offset);
  return fromDate(result);
}
function shiftMonth(date: CalendarDate, offset: number): CalendarDate {
  const index = Math.max(12, Math.min(9999 * 12 + 11, date.year * 12 + date.month - 1 + offset));
  const year = Math.floor(index / 12);
  const month = index % 12 + 1;
  return { year, month, day: Math.min(date.day, daysInMonth(year, month)) };
}
function parseDate(value: string): CalendarDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = { year: Number(y), month: Number(m), day: Number(d) };
  return date.year >= 1 && date.month >= 1 && date.month <= 12 && date.day >= 1 && date.day <= daysInMonth(date.year, date.month) ? date : null;
}
const validTime = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function parseValue(value: string, withTime: boolean): CalendarDate | null {
  if (!withTime) return parseDate(value);
  const parts = value.split("T");
  return parts.length === 2 && validTime(parts[1]) ? parseDate(parts[0]) : null;
}
function todayDate(): CalendarDate {
  // The application labels its meeting dates as Seoul time, independent of the browser timezone.
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date());
  const number = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: number("year"), month: number("month"), day: number("day") };
}
const dateLabel = (date: CalendarDate) => `${date.year}년 ${date.month}월 ${date.day}일`;

export interface DateTimeFieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  id?: string;
  className?: string;
  value: string;
  onValueChange: (value: string) => void;
  withTime?: boolean;
  disabled?: boolean;
}

/** Editable wall-clock value; the calendar keeps its draft private until Apply. */
export function DateTimeField({ label, hint, error, optional, id, className, value, onValueChange, withTime = true, disabled }: DateTimeFieldProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const layerId = `${controlId}-calendar`;
  const headingId = `${controlId}-month`;
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const dayRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const [selected, setSelected] = useState<CalendarDate | null>(null);
  const [focused, setFocused] = useState<CalendarDate>(() => todayDate());
  const [month, setMonth] = useState<CalendarDate>(() => todayDate());
  const [time, setTime] = useState("09:00");
  const today = todayDate();
  const invalidValue = value !== "" && !parseValue(value, withTime);
  const formatError = withTime ? "실제 날짜와 시각을 YYYY-MM-DD HH:mm 형식으로 입력하세요." : "실제 날짜를 YYYY-MM-DD 형식으로 입력하세요.";
  const visibleError = error || (touched && invalidValue ? formatError : null);
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = visibleError ? `${controlId}-error` : undefined;
  const timeInvalid = selected !== null && withTime && !validTime(time);

  useEffect(() => {
    inputRef.current?.setCustomValidity(invalidValue ? formatError : "");
  }, [invalidValue, formatError]);

  useEffect(() => {
    if (!open || !pendingFocus.current) return;
    const frame = requestAnimationFrame(() => {
      dayRefs.current.get(dateKey(focused))?.focus();
      pendingFocus.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, focused]);

  function close(restoreFocus = true) {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }
  function showCalendar() {
    const current = parseValue(value, withTime);
    const start = current ?? todayDate();
    setSelected(current);
    setFocused(start);
    setMonth(start);
    setTime(current && withTime ? value.split("T")[1] : "09:00");
    pendingFocus.current = true;
    setOpen(true);
  }
  function focusDate(next: CalendarDate) {
    if (next.year < 1 || next.year > 9999) return;
    pendingFocus.current = true;
    setFocused(next);
    setMonth(next);
  }
  function onDayKeyDown(event: KeyboardEvent<HTMLButtonElement>, date: CalendarDate) {
    const weekday = utcDate(date).getUTCDay();
    let next: CalendarDate | undefined;
    switch (event.key) {
      case "ArrowLeft": next = addDays(date, -1); break;
      case "ArrowRight": next = addDays(date, 1); break;
      case "ArrowUp": next = addDays(date, -7); break;
      case "ArrowDown": next = addDays(date, 7); break;
      case "Home": next = addDays(date, -weekday); break;
      case "End": next = addDays(date, 6 - weekday); break;
      case "PageUp": next = shiftMonth(date, event.shiftKey ? -12 : -1); break;
      case "PageDown": next = shiftMonth(date, event.shiftKey ? 12 : 1); break;
    }
    if (next) { event.preventDefault(); event.stopPropagation(); focusDate(next); }
  }
  function onCalendarKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); close();
      return;
    }
    if (event.key !== "Tab") return;
    // This dialog owns its focus cycle, including when portalled into another dialog.
    event.stopPropagation();
    const controls = Array.from(calendarRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), [tabindex="0"]',
    ) ?? []).filter((element) => element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus();
    }
  }
  function moveMonth(offset: number) {
    const next = shiftMonth(month, offset);
    setMonth(next);
    setFocused(next);
  }
  function apply() {
    if (timeInvalid) return;
    onValueChange(selected ? `${dateKey(selected)}${withTime ? `T${time}` : ""}` : "");
    setTouched(false);
    close();
  }

  const first = { year: month.year, month: month.month, day: 1 };
  const gridStart = addDays(first, -utcDate(first).getUTCDay());
  const dates = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));

  return (
    <div className={[field.field, className].filter(Boolean).join(" ")}>
      <label className={field.label} htmlFor={controlId}>{label}{optional ? <span className={field.optional}>(선택)</span> : null}</label>
      <div className={styles.inputWrap}>
        <input ref={inputRef} id={controlId} className={`${field.control} ${styles.input}`} type="text" value={value.replace("T", " ")}
          placeholder={withTime ? "YYYY-MM-DD HH:mm" : "YYYY-MM-DD"} disabled={disabled} autoComplete="off" spellCheck={false}
          aria-invalid={visibleError ? true : undefined} aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
          onChange={(event) => { const raw = event.target.value.trimStart(); onValueChange(withTime ? raw.replace(/\s+/, "T") : raw); }} onBlur={() => setTouched(true)}
          onInvalid={(event) => { event.preventDefault(); setTouched(true); }} onKeyDown={(event) => { if (event.altKey && event.key === "ArrowDown") { event.preventDefault(); showCalendar(); } }} />
        <button ref={triggerRef} type="button" className={styles.calendarButton} aria-label={`${label} 달력 열기`} aria-haspopup="dialog"
          aria-expanded={open} aria-controls={open ? layerId : undefined} disabled={disabled} onClick={() => open ? close() : showCalendar()}>
          <CalendarDays size={18} aria-hidden="true" />
        </button>
      </div>
      {hint ? <p id={hintId} className={field.hint}>{hint}</p> : null}
      {visibleError ? <p id={errorId} className={field.error}><CircleAlert size={14} aria-hidden="true" />{visibleError}</p> : null}
      <AnchoredLayer open={open} anchorRef={triggerRef} onClose={close} id={layerId} role="dialog" aria-label={`${label} 날짜 선택`} className={styles.layer} align="end" matchWidth={false} maxHeight={540}>
        <div ref={calendarRef} className={styles.calendar} onKeyDown={onCalendarKeyDown}>
          <div className={styles.header}>
            <button type="button" className={styles.iconButton} aria-label="이전 달" disabled={month.year === 1 && month.month === 1} onClick={() => moveMonth(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
            <h2 id={headingId} aria-live="polite">{month.year}년 {month.month}월</h2>
            <button type="button" className={styles.iconButton} aria-label="다음 달" disabled={month.year === 9999 && month.month === 12} onClick={() => moveMonth(1)}><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
          <div role="grid" aria-labelledby={headingId} className={styles.grid}>
            <div role="row" className={styles.week}>
              {WEEKDAYS.map((day) => <span role="columnheader" className={styles.weekday} key={day}>{day}</span>)}
            </div>
            {Array.from({ length: 6 }, (_, week) => <div role="row" className={styles.week} key={week}>
              {dates.slice(week * 7, week * 7 + 7).map((date) => <div role="gridcell" aria-selected={sameDate(selected, date)} className={styles.cell} key={dateKey(date)}>
                <button type="button" ref={(element) => { if (element) dayRefs.current.set(dateKey(date), element); else dayRefs.current.delete(dateKey(date)); }}
                  className={styles.day} tabIndex={sameDate(focused, date) ? 0 : -1} aria-label={dateLabel(date)} aria-current={sameDate(today, date) ? "date" : undefined}
                  data-outside={date.month !== month.month || undefined} data-selected={sameDate(selected, date) || undefined}
                  disabled={date.year < 1 || date.year > 9999} onKeyDown={(event) => onDayKeyDown(event, date)}
                  onFocus={() => setFocused(date)} onClick={() => { setSelected(date); setFocused(date); setMonth(date); }}>{date.day}</button>
              </div>)}
            </div>)}
          </div>
          {withTime ? <div className={styles.timeRow}>
            <label htmlFor={`${controlId}-time`}>시간 <span>24시간</span></label>
            <input id={`${controlId}-time`} aria-label="시간 (24시간)" type="text" inputMode="numeric" placeholder="HH:mm" value={time} maxLength={5}
              aria-invalid={timeInvalid || undefined} aria-describedby={timeInvalid ? `${controlId}-time-error` : undefined}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); apply(); } }}
              onChange={(event) => { const raw = event.target.value.replace(/[^\d:]/g, ""); setTime(!raw.includes(":") && raw.length > 2 ? `${raw.slice(0, 2)}:${raw.slice(2, 4)}` : raw); }} />
            {timeInvalid ? <p id={`${controlId}-time-error`} className={styles.timeError}>00:00~23:59로 입력하세요.</p> : null}
          </div> : null}
          <div className={styles.footer}>
            <div className={styles.quickActions}>
              <Button variant="ghost" size="sm" onClick={() => { const next = todayDate(); setSelected(next); setMonth(next); setFocused(next); }}>오늘</Button>
              <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>지우기</Button>
            </div>
            <div className={styles.commitActions}>
              <Button variant="ghost" size="sm" onClick={() => close()}>취소</Button>
              <Button variant="primary" size="sm" disabled={timeInvalid} onClick={apply}>적용</Button>
            </div>
          </div>
        </div>
      </AnchoredLayer>
    </div>
  );
}
