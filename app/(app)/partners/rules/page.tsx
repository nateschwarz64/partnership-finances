"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { EVERY, PEOPLE, TASK_ICON, TASK_LABEL, WHO_LABEL, pname, type Partner, type Rule, type RuleWho, type TaskKind } from "@/lib/partners";
import { PartnerSearch } from "@/components/PartnerSearch";

const KINDS: TaskKind[] = ["text", "call", "meet", "email", "update", "pray", "thank", "other"];
const blank = { kind: "text" as TaskKind, title: "", who: "monthly" as RuleWho, partner_id: "", trigger: "every" as Rule["trigger"], every_days: 30, assignee: "" };

// Follow-up rules: we decide how often to reach out, and the app makes the follow-ups a week ahead.
// One per household, and two that land within two weeks of each other become one.
export default function Rules() {
  const rules = useQuery<Rule[]>("task_rules", (sb) => sb.from("pf_task_rules").select("*").order("created_at"));
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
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
    setF(blank); setAdding(false); rules.reload(); refreshAll(); toast("Rule saved");
  }
  async function patch(r: Rule, row: Partial<Rule>) {
    const { error } = await supabase().from("pf_task_rules").update(row).eq("id", r.id);
    if (error) return toastError(error);
    rules.reload();
  }
  async function remove(r: Rule) {
    if (!window.confirm("Remove this rule? Follow-ups it already made stay.")) return;
    const { error } = await supabase().from("pf_task_rules").delete().eq("id", r.id);
    if (error) return toastError(error);
    rules.reload();
  }
  const when = (r: Rule) => r.trigger === "birthday" ? "On their birthday" : r.trigger === "anniversary" ? "On their anniversary" : EVERY.find(([d]) => d === r.every_days)?.[1] ?? `Every ${r.every_days} days`;

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>Follow-up rules</h1>
        <p className="muted">Follow-ups show up a week ahead. One per household, and ones within two weeks of each other are merged.</p>
      </div><div className="btn-row"><button className="btn pri" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add a rule"}</button></div></div>

      {adding && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
          <div className="btn-row" style={{ flexWrap: "wrap" }}>{KINDS.map((k) => <button key={k} className={`btn sm ${f.kind === k ? "pri" : ""}`} onClick={() => setF({ ...f, kind: k })}>{TASK_ICON[k]} {TASK_LABEL[k]}</button>)}</div>
          <label className="field"><span>Who</span><select className="input" value={f.who} onChange={(e) => setF({ ...f, who: e.target.value as RuleWho })}>
            {(Object.keys(WHO_LABEL) as RuleWho[]).map((w) => <option key={w} value={w}>{WHO_LABEL[w]}</option>)}</select></label>
          {f.who === "one" && <div className="field"><span>Person</span><button className="btn sm" style={{ justifySelf: "start" }} onClick={() => setPick(true)}>{f.partner_id ? pname(byId.get(f.partner_id)) : "Pick…"}</button></div>}
          {pick && <PartnerSearch extras={[]} title="Who is this rule for?" partners={partners.data ?? []} onPick={(v) => { setPick(false); if (v) setF({ ...f, partner_id: v }); }} />}
          <label className="field"><span>When</span><select className="input" value={f.trigger === "every" ? String(f.every_days) : f.trigger} onChange={(e) => {
            const v = e.target.value; setF(v === "birthday" || v === "anniversary" ? { ...f, trigger: v } : { ...f, trigger: "every", every_days: +v });
          }}>{EVERY.map(([d, l]) => <option key={d} value={d}>{l}</option>)}<option value="birthday">On their birthday</option><option value="anniversary">On their anniversary</option></select></label>
          <label className="field"><span>What to call it (optional)</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={f.trigger === "every" ? `${TASK_LABEL[f.kind]} to check in` : f.trigger === "birthday" ? "Happy birthday" : "Happy anniversary"} /></label>
          <div className="btn-row" style={{ flexWrap: "wrap", alignItems: "center" }}><span className="muted small">For</span>
            {["", ...PEOPLE].map((a) => <button key={a} className={`btn sm ${f.assignee === a ? "pri" : ""}`} onClick={() => setF({ ...f, assignee: a })}>{a || "Either of us"}</button>)}</div>
          <div className="btn-row"><button className="btn pri" onClick={add}>Save rule</button></div>
        </div>
      )}

      <div className="card row-list">
        {(rules.data ?? []).map((r) => (
          <div key={r.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center", opacity: r.paused ? 0.55 : 1 }}>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="t">{TASK_ICON[r.kind]} {r.title}</div>
              <div className="sub">{r.who === "one" ? pname(byId.get(r.partner_id ?? "")) : WHO_LABEL[r.who]} · {when(r)}{r.assignee ? ` · ${r.assignee}` : ""}{r.paused ? " · paused" : ""}</div>
            </div>
            <button className="btn ghost sm" onClick={() => patch(r, { paused: !r.paused })}>{r.paused ? "Resume" : "Pause"}</button>
            <button className="linklike muted" aria-label="Remove rule" onClick={() => remove(r)}>✕</button>
          </div>
        ))}
        {rules.data && !rules.data.length && !adding && <div className="li muted small">No rules yet. For example: text monthly partners every month, call everyone who prays for us every 3 months, a birthday text.</div>}
      </div>
    </>
  );
}
