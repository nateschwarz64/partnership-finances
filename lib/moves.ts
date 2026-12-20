import type { Fund } from "@/lib/types";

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
