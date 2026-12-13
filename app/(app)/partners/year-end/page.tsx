"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";

type YT = { partner_id: string; year: number; done_at: string | null; note: string | null };
type G = { partner_id: string | null; amount_cents: number; kind: string };
type FG = { partner_id: string | null; amount_cents: number };

// End-of-year thank-you project: everyone who gave this year, with totals and addresses. Tick each off as it goes out.
export default function YearEnd() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [show, setShow] = useState<"todo" | "all">("todo");
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const gifts = useQuery<G[]>(`ye_gifts:${year}`, (sb) => sb.from("pf_gifts").select("partner_id,amount_cents,kind").gte("gift_date", `${year}-01-01`).lte("gift_date", `${year}-12-31`));
  const baby = useQuery<FG[]>(`ye_fundgifts:${year}`, (sb) => sb.from("pf_fund_gifts").select("partner_id,amount_cents").gte("gift_date", `${year}-01-01`).lte("gift_date", `${year}-12-31`));
  const done = useQuery<YT[]>(`ye_done:${year}`, (sb) => sb.from("pf_year_thanks").select("*").eq("year", year));

  const rows = useMemo(() => {
    const tot = new Map<string, { gave: number; monthly: boolean; baby: number }>();
    for (const g of gifts.data ?? []) if (g.partner_id) { const t = tot.get(g.partner_id) ?? { gave: 0, monthly: false, baby: 0 }; t.gave += g.amount_cents; t.monthly ||= g.kind === "monthly"; tot.set(g.partner_id, t); }
    for (const g of baby.data ?? []) if (g.partner_id) { const t = tot.get(g.partner_id) ?? { gave: 0, monthly: false, baby: 0 }; t.baby += g.amount_cents; tot.set(g.partner_id, t); }
    return (partners.data ?? []).filter((p) => tot.has(p.id)).map((p) => ({ p, ...tot.get(p.id)! }));
  }, [partners.data, gifts.data, baby.data]);
  const doneSet = new Set((done.data ?? []).filter((d) => d.done_at).map((d) => d.partner_id));
  const sent = rows.filter((r) => doneSet.has(r.p.id)).length;
  const noAddress = rows.filter((r) => !r.p.address?.trim()).length;
  const list = show === "todo" ? rows.filter((r) => !doneSet.has(r.p.id)) : rows;

  async function tick(pid: string) {
    const on = !doneSet.has(pid);
    const { error } = await supabase().from("pf_year_thanks").upsert({ partner_id: pid, year, done_at: on ? new Date().toISOString() : null }, { onConflict: "partner_id,year" });
    if (error) return toast(error.message);
    done.reload();
  }

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small no-print">‹ Partners</Link>
        <h1>{year} thank-yous</h1>
        <p className="muted">{sent} of {rows.length} sent{noAddress ? ` · ${noAddress} need an address` : ""}</p>
      </div>
        <div className="btn-row no-print"><button className="btn ghost sm" onClick={() => setYear(year - 1)}>‹ {year - 1}</button>{year < thisYear && <button className="btn ghost sm" onClick={() => setYear(year + 1)}>{year + 1} ›</button>}</div>
      </div>
      <div style={{ height: 10, background: "var(--line, #e5e7eb)", borderRadius: 6, overflow: "hidden" }} className="no-print">
        <div style={{ width: `${rows.length ? (100 * sent) / rows.length : 0}%`, height: "100%", background: "#18A08C", borderRadius: 6 }} /></div>
      <div className="btn-row no-print" style={{ flexWrap: "wrap" }}>
        <button className={`btn sm ${show === "todo" ? "pri" : ""}`} onClick={() => setShow("todo")}>Still to send ({rows.length - sent})</button>
        <button className={`btn sm ${show === "all" ? "pri" : ""}`} onClick={() => setShow("all")}>Everyone ({rows.length})</button>
        <button className="btn ghost sm" onClick={() => window.print()}>Print list / envelopes</button>
      </div>
      <div className="card row-list">
        {list.map(({ p, gave, monthly, baby: b }) => {
          const ok = doneSet.has(p.id);
          return (
            <div key={p.id} className="li" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <button className={`btn sm no-print ${ok ? "pri" : ""}`} aria-label={ok ? "Sent" : "Mark sent"} onClick={() => tick(p.id)}>{ok ? "✓" : "○"}</button>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t"><Link href={`/partners/p/?id=${p.id}`}>{pname(p)}</Link></div>
                <div className="sub">{gave ? `${money(gave)} given${monthly ? " (monthly)" : ""}` : ""}{gave && b ? " · " : ""}{b ? `${money(b)} for our daughter` : ""}</div>
                <div className="small" style={{ whiteSpace: "pre-line", marginTop: 2 }}>{p.address?.trim() || <span className="muted">No address yet. Add it on their page.</span>}</div>
              </div>
            </div>
          );
        })}
        {gifts.data && !rows.length && <div className="li muted">No gifts recorded for {year}.</div>}
        {rows.length > 0 && !list.length && <div className="li">All sent 🎉</div>}
      </div>
    </>
  );
}
