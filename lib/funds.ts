import type { Category, Fund } from "@/lib/types";

// Some funds live under another one (Nate's and Janessa's personal money sit under Fun).
// They keep their own budget and rollover, but are picked from inside their parent.
export const topFunds = (funds: Fund[]) => funds.filter((f) => !f.parent_id);
export const childFunds = (funds: Fund[], parent: string | null | undefined) => (parent ? funds.filter((f) => f.parent_id === parent) : []);
// The category to use when a purchase goes to a fund that lives under another (it has one plain category).
export const firstCat = (cats: Category[], fund: string) => cats.find((c) => c.fund_id === fund && !c.archived_at)?.id ?? null;
