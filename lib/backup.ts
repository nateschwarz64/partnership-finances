// "Save a copy": everything in the app, read page by page into one file the person keeps.
// scripts/restore-copy.mjs turns that file back into rows. tests/copy.test.ts checks that no table is left out.

// Every table, and the columns that put its rows in a fixed order (so reading in pages never skips one).
export const COPY_TABLES: Record<string, string[]> = {
  pf_accounts: ["id"], pf_bills: ["id"], pf_budget_months: ["month", "fund_id"], pf_budget_moves: ["id"], pf_budget_steps: ["id"], pf_categories: ["id"],
  pf_fund_gifts: ["id"], pf_funds: ["id"], pf_gift_cards: ["id"], pf_gifts: ["id"], pf_households: ["id"], pf_income_sources: ["id"],
  pf_mixed_stores: ["payee_key"], pf_partner_notes: ["id"], pf_partner_tasks: ["id"], pf_partners: ["id"], pf_pledges: ["id"],
  pf_receipts: ["id"], pf_removed: ["batch", "seq"], pf_reminders: ["id"], pf_rules: ["payee_key", "money_in"], pf_savings_moved: ["month", "fund_id"], pf_settings: ["id"], pf_stocks: ["id"], pf_store_names: ["payee_key"],
  pf_sub_skips: ["payee_key"], pf_support_statements: ["id"], pf_task_rules: ["id"], pf_tax_years: ["year"], pf_transactions: ["id"],
  pf_utilities: ["id"], pf_utility_bills: ["id"], pf_utility_rates: ["id"], pf_war_contenders: ["id"], pf_wars: ["id"], pf_year_thanks: ["partner_id", "year"],
};
// Settings are opened to the app one column at a time (the email importer's secret never leaves the database).
export const SETTINGS_COLUMNS = ["id", "support_goal_cents", "paycheck_early_days", "budget_start", "household_size", "household_notes", "support_tax_pct", "support_fee_pct", "tax_children", "tax_self_employment", "weekly_touches", "monthly_update", "quarterly_email", "updated_at"];

export type Copy = { app: "partnership-finances"; format: 1; made_at: string; tables: Record<string, Record<string, unknown>[]> };
const PAGE = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function makeCopy(sb: any, onStep: (done: number, of: number) => void = () => {}): Promise<Copy> {
  const names = Object.keys(COPY_TABLES);
  const tables: Copy["tables"] = {};
  for (const [i, name] of names.entries()) {
    onStep(i, names.length);
    tables[name] = await readAll(sb, name);
  }
  onStep(names.length, names.length);
  return { app: "partnership-finances", format: 1, made_at: new Date().toISOString(), tables };
}

// A copy that quietly misses rows is worse than none, so the rows must match the table's own count.
// If something was added or removed while reading, read that table once more.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readAll(sb: any, name: string, again = true): Promise<Record<string, unknown>[]> {
  const cols = name === "pf_settings" ? SETTINGS_COLUMNS.join(",") : "*";
  const rows: Record<string, unknown>[] = [];
  let total = 0;
  do {
    let q = sb.from(name).select(cols, { count: "exact" });
    for (const c of COPY_TABLES[name]) q = q.order(c);
    const { data, count, error } = await q.range(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    total = count ?? 0;
    if (!data.length) break;
    rows.push(...data);
  } while (rows.length < total);
  const unique = new Set(rows.map((r) => COPY_TABLES[name].map((c) => r[c]).join("|"))).size;
  if (rows.length === total && unique === total) return rows;
  if (again) return readAll(sb, name, false);
  throw new Error("Something changed while the copy was being made. Please try again.");
}

export const rowsIn = (c: Copy) => Object.values(c.tables).reduce((n, r) => n + r.length, 0);
export const copyName = (c: Copy) => `partnership-finances-copy-${new Date(c.made_at).toLocaleDateString("en-CA")}.json`;

// The midnight copy: a script on Nate's Google account that saves to his Drive when something changed (public/midnight-copy).
// The app only sees how it's going; the key itself is shown once and kept nowhere here.
export type CopyStatus = { on_since: string | null; checked_at: string | null; saved_at: string | null };
// It looks every night, so three quiet days means it stopped.
export const copyStopped = (s: CopyStatus | null, now = Date.now()) => !!s?.on_since && now - Date.parse(s.checked_at ?? s.on_since) > 3 * 86400000;

// When this device last saved a copy, so Home can suggest a new one after two weeks.
const LAST = "pf-last-copy";
export const COPY_EVERY_DAYS = 14;
export const lastCopy = () => { try { return localStorage.getItem(LAST); } catch { return null; } };
export const markCopied = () => { try { localStorage.setItem(LAST, new Date().toLocaleDateString("en-CA")); } catch { /* private window: no reminder */ } };
