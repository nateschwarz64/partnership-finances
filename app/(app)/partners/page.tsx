"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, monthLabel, shortDate } from "@/lib/format";
import { activePledge, pname, type Gift, type Task } from "@/lib/partners";
import { AddTask, TaskRow, ThankRow } from "@/components/PartnerBits";
import { GiftCardRow, type GiftCard } from "@/components/GiftCards";
import { matchPeriods } from "@/lib/statements";
import { givingTotals, usePartnerGiving, useSupport } from "@/lib/support";
import { isThisWeek } from "@/lib/week";
import { WeekCare } from "@/components/Week";
import { PartnerChanges } from "@/components/PartnerChanges";
import { GratitudeCard } from "@/components/Gratitude";

type Filter = "all" | "monthly" | "occasional" | "prays" | "quiet" | "signal" | "email" | "both" | "neither" | "unheard";
const FILTERS: [Filter, string][] = [["all", "Everyone"], ["monthly", "Monthly"], ["occasional", "Occasional"], ["prays", "Prays"], ["quiet", "Not in touch lately"]];
const LIST_FILTERS: [Filter, string][] = [["signal", "Signal"], ["email", "Email"], ["both", "Both lists"], ["neither", "Neither list"]];

const LIST_CHIP = { fontSize: 11, padding: "1px 7px", borderRadius: 10, background: "rgba(24,160,140,.14)", color: "inherit", fontWeight: 600 } as const;

type Stmt = { id: string; pay_date: string; gross_cents: number; fee_cents: number; to_reserves_cents: number; from_reserves_cents: number; from_aims_cents: number; net_pay_cents: number; reserve_balance_cents: number | null };

// Partners at a glance: who to reach out to and thank, then support against the goal, and everyone.
export default function PartnersPage() {
  return <Suspense><Partners /></Suspense>;
}
function Partners() {
  const { partners, pledges, settings: goal, aimsIds, now: support } = useSupport();
  const gifts = useQuery<Gift[]>("gifts_all", (sb) => sb.from("pf_gifts").select("*").order("gift_date", { ascending: false }).limit(5000));
  const toThank = useQuery<Gift[]>("gifts_to_thank", (sb) => sb.rpc("pf_gifts_to_thank")).data ?? [];
  const cardsToThank = useQuery<GiftCard[]>("gift_cards_to_thank", (sb) => sb.from("pf_gift_cards").select("*").is("thanked_at", null).not("giver", "is", null).order("given_on"));
  const tasks = useQuery<Task[]>("tasks_open", (sb) => sb.from("pf_partner_tasks").select("*").is("done_at", null).order("due_on", { ascending: true, nullsFirst: false }));
  const stmts = useQuery<Stmt[]>("support_statements", (sb) => sb.from("pf_support_statements").select("*").order("pay_date", { ascending: false }).limit(2));
  const yearStmts = useQuery<{ pay_date: string }[]>(`statement_dates:${new Date().getFullYear()}`, (sb) => sb.from("pf_support_statements").select("pay_date").gte("pay_date", `${new Date().getFullYear()}-01-20`));
  const missingCount = !yearStmts.data ? 0 : matchPeriods(new Date().getFullYear(), new Date().toLocaleDateString("en-CA"), yearStmts.data).filter((r) => !r.stmt).length;
  const households = useQuery<{ id: string; name: string }[]>("households", (sb) => sb.from("pf_households").select("id,name"));
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // "See who" on the monthly update comes here with ?list=none.
  const qs = useSearchParams();
  const listTop = useRef<HTMLDivElement>(null);
  useEffect(() => { if (qs.get("list") === "none") { setFilter("unheard"); setTimeout(() => listTop.current?.scrollIntoView({ block: "start" }), 300); } }, [qs]);
  const [showGoal, setShowGoal] = useState(false);
  const [moreThanks, setMoreThanks] = useState(false);
  const [moreTasks, setMoreTasks] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingTask, setAddingTask] = useState(false);

  const byId = useMemo(() => new Map((partners.data ?? []).map((p) => [p.id, p])), [partners.data]);
  const pl = pledges.data ?? [], G = gifts.data ?? [];
  const notAims = (id: string | null) => !id || !aimsIds.has(id);
  const goalCents = goal.data?.support_goal_cents ?? 0;
  const { tax, fee, housing, budgetNeed, pledged, aimsMonthly, target, needed, toRaise, promisedPay } = support ?? { tax: 0, fee: 0, housing: 0, budgetNeed: 0, pledged: 0, aimsMonthly: 0, target: 0, needed: 0, toRaise: 0, promisedPay: 0 };
  // Until everything has loaded, show "…" instead of a number that isn't true yet.
  const amt = (cents: number) => (support ? money(cents, true) : "…");
  const pct = target ? Math.round((pledged / target) * 100) : 0;
  // What's really coming in: the last two AIMS paychecks (one month), after taxes.
  const recentPay = (stmts.data ?? []).slice(0, 2);
  const payNow = support && recentPay.length ? Math.round(support.afterTax(recentPay.reduce((t, x) => t + x.net_pay_cents, 0) * (2 / recentPay.length))) : null;
  const fits = payNow != null && payNow >= budgetNeed;
  const giving = usePartnerGiving();
  const gv = givingTotals(giving.data ?? []);
  const lastGift = useMemo(() => { const x = new Map<string, string>(); for (const g of G) if (g.partner_id && !x.has(g.partner_id)) x.set(g.partner_id, g.gift_date); return x; }, [G]);
  const monthlyIds = support?.monthlyIds ?? new Set<string>();

  const hhName = new Map((households.data ?? []).map((h) => [h.id, h.name]));
  const ninety = new Date(Date.now() - 90 * 864e5).toLocaleDateString("en-CA");
  // Monthly households where nobody gets either update.
  const unheard = (() => {
    const key = (p: { id: string; household_id: string | null }) => p.household_id ?? p.id;
    const all = partners.data ?? [], hears = new Set(all.filter((p) => p.in_signal || p.in_email_list).map(key));
    return new Set(all.filter((p) => monthlyIds.has(p.id) && !hears.has(key(p))).map((p) => p.id));
  })();
  const list = (partners.data ?? []).filter((p) => {
    if (filter === "unheard" && !unheard.has(p.id)) return false;
    if (filter === "monthly" && !monthlyIds.has(p.id)) return false;
    if (filter === "occasional" && (monthlyIds.has(p.id) || !lastGift.has(p.id))) return false;
    if (filter === "prays" && !p.prays) return false;
    if (filter === "signal" && !p.in_signal) return false;
    if (filter === "email" && !p.in_email_list) return false;
    if (filter === "both" && !(p.in_signal && p.in_email_list)) return false;
    if (filter === "neither" && (p.in_signal || p.in_email_list)) return false;
    if (filter === "quiet" && p.last_contact_on && p.last_contact_on >= ninety) return false;
    const s = q.trim().toLowerCase();
    return !s || `${pname(p)} ${p.email ?? ""} ${p.phone ?? ""} ${p.tags.join(" ")} ${hhName.get(p.household_id ?? "") ?? ""} ${p.church ?? ""}`.toLowerCase().includes(s);
  });

  // A household shows once: its name, who's in it, and what they give together.
  const rows = (() => {
    const out = new Map<string, { key: string; name: string; people: string; link: string; pledge: number; lastGift: string; touch: string; prays: boolean; signal: boolean; email: boolean }>();
    const all = partners.data ?? [];
    for (const p of list) {
      const key = p.household_id && hhName.get(p.household_id) ? p.household_id : p.id;
      if (out.has(key)) continue;
      const members = key === p.id ? [p] : all.filter((x) => x.household_id === key);
      const pledge = pl.filter((x) => members.some((m) => m.id === x.partner_id) && activePledge(x)).reduce((s, x) => s + x.amount_cents, 0);
      const max = (xs: (string | null | undefined)[]) => xs.filter(Boolean).sort().pop() ?? "";
      out.set(key, {
        key, link: p.id, name: key === p.id ? pname(p) : hhName.get(key)!, people: key === p.id ? "" : members.map((m) => m.first_name || pname(m)).join(" & "),
        pledge, lastGift: max(members.map((m) => lastGift.get(m.id))), touch: max(members.map((m) => m.last_contact_on)),
        prays: members.some((m) => m.prays), signal: members.some((m) => m.in_signal), email: members.some((m) => m.in_email_list),
      });
    }
    // A to Z by the name shown ("The Smiths" sorts under S).
    const sortKey = (n: string) => n.replace(/^the\s+/i, "").toLowerCase();
    return [...out.values()].sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)));
  })();
  async function setGoal() {
    const v = window.prompt("Monthly goal for partner promises ($)", String(goalCents / 100));
    if (v === null) return;
    const c = Math.round(parseFloat(v.replace(/[$,]/g, "")) * 100);
    if (!c) return;
    const { error } = await supabase().from("pf_settings").update({ support_goal_cents: c }).eq("id", 1);
    if (error) return toastError(error);
    goal.reload();
  }
  async function setPct(col: "support_tax_pct" | "support_fee_pct", label: string, now: number) {
    const v = window.prompt(label, String(now));
    if (v === null) return;
    const n = parseFloat(v);
    if (!(n >= 0 && n < 100)) return toast("Use a number from 0 to 99");
    const { error } = await supabase().from("pf_settings").update({ [col]: n }).eq("id", 1);
    if (error) return toastError(error);
    goal.reload();
  }
  async function addPartner(form: HTMLFormElement) {
    const f = new FormData(form);
    const row = { first_name: String(f.get("first") ?? "").trim(), last_name: String(f.get("last") ?? "").trim(), phone: String(f.get("phone") ?? "").trim() || null, email: String(f.get("email") ?? "").trim() || null };
    if (!row.first_name && !row.last_name) return toast("Add a name");
    const { data, error } = await supabase().from("pf_partners").insert(row).select("id").single();
    if (error) return toastError(error);
    location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/p/?id=${data.id}`;
  }

  async function addTo(id: string, col: "in_signal" | "in_email_list", name: string) {
    const { error } = await supabase().from("pf_partners").update({ [col]: true }).eq("id", id);
    if (error) return toastError(error);
    toast(`Added ${name} to the ${col === "in_signal" ? "Signal" : "email"} list`); refreshAll();
  }
  const later = (tasks.data ?? []).filter((t) => !isThisWeek(t));

  return (
    <>
      <div className="page-head"><div><h1>Partners</h1><p className="muted">{partners.data ? partners.data.length : "…"} people{rows.length !== list.length ? ` in ${rows.length} households and singles` : ""}</p></div>
        <div className="btn-row"><button className="btn pri" onClick={() => setAdding(!adding)}>Add a partner</button></div></div>

      <Link href="/partners/giving/" className="card" style={{ display: "block", padding: "18px 16px", textAlign: "center", color: "inherit", textDecoration: "none" }}>
        <div className="sub" style={{ fontWeight: 700 }}>Personal support this month</div>
        <div style={{ fontSize: 48, fontWeight: 800, lineHeight: 1.1, margin: "4px 0", color: "var(--grn)" }}>{giving.data ? money(gv.thisMonth, true) : "…"}</div>
        <div className="sub">Given by partners, not counting AIMS&apos;s monthly amount</div>
        <div style={{ display: "flex", justifyContent: "center", gap: 18, flexWrap: "wrap", marginTop: 10, fontSize: 14 }}>
          <span>Promised <b>{amt(pledged)}</b>/mo</span>
          <span>{giving.data ? <>{monthLabel(gv.lastMonthKey).split(" ")[0]} <b>{money(gv.lastMonth, true)}</b></> : "…"}</span>
          <span>{giving.data ? <>{gv.year} <b>{money(gv.thisYear, true)}</b></> : "…"}</span>
          <span>{giving.data ? <>All time <b>{money(gv.allTime, true)}</b></> : "…"}</span>
        </div>
        <div className="small" style={{ marginTop: 8, color: "var(--acc, inherit)", textDecoration: "underline" }}>See every month ›</div>
      </Link>

      {adding && (
        <form className="card" style={{ padding: 14, display: "grid", gap: 8 }} onSubmit={(e) => { e.preventDefault(); addPartner(e.currentTarget); }}>
          <b>New partner</b>
          <div className="form-2">
            <label className="field"><span>First name</span><input className="input" name="first" autoFocus /></label>
            <label className="field"><span>Last name</span><input className="input" name="last" /></label>
            <label className="field"><span>Phone</span><input className="input" name="phone" inputMode="tel" /></label>
            <label className="field"><span>Email</span><input className="input" name="email" inputMode="email" /></label>
          </div>
          <div className="btn-row"><button className="btn pri">Add</button><button type="button" className="btn ghost" onClick={() => setAdding(false)}>Cancel</button></div>
        </form>
      )}

      <WeekCare />

      <div id="thanks" style={{ scrollMarginTop: 72 }}>
        {toThank.length + (cardsToThank.data ?? []).length > 0 && (
          <div className="card row-list">
            <div className="li"><b>🙏 Thank-yous to send ({toThank.length + (cardsToThank.data ?? []).length})</b></div>
            {(cardsToThank.data ?? []).map((c) => <GiftCardRow key={c.id} c={c} onChange={() => cardsToThank.reload()} />)}
            {toThank.slice(0, moreThanks ? 30 : 3).map((g) => <ThankRow key={g.id} g={g} partner={g.partner_id ? byId.get(g.partner_id) : undefined} onChange={() => gifts.reload()} />)}
            {toThank.length > 3 && <button className="li linklike" onClick={() => setMoreThanks(!moreThanks)}>{moreThanks ? "Show less" : `Show ${toThank.length - 3} more`}</button>}
          </div>
        )}
      </div>

      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b>Coming up{later.length ? ` (${later.length})` : ""}</b>
          <button className="btn ghost sm" onClick={() => setAddingTask(!addingTask)}>{addingTask ? "Close" : "Add"}</button></div>
        {addingTask && <div className="li"><AddTask onDone={() => { setAddingTask(false); tasks.reload(); }} /></div>}
        {later.slice(0, moreTasks ? undefined : 4).map((t) => <TaskRow key={t.id} t={t} partner={t.partner_id ? byId.get(t.partner_id) : undefined} onChange={() => tasks.reload()} />)}
        {later.length > 4 && <button className="li linklike" onClick={() => setMoreTasks(!moreTasks)}>{moreTasks ? "Show less" : `Show ${later.length - 4} more`}</button>}
        {tasks.data && !later.length && !addingTask && <div className="li muted small">Nothing after this week yet.</div>}
        <Link href="/partners/rules/" className="li">How often we reach out ›</Link>
      </div>

      <GratitudeCard partners={partners.data ?? []} households={households.data ?? []} />

      <div className="card row-list wrap-subs">
        <div className="li"><b>Your monthly money</b></div>
        <div className="li" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 24 }}>💵</span>
          <div className="grow"><div className="sub">Coming in now</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{payNow != null ? `${money(payNow, true)} a month` : support && stmts.data ? "Bring in an AIMS statement" : "…"}</div>
            <div className="sub">{payNow != null ? `Your last ${recentPay.length} AIMS paycheck${recentPay.length > 1 ? "s" : ""}${tax ? `, less ${tax}% taxes${housing ? " (not on the housing allowance)" : ""}` : ""}. ` : ""}If every promise comes in: {amt(promisedPay)}.</div></div>
        </div>
        <Link href="/budget/" className="li" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 24 }}>🧾</span>
          <div className="grow"><div className="sub">Your budget</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{amt(budgetNeed)} a month</div>
            <div className="sub">All of this month&apos;s funds added up</div></div>
          <span className="muted">›</span>
        </Link>
        {payNow != null && budgetNeed > 0 && (
          <div className="li" style={{ background: fits ? "var(--grn-s)" : "var(--amb-s)", fontWeight: 700, color: fits ? "var(--grn)" : "var(--amb)" }}>
            {fits ? `✓ Your budget fits what's coming in${payNow - budgetNeed >= 100 ? `, with ${money(payNow - budgetNeed, true)} to spare` : ""}.` : `⚠ Your budget is ${money(budgetNeed - payNow, true)} a month more than what's coming in.`}
          </div>
        )}
        <div className="li" style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <span style={{ fontSize: 24 }}>🎯</span>
            <div className="grow"><div className="sub">To raise</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>{!support ? "…" : toRaise ? `${money(toRaise, true)} more a month` : target ? "Covered 🎉" : "No goal set yet"}</div>
              <div className="sub">{support ? <>Partners promise {money(pledged, true)} of the {money(target, true)} a month you're aiming for · {monthlyIds.size} monthly partners</> : "Adding it up…"}</div></div>
          </div>
          <div style={{ height: 10, background: "var(--gry-s)", borderRadius: 6, overflow: "hidden" }}><div style={{ width: `${Math.min(100, pct)}%`, height: "100%", background: "var(--grn)", borderRadius: 6 }} /></div>
          {showGoal ? (
            <div className="small muted" style={{ display: "grid", gap: 6 }}>
              <div>Your goal is {money(target, true)} a month in partner promises. Your budget alone ({money(budgetNeed, true)} this month) would need {money(needed, true)}: the budget{tax ? `, plus ${tax}% taxes${housing ? ` on everything above the ${money(housing, true)} a month housing allowance` : ""}` : ""}{aimsMonthly ? `, minus ${money(aimsMonthly, true)} AIMS gives you` : ""}{fee ? `, plus the ${fee}% AIMS fee on donations` : ""}.</div>
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                <button className="btn ghost sm" onClick={() => setPct("support_tax_pct", "Taxes taken out after your pay, on everything except the housing allowance (%)", tax)}>Taxes: {tax}%</button>
                <button className="btn ghost sm" onClick={() => setPct("support_fee_pct", "AIMS fee on donations (%)", fee)}>AIMS fee: {fee}%</button>
                <Link href="/more/finances/" className="btn ghost sm">Housing allowance: {money(housing, true)}/mo</Link>
                <button className="btn ghost sm" onClick={setGoal}>Change the goal</button>
              </div>
            </div>
          ) : <button className="linklike small" style={{ justifySelf: "start" }} onClick={() => setShowGoal(true)}>How is this worked out?</button>}
        </div>
      </div>

      <PartnerChanges pledges={pl} partners={partners.data ?? []} households={households.data ?? []} aimsIds={aimsIds} needed={needed} ready={!!support && !!households.data} />

      <div ref={listTop} style={{ scrollMarginTop: 72 }} />
      <input className="input" type="search" placeholder="🔍 Find a partner" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 16 }} />
      <div className="btn-row" style={{ flexWrap: "wrap" }}>{FILTERS.map(([k, l]) => <button key={k} className={`btn sm ${filter === k ? "pri" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}</div>
      <div className="btn-row" style={{ flexWrap: "wrap", alignItems: "center" }}><span className="muted small">Update lists:</span>{LIST_FILTERS.map(([k, l]) => {
        const all = partners.data ?? [];
        const n = all.filter((p) => k === "signal" ? p.in_signal : k === "email" ? p.in_email_list : k === "both" ? p.in_signal && p.in_email_list : !p.in_signal && !p.in_email_list).length;
        return <button key={k} className={`btn sm ${filter === k ? "pri" : ""}`} onClick={() => setFilter(filter === k ? "all" : k)}>{l} ({n})</button>;
      })}{(unheard.size > 0 || filter === "unheard") && <button className={`btn sm ${filter === "unheard" ? "pri" : ""}`} onClick={() => setFilter(filter === "unheard" ? "all" : "unheard")}>Monthly, on neither</button>}</div>
      <div className="card row-list">
        {rows.map((r) => filter === "unheard" ? (
            <div key={r.key} className="li" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <div className="grow" style={{ minWidth: 0 }}><div className="t"><Link href={`/partners/p/?id=${r.link}`}>{r.name}</Link></div><div className="sub">{r.pledge ? `${money(r.pledge, true)}/mo` : ""}</div></div>
              <button className="btn sm" onClick={() => addTo(r.link, "in_signal", r.name)}>+ Signal</button><button className="btn sm" onClick={() => addTo(r.link, "in_email_list", r.name)}>+ Email</button>
            </div>
        ) : (
            <Link key={r.key} href={`/partners/p/?id=${r.link}`} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{r.name}{r.prays ? " 🙏" : ""}
                  {r.signal && <span className="chip" style={LIST_CHIP}>Signal</span>}
                  {r.email && <span className="chip" style={LIST_CHIP}>Email</span>}</div>
                <div className="sub">{r.people ? `${r.people} · ` : ""}{r.pledge ? `${money(r.pledge, true)}/mo` : r.lastGift ? `Last gift ${r.lastGift}` : "No gifts yet"}{r.touch ? ` · in touch ${r.touch}` : ""}</div>
              </div>
              <span className="muted">›</span>
            </Link>
        ))}
        {partners.data && !list.length && <div className="li muted">{filter === "unheard" ? "Every monthly partner gets an update 🎉" : "No one matches."}</div>}
      </div>

      <div className="card row-list">
        <div className="li"><b>Admin</b><div className="sub">Statements and paperwork</div></div>
        <Link href="/partners/import/" className="li">Bring in AIMS statements ›</Link>
        <Link href="/partners/import/old-sheet/" className="li">Bring in the 2017–2018 ACTS sheet (one time) ›</Link>
        <Link href="/partners/statements/" className="li" style={missingCount > 0 ? { color: "var(--amb)" } : undefined}>{new Date().getFullYear()} statements{missingCount > 0 ? ` · ${missingCount} missing` : ""}{stmts.data?.[0] ? ` · last payday ${shortDate(stmts.data[0].pay_date)}` : ""} ›</Link>
        <Link href="/partners/missing/" className="li">Missed monthly gifts ›</Link>
        <Link href="/partners/year-end/" className="li">Year-end thank-yous ›</Link>
        <Link href="/partners/gift-cards/" className="li">🎁 Gift cards ›</Link>
      </div>
    </>
  );
}
