"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { nextSteps, stepOrder, workOutIdeal, type IdealRow } from "@/lib/ideal";
import { workOutSupport, useSupport } from "@/lib/support";
import type { Fund } from "@/lib/types";

type Step = { id: string; fund_id: string; from_month: string; old_cents: number; new_cents: number; created_at: string };

const cents = (v: string) => { const n = Math.round(parseFloat(v.replace(/[$,]/g, "")) * 100); return Number.isFinite(n) && n >= 0 ? n : null; };
const m$ = (c: number) => money(c, true);

// The working budget is what we live on now (every fund on Budget is paced against it).
// The ideal is what we'd spend and save once support is fully raised. As support grows, funds step up toward it.
export default function IdealBudget() {
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const base = workOutIdeal(funds.data ?? [], null);
  const taxes = useQuery<number>(`ideal_taxes:${base.idealBeforeTaxes}`, (sb) => sb.rpc("pf_ideal_taxes", { p_spending: base.idealBeforeTaxes }));
  const plan = workOutIdeal(funds.data ?? [], taxes.data ?? null);
  const steps = useQuery<Step[]>("budget_steps", (sb) => sb.from("pf_budget_steps").select("*").order("created_at", { ascending: false }).limit(20));
  const { now: support, pledges, aimsIds, settings } = useSupport();
  const [open, setOpen] = useState<string | null>(null);
  const next = addMonths(monthKey(), 1);

  // In promises a month: what the working budget needs, and what the ideal would need.
  const need = (budgetNeed: number) => support && pledges.data && settings.data
    ? workOutSupport({ pledges: pledges.data, aimsIds, settings: settings.data, budgetNeed, housing: support.housing }).needed : null;
  const needWorking = need(plan.working), needIdeal = need(plan.ideal);
  // New money a month beyond the working budget, if every promise comes in.
  const room = support ? support.promisedPay - plan.working : 0;
  const suggested = nextSteps(plan.rows, room);
  const order = stepOrder(plan.rows);
  const loaded = funds.data && support && taxes.data !== null;
  const fundName = (id: string) => (funds.data ?? []).find((f) => f.id === id);

  async function saveIdeal(f: Fund, v: string) {
    const c = v.trim() === "" ? null : cents(v);
    if (c === f.ideal_cents) return;
    if (v.trim() !== "" && c === null) return toast("That amount doesn't look right");
    const { error } = await supabase().from("pf_funds").update({ ideal_cents: c }).eq("id", f.id);
    if (error) return toastError(error);
    funds.reload();
  }
  async function step(list: { fund: Fund; to: number }[], from: string) {
    for (const s of list) {
      const { error } = await supabase().rpc("pf_set_working_budget", { p_fund: s.fund.id, p_cents: s.to, p_from: from });
      if (error) { refreshAll(); return toastError(error, `${s.fund.name}: `); }
    }
    toast(list.length === 1 ? `${list[0].fund.name} is ${m$(list[0].to)} a month from ${monthLabel(from)}` : `${list.length} funds stepped up from ${monthLabel(from)}`);
    setOpen(null); refreshAll();
  }
  async function undo(id: string) {
    const { error } = await supabase().rpc("pf_undo_budget_step", { p_id: id });
    if (error) return toastError(error);
    toast("Step undone"); refreshAll();
  }
  async function rank(list: IdealRow[], i: number, d: number) {
    const n = [...list]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x);
    const results = await Promise.all(n.map((r, k) => supabase().from("pf_funds").update({ ideal_rank: k + 1 }).eq("id", r.fund.id)));
    const err = results.find((r) => r.error)?.error;
    if (err) toastError(err);
    funds.reload();
  }
  async function makeGoal(c: number) {
    const { error } = await supabase().from("pf_settings").update({ support_goal_cents: c }).eq("id", 1);
    if (error) return toastError(error);
    toast(`Partner goal is now ${m$(c)} a month`); refreshAll();
  }

  return (
    <>
      <div className="page-head"><div><h1>🌱 Our ideal budget</h1>
        <p className="muted">The <b>working budget</b> is what we live on now: every fund on Budget is paced against it. The <b>ideal</b> is what we&apos;d spend and save once support is fully raised. As support grows, we step funds up toward it, one at a time.</p></div></div>

      <div className="block b-euc" style={{ padding: 18, gap: 8 }}>
        <div style={{ opacity: 0.85, fontSize: 13 }}>Working budget, from {monthLabel(next)}</div>
        <div style={{ fontFamily: "var(--font-head), var(--font-ui), sans-serif", fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>
          {!loaded ? "Adding it up…" : !plan.anySet ? "No ideal set yet" : plan.gap ? `${plan.pct}% of the way to our ideal` : "We're living on our ideal budget 🎉"}
        </div>
        {loaded && <>
          <div className="bar" style={{ height: 12, background: "rgba(255,255,255,.45)" }}><i style={{ width: `${plan.pct}%`, background: "var(--on-pastel)" }} /></div>
          <div className="num" style={{ fontSize: 14 }}>{m$(plan.working)} a month now · ideal {m$(plan.ideal)}{plan.gap ? ` · ${m$(plan.gap)} to go` : ""}</div>
        </>}
      </div>

      {loaded && (
        <div className="card card-pad" style={{ display: "grid", gap: 8 }}>
          <b>What partners would need to promise</b>
          <div className="small">Now: <b className="num">{m$(support.pledged)}</b> a month.</div>
          {needWorking !== null && <div className="small">Working budget: about <b className="num">{m$(needWorking)}</b> a month{support.pledged >= needWorking ? " ✓ covered" : ` (${m$(needWorking - support.pledged)} short)`}.</div>}
          {needIdeal !== null && plan.gap > 0 && <div className="small">Ideal budget: about <b className="num">{m$(needIdeal)}</b> a month ({m$(Math.max(0, needIdeal - support.pledged))} more than now).</div>}
          <div className="small muted">Counts AIMS&apos;s {support.fee}%, AIMS&apos;s own monthly money, and the taxes on the bigger pay. Your partner goal is {m$(support.target)} a month.</div>
          {needIdeal !== null && plan.gap > 0 && plan.anySet && needIdeal !== support.target && (
            <div className="btn-row"><button className="btn sm" onClick={() => makeGoal(needIdeal)}>Make {m$(needIdeal)} our partner goal</button></div>
          )}
        </div>
      )}

      {loaded && plan.gap > 0 && (
        <div className="card card-pad" style={{ display: "grid", gap: 8 }}>
          <b>Next step</b>
          {suggested.length ? <>
            <div className="small">If every promise comes in, about <b>{m$(room)}</b> a month is coming in beyond the working budget. That&apos;s enough for:</div>
            {suggested.map((s) => <div key={s.row.fund.id} className="small num">{s.row.fund.icon} {s.row.fund.name}: {m$(s.row.working)} → <b>{m$(s.to)}</b> (+{m$(s.by)})</div>)}
            <div className="btn-row"><button className="btn pri sm" onClick={() => step(suggested.map((s) => ({ fund: s.row.fund, to: s.to })), next)}>Take {suggested.length === 1 ? "this step" : "these steps"} from {monthLabel(next)}</button></div>
            <div className="small muted">AIMS pay can lag new promises by a month or two, so it&apos;s fine to wait for the money to show up.</div>
          </> : <>
            <div className="small">{needWorking !== null && support.pledged < needWorking
              ? `No room yet: first, about ${m$(needWorking - support.pledged)} a month more in promises to cover the working budget.`
              : "No room yet: the working budget uses everything coming in."}</div>
            {order[0] && <div className="small muted">First up when there&apos;s room: {order[0].fund.icon} {order[0].fund.name} (+{m$(order[0].gap)} to reach its ideal).</div>}
          </>}
        </div>
      )}

      <h3 style={{ marginTop: 6 }}>Each fund</h3>
      <p className="small muted" style={{ marginTop: -6 }}>Type an ideal for each fund. Leave it empty if the working amount is already ideal.</p>
      <div className="card row-list">
        {plan.rows.map((r) => (
          <div key={r.fund.id} style={{ display: "grid", gap: 8, padding: "12px 16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div className="grow" style={{ flex: 1, minWidth: 0 }}>
                <b>{r.fund.icon} {r.fund.name}</b>
                <div className="small muted num">Working {m$(r.working)}{r.gap ? ` · ${m$(r.gap)} below ideal` : r.set ? " · at its ideal ✓" : ""}</div>
              </div>
              {r.auto
                ? <div className="small muted num" style={{ textAlign: "right" }}>Ideal {m$(r.ideal)}<br />{r.fund.slug === "taxes" ? "follows the pay" : "follows its bills"}</div>
                : <label className="field" style={{ width: 96 }}><span>Ideal</span>
                  <input className="input num" inputMode="decimal" placeholder={String(r.working / 100)} defaultValue={r.fund.ideal_cents === null ? "" : String(r.fund.ideal_cents / 100)}
                    onBlur={(e) => saveIdeal(r.fund, e.target.value)} aria-label={`Ideal for ${r.fund.name}`} /></label>}
            </div>
            {r.ideal > 0 && <div className="bar"><i style={{ width: `${Math.min(100, (100 * r.working) / r.ideal)}%`, background: r.gap ? "var(--blu)" : "var(--grn)" }} /></div>}
            {!r.auto && (open === r.fund.id
              ? <StepForm row={r} onSave={(to, from) => step([{ fund: r.fund, to }], from)} onCancel={() => setOpen(null)} />
              : <div className="btn-row"><button className="btn ghost sm" onClick={() => setOpen(r.fund.id)}>Change working amount</button></div>)}
          </div>
        ))}
      </div>
      {plan.rows.some((r) => r.fund.slug === "taxes") && <p className="small muted">Taxes&apos; ideal is the tax on the pay it would take to live on the ideal budget, with the housing allowance as it is now.</p>}

      {order.length > 1 && (
        <>
          <h3 style={{ marginTop: 6 }}>Which fund steps up first</h3>
          <div className="card row-list">
            {order.map((r, i) => (
              <div key={r.fund.id} className="li" style={{ gap: 10 }}>
                <b style={{ width: 22 }}>{i + 1}</b>
                <div className="grow"><div className="t">{r.fund.icon} {r.fund.name}</div><div className="sub num">+{m$(r.gap)} to its ideal</div></div>
                <button className="btn ghost sm" disabled={i === 0} onClick={() => rank(order, i, -1)} aria-label="Move up">↑</button>
                <button className="btn ghost sm" disabled={i === order.length - 1} onClick={() => rank(order, i, 1)} aria-label="Move down">↓</button>
              </div>
            ))}
          </div>
        </>
      )}

      {!!steps.data?.length && (
        <div className="card card-pad" style={{ display: "grid", gap: 6 }}>
          <b>Steps taken</b>
          {steps.data.map((s, i) => {
            const f = fundName(s.fund_id);
            const latest = steps.data!.findIndex((x) => x.fund_id === s.fund_id) === i;
            return (
              <div key={s.id} className="small num" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ flex: 1 }}>{f?.icon} {f?.name ?? "A fund"}: {m$(s.old_cents)} → {m$(s.new_cents)} from {monthLabel(s.from_month)}</span>
                {latest && s.from_month >= monthKey() && <button className="btn ghost sm" onClick={() => undo(s.id)}>Undo</button>}
              </div>
            );
          })}
        </div>
      )}

      <div className="btn-row"><Link className="btn" href="/budget/compare/">📊 Budget, spent &amp; ideal</Link><Link className="btn ghost" href="/budget/">Back to Budget</Link></div>
    </>
  );
}

// Raise (or lower) one fund's working amount from a month on. Earlier months keep what they had.
function StepForm({ row, onSave, onCancel }: { row: IdealRow; onSave: (to: number, from: string) => void; onCancel: () => void }) {
  const [amount, setAmount] = useState(String((row.gap ? row.ideal : row.working) / 100));
  const [from, setFrom] = useState(addMonths(monthKey(), 1));
  const c = cents(amount);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className="form-2">
        <label className="field"><span>New working amount</span><input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="field"><span>Starting</span>
          <select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
            {[0, 1, 2, 3].map((n) => { const m = addMonths(monthKey(), n); return <option key={m} value={m}>{monthLabel(m)}</option>; })}
          </select></label>
      </div>
      {c !== null && c !== row.working && <div className="small muted num">{c > row.working ? "+" : "−"}{m$(c - row.working)} a month{row.ideal > row.working && c > row.ideal ? " (more than its ideal)" : ""}. Months before {monthLabel(from)} keep {m$(row.working)}.</div>}
      <div className="btn-row">
        <button className="btn pri sm" disabled={c === null || c === row.working} onClick={() => c !== null && onSave(c, from)}>Save</button>
        <button className="btn ghost sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
