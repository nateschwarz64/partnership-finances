import { num } from "@/lib/bank";

// One-time: the 2017–2018 giving sheet from Nate's time with ACTS (a name, the amount, how often, notes). It has no dates.
export type SheetCell = string | number | boolean | Date | null;
export type SheetGift = { key: string; name: string; first: string; last: string; amount_cents: number; how: string; monthly: boolean; source: string; memo: string };

const str = (v: SheetCell) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());

// "Smith, John" or "John Smith" or "John & Jane Smith".
export function splitName(s: string): { first: string; last: string } {
  const c = s.indexOf(",");
  if (c > 0) return { first: s.slice(c + 1).trim(), last: s.slice(0, c).trim() };
  const i = s.lastIndexOf(" ");
  return i > 0 ? { first: s.slice(0, i), last: s.slice(i + 1) } : { first: s, last: "" };
}

export function parseOldSheet(rows: SheetCell[][]): SheetGift[] {
  const h = rows.findIndex((r) => r.some((c) => /^first name/i.test(str(c))) && r.some((c) => /actual amount/i.test(str(c))));
  if (h < 0) throw new Error("This doesn't look like the 2017–2018 giving sheet (no First Name / amount columns).");
  const col = (re: RegExp) => rows[h].findIndex((c) => re.test(str(c)));
  const C = { name: col(/^first name/i), amount: col(/actual amount/i), how: col(/dropdown/i), notActs: col(/not come through acts/i),
    offMonthly: col(/monthly amount verified/i), offOnce: col(/one-time amount verified/i), notes: col(/pertinent/i) };
  const get = (r: SheetCell[], i: number) => (i >= 0 ? r[i] ?? null : null);
  const money = (v: SheetCell) => Math.round(Math.abs(typeof v === "number" ? v : num(str(v))) * 100);
  const seen = new Map<string, number>();
  const out: SheetGift[] = [];
  for (const r of rows.slice(h + 1)) {
    const name = str(get(r, C.name));
    const amount_cents = money(get(r, C.amount)) || money(get(r, C.offMonthly)) || money(get(r, C.offOnce));
    if (!name || !amount_cents) continue;
    const { first, last } = splitName(name);
    const how = str(get(r, C.how));
    const monthly = /month/i.test(how) || (!how && !money(get(r, C.amount)) && money(get(r, C.offMonthly)) > 0);
    const base = `old-sheet:${first} ${last}:${amount_cents}`.toLowerCase();
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    const notActs = !!str(get(r, C.notActs));
    const memo = ["From the 2017–18 ACTS sheet (no date on it)", how && !/^(monthly|one[- ]?time)$/i.test(how) ? how : "",
      notActs ? "Not through ACTS" : "", str(get(r, C.notes))].filter(Boolean).join(" · ");
    out.push({ key: n > 1 ? `${base}#${n}` : base, name, first, last, amount_cents, how, monthly, source: notActs ? "Direct (ACTS years)" : "ACTS", memo });
  }
  return out;
}
