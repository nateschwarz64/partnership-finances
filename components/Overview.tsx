"use client";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toastError, useQuery } from "@/lib/data";
import { hideRow } from "@/lib/removed";
import { useSupport } from "@/lib/support";
import { useTaxes, type TaxEstimate } from "@/lib/taxes";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";

type Source = { id: string; name: string; kind: "salary" | "housing_allowance" | "other"; monthly_gross_cents: number; person: string | null; notes: string | null; sort: number };
type Tx = { amount_cents: number; month: string; fund: { slug: string; name: string; kind: string; sort: number } | null; category: { name: string } | null };
type Acct = { id: string; name: string; kind: string; balance_cents: number | null; balance_on: string | null };
type Household = { household_size: number | null; household_notes: string | null; tax_children: number; tax_self_employment: boolean };
const KIND_LABEL = { salary: "Salary", housing_allowance: "Housing allowance", other: "Other" };
// Funds whose categories matter in a benefits interview (shelter, utilities, insurance, medical, childcare).
const DETAIL_FUNDS = ["house", "health", "insur"];

// Our finances at a glance (More > Our finances): to talk through our money with someone else, and to save as a PDF to share.
export function Overview() {
  const thisMonth = monthKey();
  const from = addMonths(thisMonth, -3), to = addMonths(thisMonth, -1);
  const [editing, setEditing] = useState(false);
  const sources = useQuery<Source[]>("income_sources", (sb) => sb.from("pf_income_sources").select("*").is("archived_at", null).order("sort").order("created_at"));
  const hh = useQuery<Household>("household", (sb) => sb.from("pf_settings").select("household_size,household_notes,tax_children,tax_self_employment").eq("id", 1).single());
  const accts = useQuery<Acct[]>("accounts_bal", (sb) => sb.from("pf_accounts").select("id,name,kind,balance_cents,balance_on").is("archived_at", null).order("sort"));
  const txs = useQuery<Tx[]>(`overview_tx:${from}`, (sb) => sb.from("pf_transactions")
    .select("amount_cents,month,fund:pf_funds!pf_transactions_fund_id_fkey(slug,name,kind,sort),category:pf_categories!pf_transactions_category_id_fkey(name)")
    .gte("month", from).lte("month", to).neq("status", "review").limit(5000));
  const { aimsIds, partners, now: support } = useSupport();
  const ubills = useQuery<{ month: string; amount_cents: number; utility: { name: string; sort: number } | null }[]>("ov_utility_bills", (sb) => sb.from("pf_utility_bills").select("month,amount_cents,utility:pf_utilities(name,sort)").gte("month", addMonths(thisMonth, -13)));
  const util = useMemo(() => {
    const rows = ubills.data ?? [];
    const months = [...new Set(rows.map((r) => r.month))].sort().slice(-12);
    const by = new Map<string, { sort: number; total: number }>();
    for (const r of rows) if (months.includes(r.month) && r.utility) { const x = by.get(r.utility.name) ?? { sort: r.utility.sort, total: 0 }; x.total += r.amount_cents; by.set(r.utility.name, x); }
    const list = [...by.entries()].sort((a, b) => a[1].sort - b[1].sort).map(([n, x]) => [n, x.total / months.length] as [string, number]);
    return { months: months.length, list, total: list.reduce((s, [, v]) => s + v, 0) };
  }, [ubills.data]);
  const { tax, taxFund } = useTaxes();
  const gifts = useQuery<{ partner_id: string | null; amount_cents: number }[]>(`gifts3p:${from}`, (sb) => sb.from("pf_gifts").select("partner_id,amount_cents").gte("gift_date", from).lt("gift_date", thisMonth));

  const costs = useMemo(() => {
    const funds = new Map<string, { name: string; sort: number; slug: string; total: number; cats: Map<string, number> }>();
    let moneyIn = 0;
    for (const t of txs.data ?? []) {
      if (!t.fund) continue;
      if (t.fund.kind === "income") { moneyIn += t.amount_cents; continue; }
      if (t.fund.kind !== "spending") continue;
      const f = funds.get(t.fund.slug) ?? { name: t.fund.name, sort: t.fund.sort, slug: t.fund.slug, total: 0, cats: new Map() };
      f.total -= t.amount_cents;
      const c = t.category?.name ?? "Other";
      f.cats.set(c, (f.cats.get(c) ?? 0) - t.amount_cents);
      funds.set(t.fund.slug, f);
    }
    const list = [...funds.values()].filter((f) => f.total > 0).sort((a, b) => a.sort - b.sort);
    return { list, total: list.reduce((s, f) => s + f.total, 0) / 3, moneyIn: moneyIn / 3 };
  }, [txs.data]);

  const src = sources.data ?? [];
  const byKind = (k: Source["kind"]) => src.filter((s) => s.kind === k).reduce((a, s) => a + s.monthly_gross_cents, 0);
  // Monthly pay as an hourly wage: 40 hours a week, 52 weeks a year.
  const perHour = (monthly: number) => (monthly * 12) / (40 * 52);
  const gross = src.reduce((a, s) => a + s.monthly_gross_cents, 0);
  const giftAvg = (gifts.data ?? []).filter((g) => !g.partner_id || !aimsIds.has(g.partner_id)).reduce((a, g) => a + g.amount_cents, 0) / 3;

  async function saveSource(s: Partial<Source> & { id?: string }) {
    const sb = supabase();
    const { error } = s.id ? await sb.from("pf_income_sources").update(s).eq("id", s.id) : await sb.from("pf_income_sources").insert(s);
    if (error) return toastError(error);
    sources.reload(); tax.reload(); taxFund.reload();
  }
  async function removeSource(id: string) {
    if (!(await hideRow("pf_income_sources", id, "Removed that pay line"))) return;
    sources.reload(); tax.reload(); taxFund.reload();
  }
  async function saveHousehold(patch: Partial<Household>) {
    const { error } = await supabase().from("pf_settings").update(patch).eq("id", 1);
    if (error) return toastError(error);
    hh.reload(); tax.reload(); taxFund.reload();
  }

  return (
    <div className="overview" id="overview">
      <div className="page-head">
        <div><h1>Our finances</h1><p className="muted">As of {new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}. Averages use {monthLabel(from)} to {monthLabel(to)}.</p></div>
        <div className="btn-row no-print">
          <button className="btn" onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit"}</button>
          <button className="btn pri" onClick={() => window.print()}>Save as PDF</button>
        </div>
      </div>

      <section className="card ov">
        <h2>Household</h2>
        {editing ? (
          <div className="form-2">
            <label className="field"><span>People in the household</span><input className="input num" type="number" min={1} defaultValue={hh.data?.household_size ?? ""} onBlur={(e) => saveHousehold({ household_size: e.target.value ? Number(e.target.value) : null })} /></label>
            <label className="field"><span>Notes (who lives with us, ages)</span><input className="input" defaultValue={hh.data?.household_notes ?? ""} onBlur={(e) => saveHousehold({ household_notes: e.target.value || null })} /></label>
          </div>
        ) : (
          <p>{hh.data?.household_size ? `${hh.data.household_size} people` : hh.data ? <span className="muted">Tap Edit to add who lives in the household.</span> : "…"}{hh.data?.household_notes ? ` · ${hh.data.household_notes}` : ""}</p>
        )}
      </section>

      <section className="card ov">
        <h2>Monthly pay (before tax)</h2>
        <table className="ov-table">
          <tbody>
            {src.map((s) => editing ? (
              <tr key={s.id}>
                <td><input className="input" defaultValue={s.name} onBlur={(e) => e.target.value !== s.name && saveSource({ id: s.id, name: e.target.value })} /></td>
                <td><select className="input" defaultValue={s.kind} onChange={(e) => saveSource({ id: s.id, kind: e.target.value as Source["kind"] })}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                <td><input className="input num" inputMode="decimal" defaultValue={(s.monthly_gross_cents / 100).toFixed(2)} onBlur={(e) => saveSource({ id: s.id, monthly_gross_cents: Math.round(Number(e.target.value.replace(/[$,]/g, "")) * 100) || 0 })} /></td>
                <td><button className="btn ghost sm" onClick={() => removeSource(s.id)}>Remove</button></td>
              </tr>
            ) : (
              <tr key={s.id}><td>{s.name}{s.person ? ` (${s.person})` : ""}</td><td className="muted">{KIND_LABEL[s.kind]}{s.kind === "housing_allowance" ? ` · ${money(s.monthly_gross_cents * 12, true)} a year` : ""}</td><td className="num r">{money(s.monthly_gross_cents)}</td></tr>
            ))}
            {editing && <tr><td colSpan={4}><button className="btn sm" onClick={() => saveSource({ name: src.length ? "Housing allowance" : "Salary", kind: src.length ? "housing_allowance" : "salary", sort: src.length })}>Add a line</button></td></tr>}
            {sources.data && !src.length && !editing && <tr><td className="muted">Tap Edit to add your salary and housing allowance as separate lines.</td></tr>}
          </tbody>
          {src.length > 0 && (
            <tfoot>
              <tr className="tot"><td>Total income</td><td /><td className="num r">{money(gross - byKind("housing_allowance"))}</td></tr>
              {byKind("housing_allowance") > 0 && <tr><td>Clergy housing allowance (not counted as income)</td><td /><td className="num r">{money(byKind("housing_allowance"))}</td></tr>}
              <tr><td>Per hour, at 40 hours a week</td><td /><td className="num r">{money(perHour(gross - byKind("housing_allowance")))}</td></tr>
              {byKind("housing_allowance") > 0 && <tr><td>Per hour with the housing allowance</td><td /><td className="num r">{money(perHour(gross))}</td></tr>}
              <tr><td className="muted">Actually deposited (3-month average)</td><td /><td className="num r muted">{txs.data ? money(costs.moneyIn) : "…"}</td></tr>
            </tfoot>
          )}
        </table>
      </section>

      {tax.data && src.length > 0 && <TaxCard t={tax.data} editing={editing} onKids={(n) => saveHousehold({ tax_children: n })} onSelfEmployment={(on) => saveHousehold({ tax_self_employment: on })} />}

      <section className="card ov">
        <h2>Monthly spending (3-month average)</h2>
        <table className="ov-table">
          <tbody>
            {costs.list.map((f) => (
              <FundRows key={f.slug} name={f.name} total={f.total / 3} cats={DETAIL_FUNDS.includes(f.slug) ? [...f.cats.entries()].sort((a, b) => b[1] - a[1]).map(([n, v]) => [n, v / 3] as [string, number]) : []} />
            ))}
          </tbody>
          <tfoot><tr className="tot"><td>Total</td><td className="num r">{txs.data ? money(costs.total) : "…"}</td></tr></tfoot>
        </table>
      </section>

      {util.months > 0 && (
        <section className="card ov">
          <h2>Utilities ({util.months}-month average from the bills)</h2>
          <table className="ov-table">
            <tbody>{util.list.map(([n, v]) => <tr key={n}><td>{n}</td><td className="num r">{money(v)}</td></tr>)}</tbody>
            <tfoot><tr className="tot"><td>Total utilities</td><td className="num r">{money(util.total)}</td></tr></tfoot>
          </table>
        </section>
      )}

      <section className="card ov">
        <h2>Bank accounts</h2>
        <table className="ov-table">
          <tbody>
            {(accts.data ?? []).map((a) => (
              <tr key={a.id}><td>{a.name}</td><td className="muted small">{a.balance_on ? `as of ${a.balance_on}` : ""}</td><td className="num r">{a.balance_cents === null ? <span className="muted">not entered</span> : `${a.kind === "card" || a.kind === "loan" ? "−" : ""}${money(a.balance_cents)}`}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="small muted no-print">Update balances in More › Bank accounts.</p>
      </section>

      <section className="card ov">
        <h2>Ministry partner support</h2>
        <table className="ov-table">
          <tbody>
            <tr><td>Monthly commitments from partners</td><td className="num r">{support ? money(support.pledged) : "…"}</td></tr>
            {!!support?.aimsMonthly && <tr><td>From AIMS each month</td><td className="num r">{money(support.aimsMonthly)}</td></tr>}
            <tr><td>Gifts received from partners (3-month average)</td><td className="num r">{gifts.data && partners.data ? money(giftAvg) : "…"}</td></tr>
            <tr><td>Monthly goal from partners</td><td className="num r">{support ? money(support.target) : "…"}</td></tr>
          </tbody>
        </table>
        <p className="small muted">Partner gifts go to the ministry account, which pays the salary above. They aren&apos;t paid to us directly.</p>
      </section>
    </div>
  );
}

// Income tax we pay ourselves (nothing is taken out of the paycheck): worked out from the pay above, not the housing allowance.
function TaxCard({ t, editing, onKids, onSelfEmployment }: { t: TaxEstimate; editing: boolean; onKids: (n: number) => void; onSelfEmployment: (on: boolean) => void }) {
  return (
    <section className="card ov">
      <h2>Taxes to set aside ({t.year} estimate)</h2>
      <table className="ov-table">
        <tbody>
          <tr><td>Pay for the year</td><td className="num r">{money(t.pay_cents, true)}</td></tr>
          {t.housing_cents > 0 && <tr><td className="muted">Housing allowance (no income tax on it)</td><td className="num r muted">{money(t.housing_cents, true)}</td></tr>}
          <tr><td>Standard deduction (married, filing together)</td><td className="num r">−{money(t.std_deduction_cents, true)}</td></tr>
          <tr><td>Taxed on</td><td className="num r">{money(t.taxable_cents, true)}</td></tr>
          <tr><td>Federal tax</td><td className="num r">{money(t.federal_before_credit_cents, true)}</td></tr>
          <tr><td>
            Child tax credit{editing
              ? <> for <input className="input num" style={{ width: 60, display: "inline-block" }} type="number" min={0} max={20} defaultValue={t.children} onBlur={(e) => { const n = Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0))); if (n !== t.children) onKids(n); }} /> children under 17</>
              : ` (${t.children} ${t.children === 1 ? "child" : "children"} under 17)`}
          </td><td className="num r">−{money(t.child_credit_cents, true)}</td></tr>
          <tr><td>Colorado tax</td><td className="num r">{money(t.state_cents, true)}</td></tr>
          <tr><td>
            {editing
              ? <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={t.self_employment} onChange={(e) => onSelfEmployment(e.target.checked)} /> Self-employment tax (on all pay, housing allowance too)</label>
              : t.self_employment ? "Self-employment tax (on all pay, housing allowance too)" : "Self-employment tax: not counted"}
          </td><td className="num r">{t.self_employment ? money(t.self_employment_cents, true) : ""}</td></tr>
        </tbody>
        <tfoot>
          <tr className="tot"><td>Taxes for the year</td><td className="num r">{money(t.total_cents, true)}</td></tr>
          <tr className="tot"><td>Set aside each month</td><td className="num r">{money(t.monthly_cents)}</td></tr>
          <tr><td className="muted">Each payment (Apr 15, Jun 15, Sep 15, Jan 15)</td><td className="num r muted">{money(t.federal_quarter_cents)} federal + {money(t.state_quarter_cents)} Colorado</td></tr>
        </tfoot>
      </table>
      <p className="small muted">The 🧾 Taxes fund in Budget sets this aside for you and follows your pay. It&apos;s an estimate, so have a tax pro check it once a year{t.self_employment ? ", including whether you owe self-employment tax" : ""}.</p>
    </section>
  );
}

function FundRows({ name, total, cats }: { name: string; total: number; cats: [string, number][] }) {
  return (
    <>
      <tr><td style={{ fontWeight: 700 }}>{name}</td><td className="num r" style={{ fontWeight: 700 }}>{money(total)}</td></tr>
      {cats.filter(([, v]) => v > 0).map(([n, v]) => <tr key={n} className="sub"><td style={{ paddingLeft: 18 }}>{n}</td><td className="num r">{money(v)}</td></tr>)}
    </>
  );
}
