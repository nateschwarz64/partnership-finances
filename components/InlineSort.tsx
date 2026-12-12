"use client";
import type { Category, Fund } from "@/lib/types";

// One dropdown on each line: every fund's categories grouped under the fund.
export function InlineSort({ funds, cats, fundId, catId, onPick }: {
  funds: Fund[]; cats: Category[]; fundId: string | null; catId: string | null; onPick: (fund: string, cat: string | null) => void;
}) {
  const value = fundId ? `${fundId}|${catId ?? ""}` : "";
  return (
    <select className="input" style={{ minWidth: 170, maxWidth: 240 }} value={value} onClick={(e) => e.stopPropagation()}
      onChange={(e) => { const [f, c] = e.target.value.split("|"); if (f) onPick(f, c || null); }} aria-label="Fund and category">
      <option value="">Pick a fund…</option>
      {funds.filter((f) => f.kind === "spending").map((f) => (
        <optgroup key={f.id} label={`${f.icon ?? ""} ${f.name}`}>
          {cats.filter((c) => c.fund_id === f.id).map((c) => <option key={c.id} value={`${f.id}|${c.id}`}>{f.name} › {c.name}</option>)}
          {fundId === f.id && !catId && <option value={`${f.id}|`}>{f.name} (no category)</option>}
        </optgroup>
      ))}
      <optgroup label="Other">
        {funds.filter((f) => f.kind !== "spending").flatMap((f) => [
          <option key={f.id} value={`${f.id}|`}>{f.icon} {f.name}</option>,
          ...cats.filter((c) => c.fund_id === f.id).map((c) => <option key={c.id} value={`${f.id}|${c.id}`}>{f.name} › {c.name}</option>),
        ])}
      </optgroup>
    </select>
  );
}
