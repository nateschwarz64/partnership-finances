"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { churchReports, type ChurchReport } from "@/lib/church";
import { money } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";
import { missedMonthly } from "@/lib/statements";
import { isAims } from "@/lib/support";

const mon = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-US", { month: "short" });

// Monthly partners whose gift didn't arrive, month by month.
export default function Missing() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const pledges = useQuery<{ partner_id: string; amount_cents: number; start_date: string | null; end_date: string | null }[]>("pledges_all", (sb) => sb.from("pf_pledges").select("*"));
  const gifts = useQuery<{ partner_id: string | null; gift_date: string; amount_cents: number; church_report_id: string | null; pays_report_id: string | null }[]>(`gifts_year:${year}`, (sb) => sb.from("pf_gifts").select("partner_id,gift_date,amount_cents,church_report_id,pays_report_id").gte("gift_date", `${year}-01-01`).lte("gift_date", `${year}-12-31`));
  const stmts = useQuery<{ pay_date: string; from_aims_cents: number }[]>(`stmt_aims:${year}`, (sb) => sb.from("pf_support_statements").select("pay_date,from_aims_cents").gte("pay_date", `${year}-01-01`).lte("pay_date", `${year + 1}-01-20`));
  const church = useQuery<ChurchReport[]>("church_reports", churchReports);
  const P = partners.data ?? [];
  const byId = new Map(P.map((p) => [p.id, p]));
  const aims = P.find(isAims);
  const { through, rows } = missedMonthly((pledges.data ?? []).filter((p) => byId.has(p.partner_id)), stmts.data && church.data ? gifts.data ?? [] : [], stmts.data ?? [], aims?.id ?? null, year, (church.data ?? []).map((r) => r.month.slice(0, 7)));
  const short = rows.reduce((s, r) => s + r.months.length * r.pledge_cents, 0);

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>Missed monthly gifts</h1>
        <p className="muted">{through ? `${year}, through ${new Date(`${through}-01T12:00:00`).toLocaleDateString("en-US", { month: "long" })} (the gifts brought in so far)` : (gifts.data ? `No gifts recorded for ${year} yet` : "Checking…")}</p>
      </div>
        <div className="btn-row"><button className="btn ghost sm" onClick={() => setYear(year - 1)}>‹ {year - 1}</button>{year < thisYear && <button className="btn ghost sm" onClick={() => setYear(year + 1)}>{year + 1} ›</button>}</div>
      </div>
      {rows.length > 0 && <div className="card" style={{ padding: 12 }}>{rows.length} monthly partner{rows.length > 1 ? "s" : ""} missed at least one month · about {money(short, true)} expected that didn&apos;t come in</div>}
      <div className="card row-list">
        {rows.map((r) => {
          const p = byId.get(r.partner_id);
          return (
            <Link key={r.partner_id} href={`/partners/p/?id=${r.partner_id}&tab=admin`} className="li" style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div className="t">{pname(p)}</div><span className="muted small">{money(r.pledge_cents, true)}/mo · gave {r.gave} of {r.expected}</span>
              </div>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>{r.months.map((m) => <span key={m} className="chip" style={{ fontSize: 12, padding: "1px 8px", borderRadius: 10, background: "var(--amb-s)", color: "var(--amb)" }}>{mon(m)}</span>)}</div>
            </Link>
          );
        })}
        {through && gifts.data && pledges.data && partners.data && stmts.data && church.data && !rows.length && <div className="li">Every monthly partner gave every month 🎉</div>}
      </div>
      <p className="muted small">A gift counts for the month it arrived. If someone gave two months at once, or a statement is missing, a month can show here by mistake. Bring in any missing statements first. For people who give through Springs Church, only months whose PDF is in count.</p>
    </>
  );
}
