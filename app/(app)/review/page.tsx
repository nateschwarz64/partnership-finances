"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { useSupport } from "@/lib/support";
import type { FundMonth } from "@/lib/types";

type Gift = { partner_id: string | null; gift_date: string; amount_cents: number; kind: string };
type Income = { month: string; amount_cents: number };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A whole year on one page: headline numbers, each fund month by month, and support against the goal.
export default function Review() {
  const [year, setYear] = useState(new Date().getFullYear());
  const from = `${year}-01-01`, to = `${year}-12-01`;
  const fm = useQuery<FundMonth[]>(`review:fm:${year}`, (sb) => sb.from("pf_v_fund_months").select("*").gte("month", from).lte("month", to).order("sort"));
  const gifts = useQuery<Gift[]>(`review:gifts:${year}`, (sb) => sb.from("pf_gifts").select("partner_id,gift_date,amount_cents,kind").is("pays_report_id", null).gte("gift_date", from).lte("gift_date", `${year}-12-31`));
  const income = useQuery<Income[]>(`review:in:${year}`, (sb) => sb.from("pf_transactions").select("month,amount_cents,pf_funds!pf_transactions_fund_id_fkey!inner(kind)").eq("pf_funds.kind", "income").gte("month", from).lte("month", to));
  const { aimsIds, partners, now } = useSupport();
  const partnerGifts = useMemo(() => (partners.data ? (gifts.data ?? []).filter((g) => !g.partner_id || !aimsIds.has(g.partner_id)) : []), // eslint-disable-next-line react-hooks/exhaustive-deps
    [gifts.data, partners.data]);

  const view = useMemo(() => {
    const rows = fm.data ?? [];
    const funds = new Map<string, { name: string; icon: string | null; cells: (FundMonth | null)[]; total: number; budget: number }>();
    for (const r of rows) {
      const f = funds.get(r.fund_id) ?? { name: r.name, icon: r.icon, cells: Array(12).fill(null), total: 0, budget: 0 };
      f.cells[Number(r.month.slice(5, 7)) - 1] = r;
      f.total += r.spent_cents; f.budget += r.budget_cents;
      funds.set(r.fund_id, f);
    }
    const byMonth = Array(12).fill(0) as number[];
    for (const g of partnerGifts) byMonth[Number(g.gift_date.slice(5, 7)) - 1] += g.amount_cents;
    const inMonth = Array(12).fill(0) as number[];
    for (const t of income.data ?? []) inMonth[Number(t.month.slice(5, 7)) - 1] += t.amount_cents;
    const list = [...funds.values()].filter((f) => f.total !== 0 || f.budget !== 0);
    return {
      funds: list, giftsByMonth: byMonth,
      spent: list.reduce((s, f) => s + f.total, 0),
      moneyIn: inMonth.reduce((a, b) => a + b, 0),
      gifts: byMonth.reduce((a, b) => a + b, 0),
      monthsWithGifts: byMonth.filter(Boolean).length,
      maxFund: Math.max(1, ...list.map((f) => f.total)),
    };
  }, [fm.data, partnerGifts, income.data]);

  const goal = now?.target ?? 0;
  const avgSupport = view.monthsWithGifts ? view.gifts / view.monthsWithGifts : 0;
  const giftsIn = gifts.data && partners.data;
  // "…" until it has loaded, so a zero always means zero.
  const amt = (loaded: unknown, cents: number) => (loaded ? money(cents, true) : "…");
  const maxGift = Math.max(1, goal, ...view.giftsByMonth);

  return (
    <>
      <div className="page-head">
        <div><h1>{year} in review</h1><p className="muted">Where the money went, and who stood with us.</p></div>
        <div className="btn-row">
          <button className="btn ghost sm" onClick={() => setYear(year - 1)} aria-label="Previous year">‹</button>
          <button className="btn ghost sm" onClick={() => setYear(year + 1)} aria-label="Next year">›</button>
        </div>
      </div>

      <div className="grid g4">
        <Stat l="Spent" v={amt(fm.data, view.spent)} s="across all funds" />
        <Stat l="Money in" v={amt(income.data, view.moneyIn)} s="paychecks and deposits" />
        <Stat l="Gifts received" v={amt(giftsIn, view.gifts)} s={giftsIn ? `${partnerGifts.length} gifts from partners` : "from partners"} />
        <Stat l="Average support" v={amt(giftsIn, avgSupport)} s={goal && giftsIn ? `a month, ${Math.round((100 * avgSupport) / goal)}% of today's ${money(goal, true)} goal` : "a month"} />
      </div>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <h2>Each fund, month by month</h2>
        <p className="small muted">Darker means more of that month&apos;s budget was used. A red outline means the fund went over.</p>
        <div className="table-wrap">
          <table style={{ borderCollapse: "separate", borderSpacing: 2, width: "100%", minWidth: 720 }}>
            <thead><tr className="small muted"><th style={{ textAlign: "left" }}>Fund</th>{MONTHS.map((m) => <th key={m} style={{ fontWeight: 600 }}>{m}</th>)}<th style={{ textAlign: "right" }}>Year</th></tr></thead>
            <tbody>
              {view.funds.map((f) => (
                <tr key={f.name}>
                  <td style={{ fontWeight: 700, whiteSpace: "nowrap", paddingRight: 8 }}>{f.icon} {f.name}</td>
                  {f.cells.map((c, i) => {
                    const pct = c && c.budget_cents > 0 ? c.spent_cents / c.budget_cents : c ? c.spent_cents / view.maxFund * 6 : 0;
                    const shade = Math.round(Math.max(0, Math.min(1, pct)) * 85);
                    const over = !!c && c.budget_cents > 0 && c.spent_cents > c.budget_cents;
                    const tip = c ? `${f.name}, ${MONTHS[i]}: ${money(c.spent_cents, true)} spent${c.budget_cents ? ` of ${money(c.budget_cents, true)}` : ""}` : `${f.name}, ${MONTHS[i]}: nothing`;
                    return (
                      <td key={i} title={tip} className="num small" style={{
                        textAlign: "center", padding: "6px 2px", borderRadius: 4, minWidth: 44,
                        background: c && c.spent_cents ? `color-mix(in oklab, var(--acc) ${shade}%, var(--card))` : "var(--gry-s)",
                        color: shade > 50 ? "var(--acc-fg)" : "var(--fg)",
                        outline: over ? "2px solid var(--red)" : undefined, outlineOffset: -2,
                      }}>{c && c.spent_cents ? short(c.spent_cents) : ""}</td>
                    );
                  })}
                  <td className="num" style={{ textAlign: "right", fontWeight: 700, paddingLeft: 8 }}>{money(f.total, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <h2>Support each month</h2>
        <p className="small muted">Gifts received from partners each month. {goal ? `The dashed line is today's ${money(goal, true)} goal, the same one Partners shows.` : ""} What AIMS itself gives isn&apos;t counted here.</p>
        <div style={{ position: "relative", height: 180, display: "grid", gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gap: 6, alignItems: "end", borderBottom: "1px solid var(--line)" }}>
          {goal > 0 && <div style={{ position: "absolute", left: 0, right: 0, bottom: `${(goal / maxGift) * 100}%`, borderTop: "2px dashed var(--muted)" }} aria-hidden />}
          {view.giftsByMonth.map((v, i) => (
            <div key={i} title={`${MONTHS[i]}: ${money(v, true)}`} style={{ height: "100%", display: "flex", alignItems: "flex-end" }}>
              <div style={{ width: "100%", height: `${(v / maxGift) * 100}%`, minHeight: v ? 3 : 0, background: "var(--acc)", borderRadius: "4px 4px 0 0" }} />
            </div>
          ))}
        </div>
        <div className="small muted" style={{ display: "grid", gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gap: 6, textAlign: "center" }}>{MONTHS.map((m) => <span key={m}>{m}</span>)}</div>
      </section>
    </>
  );
}

// $420, $1.2k
const short = (cents: number) => { const d = Math.abs(cents) / 100; return d < 1000 ? `$${Math.round(d)}` : `$${(d / 1000).toFixed(d < 10000 ? 1 : 0)}k`; };

function Stat({ l, v, s }: { l: string; v: string; s: string }) {
  return <div className="card kpi"><span className="l">{l}</span><span className="v">{v}</span><span className="s">{s}</span></div>;
}
