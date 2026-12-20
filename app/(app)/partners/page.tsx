"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { money, monthKey, shortDate } from "@/lib/format";
import { activePledge, pname, type Gift, type Partner, type Pledge, type Task } from "@/lib/partners";
import { AddTask, TaskRow, ThankRow } from "@/components/PartnerBits";
import { GiftCardRow, type GiftCard } from "@/components/GiftCards";
import { matchPeriods } from "@/lib/statements";

type Filter = "all" | "monthly" | "occasional" | "prays" | "quiet" | "signal" | "email" | "both" | "neither";
const FILTERS: [Filter, string][] = [["all", "Everyone"], ["monthly", "Monthly"], ["occasional", "Occasional"], ["prays", "Prays"], ["quiet", "Not in touch lately"]];
const LIST_FILTERS: [Filter, string][] = [["signal", "Signal"], ["email", "Email"], ["both", "Both lists"], ["neither", "Neither list"]];

const LIST_CHIP = { fontSize: 11, padding: "1px 7px", borderRadius: 10, background: "rgba(24,160,140,.14)", color: "inherit", fontWeight: 600 } as const;

type Stmt = { id: string; pay_date: string; gross_cents: number; fee_cents: number; to_reserves_cents: number; from_reserves_cents: number; from_aims_cents: number; net_pay_cents: number; reserve_balance_cents: number | null };

// Partners at a glance: support against the goal, who to thank, what to follow up on, and everyone.
export default function Partners() {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const pledges = useQuery<Pledge[]>("pledges_all", (sb) => sb.from("pf_pledges").select("*"));
  const gifts = useQuery<Gift[]>("gifts_all", (sb) => sb.from("pf_gifts").select("*").order("gift_date", { ascending: false }).limit(5000));
  const cardsToThank = useQuery<GiftCard[]>("gift_cards_to_thank", (sb) => sb.from("pf_gift_cards").select("*").is("thanked_at", null).not("giver", "is", null).order("given_on"));
  const tasks = useQuery<Task[]>("tasks_open", (sb) => sb.from("pf_partner_tasks").select("*").is("done_at", null).order("due_on", { ascending: true, nullsFirst: false }));
  const goal = useQuery<{ support_goal_cents: number; support_tax_pct: number; support_fee_pct: number }>("support_goal", (sb) => sb.from("pf_settings").select("support_goal_cents,support_tax_pct,support_fee_pct").eq("id", 1).single());
  const budgets = useQuery<{ budget_cents: number }[]>(`fund_budgets:${monthKey()}`, (sb) => sb.from("pf_v_fund_months").select("budget_cents").eq("month", monthKey()));
  const stmts = useQuery<Stmt[]>("support_statements", (sb) => sb.from("pf_support_statements").select("*").order("pay_date", { ascending: false }).limit(2));
  const yearStmts = useQuery<{ pay_date: string }[]>(`statement_dates:${new Date().getFullYear()}`, (sb) => sb.from("pf_support_statements").select("pay_date").gte("pay_date", `${new Date().getFullYear()}-01-20`));
  const missingCount = matchPeriods(new Date().getFullYear(), new Date().toLocaleDateString("en-CA"), yearStmts.data ?? []).filter((r) => !r.stmt).length;
  // Clergy housing allowance (typed in Our finances on Home): no income tax on that part of the pay.
  const housingQ = useQuery<{ monthly_gross_cents: number }[]>("income_sources_housing", (sb) => sb.from("pf_income_sources").select("monthly_gross_cents").eq("kind", "housing_allowance").is("archived_at", null));
  const households = useQuery<{ id: string; name: string }[]>("households", (sb) => sb.from("pf_households").select("id,name"));
  // Make any follow-ups the rules call for (a week ahead), then show them.
  useEffect(() => { supabase().rpc("pf_run_task_rules").then(({ data }: { data: number | null }) => { if (data) tasks.reload(); }); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [showGoal, setShowGoal] = useState(false);
  const [moreThanks, setMoreThanks] = useState(false);
  const [moreTasks, setMoreTasks] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingTask, setAddingTask] = useState(false);

  const byId = useMemo(() => new Map((partners.data ?? []).map((p) => [p.id, p])), [partners.data]);
  const pl = pledges.data ?? [], G = gifts.data ?? [];
  // AIMS is the organization, not a partner: its own money doesn't count toward the partnership goal.
  const aimsIds = new Set((partners.data ?? []).filter((p) => `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim().toUpperCase() === "AIMS").map((p) => p.id));
  const notAims = (id: string | null) => !id || !aimsIds.has(id);
  const pledged = pl.filter((p) => activePledge(p) && notAims(p.partner_id)).reduce((s, p) => s + p.amount_cents, 0);
  const goalCents = goal.data?.support_goal_cents ?? 0;
  // What the budget needs: this month's fund budgets, plus payroll taxes on the pay, plus the AIMS fee on donations.
  const budgetNeed = (budgets.data ?? []).reduce((s, b) => s + (b.budget_cents ?? 0), 0);
  const tax = Number(goal.data?.support_tax_pct ?? 0), fee = Number(goal.data?.support_fee_pct ?? 10);
  // AIMS's own monthly money is added to the pay after the fee, so partners only need to cover the rest.
  const aimsMonthly = pl.filter((p) => activePledge(p) && !notAims(p.partner_id)).reduce((t, p) => t + p.amount_cents, 0);
  const housing = (housingQ.data ?? []).reduce((t, x) => t + x.monthly_gross_cents, 0);
  // Taxes come out after the pay, on everything except the housing allowance.
  const afterTax = (pay: number) => pay - (tax / 100) * Math.max(0, pay - housing);
  const payFor = (takeHome: number) => (takeHome <= housing ? takeHome : (takeHome - (tax / 100) * housing) / (1 - tax / 100));
  const needed = Math.max(0, Math.round((payFor(budgetNeed) - aimsMonthly) / (1 - fee / 100) / 500) * 500);
  // Aim for what the budget needs; fall back to the saved goal when there's no budget this month.
  const target = budgetNeed > 0 ? needed : goalCents;
  const pct = target ? Math.round((pledged / target) * 100) : 0;
  // What's really coming in: the last two AIMS paychecks (one month), after taxes.
  const recentPay = (stmts.data ?? []).slice(0, 2);
  const payNow = recentPay.length ? Math.round(afterTax(recentPay.reduce((t, x) => t + x.net_pay_cents, 0) * (2 / recentPay.length))) : null;
  const promisedPay = Math.round(afterTax(pledged * (1 - fee / 100) + aimsMonthly));
  const fits = payNow != null && payNow >= budgetNeed;
  const m = monthKey();
  const thisMonth = G.filter((g) => g.gift_date >= m && notAims(g.partner_id)).reduce((s, g) => s + g.amount_cents, 0);
  const lastGift = useMemo(() => { const x = new Map<string, string>(); for (const g of G) if (g.partner_id && !x.has(g.partner_id)) x.set(g.partner_id, g.gift_date); return x; }, [G]);
  const monthlyIds = new Set(pl.filter((p) => activePledge(p) && notAims(p.partner_id)).map((p) => p.partner_id));

  // Thank-yous: every one-time gift, and the first gift of a monthly partner. Regular monthly gifts don't need one each month.
  const toThank = useMemo(() => G.filter((g) => !g.thanked_at && (g.kind === "one_time" || !G.some((o) => o.partner_id === g.partner_id && o.kind === "monthly" && o.gift_date < g.gift_date))), [G]);

  const hhName = new Map((households.data ?? []).map((h) => [h.id, h.name]));
  const ninety = new Date(Date.now() - 90 * 864e5).toLocaleDateString("en-CA");
  const list = (partners.data ?? []).filter((p) => {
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
    const v = window.prompt("Monthly support goal ($)", String(goalCents / 100));
    if (v === null) return;
    const c = Math.round(parseFloat(v.replace(/[$,]/g, "")) * 100);
    if (!c) return;
    const { error } = await supabase().from("pf_settings").update({ support_goal_cents: c }).eq("id", 1);
    if (error) return toast(error.message);
    goal.reload();
  }
  async function setPct(col: "support_tax_pct" | "support_fee_pct", label: string, now: number) {
    const v = window.prompt(label, String(now));
    if (v === null) return;
    const n = parseFloat(v);
    if (!(n >= 0 && n < 100)) return toast("Use a number from 0 to 99");
    const { error } = await supabase().from("pf_settings").update({ [col]: n }).eq("id", 1);
    if (error) return toast(error.message);
    goal.reload();
  }
  async function addPartner(form: HTMLFormElement) {
    const f = new FormData(form);
    const row = { first_name: String(f.get("first") ?? "").trim(), last_name: String(f.get("last") ?? "").trim(), phone: String(f.get("phone") ?? "").trim() || null, email: String(f.get("email") ?? "").trim() || null };
    if (!row.first_name && !row.last_name) return toast("Add a name");
    const { data, error } = await supabase().from("pf_partners").insert(row).select("id").single();
    if (error) return toast(error.message);
    location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/p/?id=${data.id}`;
  }

  // One clear next step, then the few after it. Order: follow-ups due, thank-yous, statements, reaching out.
  const todayIso = new Date().toLocaleDateString("en-CA");
  const nextSteps = (() => {
    const out: { icon: string; text: string; why: string; href: string }[] = [];
    const link = (id: string | null | undefined) => (id ? `/partners/p/?id=${id}` : "/partners/");
    for (const t of (tasks.data ?? []).filter((t) => t.due_on && t.due_on <= todayIso).slice(0, 3))
      out.push({ icon: "✅", text: t.title, why: `Follow-up due ${shortDate(t.due_on!)}`, href: link(t.partner_id) });
    for (const g of toThank.slice(0, 3)) {
      const who = g.partner_id ? pname(byId.get(g.partner_id)) : g.donor_name || "a giver";
      out.push({ icon: "🙏", text: `Thank ${who}`, why: `${money(g.amount_cents)} on ${shortDate(g.gift_date)}`, href: link(g.partner_id) });
    }
    for (const c of (cardsToThank.data ?? []).slice(0, 2))
      out.push({ icon: "🎁", text: `Thank ${c.giver}`, why: `${money(c.amount_cents)} ${c.store} gift card on ${shortDate(c.given_on)}`, href: c.partner_id ? link(c.partner_id) : "/partners/gift-cards/" });
    if (yearStmts.data) {
      const miss = matchPeriods(new Date().getFullYear(), todayIso, yearStmts.data).filter((r) => !r.stmt);
      const last = miss[miss.length - 1];
      if (last) out.push({ icon: "📄", text: `Bring in the AIMS statement for ${last.label}`, why: miss.length > 1 ? `${miss.length} this year are missing` : `Payday was around ${shortDate(last.payday)}`, href: "/partners/import/" });
    }
    const quiet = (partners.data ?? []).filter((p) => monthlyIds.has(p.id) && (!p.last_contact_on || p.last_contact_on < ninety))
      .sort((a, b) => (a.last_contact_on ?? "").localeCompare(b.last_contact_on ?? ""));
    for (const p of quiet.slice(0, 2)) out.push({ icon: "💬", text: `Reach out to ${pname(p)}`, why: p.last_contact_on ? `Last in touch ${shortDate(p.last_contact_on)}` : "Monthly partner, no contact logged yet", href: link(p.id) });
    return out;
  })();

  return (
    <>
      <div className="page-head"><div><h1>Partners</h1><p className="muted">{(partners.data ?? []).length} people{rows.length !== list.length ? ` in ${rows.length} households and singles` : ""}</p></div>
        <div className="btn-row"><Link href="/partners/gift-cards/" className="btn">🎁 Gift card</Link><button className="btn pri" onClick={() => setAdding(!adding)}>Add a partner</button></div></div>

      <div className="card row-list">
        <div className="li"><b>Your monthly money</b></div>
        <div className="li" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 24 }}>💵</span>
          <div className="grow"><div className="sub">Coming in now</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{payNow != null ? `${money(payNow, true)} a month` : "Bring in an AIMS statement"}</div>
            <div className="sub">{payNow != null ? `Your last ${recentPay.length} AIMS paycheck${recentPay.length > 1 ? "s" : ""}${tax ? `, less ${tax}% taxes${housing ? " (not on the housing allowance)" : ""}` : ""}. ` : ""}If every promise comes in: {money(promisedPay, true)}.</div></div>
        </div>
        <Link href="/budget/" className="li" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 24 }}>🧾</span>
          <div className="grow"><div className="sub">Your budget</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{money(budgetNeed, true)} a month</div>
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
              <div style={{ fontSize: 22, fontWeight: 800 }}>{target > pledged ? `${money(target - pledged, true)} more a month` : "Covered 🎉"}</div>
              <div className="sub">Partners promise {money(pledged, true)} of the {money(target, true)} a month your budget needs · {monthlyIds.size} monthly partners</div></div>
          </div>
          <div style={{ height: 10, background: "var(--gry-s)", borderRadius: 6, overflow: "hidden" }}><div style={{ width: `${Math.min(100, pct)}%`, height: "100%", background: "var(--grn)", borderRadius: 6 }} /></div>
          {showGoal ? (
            <div className="small muted" style={{ display: "grid", gap: 6 }}>
              <div>How {money(target, true)} is worked out: budget {money(budgetNeed, true)}{tax ? `, plus ${tax}% taxes${housing ? ` on everything above the ${money(housing, true)} a month housing allowance` : ""}` : ""}{aimsMonthly ? `, minus ${money(aimsMonthly, true)} AIMS gives you` : ""}{fee ? `, plus the ${fee}% AIMS fee on donations` : ""}.{budgetNeed ? "" : " (No budget set this month, so your saved goal is used.)"}</div>
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                <button className="btn ghost sm" onClick={() => setPct("support_tax_pct", "Taxes taken out after your pay, on everything except the housing allowance (%)", tax)}>Taxes: {tax}%</button>
                <button className="btn ghost sm" onClick={() => setPct("support_fee_pct", "AIMS fee on donations (%)", fee)}>AIMS fee: {fee}%</button>
                <Link href="/#overview" className="btn ghost sm">Housing allowance: {money(housing, true)}/mo</Link>
                {!budgetNeed && <button className="btn ghost sm" onClick={setGoal}>Change the goal</button>}
              </div>
            </div>
          ) : <button className="linklike small" style={{ justifySelf: "start" }} onClick={() => setShowGoal(true)}>How is this worked out?</button>}
          <div className="sub">{money(thisMonth, true)} from partners so far this month</div>
        </div>
      </div>

      {partners.data && tasks.data && gifts.data && (
        <div className="card row-list">
          <div className="li"><b>👉 Your next step</b></div>
          {nextSteps[0] ? (
            <Link href={nextSteps[0].href} className="li" style={{ display: "flex", gap: 12, alignItems: "center", background: "var(--blu-s)" }}>
              <span style={{ fontSize: 26 }}>{nextSteps[0].icon}</span>
              <div className="grow"><div className="t" style={{ fontSize: 17, fontWeight: 700 }}>{nextSteps[0].text}</div><div className="sub">{nextSteps[0].why}</div></div>
              <span className="muted">›</span>
            </Link>
          ) : <div className="li">🎉 You&apos;re all caught up. Nice work.</div>}
          {nextSteps.length > 1 && <div className="li muted small">Then:</div>}
          {nextSteps.slice(1, 4).map((x, i) => (
            <Link key={i} href={x.href} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <span>{x.icon}</span><div className="grow"><div className="t">{x.text}</div><div className="sub">{x.why}</div></div><span className="muted">›</span>
            </Link>
          ))}
        </div>
      )}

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

      {toThank.length + (cardsToThank.data ?? []).length > 0 && (
        <div className="card row-list">
          <div className="li"><b>🙏 Thank-yous to send ({toThank.length + (cardsToThank.data ?? []).length})</b></div>
          {(cardsToThank.data ?? []).map((c) => <GiftCardRow key={c.id} c={c} onChange={() => cardsToThank.reload()} />)}
          {toThank.slice(0, moreThanks ? 30 : 3).map((g) => <ThankRow key={g.id} g={g} partner={g.partner_id ? byId.get(g.partner_id) : undefined} onChange={() => gifts.reload()} />)}
          {toThank.length > 3 && <button className="li linklike" onClick={() => setMoreThanks(!moreThanks)}>{moreThanks ? "Show less" : `Show ${toThank.length - 3} more`}</button>}
        </div>
      )}

      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b>Follow-ups ({(tasks.data ?? []).length})</b>
          <div className="btn-row"><Link href="/partners/rules/" className="btn ghost sm">Rules</Link><button className="btn ghost sm" onClick={() => setAddingTask(!addingTask)}>{addingTask ? "Close" : "Add"}</button></div></div>
        {addingTask && <div className="li"><AddTask onDone={() => { setAddingTask(false); tasks.reload(); }} /></div>}
        {(tasks.data ?? []).slice(0, moreTasks ? undefined : 4).map((t) => <TaskRow key={t.id} t={t} partner={t.partner_id ? byId.get(t.partner_id) : undefined} onChange={() => tasks.reload()} />)}
        {(tasks.data ?? []).length > 4 && <button className="li linklike" onClick={() => setMoreTasks(!moreTasks)}>{moreTasks ? "Show less" : `Show ${(tasks.data ?? []).length - 4} more`}</button>}
        {tasks.data && !tasks.data.length && !addingTask && <div className="li muted small">Nothing to follow up on. Set up Rules to have them made for you.</div>}
      </div>

      <input className="input" type="search" placeholder="🔍 Find a partner" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 16 }} />
      <div className="btn-row" style={{ flexWrap: "wrap" }}>{FILTERS.map(([k, l]) => <button key={k} className={`btn sm ${filter === k ? "pri" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}</div>
      <div className="btn-row" style={{ flexWrap: "wrap", alignItems: "center" }}><span className="muted small">Update lists:</span>{LIST_FILTERS.map(([k, l]) => {
        const all = partners.data ?? [];
        const n = all.filter((p) => k === "signal" ? p.in_signal : k === "email" ? p.in_email_list : k === "both" ? p.in_signal && p.in_email_list : !p.in_signal && !p.in_email_list).length;
        return <button key={k} className={`btn sm ${filter === k ? "pri" : ""}`} onClick={() => setFilter(filter === k ? "all" : k)}>{l} ({n})</button>;
      })}</div>
      <div className="card row-list">
        {rows.map((r) => (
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
        {partners.data && !list.length && <div className="li muted">No one matches.</div>}
      </div>

      <div className="card row-list">
        <div className="li"><b>Admin</b><div className="sub">Statements and paperwork</div></div>
        <Link href="/partners/import/" className="li">Bring in AIMS statements ›</Link>
        <Link href="/partners/statements/" className="li" style={missingCount > 0 ? { color: "var(--amb)" } : undefined}>{new Date().getFullYear()} statements{missingCount > 0 ? ` · ${missingCount} missing` : ""}{stmts.data?.[0] ? ` · last payday ${shortDate(stmts.data[0].pay_date)}` : ""} ›</Link>
        <Link href="/partners/missing/" className="li">Missed monthly gifts ›</Link>
        <Link href="/partners/year-end/" className="li">Year-end thank-yous ›</Link>
        <Link href="/partners/gift-cards/" className="li">🎁 Gift cards ›</Link>
      </div>
    </>
  );
}
