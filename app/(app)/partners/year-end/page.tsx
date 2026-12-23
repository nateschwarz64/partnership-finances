"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toastError, useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { pname, type Household, type Partner } from "@/lib/partners";

type YT = { partner_id: string; year: number; done_at: string | null; note: string | null };
type G = { partner_id: string | null; amount_cents: number; kind: string };
type FG = { partner_id: string | null; amount_cents: number };

// End-of-year thank-you project: everyone who gave this year, with totals and addresses. Tick each off as it goes out.
export default function YearEnd() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [show, setShow] = useState<"todo" | "all">("todo");
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const gifts = useQuery<G[]>(`ye_gifts:${year}`, (sb) => sb.from("pf_gifts").select("partner_id,amount_cents,kind").is("pays_report_id", null).gte("gift_date", `${year}-01-01`).lte("gift_date", `${year}-12-31`));
  const baby = useQuery<FG[]>(`ye_fundgifts:${year}`, (sb) => sb.from("pf_fund_gifts").select("partner_id,amount_cents").gte("gift_date", `${year}-01-01`).lte("gift_date", `${year}-12-31`));
  const cards = useQuery<FG[]>(`ye_giftcards:${year}`, (sb) => sb.from("pf_gift_cards").select("partner_id,amount_cents").gte("given_on", `${year}-01-01`).lte("given_on", `${year}-12-31`));
  const hhs = useQuery<Household[]>("households_full", (sb) => sb.from("pf_households").select("*").order("name"));
  const done = useQuery<YT[]>(`ye_done:${year}`, (sb) => sb.from("pf_year_thanks").select("*").eq("year", year));

  const rows = useMemo(() => {
    const tot = new Map<string, { gave: number; monthly: boolean; baby: number; cards: number }>();
    for (const g of gifts.data ?? []) if (g.partner_id) { const t = tot.get(g.partner_id) ?? { gave: 0, monthly: false, baby: 0, cards: 0 }; t.gave += g.amount_cents; t.monthly ||= g.kind === "monthly"; tot.set(g.partner_id, t); }
    for (const g of baby.data ?? []) if (g.partner_id) { const t = tot.get(g.partner_id) ?? { gave: 0, monthly: false, baby: 0, cards: 0 }; t.baby += g.amount_cents; tot.set(g.partner_id, t); }
    for (const g of cards.data ?? []) if (g.partner_id) { const t = tot.get(g.partner_id) ?? { gave: 0, monthly: false, baby: 0, cards: 0 }; t.cards += g.amount_cents; tot.set(g.partner_id, t); }
    // One card per household: totals add up, the household's name and address go on the envelope.
    const hmap = new Map((hhs.data ?? []).map((h) => [h.id, h]));
    const groups = new Map<string, { key: string; name: string; address: string | null; ids: string[]; link: string; gave: number; monthly: boolean; baby: number; cards: number }>();
    for (const p of partners.data ?? []) {
      const t = tot.get(p.id); if (!t) continue;
      const h = p.household_id ? hmap.get(p.household_id) : undefined;
      const key = h ? h.id : p.id;
      const g = groups.get(key) ?? { key, name: h ? h.name : pname(p), address: h?.address || null, ids: [], link: p.id, gave: 0, monthly: false, baby: 0, cards: 0 };
      g.ids.push(p.id); g.gave += t.gave; g.baby += t.baby; g.cards += t.cards; g.monthly ||= t.monthly; g.address ||= p.address;
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [partners.data, gifts.data, baby.data, cards.data, hhs.data]);
  const doneSet = new Set((done.data ?? []).filter((d) => d.done_at).map((d) => d.partner_id));
  const isDone = (r: { ids: string[] }) => r.ids.some((id) => doneSet.has(id));
  const loaded = partners.data && gifts.data && done.data;
  const sent = rows.filter(isDone).length;
  const noAddress = rows.filter((r) => !r.address?.trim()).length;
  const list = show === "todo" ? rows.filter((r) => !isDone(r)) : rows;

  async function tick(r: { ids: string[] }) {
    const on = !isDone(r);
    const { error } = await supabase().from("pf_year_thanks").upsert(r.ids.map((pid) => ({ partner_id: pid, year, done_at: on ? new Date().toISOString() : null })), { onConflict: "partner_id,year" });
    if (error) return toastError(error);
    done.reload();
  }

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small no-print">‹ Partners</Link>
        <h1>{year} thank-yous</h1>
        <p className="muted">{!loaded ? "Checking…" : `${sent} of ${rows.length} sent`}{noAddress ? ` · ${noAddress} need an address` : ""}</p>
      </div>
        <div className="btn-row no-print"><button className="btn ghost sm" onClick={() => setYear(year - 1)}>‹ {year - 1}</button>{year < thisYear && <button className="btn ghost sm" onClick={() => setYear(year + 1)}>{year + 1} ›</button>}</div>
      </div>
      <div style={{ height: 10, background: "var(--line, #e5e7eb)", borderRadius: 6, overflow: "hidden" }} className="no-print">
        <div style={{ width: `${rows.length ? (100 * sent) / rows.length : 0}%`, height: "100%", background: "var(--grn)", borderRadius: 6 }} /></div>
      <div className="btn-row no-print" style={{ flexWrap: "wrap" }}>
        <button className={`btn sm ${show === "todo" ? "pri" : ""}`} onClick={() => setShow("todo")}>Still to send{loaded ? ` (${rows.length - sent})` : ""}</button>
        <button className={`btn sm ${show === "all" ? "pri" : ""}`} onClick={() => setShow("all")}>Everyone{loaded ? ` (${rows.length})` : ""}</button>
        <button className="btn ghost sm" onClick={() => window.print()}>Print list / envelopes</button>
      </div>
      <div className="card row-list">
        {list.map((r) => {
          const ok = isDone(r);
          return (
            <div key={r.key} className="li" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <button className={`btn sm no-print ${ok ? "pri" : ""}`} aria-label={ok ? "Sent" : "Mark sent"} onClick={() => tick(r)}>{ok ? "✓" : "○"}</button>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t"><Link href={`/partners/p/?id=${r.link}`}>{r.name}</Link></div>
                <div className="sub">{[r.gave ? `${money(r.gave)} given${r.monthly ? " (monthly)" : ""}` : "", r.baby ? `${money(r.baby)} for our daughter` : "", r.cards ? `${money(r.cards)} in gift cards` : ""].filter(Boolean).join(" · ")}</div>
                <div className="small" style={{ whiteSpace: "pre-line", marginTop: 2 }}>{r.address?.trim() || <span className="muted">No address yet. Add it on their page.</span>}</div>
              </div>
            </div>
          );
        })}
        {gifts.data && !rows.length && <div className="li muted">No gifts recorded for {year}.</div>}
        {rows.length > 0 && done.data && !list.length && <div className="li">All sent 🎉</div>}
      </div>
    </>
  );
}
