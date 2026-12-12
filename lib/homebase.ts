// One-time: turns the old Home Base Sheet (downloaded as .xlsx) into plain names for pf_import_home_base.
// Runs entirely in the browser. Remove this file and the More > Bring in Home Base screen after it's used.

type Cell = string | number | boolean | Date | null;
type Tab = Record<string, Cell>[];

export function tabs(sheets: { sheet: string; data: Cell[][] }[]): Record<string, Tab> {
  const out: Record<string, Tab> = {};
  for (const s of sheets) {
    const [head, ...rows] = s.data;
    if (!head) continue;
    const h = head.map((x) => String(x ?? "").trim());
    out[s.sheet] = rows.filter((r) => r.some((x) => x !== null && x !== "")).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? null])));
  }
  return out;
}

const str = (v: Cell) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
const bool = (v: Cell) => v === true || /^(true|yes|y|1)$/i.test(str(v));
const cents = (v: Cell) => Math.round((typeof v === "number" ? v : Number(str(v).replace(/[$,\s]/g, "")) || 0) * 100);
function date(v: Cell): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = str(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  m = s.match(/^(\d{4})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-01`;
  return "";
}

// "Groceries – March 2026", "Groceries 2026-03", "Mar Groceries" -> "Groceries"
const MONTHS = "jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?";
export function cleanCategory(name: string) {
  const M = `(${MONTHS})\\.?`;
  const s = name
    .replace(/\b\d{4}-\d{2}\b/g, " ")
    .replace(new RegExp(`\\b${M}\\s*,?\\s*(19|20)\\d{2}\\b`, "gi"), " ")   // "March 2026"
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(new RegExp(`[\\s\\-–—:|/(]+${M}\\)?\\s*$`, "i"), " ")          // "Groceries - March"
    .replace(/\s*[-–—:|/]\s*$/g, "").replace(/^\s*[-–—:|/]\s*/g, "")
    .replace(/\s{2,}/g, " ").trim();
  return s || name.trim();
}

const FUND_SLUG: Record<string, string> = { card: "transfer", insur: "insur" };
const slug = (id: Cell) => { const s = str(id).toLowerCase(); return FUND_SLUG[s] ?? s; };
function account(a: string) {
  if (/schwab/i.test(a)) return "Schwab checking";
  if (/blu ?peak/i.test(a)) return "BluPeak checking";
  if (/card|credit|chase|visa|sapphire/i.test(a)) return "Chase card";
  return "";
}

export function build(t: Record<string, Tab>, since = "2026-01-01") {
  const missing = ["Funds", "Designations", "Transactions", "Partners"].filter((n) => !t[n]);
  if (missing.length) throw new Error(`This file is missing the ${missing.join(", ")} tab${missing.length > 1 ? "s" : ""}. Download the Home Base Sheet as .xlsx.`);

  const funds = t.Funds.filter((f) => str(f.FundID)).map((f) => ({
    slug: slug(f.FundID), name: str(f.Name) || str(f.FundID),
    kind: /hidden/i.test(str(f.Kind)) ? "transfer" : /income/i.test(str(f.Kind)) ? "income" : "spending",
    carry_over: bool(f.CarryOver), color: str(f.Color) || null, icon: str(f.Icon) || null, sort: Number(f.Sort) || 50,
    monthly_budget_cents: cents(f.MonthlyBudget),
  })).filter((f) => f.slug !== "transfer" || f.kind === "transfer");

  const cat = new Map(t.Designations.map((d) => [str(d.DesignationID), cleanCategory(str(d.Name))]));
  const transactions = t.Transactions
    .map((x) => ({
      key: str(x.ImportKey) || `hb:${str(x.TransactionID)}`,
      account: account(str(x.Account)), date: date(x.Date), post_date: date(x.PostDate),
      amount_cents: cents(x.Amount), description: str(x.Description), memo: str(x.Memo),
      fund: slug(x.FundID), category: cat.get(str(x.DesignationID)) ?? "", note: str(x.Note),
    }))
    .filter((x) => x.date >= since && x.amount_cents !== 0);

  const budgets = (t.BudgetMonths ?? []).map((b) => ({ month: date(b.Month), fund: slug(b.FundID), budget_cents: cents(b.Budget) }))
    .filter((b) => b.month >= since && b.fund);

  const family = new Map<string, { name: string; relation: string; birthday: string }[]>();
  for (const m of t.FamilyMembers ?? []) {
    const k = str(m.PartnerID);
    family.set(k, [...(family.get(k) ?? []), { name: str(m.Name), relation: str(m.Relation), birthday: date(m.Birthday) }]);
  }
  const partners = t.Partners.filter((p) => str(p.PartnerID)).map((p) => {
    const last = [date(p.LastText), date(p.LastCall), date(p.LastMeeting)].filter(Boolean).sort().pop() ?? "";
    const details: Record<string, unknown> = {
      partnership_type: str(p.PartnershipType), relationship: str(p.Relationship), best_time: str(p.BestTime),
      how_met: str(p.HowMet), connected_by: str(p.ConnectedBy), church: str(p.Church),
      hosts_living_room: bool(p.HostLivingRoom), family: family.get(str(p.PartnerID)) ?? [],
    };
    for (const k of Object.keys(details)) if (details[k] === "" || details[k] === false || (Array.isArray(details[k]) && !(details[k] as unknown[]).length)) delete details[k];
    return {
      legacy_id: str(p.PartnerID), first_name: str(p.FirstName), last_name: str(p.LastName), is_org: bool(p.IsOrganization),
      email: str(p.Email), phone: str(p.Phone), address: str(p.Address), preferred_contact: str(p.PreferredContact), stage: str(p.Stage),
      prays: bool(p.ActivePrayer), gives_monthly: bool(p.ActiveMonthly), gives_occasionally: bool(p.OccasionalGiver),
      in_signal: bool(p.InSignal), in_email_list: bool(p.InEmailList), birthday: date(p.Birthday), anniversary: date(p.Anniversary),
      last_contact_on: last, notes: str(p.Notes), tags: str(p.Tags).split(",").map((s) => s.trim()).filter(Boolean),
      bank_match: str(p.BankMatch), details,
    };
  });

  const pledges = (t.MonthlyGifts ?? []).filter((g) => str(g.PartnerID)).map((g) => ({
    legacy_id: str(g.GiftID), partner: str(g.PartnerID), amount_cents: cents(g.Amount),
    start_date: date(g.StartDate), end_date: date(g.EndDate) || (/ended/i.test(str(g.Status)) ? date(g.StartDate) : ""),
    method: str(g.Method), notes: str(g.Notes),
  }));

  const gifts = (t.GiftsReceived ?? []).map((g) => ({
    key: str(g.ImportKey) || `hb:${str(g.GiftID)}`, partner: str(g.PartnerID), donor_name: str(g.DonorName),
    date: date(g.Date), amount_cents: cents(g.Amount), kind: /month/i.test(str(g.Kind)) || str(g.MonthlyGiftID) ? "monthly" : "one_time",
    method: str(g.Method), source: str(g.Source), notes: str(g.Notes),
  })).filter((g) => g.date >= since && g.amount_cents);

  const notes = [
    ...(t.Notes ?? []).map((n) => ({ legacy_id: `note:${str(n.NoteID)}`, partner: str(n.PartnerID), date: date(n.Date), kind: str(n.Kind).toLowerCase() || "note", note: str(n.Note) })),
    ...(t.PrayerRequests ?? []).map((r) => ({ legacy_id: `prayer:${str(r.RequestID)}`, partner: str(r.PartnerID), date: date(r.Date), kind: "prayer",
      note: str(r.Request) + (/answered/i.test(str(r.Status)) ? ` (answered${date(r.AnsweredDate) ? " " + date(r.AnsweredDate) : ""})` : "") })),
  ].filter((n) => n.partner && n.note);

  const categories = new Set(transactions.filter((x) => x.category).map((x) => `${x.fund}|${x.category}`));
  return { funds, budgets, transactions, partners, pledges, gifts, notes, summary: {
    transactions: transactions.length, unsorted: transactions.filter((x) => !x.fund).length, categories: categories.size,
    oldCategories: new Set(t.Designations.map((d) => str(d.Name))).size,
    partners: partners.length, pledges: pledges.length, gifts: gifts.length, giftTotal: gifts.reduce((s, g) => s + g.amount_cents, 0), notes: notes.length,
  } };
}
