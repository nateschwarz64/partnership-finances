import type { FundMonth } from "@/lib/types";

export type Fit = { kind: "fits" | "over" | "under" | "new"; text: string; suggest: number | null };

// How well a fund's budget matched real life over the last (up to) 6 finished months.
export function checkup(history: FundMonth[]): Fit {
  const months = history.filter((h) => h.budget_cents > 0 || h.spent_cents > 0);
  if (months.length < 3) return { kind: "new", text: "Not enough months yet", suggest: null };
  const over = months.filter((h) => h.spent_cents > h.budget_cents * 1.05).length;
  const under = months.filter((h) => h.spent_cents < h.budget_cents * 0.8).length;
  const sorted = months.map((h) => h.spent_cents).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const suggest = Math.round(median / 1000) * 1000; // nearest $10
  const n = months.length;
  if (over >= Math.ceil(n / 2)) return { kind: "over", text: `Over ${over} of ${n} months · rethink`, suggest };
  if (under >= Math.ceil((n * 2) / 3)) return { kind: "under", text: `Under ${under} of ${n} months · could lower`, suggest };
  return { kind: "fits", text: "Budget fits", suggest: null };
}
