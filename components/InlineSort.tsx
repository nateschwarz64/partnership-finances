"use client";
import { useEffect, useState } from "react";
import type { Category, Fund } from "@/lib/types";
import { childFunds, firstCat, topFunds } from "@/lib/funds";

// Two easy boxes: pick the fund, then a category from just that fund.
// Funds without categories (Money in, transfers) save as soon as they're picked.
export function InlineSort({ funds, cats, fundId, catId, onPick }: {
  funds: Fund[]; cats: Category[]; fundId: string | null; catId: string | null; onPick: (fund: string, cat: string | null) => void;
}) {
  // A fund that lives under another (personal money under Fun) shows as its parent, then itself in the second box.
  const top = (id: string | null) => funds.find((x) => x.id === id)?.parent_id ?? id ?? "";
  const [f, setF] = useState<string>(top(fundId));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setF(top(fundId)), [fundId, funds]);
  const fund = funds.find((x) => x.id === f);
  const list = cats.filter((c) => c.fund_id === f);
  const kids = childFunds(funds, f);
  const shown = !fundId || top(fundId) !== f ? "" : fundId !== f ? `fund:${fundId}` : catId ?? "";
  const box = { fontSize: 16, minHeight: 40, padding: "6px 8px" } as const;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  function pickFund(id: string) {
    setF(id);
    const nf = funds.find((x) => x.id === id);
    if (!nf) return;
    const nc = cats.filter((c) => c.fund_id === id);
    if (nf.kind !== "spending" && !nc.length) onPick(id, null);   // e.g. transfers: nothing more to pick
    else if (nc.length === 1 && !childFunds(funds, id).length) onPick(id, nc[0].id);
  }

  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} onClick={stop}>
      <select className="input" style={{ ...box, flex: "1 1 130px", minWidth: 120 }} value={f} onChange={(e) => pickFund(e.target.value)} aria-label="Fund">
        <option value="">Fund…</option>
        {topFunds(funds).filter((x) => x.kind === "spending").map((x) => <option key={x.id} value={x.id}>{x.icon} {x.name}</option>)}
        <option disabled>──────</option>
        {topFunds(funds).filter((x) => x.kind !== "spending").map((x) => <option key={x.id} value={x.id}>{x.icon} {x.name}</option>)}
      </select>
      {fund && (list.length > 0 || kids.length > 0) && (
        <select className="input" style={{ ...box, flex: "1 1 150px", minWidth: 130, borderColor: !shown ? "var(--acc)" : undefined }}
          value={shown} aria-label="Category"
          onChange={(e) => { const v = e.target.value; if (v === "__none") onPick(f, null); else if (v.startsWith("fund:")) onPick(v.slice(5), firstCat(cats, v.slice(5))); else if (v) onPick(f, v); }}>
          <option value="">Category…</option>
          {fund.kind !== "spending" && <option value="__none">No category</option>}
          {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          {kids.map((k) => <option key={k.id} value={`fund:${k.id}`}>{k.icon} {k.name}</option>)}
        </select>
      )}
    </div>
  );
}
