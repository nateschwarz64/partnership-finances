"use client";
import { useEffect, useState } from "react";
import { closeToast, subscribeToasts } from "@/lib/data";

export function Toaster() {
  const [list, setList] = useState<Parameters<Parameters<typeof subscribeToasts>[0]>[0]>([]);
  useEffect(() => subscribeToasts(setList), []);
  return <div className="toasts">{list.map((t) => (
    <div key={t.id} className="toast" role="status">{t.text}{t.action && <button onClick={() => { closeToast(t.id); t.action!.run(); }}>{t.action.label}</button>}</div>
  ))}</div>;
}

// Spent-vs-month ring: the arc is how much of the fund is spent, the tick is how far through the month we are.
export function FundRing({ pct, pace, color, size = 64 }: { pct: number | null; pace: number; color: string; size?: number }) {
  const r = 26, c = 2 * Math.PI * r, p = Math.max(0, Math.min(pct ?? 0, 100));
  const over = (pct ?? 0) > 100, ahead = pct !== null && pct > pace + 5;
  const a = (pace / 100) * 2 * Math.PI - Math.PI / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={pct === null ? "No budget set" : `${pct}% spent, ${pace}% through the month`}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="var(--gry-s)" strokeWidth="8" />
      <circle cx="32" cy="32" r={r} fill="none" stroke={over ? "var(--red)" : color} strokeWidth="8" strokeLinecap="round"
        strokeDasharray={`${(p / 100) * c} ${c}`} transform="rotate(-90 32 32)" />
      {pace > 0 && pace < 100 && <line x1={32 + 20 * Math.cos(a)} y1={32 + 20 * Math.sin(a)} x2={32 + 33 * Math.cos(a)} y2={32 + 33 * Math.sin(a)} stroke="var(--fg)" strokeWidth="2" />}
      <text x="32" y="36" textAnchor="middle" fontSize="13" fontWeight="800" fill={over ? "var(--red)" : ahead ? "var(--amb)" : "var(--fg)"}>{pct === null ? "–" : `${pct}%`}</text>
    </svg>
  );
}
