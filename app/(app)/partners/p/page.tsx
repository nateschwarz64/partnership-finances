"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { NOTE_KINDS, activePledge, pname, telHref, today, type Gift, type PNote, type Partner, type Pledge, type Task } from "@/lib/partners";
import { AddTask, TaskRow } from "@/components/PartnerBits";

type FundGift = { id: string; giver: string; amount_cents: number; gift_date: string; note: string | null; thanked_at: string | null };
const NONE = "00000000-0000-0000-0000-000000000000";
const NOTE_ICON: Record<string, string> = { note: "📝", text: "💬", call: "📞", meeting: "☕", email: "✉️", prayer: "🙏" };

// One partner: get in touch, see their giving, keep notes and follow-ups.
export default function PartnerPage() {
  const [id] = useState(() => (typeof window !== "undefined" ? new URLSearchParams(location.search).get("id") : null) || NONE);
  const p = useQuery<Partner[]>(`partner:${id}`, (sb) => sb.from("pf_partners").select("*").eq("id", id));
  const pledges = useQuery<Pledge[]>(`pledges:${id}`, (sb) => sb.from("pf_pledges").select("*").eq("partner_id", id).order("start_date", { ascending: false }));
  const gifts = useQuery<Gift[]>(`gifts:${id}`, (sb) => sb.from("pf_gifts").select("*").eq("partner_id", id).order("gift_date", { ascending: false }));
  const notes = useQuery<PNote[]>(`notes:${id}`, (sb) => sb.from("pf_partner_notes").select("*").eq("partner_id", id).order("noted_on", { ascending: false }).order("created_at", { ascending: false }));
  const tasks = useQuery<Task[]>(`tasks:${id}`, (sb) => sb.from("pf_partner_tasks").select("*").eq("partner_id", id).is("done_at", null).order("due_on", { nullsFirst: false }));
  const baby = useQuery<FundGift[]>(`fundgifts:${id}`, (sb) => sb.from("pf_fund_gifts").select("id,giver,amount_cents,gift_date,note,thanked_at").eq("partner_id", id).order("gift_date", { ascending: false }));
  const [editing, setEditing] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [noteKind, setNoteKind] = useState("note");
  const [noteText, setNoteText] = useState("");
  const [giftForm, setGiftForm] = useState(false);
  const [pledgeForm, setPledgeForm] = useState(false);

  const P = p.data?.[0];
  if (p.data === null && !p.error) return <p className="muted">Loading…</p>;
  if (!P) return <div className="card" style={{ padding: 16 }}>Couldn&apos;t find this partner. <Link href="/partners/">Back to Partners</Link></div>;

  const reloadAll = () => { p.reload(); pledges.reload(); gifts.reload(); notes.reload(); tasks.reload(); baby.reload(); };
  async function patch(row: Partial<Partner>) {
    const { error } = await supabase().from("pf_partners").update(row).eq("id", P!.id);
    if (error) return toast(error.message);
    p.reload(); refreshAll();
  }
  async function touched() { await patch({ last_contact_on: today() }); }
  async function addNote() {
    if (!noteText.trim()) return;
    const { error } = await supabase().from("pf_partner_notes").insert({ partner_id: P!.id, kind: noteKind, note: noteText.trim() });
    if (error) return toast(error.message);
    if (noteKind !== "note" && noteKind !== "prayer") await supabase().from("pf_partners").update({ last_contact_on: today() }).eq("id", P!.id);
    setNoteText(""); notes.reload(); p.reload();
  }
  async function removeNote(n: PNote) {
    if (!window.confirm("Remove this note?")) return;
    const { error } = await supabase().from("pf_partner_notes").delete().eq("id", n.id);
    if (error) return toast(error.message);
    notes.reload();
  }
  async function saveEdit(form: HTMLFormElement) {
    const f = new FormData(form);
    const s = (k: string) => String(f.get(k) ?? "").trim() || null;
    await patch({
      first_name: s("first") ?? "", last_name: s("last") ?? "", phone: s("phone"), email: s("email"), address: s("address"),
      preferred_contact: s("contact"), birthday: s("birthday"), anniversary: s("anniversary"), bank_match: s("bank_match"),
      tags: (s("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    });
    setEditing(false);
  }
  async function addGift(form: HTMLFormElement) {
    const f = new FormData(form);
    const cents = Math.round(parseFloat(String(f.get("amount") ?? "").replace(/[$,]/g, "")) * 100);
    if (!(cents > 0)) return toast("Add an amount");
    const { error } = await supabase().from("pf_gifts").insert({ partner_id: P!.id, amount_cents: cents, gift_date: String(f.get("on") || today()), kind: String(f.get("kind")), notes: String(f.get("note") ?? "").trim() || null, source: "Typed in" });
    if (error) return toast(error.message);
    setGiftForm(false); gifts.reload(); refreshAll(); toast("Gift saved");
  }
  async function thankGift(g: Gift) {
    const { error } = await supabase().from("pf_gifts").update({ thanked_at: g.thanked_at ? null : new Date().toISOString() }).eq("id", g.id);
    if (error) return toast(error.message);
    if (!g.thanked_at) await touched();
    gifts.reload(); refreshAll();
  }
  async function thankBaby(g: FundGift) {
    const { error } = await supabase().from("pf_fund_gifts").update({ thanked_at: g.thanked_at ? null : new Date().toISOString() }).eq("id", g.id);
    if (error) return toast(error.message);
    if (!g.thanked_at) await touched();
    baby.reload(); refreshAll();
  }
  async function addPledge(form: HTMLFormElement) {
    const f = new FormData(form);
    const cents = Math.round(parseFloat(String(f.get("amount") ?? "").replace(/[$,]/g, "")) * 100);
    if (!(cents > 0)) return toast("Add an amount");
    const { error } = await supabase().from("pf_pledges").insert({ partner_id: P!.id, amount_cents: cents, start_date: String(f.get("start") || today()) });
    if (error) return toast(error.message);
    if (!P!.gives_monthly) await supabase().from("pf_partners").update({ gives_monthly: true }).eq("id", P!.id);
    setPledgeForm(false); pledges.reload(); p.reload(); refreshAll(); toast("Monthly gift saved");
  }
  async function endPledge(x: Pledge) {
    const v = window.prompt("Last month they'll give (date)", today());
    if (!v) return;
    const { error } = await supabase().from("pf_pledges").update({ end_date: v }).eq("id", x.id);
    if (error) return toast(error.message);
    pledges.reload(); refreshAll();
  }
  async function archive() {
    if (!window.confirm(`Hide ${pname(P)} from your partner list? Their gifts and notes stay.`)) return;
    await patch({ archived_at: new Date().toISOString() });
    location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/`;
  }

  const G = gifts.data ?? [];
  const yr = today().slice(0, 4);
  const thisYear = G.filter((g) => g.gift_date.startsWith(yr)).reduce((s, g) => s + g.amount_cents, 0);
  const lifetime = G.reduce((s, g) => s + g.amount_cents, 0);
  const monthly = (pledges.data ?? []).filter((x) => activePledge(x)).reduce((s, x) => s + x.amount_cents, 0);
  const toggles: [keyof Partner, string][] = [["prays", "🙏 Prays for us"], ["in_signal", "Signal update list"], ["in_email_list", "Email update list"]];

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>{pname(P)}</h1>
        <p className="muted">{monthly ? `${money(monthly, true)} a month` : G.length ? "Gives now and then" : "No gifts yet"}{P.last_contact_on ? ` · in touch ${shortDate(P.last_contact_on)}` : ""}{P.preferred_contact ? ` · prefers ${P.preferred_contact.toLowerCase()}` : ""}</p>
      </div><div className="btn-row"><button className="btn ghost sm" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit"}</button></div></div>

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        {P.phone && <a className="btn pri" href={`sms:${telHref(P.phone)}`} onClick={() => touched()}>💬 Text</a>}
        {P.phone && <a className="btn" href={`tel:${telHref(P.phone)}`} onClick={() => touched()}>📞 Call</a>}
        {P.email && <a className="btn" href={`mailto:${P.email}`} onClick={() => touched()}>✉️ Email</a>}
        {!P.phone && !P.email && <span className="muted small">No phone or email yet. Tap Edit to add one.</span>}
      </div>

      {editing && (
        <form className="card" style={{ padding: 14, display: "grid", gap: 8 }} onSubmit={(e) => { e.preventDefault(); saveEdit(e.currentTarget); }}>
          <div className="form-2">
            <label className="field"><span>First name</span><input className="input" name="first" defaultValue={P.first_name} /></label>
            <label className="field"><span>Last name</span><input className="input" name="last" defaultValue={P.last_name} /></label>
            <label className="field"><span>Phone</span><input className="input" name="phone" inputMode="tel" defaultValue={P.phone ?? ""} /></label>
            <label className="field"><span>Email</span><input className="input" name="email" inputMode="email" defaultValue={P.email ?? ""} /></label>
            <label className="field"><span>Best way to reach</span>
              <select className="input" name="contact" defaultValue={P.preferred_contact ?? ""}><option value="">—</option>{["Text", "Call", "Email", "Signal"].map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="field"><span>Birthday</span><input className="input" type="date" name="birthday" defaultValue={P.birthday ?? ""} /></label>
            <label className="field"><span>Anniversary</span><input className="input" type="date" name="anniversary" defaultValue={P.anniversary ?? ""} /></label>
            <label className="field"><span>Tags (commas)</span><input className="input" name="tags" defaultValue={P.tags.join(", ")} /></label>
          </div>
          <label className="field"><span>Mailing address</span><textarea className="input" name="address" rows={2} defaultValue={P.address ?? ""} /></label>
          <label className="field"><span>Words on a bank deposit that mean they gave (optional)</span><input className="input" name="bank_match" defaultValue={P.bank_match ?? ""} /></label>
          <div className="btn-row"><button className="btn pri">Save</button><button type="button" className="btn ghost" onClick={() => setEditing(false)}>Cancel</button>
            <span className="grow" /><button type="button" className="btn ghost sm" onClick={archive}>Hide partner</button></div>
        </form>
      )}

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        {toggles.map(([k, l]) => <button key={k} className={`btn sm ${P[k] ? "pri" : ""}`} onClick={() => patch({ [k]: !P[k] } as Partial<Partner>)}>{P[k] ? "✓ " : ""}{l}</button>)}
      </div>
      {P.address && !editing && <div className="card" style={{ padding: 12, whiteSpace: "pre-line" }}><span className="muted small">Mailing address</span><br />{P.address}</div>}

      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b>Follow-ups</b>
          <button className="btn ghost sm" onClick={() => setAddingTask(!addingTask)}>{addingTask ? "Close" : "Add"}</button></div>
        {addingTask && <div className="li"><AddTask partnerId={P.id} onDone={() => { setAddingTask(false); tasks.reload(); }} /></div>}
        {(tasks.data ?? []).map((t) => <TaskRow key={t.id} t={t} partner={P} onChange={reloadAll} />)}
        {tasks.data && !tasks.data.length && !addingTask && <div className="li muted small">Nothing to follow up on.</div>}
      </div>

      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><b>Giving</b><div className="sub">{money(thisYear, true)} this year · {money(lifetime, true)} in all</div></div>
          <div className="btn-row"><button className="btn ghost sm" onClick={() => setPledgeForm(!pledgeForm)}>Monthly</button><button className="btn ghost sm" onClick={() => setGiftForm(!giftForm)}>Log a gift</button></div>
        </div>
        {pledgeForm && (
          <form className="li" style={{ display: "grid", gap: 8 }} onSubmit={(e) => { e.preventDefault(); addPledge(e.currentTarget); }}>
            <div className="form-2">
              <label className="field"><span>Amount a month</span><input className="input" name="amount" inputMode="decimal" placeholder="$" autoFocus /></label>
              <label className="field"><span>Starting</span><input className="input" type="date" name="start" defaultValue={today()} /></label>
            </div>
            <div className="btn-row"><button className="btn pri sm">Save monthly gift</button></div>
          </form>
        )}
        {giftForm && (
          <form className="li" style={{ display: "grid", gap: 8 }} onSubmit={(e) => { e.preventDefault(); addGift(e.currentTarget); }}>
            <div className="form-2">
              <label className="field"><span>Amount</span><input className="input" name="amount" inputMode="decimal" placeholder="$" autoFocus /></label>
              <label className="field"><span>Date</span><input className="input" type="date" name="on" defaultValue={today()} /></label>
              <label className="field"><span>Kind</span><select className="input" name="kind" defaultValue={monthly ? "monthly" : "one_time"}><option value="one_time">One-time</option><option value="monthly">Monthly</option></select></label>
              <label className="field"><span>Note</span><input className="input" name="note" /></label>
            </div>
            <div className="btn-row"><button className="btn pri sm">Save gift</button></div>
          </form>
        )}
        {(pledges.data ?? []).map((x) => (
          <div key={x.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <div className="grow"><div className="t">{money(x.amount_cents, true)} a month</div>
              <div className="sub">{x.start_date ? `since ${shortDate(x.start_date)} ${x.start_date.slice(0, 4)}` : "monthly"}{x.end_date ? ` · ended ${shortDate(x.end_date)} ${x.end_date.slice(0, 4)}` : ""}</div></div>
            {activePledge(x) && !x.end_date && <button className="btn ghost sm" onClick={() => endPledge(x)}>Stopped</button>}
          </div>
        ))}
        {G.slice(0, 24).map((g) => (
          <div key={g.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <div className="grow"><div className="t">{money(g.amount_cents)} <span className="muted small">{g.kind === "monthly" ? "monthly" : "one-time"}</span></div>
              <div className="sub">{shortDate(g.gift_date)} {g.gift_date.slice(0, 4)}{g.notes ? ` · ${g.notes}` : ""}</div></div>
            <button className={`btn sm ${g.thanked_at ? "ghost" : ""}`} onClick={() => thankGift(g)}>{g.thanked_at ? "✓ Thanked" : "Thanked"}</button>
          </div>
        ))}
        {G.length > 24 && <div className="li muted small">and {G.length - 24} earlier gifts</div>}
        {gifts.data && !G.length && !giftForm && <div className="li muted small">No gifts yet.</div>}
      </div>

      {(baby.data ?? []).length > 0 && (
        <div className="card row-list">
          <div className="li"><b>🐣 Gifts for our daughter</b></div>
          {(baby.data ?? []).map((g) => (
            <div key={g.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <div className="grow"><div className="t">{money(g.amount_cents)}</div><div className="sub">{shortDate(g.gift_date)}{g.note ? ` · ${g.note}` : ""}</div></div>
              <button className={`btn sm ${g.thanked_at ? "ghost" : ""}`} onClick={() => thankBaby(g)}>{g.thanked_at ? "✓ Thanked" : "Thanked"}</button>
            </div>
          ))}
        </div>
      )}

      <div className="card row-list">
        <div className="li"><b>Notes</b></div>
        <div className="li" style={{ display: "grid", gap: 8 }}>
          <div className="btn-row" style={{ flexWrap: "wrap" }}>{NOTE_KINDS.map((k) => <button key={k} className={`btn sm ${noteKind === k ? "pri" : ""}`} onClick={() => setNoteKind(k)}>{NOTE_ICON[k] ?? ""} {k[0].toUpperCase() + k.slice(1)}</button>)}</div>
          <textarea className="input" rows={2} placeholder={noteKind === "prayer" ? "What can we pray for?" : "What happened, what to remember"} value={noteText} onChange={(e) => setNoteText(e.target.value)} />
          <div className="btn-row"><button className="btn pri sm" disabled={!noteText.trim()} onClick={addNote}>Save note</button></div>
        </div>
        {(notes.data ?? []).map((n) => (
          <div key={n.id} className="li" style={{ display: "flex", gap: 10 }}>
            <div className="grow" style={{ whiteSpace: "pre-line" }}><div className="sub">{NOTE_ICON[n.kind] ?? "📝"} {shortDate(n.noted_on)} {n.noted_on.slice(0, 4)}</div>{n.note}</div>
            <button className="linklike muted" aria-label="Remove note" onClick={() => removeNote(n)}>✕</button>
          </div>
        ))}
      </div>
    </>
  );
}
