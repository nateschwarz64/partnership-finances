"use client";
import type { Category } from "@/lib/types";

// One-tap buttons for occasion categories (Date Night): sorts there without changing how the store is usually sorted.
export function Occasions({ cats, onPick, size = "sm" }: { cats: Category[]; onPick: (fund: string, cat: string) => void; size?: "sm" | "" }) {
  const list = cats.filter((c) => c.occasion);
  return <>{list.map((c) => (
    <button key={c.id} className={`btn ${size} ghost`} onClick={(e) => { e.stopPropagation(); onPick(c.fund_id, c.id); }}>💕 {c.name}</button>
  ))}</>;
}
