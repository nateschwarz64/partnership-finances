import type { Fund } from "@/lib/types";

export type Move = { from: string; to: string; amount_cents: number; note?: string };
export type Slack = { fund: Fund; cents: number };

export const round5Down = (c: number) => Math.floor(c / 500) * 500;
export const round5Up = (c: number) => Math.ceil(c / 500) * 500;

// Where spare money goes, in the order you picked.
export const targets = (funds: Fund[]) => funds.filter((f) => f.spare_rank !== null).sort((a, b) => a.spare_rank! - b.spare_rank!);

// Which funds to borrow from to cover one that ran over: ones not on the spare list first, then the list from the bottom up.
export function coverFrom(spare: Slack[]) {
  return [...spare].sort((a, b) => {
    const ra = a.fund.spare_rank, rb = b.fund.spare_rank;
    if ((ra === null) !== (rb === null)) return ra === null ? -1 : 1;
    if (ra !== null && rb !== null) return rb - ra;
    return b.cents - a.cents;
  });
}

// Month-end: leftovers first cover funds that went over, then fill the spare list in order (up to each one's limit).
// Funds that carry over, and funds on the spare list, keep their own leftovers.
export function planClose(leftovers: Slack[], over: Slack[], funds: Fund[]): Move[] {
  const pool = leftovers.filter((l) => !l.fund.carry_over && l.fund.spare_rank === null && l.cents > 0).map((l) => ({ ...l }));
  const moves: Move[] = [];
  const take = (to: string, want: number, note: string) => {
    for (const src of pool) {
      if (want <= 0) break;
      const n = Math.min(src.cents, want);
      if (n <= 0) continue;
      const same = moves.find((m) => m.from === src.fund.id && m.to === to);
      if (same) same.amount_cents += n; else moves.push({ from: src.fund.id, to, amount_cents: n, note });
      src.cents -= n; want -= n;
    }
  };
  for (const o of over) take(o.fund.id, o.cents, "Cover what went over");
  for (const t of targets(funds)) take(t.id, t.spare_cap_cents ?? Number.MAX_SAFE_INTEGER, "Spare money");
  return moves.filter((m) => m.amount_cents > 0);
}
