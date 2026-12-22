"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { removeRow } from "@/lib/removed";
import { EVERY, PEOPLE, TASK_ICON, TASK_LABEL, WHO_LABEL, pname, type Partner, type Rule, type RuleWho, type TaskKind } from "@/lib/partners";
import { NICK, roundWeeks } from "@/lib/week";
import { PartnerSearch } from "@/components/PartnerSearch";

const KINDS: TaskKind[] = ["text", "call", "meet", "email", "update", "pray", "thank", "other"];
const blank = { kind: "text" as TaskKind, title: "", who: "monthly" as RuleWho, partner_id: "", trigger: "birthday" as Rule["trigger"], every_days: 30, assignee: "" };
type Pace = { weekly_touches: number; monthly_update: boolean; quarterly_email: boolean };
const MOST = 20;

// How many partners a week, which group updates to be reminded of, and extras like birthdays.
// The extras show up a week ahead, one per household, and two within two weeks of each other become one.
export default function Rules() {
  const rules = useQuery<Rule[]>("task_rules", (sb) => sb.from("pf_task_rules").select("*").order("created_at"));
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const pace = useQuery<Pace>("pace", (sb) => sb.from("pf_settings").select("weekly_touches,monthly_update,quarterly_email").eq("id", 1).single());
  const reach = useQuery<{ hid: string; monthly: boolean }[]>("reach_list", (sb) => sb.rpc("pf_reach_list"));
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState(blank);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState(false);
  const byId = new Map((partners.data ?? []).map((p) => [p.id, p]));

  async function add() {
    const title = f.title.trim() || (f.trigger === "birthday" ? "Happy birthday" : f.trigger === "anniversary" ? "Happy anniversary" : `${TASK_LABEL[f.kind]} to check in`);
    if (f.who === "one" && !f.partner_id) return toast("Pick who");
    const { error } = await supabase().from("pf_task_rules").insert({ kind: f.kind, title, who: f.who, partner_id: f.who === "one" ? f.partner_id : null,
      trigger: f.trigger, every_days: f.trigger === "every" ? f.every_days : null, assignee: f.assignee || null });
    if (error) return toastError(error);
    const { error: e2 } = await supabase().rpc("pf_run_task_rules");
    if (e2) toastError(e2);
    setF(blank); setAdding(false); refreshAll(); toast("Saved");
  }
  async function patch(r: Rule, row: Partial<Rule>) {
    const { error } = await supabase().from("pf_task_rules").update(row).eq("id", r.id);
    if (error) return toastError(error);
    rules.reload();
  }
  async function remove(r: Rule) {
    if (await removeRow("pf_task_rules", r.id, "Removed. Follow-ups it already made stay")) rules.reload();
  }
  async function setCount(n: number) {
    setSaving(true);
    const { error } = await supabase().rpc("pf_set_weekly", { p_count: n });
    setSaving(false);
    if (error) return toastError(error);
    pace.set({ ...pace.data!, weekly_touches: n }); refreshAll();
  }
  async function setUpdate(row: Partial<Pace>) {
    const { error } = await supabase().from("pf_settings").update(row).eq("id", 1);
    if (error) return toastError(error);
    pace.set({ ...pace.data!, ...row });
    const { error: e2 } = await supabase().rpc("pf_plan_week");
    if (e2) toastError(e2);
    refreshAll();
  }
  const n = pace.data?.weekly_touches ?? 0, monthly = (reach.data ?? []).filter((x) => x.monthly).length, others = (reach.data ?? []).length - monthly;
  const weeks = roundWeeks(monthly, others, Math.max(n, 1));
  const set = (w: "in" | "out") => (partners.data ?? []).filter((p) => p.weekly === w);
  const when = (r: Rule) => r.trigger === "birthday" ? "On their birthday" : r.trigger === "anniversary" ? "On their anniversary" : EVERY.find(([d]) => d === r.every_days)?.[1] ?? `Every ${r.every_days} days`;

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>How often we reach out</h1>
        <p className="muted">Each Monday a few partners go on the week&apos;s list, shared between the two of you. Whoever you haven&apos;t talked to in the longest comes first.</p>
      </div></div>

      {!pace.data || !reach.data ? <div className="card card-pad muted small">Loading…</div> : <>
        <div className="card card-pad" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <button className="btn" style={{ width: 46, height: 46, fontSize: 20 }} aria-label="Fewer" disabled={saving || n <= 0} onClick={() => setCount(n - 1)}>−</button>
            <div style={{ flex: 1, textAlign: "center" }} aria-live="polite"><div style={{ fontFamily: "var(--font-head), var(--font-ui), sans-serif", fontSize: 32, fontWeight: 800, lineHeight: 1.1 }}>{n || "Paused"}</div><div className="small muted">{n ? `${n === 1 ? "partner" : "partners"} a week` : "No one new goes on the list"}</div></div>
            <button className="btn" style={{ width: 46, height: 46, fontSize: 20 }} aria-label="More" disabled={saving || n >= MOST} onClick={() => setCount(n + 1)}>+</button>
          </div>
          {n > 0 && reach.data.length > 0 && <p className="small" style={{ textAlign: "center" }}>
            {monthly > 0 && <>Your {monthly} monthly {monthly === 1 ? "partner hears" : "partners hear"} from one of you about every {weeks.monthly} weeks{others > 0 ? ", and " : "."}</>}
            {others > 0 && <>{monthly > 0 ? "the" : "The"} {others} who {others === 1 ? "gives" : "give"} now and then about every {weeks.others} weeks.</>}
          </p>}
          <p className="small muted" style={{ textAlign: "center" }}>A household counts once. Anyone not reached stays on the list and counts toward the next week, so it never piles up.</p>
        </div>

        <div className="card card-pad" style={{ display: "grid", gap: 12 }}>
          <h3>Updates to everyone</h3>
          <label className="toggle"><input type="checkbox" checked={pace.data.monthly_update} onChange={(e) => setUpdate({ monthly_update: e.target.checked })} /><span>Signal update<span className="small muted" style={{ display: "block", fontWeight: 400 }}>On the list the first week of each month</span></span></label>
          <label className="toggle"><input type="checkbox" checked={pace.data.quarterly_email} onChange={(e) => setUpdate({ quarterly_email: e.target.checked })} /><span>Longer email<span className="small muted" style={{ display: "block", fontWeight: 400 }}>January, April, July and October</span></span></label>
        </div>

        <div className="card card-pad" style={{ display: "grid", gap: 8 }}>
          <h3>Who&apos;s on the list</h3>
          <p className="small">Anyone who gives each month, or gave in the past year.</p>
          {(["in", "out"] as const).map((w) => set(w).length > 0 && <div key={w} className="small"><b>{w === "in" ? "Always on it: " : "Never on it: "}</b>{set(w).map((p, i) => <span key={p.id}>{i ? ", " : ""}<Link href={`/partners/p/?id=${p.id}&tab=admin`} style={{ textDecoration: "underline" }}>{pname(p)}</Link></span>)}</div>)}
          <p className="small muted">To add someone who doesn&apos;t give, or leave someone off, open their page and look for Weekly list under Giving &amp; admin.</p>
        </div>
      </>}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 6 }}><div><h2>Extra follow-ups</h2><p className="small muted">Birthdays, anniversaries, or one person you want to reach more often. They show up a week ahead.</p></div>
        <button className="btn sm" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add"}</button></div>

      {adding && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
          <div className="btn-row" style={{ flexWrap: "wrap" }}>{KINDS.map((k) => <button key={k} className={`btn sm ${f.kind === k ? "pri" : ""}`} onClick={() => setF({ ...f, kind: k })}>{TASK_ICON[k]} {TASK_LABEL[k]}</button>)}</div>
          <label className="field"><span>Who</span><select className="input" value={f.who} onChange={(e) => { const who = e.target.value as RuleWho; setF({ ...f, who, trigger: who === "one" || f.trigger !== "every" ? f.trigger : "birthday" }); }}>
            {(Object.keys(WHO_LABEL) as RuleWho[]).map((w) => <option key={w} value={w}>{WHO_LABEL[w]}</option>)}</select></label>
          {f.who === "one" && <div className="field"><span>Person</span><button className="btn sm" style={{ justifySelf: "start" }} onClick={() => setPick(true)}>{f.partner_id ? pname(byId.get(f.partner_id)) : "Pick…"}</button></div>}
          {pick && <PartnerSearch extras={[]} title="Who is this for?" partners={partners.data ?? []} onPick={(v) => { setPick(false); if (v) setF({ ...f, partner_id: v }); }} />}
          <label className="field"><span>When</span><select className="input" value={f.trigger === "every" ? String(f.every_days) : f.trigger} onChange={(e) => {
            const v = e.target.value; setF(v === "birthday" || v === "anniversary" ? { ...f, trigger: v } : { ...f, trigger: "every", every_days: +v });
          }}>{f.who === "one" && EVERY.map(([d, l]) => <option key={d} value={d}>{l}</option>)}<option value="birthday">On their birthday</option><option value="anniversary">On their anniversary</option></select></label>
          <label className="field"><span>What to call it (optional)</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={f.trigger === "every" ? `${TASK_LABEL[f.kind]} to check in` : f.trigger === "birthday" ? "Happy birthday" : "Happy anniversary"} /></label>
          <div className="btn-row" style={{ flexWrap: "wrap", alignItems: "center" }}><span className="muted small">For</span>
            {["", ...PEOPLE].map((a) => <button key={a} className={`btn sm ${f.assignee === a ? "pri" : ""}`} onClick={() => setF({ ...f, assignee: a })}>{NICK[a] ?? "Either of us"}</button>)}</div>
          <div className="btn-row"><button className="btn pri" onClick={add}>Save</button></div>
        </div>
      )}

      <div className="card row-list">
        {(rules.data ?? []).map((r) => (
          <div key={r.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center", opacity: r.paused ? 0.55 : 1 }}>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="t">{TASK_ICON[r.kind]} {r.title}</div>
              <div className="sub">{r.who === "one" ? pname(byId.get(r.partner_id ?? "")) : WHO_LABEL[r.who]} · {when(r)}{r.assignee ? ` · ${NICK[r.assignee] ?? r.assignee}` : ""}{r.paused ? " · paused" : ""}</div>
            </div>
            <button className="btn ghost sm" onClick={() => patch(r, { paused: !r.paused })}>{r.paused ? "Resume" : "Pause"}</button>
            <button className="linklike muted" aria-label="Remove" onClick={() => remove(r)}>✕</button>
          </div>
        ))}
        {rules.data && !rules.data.length && !adding && <div className="li muted small">None yet. For example, a birthday text for your monthly partners.</div>}
      </div>
    </>
  );
}
