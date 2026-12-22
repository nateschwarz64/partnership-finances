"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { PEOPLE, TASK_ICON, TASK_LABEL, pname, today, type Gift, type Partner, type Task, type TaskKind } from "@/lib/partners";

// One follow-up: tick it off, see who it's for and when.
export function TaskRow({ t, partner, onChange }: { t: Task; partner?: Partner; onChange: () => void }) {
  const late = t.due_on && t.due_on < today();
  async function done() {
    const { error } = await supabase().from("pf_partner_tasks").update({ done_at: new Date().toISOString() }).eq("id", t.id);
    if (error) return toastError(error);
    if (partner && ["text", "call", "meet", "email", "thank"].includes(t.kind)) { const { error } = await supabase().from("pf_partners").update({ last_contact_on: today() }).eq("id", partner.id); if (error) toastError(error); }
    toast("Done ✓"); onChange(); refreshAll();
  }
  async function remove() {
    const { error } = await supabase().from("pf_partner_tasks").delete().eq("id", t.id);
    if (error) return toastError(error);
    onChange();
  }
  return (
    <div className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <button className="btn sm" aria-label="Done" onClick={done}>✓</button>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t">{TASK_ICON[t.kind]} {t.title}</div>
        <div className="sub">
          {partner && <Link href={`/partners/p/?id=${partner.id}`}>{pname(partner)}</Link>}
          {partner && (t.due_on || t.assignee) ? " · " : ""}
          {t.due_on && <span style={{ color: late ? "var(--amb)" : undefined }}>{late ? "was due " : "by "}{shortDate(t.due_on)}</span>}
          {t.assignee ? `${t.due_on ? " · " : ""}${t.assignee}` : ""}
        </div>
      </div>
      <button className="btn ghost sm" aria-label="Remove" onClick={remove}>✕</button>
    </div>
  );
}

// Add a follow-up, for one partner or general.
export function AddTask({ partnerId, onDone, defaultKind = "text" }: { partnerId?: string | null; onDone: () => void; defaultKind?: TaskKind }) {
  const [kind, setKind] = useState<TaskKind>(defaultKind);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [who, setWho] = useState("");
  async function save() {
    const t = title.trim() || TASK_LABEL[kind];
    const { error } = await supabase().from("pf_partner_tasks").insert({ partner_id: partnerId ?? null, kind, title: t, due_on: due || null, assignee: who || null });
    if (error) return toastError(error);
    setTitle(""); setDue(""); toast("Added"); onDone();
  }
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        {(Object.keys(TASK_LABEL) as TaskKind[]).map((k) => <button key={k} className={`btn sm ${kind === k ? "pri" : ""}`} onClick={() => setKind(k)}>{TASK_ICON[k]} {TASK_LABEL[k]}</button>)}
      </div>
      <input className="input" style={{ fontSize: 16 }} placeholder={`What? (optional, e.g. ${TASK_LABEL[kind].toLowerCase()} about the trip)`} value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="form-2">
        <label className="field"><span>By (optional)</span><input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        <label className="field"><span>Who</span>
          <select className="input" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Either of us</option>{PEOPLE.map((p) => <option key={p}>{p}</option>)}</select>
        </label>
      </div>
      <button className="btn pri" style={{ justifySelf: "start" }} onClick={save}>Add</button>
    </div>
  );
}

// A gift that hasn't been thanked yet.
export function ThankRow({ g, partner, onChange }: { g: Gift; partner?: Partner; onChange: () => void }) {
  async function thanked() {
    const { error } = await supabase().from("pf_gifts").update({ thanked_at: new Date().toISOString() }).eq("id", g.id);
    if (error) return toastError(error);
    if (partner) { const { error } = await supabase().from("pf_partners").update({ last_contact_on: today() }).eq("id", partner.id); if (error) toastError(error); }
    toast("Thanked 🙏"); onChange(); refreshAll();
  }
  return (
    <div className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t">{partner ? <Link href={`/partners/p/?id=${partner.id}`}>{pname(partner)}</Link> : g.donor_name ?? "Someone"}</div>
        <div className="sub">{money(g.amount_cents)} · {shortDate(g.gift_date)}{g.kind === "monthly" ? " · monthly" : ""}</div>
      </div>
      {partner?.phone && <a className="btn ghost sm" href={`sms:${partner.phone.replace(/[^\d+]/g, "")}`}>💬</a>}
      <button className="btn sm" onClick={thanked}>Thanked</button>
    </div>
  );
}
