"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { activePledge, pname, today, type Partner, type Pledge } from "@/lib/partners";
import { changeWords, pledgeChanges } from "@/lib/pledgeChanges";
import { useSupport, workOutSupport } from "@/lib/support";

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const m$ = (c: number) => money(c, true);

// Partners coming and going, next to the budget: does what's promised still cover it, and what's about to change.
// Everything here is worked out from the promises' dates, so it keeps up on its own as people start, stop or change.
export function PartnerChanges({ pledges, partners, households, aimsIds, needed, ready }: {
  pledges: Pledge[]; partners: Partner[]; households: { id: string; name: string }[]; aimsIds: Set<string>;
  needed: number; // what partners need to promise for the budget alone
  ready: boolean;
}) {
  if (!ready) return null;
  const now = today();
  const promisedOn = (on: string) => pledges.filter((p) => !aimsIds.has(p.partner_id) && activePledge(p, on)).reduce((t, p) => t + p.amount_cents, 0);
  const pledgedNow = promisedOn(now);
  const ahead = pledgeChanges(pledges, aimsIds, addDays(now, 1), addDays(now, 90));
  const lately = pledgeChanges(pledges, aimsIds, addDays(now, -60), now).reverse();
  const byId = new Map(partners.map((p) => [p.id, p]));
  const hh = new Map(households.map((h) => [h.id, h.name]));
  const who = (pid: string) => { const p = byId.get(pid); return p ? (p.household_id && hh.get(p.household_id)) || pname(p) : "A partner"; };
  const last = ahead.length ? ahead[ahead.length - 1].on : null;
  const pledgedThen = last ? promisedOn(last) : pledgedNow;

  const cover = (pledged: number) => !needed ? null : pledged >= needed
    ? { ok: true, text: `✓ Promises cover your budget${pledged - needed >= 100_00 ? `, with ${m$(pledged - needed)} a month toward your goal` : ""}.` }
    : { ok: false, text: `⚠ Promises are ${m$(needed - pledged)} a month short of what your budget needs.` };
  const nowCover = cover(pledgedNow), thenCover = cover(pledgedThen);

  const Row = ({ c, past }: { c: (typeof ahead)[number]; past: boolean }) => {
    const up = c.to > c.from;
    return (
      <Link href={`/partners/p/?id=${c.partner_id}`} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div className="grow" style={{ minWidth: 0 }}><div className="t">{who(c.partner_id)}</div>
          <div className="sub">{changeWords(c, m$, past)} · {shortDate(c.on)}</div></div>
        <b style={{ color: up ? "var(--grn)" : "var(--amb)", whiteSpace: "nowrap" }}>{up ? "+" : "−"}{m$(c.to - c.from)}</b>
      </Link>
    );
  };

  return (
    <div className="card row-list wrap-subs">
      <div className="li" style={{ display: "block" }}><b>Partners coming and going</b>
        <div className="sub">Partners promise {m$(pledgedNow)} a month. Your budget alone needs {m$(needed)} of that. When someone starts, stops or changes what they give, update it on their page and everything here follows.</div></div>
      {nowCover && <div className="li" style={{ background: nowCover.ok ? "var(--grn-s)" : "var(--amb-s)", color: nowCover.ok ? "var(--grn)" : "var(--amb)", fontWeight: 700 }}>{nowCover.text}</div>}

      <div className="li"><b className="small">Coming up</b></div>
      {ahead.map((c, i) => <Row key={`a${i}`} c={c} past={false} />)}
      {!ahead.length && <div className="li muted small">No one is starting, stopping or changing in the next 3 months.</div>}
      {last && pledgedThen !== pledgedNow && (
        <div className="li small" style={{ display: "block", ...(thenCover && !thenCover.ok ? { color: "var(--amb)" } : {}) }}>
          From {shortDate(last)}, partners will promise <b>{m$(pledgedThen)}</b> a month ({pledgedThen > pledgedNow ? "+" : "−"}{m$(pledgedThen - pledgedNow)}).
          {thenCover && !thenCover.ok ? ` That's ${m$(needed - pledgedThen)} short of your budget.` : thenCover && nowCover && !nowCover.ok ? " That covers your budget." : ""}
        </div>
      )}

      {lately.length > 0 && <>
        <div className="li" style={{ display: "block" }}><b className="small">Lately</b><div className="sub">AIMS pays you from your reserves, so your paycheck can take a month or two to catch up with these.</div></div>
        {lately.map((c, i) => <Row key={`l${i}`} c={c} past />)}
      </>}
    </div>
  );
}

// What a change to someone's monthly gift does to the budget, shown before it's saved.
// `on` is the day it takes effect, so promises already set to start or stop by then are counted too.
export function ChangeEffect({ delta, on }: { delta: number; on: string }) {
  const { now: today_, pledges, aimsIds, settings } = useSupport();
  if (!today_ || !pledges.data || !settings.data || !delta) return null;
  const now = workOutSupport({ pledges: pledges.data, aimsIds, settings: settings.data, budgetNeed: today_.budgetNeed, housing: today_.housing, on: on > today() ? on : today() });
  const after = Math.max(0, now.pledged + delta);
  const short = now.needed - after;
  return (
    <p className="small" style={{ margin: 0, color: short > 0 ? "var(--amb)" : undefined }}>
      Partners would promise {m$(after)} a month ({delta > 0 ? "+" : "−"}{m$(delta)}).{" "}
      {now.needed ? (short > 0 ? `That's ${m$(short)} short of what your budget needs.` : "That still covers your budget.") : ""}
      {now.target ? ` To raise: ${now.target - after > 0 ? `${m$(now.target - after)} a month` : "nothing, you'd reach your goal"}.` : ""}
    </p>
  );
}

const cents = (v: string) => Math.round(parseFloat(v.replace(/[$,]/g, "")) * 100) || 0;
const firstOfNextMonth = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString("en-CA"); };

// Give more or less, or take a break. The old amount keeps its dates, so past months stay true.
export function PledgeAdjust({ pledge, mode, isAims, onDone, onCancel }: { pledge: Pledge; mode: "change" | "pause"; isAims: boolean; onDone: () => void; onCancel: () => void }) {
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState(mode === "change" ? firstOfNextMonth() : today());
  const [back, setBack] = useState("");
  const [busy, setBusy] = useState(false);
  const newCents = cents(amount);
  async function save() {
    if (mode === "change" && !(newCents > 0)) return toast("Add the new amount");
    if (mode === "pause" && !back) return toast("Pick when they'll start again");
    setBusy(true);
    const { error } = mode === "change"
      ? await supabase().rpc("pf_change_pledge", { p_pledge: pledge.id, p_amount: newCents, p_from: from })
      : await supabase().rpc("pf_pause_pledge", { p_pledge: pledge.id, p_from: from, p_back: back });
    setBusy(false);
    if (error) return toastError(error);
    toast(mode === "change" ? "New amount saved" : "Break saved"); refreshAll(); onDone();
  }
  return (
    <div className="card card-pad" style={{ display: "grid", gap: 12, boxShadow: "none" }}>
      <b>{mode === "change" ? `Change their ${m$(pledge.amount_cents)} a month` : "They're taking a break"}</b>
      {mode === "change" ? (
        <div className="form-2">
          <label className="field"><span>New amount a month</span><input className="input" inputMode="decimal" placeholder="$" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="field"><span>Starting</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        </div>
      ) : (
        <div className="form-2">
          <label className="field"><span>Break starts</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span>Giving again from</span><input className="input" type="date" value={back} min={from} onChange={(e) => setBack(e.target.value)} /></label>
        </div>
      )}
      {!isAims && <ChangeEffect on={mode === "change" && pledge.start_date && pledge.start_date > from ? pledge.start_date : from} delta={mode === "change" ? (newCents ? newCents - pledge.amount_cents : 0) : -pledge.amount_cents} />}
      <p className="small muted" style={{ margin: 0 }}>Past months keep the old amount{mode === "pause" ? `, and ${m$(pledge.amount_cents)} a month starts again when the break ends` : ""}.</p>
      <div className="btn-row"><button className="btn pri" disabled={busy} onClick={save}>Save</button><button className="btn ghost" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
