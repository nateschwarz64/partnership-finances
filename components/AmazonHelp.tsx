"use client";
import { toast } from "@/lib/data";
import type { Tx } from "@/lib/types";

export const isAmazon = (t: Pick<Tx, "payee_key" | "description">) => /amazon|amzn/i.test(`${t.payee_key} ${t.description}`);

// Find an Amazon charge in your order history: copy the exact total, open your orders, Cmd+F / Find, paste.
export function AmazonHelp({ tx }: { tx: Tx }) {
  if (!isAmazon(tx) || tx.amount_cents >= 0) return null;
  const amt = (Math.abs(tx.amount_cents) / 100).toFixed(2);
  return (
    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <button className="btn ghost sm" onClick={() => navigator.clipboard.writeText(amt).then(() => toast(`Copied ${amt}`), () => toast(amt))}>📋 Copy {amt}</button>
      <a className="btn ghost sm" href="https://www.amazon.com/gp/css/order-history" target="_blank" rel="noreferrer">Amazon orders ↗</a>
    </span>
  );
}
