"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { CalendarMonth } from "@/lib/journal";
import { calendarWeeks, jaMonthLabel, shiftMonth } from "@/lib/journal-core";
import { monthCalendar } from "../actions";
import { ChevronLeft, ChevronRight } from "./glyphs";

const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];

/**
 * The archive's calendar (Hobonichi week, Monday first): days with an entry filled with paper,
 * today in ink; a filled day opens that day's newest entry. The streak is only this fill,
 * never a count to keep up (plan 11, "Not doing").
 */
export function MiniCalendar({ initial, today, large = false }: { initial: CalendarMonth; today: string; large?: boolean }) {
  const [month, setMonth] = useState(initial);
  const [pending, startTransition] = useTransition();
  const filled = new Map(month.days.map((d) => [d.date, d.id]));
  const thisMonth = today.slice(0, 7);

  function go(delta: number) {
    const key = shiftMonth(month.key, delta);
    startTransition(async () => {
      const r = await monthCalendar(key);
      if (r.ok) setMonth({ key: r.key, days: r.days });
    });
  }

  const cell = large ? "h-[30px] rounded-[15px] text-[11px]" : "h-5 rounded-[10px] text-[10px]";
  return (
    <div className={`flex flex-col ${pending ? "opacity-60" : ""} transition-opacity duration-200`}>
      <div className={`flex items-center justify-between ${large ? "mb-2" : "mb-1"}`}>
        <span className={`j-klee text-ink ${large ? "text-[16px]" : "text-[13px]"}`}>{jaMonthLabel(month.key, large)}</span>
        <span className="flex items-center gap-1 text-ink-soft">
          {large && <span className="mr-1 text-[12px]">{month.days.length}日 書いた</span>}
          <button type="button" onClick={() => go(-1)} aria-label="Previous month" className="flex size-8 items-center justify-center rounded-full hover:text-ink">
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={month.key >= thisMonth}
            aria-label="Next month"
            className="flex size-8 items-center justify-center rounded-full hover:text-ink disabled:opacity-30"
          >
            <ChevronRight size={14} />
          </button>
        </span>
      </div>
      <div role="grid" aria-label={jaMonthLabel(month.key)} className={`grid grid-cols-7 text-center text-ink-soft ${large ? "gap-1" : "gap-0.5"}`}>
        <div role="row" className="contents">
          {WEEKDAYS.map((w) => (
            <span key={w} role="columnheader" className={`${large ? "text-[11px]" : "text-[10px]"} ${w === "日" ? "text-shu-small" : ""}`}>
              {w}
            </span>
          ))}
        </div>
        {calendarWeeks(month.key).map((week, wi) => (
          <div role="row" key={wi} className="contents">
            {week.map((day, di) => {
              if (!day) return <span key={di} role="gridcell" className={cell} />;
              const n = Number(day.slice(8));
              const id = filled.get(day);
              const isToday = day === today;
              const look = isToday ? "bg-ink text-paper" : id ? (large ? "bg-paper-2 text-ink" : "bg-paper text-ink") : "";
              const href = id ? `/journal/${id}` : isToday ? "/journal" : null;
              return (
                <span key={di} role="gridcell" className="flex">
                  {href ? (
                    <Link
                      href={href}
                      aria-label={`${day}${id ? "" : " (today)"}`}
                      className={`flex w-full items-center justify-center ${cell} ${look} transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-ai-ink`}
                    >
                      {n}
                    </Link>
                  ) : (
                    <span className={`flex w-full items-center justify-center ${cell}`}>{n}</span>
                  )}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
