import { money } from "@/lib/format";

export type Utility = { id: string; name: string; unit: string | null; icon: string | null; sort: number; season_name?: string | null; season_months?: number[] | null; default_cents?: number | null };
export type UBill = { id: string; utility_id: string; month: string; amount_cents: number; usage: number | null; peak_cents: number | null; on_peak_usage: number | null; note: string | null };
export type URate = { id: string; utility_id: string; effective_from: string; daily_fee: number; per_unit: number | null; on_peak: number | null; off_peak: number | null; note: string | null };

export const UTIL_COLORS = ["#D69E00", "#E0663D", "#2E7CD6", "#7A8BA8", "#2F9E6E", "#9B59B6"];

export const daysIn = (month: string) => { const d = new Date(`${month}T12:00:00`); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };
const monthName = (m: string) => new Date(`${m}T12:00:00`).toLocaleDateString("en-US", { month: "long" });

// The price list in effect for a bill's month (the earliest one if the bill is older than all of them).
export function rateFor(rates: URate[], utilityId: string, month: string) {
  const list = rates.filter((r) => r.utility_id === utilityId).sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  return [...list].reverse().find((r) => r.effective_from <= month) ?? list[0] ?? null;
}

// A bill is daily fees plus a price per unit. Take the fees out, and what's left per unit is the rate you paid.
export function split(b: UBill, rate: URate | null) {
  const fixed = (rate?.daily_fee ?? 0) * daysIn(b.month);
  const total = b.amount_cents / 100;
  const perUnit = b.usage && b.usage > 0 ? Math.max(0, total - fixed) / b.usage : null;
  return { fixed, perUnit };
}

const dollars = (x: number) => money(Math.round(Math.abs(x) * 100), true);

// Why a bill changed: the part from prices (rate and daily fees) and the part from using more or less.
export function explain(u: Utility, prev: UBill, cur: UBill, rates: URate[], vs: string) {
  const diff = (cur.amount_cents - prev.amount_cents) / 100;
  const icon = u.icon ? `${u.icon} ` : "";
  if (Math.abs(diff) < 1) return `${icon}${u.name} is about the same as ${vs}.`;
  const head = `${icon}${u.name} ${diff > 0 ? "up" : "down"} ${dollars(diff)} from ${vs}`;
  const a = split(prev, rateFor(rates, u.id, prev.month)), b = split(cur, rateFor(rates, u.id, cur.month));
  if (a.perUnit === null || b.perUnit === null || !prev.usage || !cur.usage) return `${head}. Add the usage from the bill to see whether it's the rate or how much you used.`;
  const rateEffect = (b.perUnit - a.perUnit) * prev.usage + (b.fixed - a.fixed);
  const useEffect = (cur.usage - prev.usage) * b.perUnit;
  const parts = [
    Math.abs(rateEffect) >= 1 ? `${dollars(rateEffect)} from ${rateEffect > 0 ? "higher" : "lower"} prices` : null,
    Math.abs(useEffect) >= 1 ? `${dollars(useEffect)} from using ${useEffect > 0 ? "more" : "less"}` : null,
  ].filter(Boolean);
  return parts.length ? `${head}: about ${parts.join(" and ")}.` : `${head}.`;
}

// On-peak electric (5-9 pm weekdays) costs more. How much more this month?
export function peakFact(b: UBill, rate: URate | null) {
  if (b.on_peak_usage && rate?.on_peak && rate.off_peak && b.usage) {
    const extra = b.on_peak_usage * (rate.on_peak - rate.off_peak);
    const pct = Math.round((b.on_peak_usage / b.usage) * 100);
    return `⏰ ${pct}% of your electric was on-peak (5-9 pm weekdays). That cost about ${dollars(extra)} more than using it at other times.`;
  }
  if (b.peak_cents) return `⏰ On-peak charges were ${money(b.peak_cents)} in ${monthName(b.month)}.`;
  return null;
}

// Paste from a spreadsheet: a header row (Month, then one column per utility), then a row per month.
export function parsePaste(text: string, utilities: Utility[]) {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], cols: [] as string[] };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase());
  const monthCol = head.findIndex((h) => /month|date/.test(h));
  const peakCol = head.findIndex((h) => /peak/.test(h));
  const cols = utilities.map((u) => ({ u, i: head.findIndex((h) => h === u.name.toLowerCase()) })).filter((c) => c.i >= 0);
  const rows: { month: string; utility_id: string; amount_cents: number; peak_cents: number | null }[] = [];
  const cents = (v: string | undefined) => { const n = parseFloat((v ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(n) ? Math.round(n * 100) : null; };
  for (const l of lines.slice(1)) {
    const cells = l.split(sep);
    const month = toMonth(cells[monthCol] ?? "");
    if (!month) continue;
    for (const c of cols) {
      const amt = cents(cells[c.i]);
      if (amt === null || amt <= 0) continue;
      const peak = /electric/i.test(c.u.name) && peakCol >= 0 ? cents(cells[peakCol]) : null;
      rows.push({ month, utility_id: c.u.id, amount_cents: amt, peak_cents: peak && peak > 0 ? peak : null });
    }
  }
  return { rows, cols: cols.map((c) => c.u.name) };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function toMonth(v: string): string | null {
  const s = v.trim().toLowerCase();
  let m = s.match(/^(\d{4})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-01`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, "0")}-01`;
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}-01`;
  m = s.match(/^([a-z]{3})[a-z]*[\s\-,']+(\d{2,4})$/);
  if (m && MONTHS.includes(m[1])) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}-01`;
  return null;
}

// Seasons (the Christmas show, summer watering): each season's usage and cost against a normal month.
export const monthNum = (m: string) => Number(m.slice(5, 7));
export function inSeason(u: Utility, m: string) { return !!u.season_months?.includes(monthNum(m)); }
// A season that runs over New Year (Dec + Jan) belongs to the year it started.
export function seasonYear(u: Utility, m: string) {
  const ms = u.season_months ?? [];
  const wraps = ms.includes(12) && ms.includes(1);
  const y = Number(m.slice(0, 4));
  return wraps && monthNum(m) <= 6 ? y - 1 : y;
}
export type Season = { year: number; months: number; cents: number; usage: number | null };
export function seasons(u: Utility, bills: UBill[]) {
  const mine = bills.filter((b) => b.utility_id === u.id).sort((a, b) => a.month.localeCompare(b.month));
  const by = new Map<number, Season>();
  for (const b of mine.filter((b) => inSeason(u, b.month))) {
    const y = seasonYear(u, b.month);
    const s = by.get(y) ?? { year: y, months: 0, cents: 0, usage: 0 };
    s.months++; s.cents += b.amount_cents;
    s.usage = s.usage === null || b.usage === null ? null : s.usage + b.usage;
    by.set(y, s);
  }
  const normal = mine.filter((b) => !inSeason(u, b.month)).slice(-12);
  const nUse = normal.filter((b) => b.usage !== null);
  return {
    list: [...by.values()].sort((a, b) => b.year - a.year),
    normalCents: normal.length ? normal.reduce((s, b) => s + b.amount_cents, 0) / normal.length : null,
    normalUsage: nUse.length ? nUse.reduce((s, b) => s + (b.usage ?? 0), 0) / nUse.length : null,
    normalMonths: normal.length,
  };
}
export const seasonLabel = (u: Utility, year: number) => {
  const ms = u.season_months ?? [];
  return ms.includes(12) && ms.includes(1) ? `${year}-${String(year + 1).slice(2)}` : String(year);
};
