"use client";
import { useEffect, useState } from "react";
import type { Category, Fund } from "@/lib/types";

// Two easy boxes: pick the fund, then a category from just that fund.
// Funds without categories (Money in, transfers) save as soon as they're picked.
export function InlineSort({ funds, cats, fundId, catId, onPick }: {
  funds: Fund[]; cats: Category[]; fundId: string | null; catId: string | null; onPick: (fund: string, cat: string | null) => void;
}) {
  const [f, setF] = useState<string>(fundId ?? "");
  useEffect(() => setF(fundId ?? ""), [fundId]);
  const fund = funds.find((x) => x.id === f);
  const list = cats.filter((c) => c.fund_id === f);
  const box = { fontSize: 16, minHeight: 40, padding: "6px 8px" } as const;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  function pickFund(id: string) {
    setF(id);
    const nf = funds.find((x) => x.id === id);
    if (!nf) return;
    const nc = cats.filter((c) => c.fund_id === id);
    if (nf.kind !== "spending" && !nc.length) onPick(id, null);   // e.g. transfers: nothing more to pick
    else if (nc.length === 1) onPick(id, nc[0].id);
  }

  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} onClick={stop}>
      <select className="input" style={{ ...box, flex: "1 1 130px", minWidth: 120 }} value={f} onChange={(e) => pickFund(e.target.value)} aria-label="Fund">
        <option value="">Fund…</option>
        {funds.filter((x) => x.kind === "spending").map((x) => <option key={x.id} value={x.id}>{x.icon} {x.name}</option>)}
        <option disabled>──────</option>
        {funds.filter((x) => x.kind !== "spending").map((x) => <option key={x.id} value={x.id}>{x.icon} {x.name}</option>)}
      </select>
      {fund && list.length > 0 && (
        <select className="input" style={{ ...box, flex: "1 1 150px", minWidth: 130, borderColor: f !== fundId || !catId ? "var(--acc)" : undefined }}
          value={f === fundId ? catId ?? "" : ""} aria-label="Category"
          onChange={(e) => { const v = e.target.value; if (v === "__none") onPick(f, null); else if (v) onPick(f, v); }}>
          <option value="">Category…</option>
          {fund.kind !== "spending" && <option value="__none">No category</option>}
          {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
    </div>
  );
}
