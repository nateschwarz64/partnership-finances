"use client";
import Link from "next/link";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { NOTE_ICON, TOUCH, iAm, logTouch, markThanked, touchOf, whatHappened, whoAmI, type Person } from "@/lib/week";
import { churchReports, giftWhen, type ChurchReport } from "@/lib/church";
import { hideRow, removeRow } from "@/lib/removed";
import { money, shortDate } from "@/lib/format";
import { NOTE_KINDS, activePledge, pname, today, type Gift, type Household, type PNote, type Partner, type Pledge, type Task } from "@/lib/partners";
import { AddTask, TaskRow } from "@/components/PartnerBits";
import { PartnerSearch } from "@/components/PartnerSearch";
import { Reach, Stopped, WhoSeg } from "@/components/Week";
import { ChangeEffect, PledgeAdjust } from "@/components/PartnerChanges";
import { isAims } from "@/lib/support";
import { GiftCardForm, GiftCardRow, type GiftCard } from "@/components/GiftCards";

type FundGift = { id: string; partner_id: string | null; giver: string; amount_cents: number; gift_date: string; note: string | null; thanked_at: string | null };
const NONE = "00000000-0000-0000-0000-000000000000";

// One partner: get in touch, see their giving, keep notes and follow-ups.
// The id comes from the address (?id=); the page restarts when it changes (tapping someone else in the household).
export default function PartnerPage() {
  return <Suspense fallback={<p className="muted">Loading…</p>}><FromAddress /></Suspense>;
}
function FromAddress() {
  const qs = useSearchParams();
  const id = qs.get("id") || NONE;
  return <PartnerView key={id} id={id} startTab={qs.get("tab") === "admin" ? "admin" : "rel"} />;
}

function PartnerView({ id, startTab }: { id: string; startTab: "rel" | "admin" }) {
  const router = useRouter();
  const p = useQuery<Partner[]>(`partner:${id}`, (sb) => sb.from("pf_partners").select("*").eq("id", id));
  const all = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  // In a household, the page is about everyone in it: giving, notes and follow-ups together.
  const me = (all.data ?? []).find((x) => x.id === id) ?? p.data?.[0];
  const ids = me?.household_id ? (all.data ?? []).filter((x) => x.household_id === me.household_id).map((x) => x.id).sort() : [id];
  if (!ids.includes(id)) ids.push(id);
  const ik = ids.join(",");
  const pledges = useQuery<Pledge[]>(`pledges:${ik}`, (sb) => sb.from("pf_pledges").select("*").in("partner_id", ids).order("start_date", { ascending: false }));
  const gifts = useQuery<Gift[]>(`gifts:${ik}`, (sb) => sb.from("pf_gifts").select("*").in("partner_id", ids).order("gift_date", { ascending: false }));
  const notes = useQuery<PNote[]>(`notes:${ik}`, (sb) => sb.from("pf_partner_notes").select("*").in("partner_id", ids).order("noted_on", { ascending: false }).order("created_at", { ascending: false }));
  const tasks = useQuery<Task[]>(`tasks:${ik}`, (sb) => sb.from("pf_partner_tasks").select("*").in("partner_id", ids).is("done_at", null).order("due_on", { nullsFirst: false }));
  const church = useQuery<ChurchReport[]>("church_reports", churchReports);
  const baby = useQuery<FundGift[]>(`fundgifts:${ik}`, (sb) => sb.from("pf_fund_gifts").select("id,partner_id,giver,amount_cents,gift_date,note,thanked_at").in("partner_id", ids).order("gift_date", { ascending: false }));
  const cards = useQuery<GiftCard[]>(`giftcards:${ik}`, (sb) => sb.from("pf_gift_cards").select("*").in("partner_id", ids).order("given_on", { ascending: false }));
  const hhs = useQuery<Household[]>("households_full", (sb) => sb.from("pf_households").select("*").order("name"));
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState<null | "member" | "merge">(null);
  const [tab, setTab] = useState<"rel" | "admin">(startTab);
  const [addingTask, setAddingTask] = useState(false);
  const [noteKind, setNoteKind] = useState("note");
  const [noteText, setNoteText] = useState("");
  const [noteOn, setNoteOn] = useState(today());
  const [noteWho, setNoteWho] = useState<string | null>(whoAmI);
  const [ending, setEnding] = useState<Pledge | null>(null);
  const [adjust, setAdjust] = useState<{ pledge: Pledge; mode: "change" | "pause" } | null>(null);
  const [newAmount, setNewAmount] = useState("");
  const [giftForm, setGiftForm] = useState(false);
  const [cardForm, setCardForm] = useState(false);
  const [pledgeForm, setPledgeForm] = useState(false);
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const P = p.data?.[0];
  if (p.data === null) return <p className="muted">{p.error ? "Couldn't load this partner." : "Loading…"}</p>;
  if (!P) return <div className="card" style={{ padding: 16 }}>Couldn&apos;t find this partner. <Link href="/partners/">Back to Partners</Link></div>;

  const reloadAll = () => { p.reload(); pledges.reload(); gifts.reload(); notes.reload(); tasks.reload(); baby.reload(); cards.reload(); };
  async function patch(row: Partial<Partner>) {
    const { error } = await supabase().from("pf_partners").update(row).eq("id", P!.id);
    if (error) return toastError(error);
    p.reload(); refreshAll();
  }
  // A text, call, visit or email can be saved with no words at all; a note or a prayer needs some.
  const isTouch = noteKind in TOUCH;
  async function addNote() {
    if (isTouch) {
      if (!noteWho) return toast("Tap who it was first");
      iAm(noteWho as Person);
      if (!(await logTouch({ partner: P!.id, kind: touchOf(noteKind), who: noteWho, note: noteText, on: noteOn, said: "Saved" }))) return;
    } else {
      const { error } = await supabase().from("pf_partner_notes").insert({ partner_id: P!.id, kind: noteKind, note: noteText.trim(), noted_on: noteOn, who: whoAmI() });
      if (error) return toastError(error);
    }
    setNoteText(""); setNoteOn(today()); notes.reload(); p.reload();
  }
  // The whole household is on the weekly list or off it, so this sets everyone in it.
  async function setWeekly(weekly: Partner["weekly"]) {
    const { error } = await supabase().from("pf_partners").update({ weekly }).in("id", ids);
    if (error) return toastError(error);
    const { error: e2 } = await supabase().rpc("pf_plan_week");
    if (e2) toastError(e2);
    p.reload(); refreshAll();
  }
  async function removeNote(n: PNote) {
    if (await removeRow("pf_partner_notes", n.id, "Removed the note")) notes.reload();
  }
  async function saveEdit(form: HTMLFormElement) {
    const f = new FormData(form);
    const s = (k: string) => String(f.get(k) ?? "").trim() || null;
    await patch({
      first_name: s("first") ?? "", last_name: s("last") ?? "", phone: s("phone"), email: s("email"), address: s("address"),
      preferred_contact: s("contact"), birthday: s("birthday"), anniversary: s("anniversary"), bank_match: s("bank_match"), how_met: s("how_met"), family: s("family"), aliases: (s("aliases") ?? "").split(",").map((t) => t.trim()).filter(Boolean), church: s("church"),
      tags: (s("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    });
    setEditing(false);
  }
  async function addGift(form: HTMLFormElement) {
    const f = new FormData(form);
    const cents = Math.round(parseFloat(String(f.get("amount") ?? "").replace(/[$,]/g, "")) * 100);
    if (!(cents > 0)) return toast("Add an amount");
    const { error } = await supabase().from("pf_gifts").insert({ partner_id: P!.id, amount_cents: cents, gift_date: String(f.get("on") || today()), kind: String(f.get("kind")), notes: String(f.get("note") ?? "").trim() || null, source: "Typed in" });
    if (error) return toastError(error);
    setGiftForm(false); gifts.reload(); refreshAll(); toast("Gift saved");
  }
  async function thankGift(g: Gift) {
    if (!g.thanked_at) return void markThanked("pf_gifts", g.id, g.partner_id ?? P!.id);
    const { error } = await supabase().from("pf_gifts").update({ thanked_at: null }).eq("id", g.id);
    if (error) return toastError(error);
    refreshAll();
  }
  async function thankBaby(g: FundGift) {
    if (!g.thanked_at) return void markThanked("pf_fund_gifts", g.id, g.partner_id ?? P!.id);
    const { error } = await supabase().from("pf_fund_gifts").update({ thanked_at: null }).eq("id", g.id);
    if (error) return toastError(error);
    refreshAll();
  }
  async function addPledge(form: HTMLFormElement) {
    const f = new FormData(form);
    const cents = Math.round(parseFloat(String(f.get("amount") ?? "").replace(/[$,]/g, "")) * 100);
    if (!(cents > 0)) return toast("Add an amount");
    const { error } = await supabase().from("pf_pledges").insert({ partner_id: P!.id, amount_cents: cents, start_date: String(f.get("start") || today()) });
    if (error) return toastError(error);
    if (!P!.gives_monthly) { const { error } = await supabase().from("pf_partners").update({ gives_monthly: true }).eq("id", P!.id); if (error) toastError(error); }
    setPledgeForm(false); setNewAmount(""); pledges.reload(); p.reload(); refreshAll(); toast("Monthly gift saved");
  }
  async function archive() {
    if (!window.confirm(`Hide ${pname(P)} from your partner list? Their gifts and notes stay.`)) return;
    if (await hideRow("pf_partners", P!.id, `Hid ${pname(P)}`)) router.push("/partners/");
  }

  const hh = (hhs.data ?? []).find((h) => h.id === P.household_id) ?? null;
  const members = hh ? (all.data ?? []).filter((x) => x.household_id === hh.id && x.id !== P.id) : [];
  async function startHousehold() {
    const { data, error } = await supabase().from("pf_households").insert({ name: P!.last_name ? `The ${P!.last_name}s` : pname(P), address: P!.address }).select("id").single();
    if (error) return toastError(error);
    await patch({ household_id: data.id }); hhs.reload(); all.reload();
  }
  async function joinHousehold(hid: string) { await patch({ household_id: hid }); all.reload(); }
  async function addMember(pid: string) {
    const { error } = await supabase().from("pf_partners").update({ household_id: P!.household_id }).eq("id", pid);
    if (error) return toastError(error);
    all.reload();
  }
  async function editHousehold(col: "name" | "address") {
    if (!hh) return;
    const v = window.prompt(col === "name" ? "Household name (how you'd write it on an envelope)" : "Household mailing address", (col === "name" ? hh.name : hh.address) ?? "");
    if (v === null || (col === "name" && !v.trim())) return;
    const { error } = await supabase().from("pf_households").update({ [col]: v.trim() || null }).eq("id", hh.id);
    if (error) return toastError(error);
    hhs.reload();
  }
  async function mergeIn(dup: string) {
    const d = (all.data ?? []).find((x) => x.id === dup);
    if (!d || !window.confirm(`Move everything from ${pname(d)} (gifts, pledges, notes, follow-ups) into ${pname(P)} and hide ${pname(d)}?`)) return;
    const { error } = await supabase().rpc("pf_merge_partners", { keep: P!.id, dup });
    if (error) return toastError(error);
    toast("Merged"); reloadAll(); all.reload(); refreshAll();
  }

  const many = ids.length > 1;
  const byPid = new Map((all.data ?? []).map((x) => [x.id, x]));
  const who = (pid: string | null | undefined) => (many && pid ? ` · ${byPid.get(pid)?.first_name || pname(byPid.get(pid))}` : "");
  const prayers = (notes.data ?? []).filter((n) => n.kind === "prayer");
  // When this is the church itself: its payments to AIMS pass on gifts that are already on other people's pages.
  const passedOn = (gifts.data ?? []).filter((g) => g.pays_report_id);
  const G = (gifts.data ?? []).filter((g) => !g.pays_report_id);
  const churchMonths = new Set((church.data ?? []).map((r) => r.month.slice(0, 7)));
  const yr = today().slice(0, 4);
  const thisYear = G.filter((g) => g.gift_date.startsWith(yr)).reduce((s, g) => s + g.amount_cents, 0);
  const lifetime = G.reduce((s, g) => s + g.amount_cents, 0);
  const monthly = (pledges.data ?? []).filter((x) => activePledge(x)).reduce((s, x) => s + x.amount_cents, 0);
  // Each month: what came in next to what was promised then.
  const byMonth = (() => {
    const PL = pledges.data ?? [];
    const keys = new Set(G.map((g) => g.gift_date.slice(0, 7)));
    const now = today().slice(0, 7);
    for (const x of PL) if (x.amount_cents && x.start_date) {
      const d = new Date(`${x.start_date.slice(0, 7)}-01T12:00:00`);
      for (let i = 0; i < 36; i++) { const k = d.toLocaleDateString("en-CA").slice(0, 7); if (k > now || (x.end_date && k > x.end_date.slice(0, 7))) break; keys.add(k); d.setMonth(d.getMonth() + 1); }
    }
    return [...keys].sort().reverse().map((k) => {
      const gifts = G.filter((g) => g.gift_date.startsWith(k));
      const promised = PL.filter((x) => activePledge(x, `${k}-15`)).reduce((t, x) => t + x.amount_cents, 0);
      return { key: k, label: new Date(`${k}-01T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }), gifts, got: gifts.reduce((t, g) => t + g.amount_cents, 0), promised };
    });
  })();
  const weekly = ids.map((x) => (x === P.id ? P : byPid.get(x))?.weekly).find((w) => w === "out") ?? P.weekly;
  const toggles: [keyof Partner, string][] = [["prays", "🙏 Prays for us"], ["in_signal", "Signal update list"], ["in_email_list", "Email update list"]];

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>{hh && many ? hh.name : pname(P)}</h1>
        {hh && many && <div className="btn-row" style={{ flexWrap: "wrap", margin: "4px 0" }}>{ids.map((x) => byPid.get(x)).filter(Boolean).map((m) => (
          <a key={m!.id} href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/p/?id=${m!.id}`} className={`btn sm ${m!.id === P.id ? "pri" : "ghost"}`}>{m!.first_name || pname(m)}</a>))}</div>}
        <p className="muted">{monthly ? `${money(monthly, true)} a month` : G.length ? "Gives now and then" : "No gifts yet"}{P.last_contact_on ? ` · in touch ${shortDate(P.last_contact_on)}` : ""}{P.preferred_contact ? ` · prefers ${P.preferred_contact.toLowerCase()}` : ""}</p>
      </div><div className="btn-row"><button className="btn ghost sm" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit"}</button></div></div>

      <Reach partner={P} members={ids.map((x) => byPid.get(x)).filter((x): x is Partner => !!x)} />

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
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Family (spouse, kids&apos; names and ages)</span><textarea className="input" name="family" rows={2} defaultValue={P.family ?? ""} /></label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Other names they give under (commas), e.g. Josh Smith</span><input className="input" name="aliases" defaultValue={(P.aliases ?? []).join(", ")} /></label>
            <label className="field"><span>How we met</span><input className="input" name="how_met" defaultValue={P.how_met ?? ""} /></label>
            <label className="field"><span>Church</span><input className="input" name="church" defaultValue={P.church ?? ""} /></label>
            <label className="field"><span>Tags (commas)</span><input className="input" name="tags" defaultValue={P.tags.join(", ")} /></label>
          </div>
          <label className="field"><span>Mailing address</span><textarea className="input" name="address" rows={2} defaultValue={P.address ?? ""} /></label>
          <label className="field"><span>Words on a bank deposit that mean they gave (optional)</span><input className="input" name="bank_match" defaultValue={P.bank_match ?? ""} /></label>
          <div className="btn-row"><button className="btn pri">Save</button><button type="button" className="btn ghost" onClick={() => setEditing(false)}>Cancel</button>
            <span className="grow" /><button type="button" className="btn ghost sm" onClick={archive}>Hide partner</button></div>
          <div className="field"><span>Same person listed twice? Merge the other one into {pname(P)}</span>
            <button type="button" className="btn sm" style={{ justifySelf: "start" }} onClick={() => setSearch("merge")}>Pick the duplicate…</button></div>
        </form>
      )}

      <div className="btn-row">
        <button className={`btn sm ${tab === "rel" ? "pri" : ""}`} onClick={() => setTab("rel")}>💬 Relationship</button>
        <button className={`btn sm ${tab === "admin" ? "pri" : ""}`} onClick={() => setTab("admin")}>💵 Giving &amp; admin</button>
      </div>

      {tab === "rel" && (<>
      <button className="card" style={{ padding: 12, display: "flex", gap: 10, alignItems: "center", textAlign: "left", width: "100%" }} onClick={() => setTab("admin")}>
        <div className="grow">
          <div className="t">💵 {monthly ? `${money(monthly, true)} a month` : G.length ? "Gives now and then" : "No gifts yet"}{thisYear ? ` · ${money(thisYear, true)} this year` : ""}</div>
          <div className="sub">{G[0] ? `Last gift ${money(G[0].amount_cents, true)} ${giftWhen(G[0], "on ")}${G[0].thanked_at ? "" : " · not thanked yet"}` : "Log a gift on Giving & admin"}{lifetime ? ` · ${money(lifetime, true)} in all` : ""}</div>
        </div><span className="muted">›</span>
      </button>
      {!editing && (P.family || (P.aliases ?? []).length > 0 || P.how_met || P.church || P.birthday || P.anniversary || members.length > 0) && (
        <div className="card" style={{ padding: 12, display: "grid", gap: 4 }}>
          {P.family && <div style={{ whiteSpace: "pre-line" }}><span className="muted small">Family</span> {P.family}</div>}
          {members.length > 0 && !many && <div><span className="muted small">Household</span> {members.map((m, i) => <span key={m.id}>{i ? ", " : ""}<Link href={`/partners/p/?id=${m.id}`}>{pname(m)}</Link></span>)}</div>}
          {(P.aliases ?? []).length > 0 && <div><span className="muted small">Also goes by</span> {P.aliases.join(", ")}</div>}
          {P.how_met && <div><span className="muted small">How we met</span> {P.how_met}</div>}
          {P.church && <div><span className="muted small">Church</span> {P.church}</div>}
          {P.birthday && <div><span className="muted small">Birthday</span> {shortDate(P.birthday)}</div>}
          {P.anniversary && <div><span className="muted small">Anniversary</span> {shortDate(P.anniversary)}</div>}
        </div>
      )}
      {!editing && !P.family && <button className="linklike small" style={{ justifySelf: "start" }} onClick={() => setEditing(true)}>+ Add family (spouse, kids&apos; names)</button>}
      {prayers.length > 0 && (
        <div className="card row-list">
          <div className="li"><b>🙏 Praying for</b></div>
          {prayers.slice(0, 5).map((n) => <div key={n.id} className="li" style={{ whiteSpace: "pre-line" }}><div className="sub">{shortDate(n.noted_on)} {n.noted_on.slice(0, 4)}{who(n.partner_id)}</div>{n.note}</div>)}
        </div>
      )}
      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b>Follow-ups</b>
          <button className="btn ghost sm" onClick={() => setAddingTask(!addingTask)}>{addingTask ? "Close" : "Add"}</button></div>
        {addingTask && <div className="li"><AddTask partnerId={P.id} onDone={() => { setAddingTask(false); tasks.reload(); }} /></div>}
        {(tasks.data ?? []).map((t) => <TaskRow key={t.id} t={t} partner={many ? byPid.get(t.partner_id ?? "") ?? P : P} onChange={reloadAll} />)}
        {tasks.data && !tasks.data.length && !addingTask && <div className="li muted small">Nothing to follow up on.</div>}
      </div>
      <div className="card row-list">
        <div className="li"><div><b>History and notes</b><div className="sub">Every text, call and visit, and what to remember</div></div></div>
        <div className="li" style={{ display: "grid", gap: 8 }}>
          <div className="btn-row" style={{ flexWrap: "wrap" }}>{NOTE_KINDS.map((k) => <button key={k} className={`btn sm ${noteKind === k ? "pri" : ""}`} onClick={() => setNoteKind(k)}>{NOTE_ICON[k] ?? ""} {k[0].toUpperCase() + k.slice(1)}</button>)}</div>
          <textarea className="input" rows={2} placeholder={noteKind === "prayer" ? "What can we pray for?" : isTouch ? "Anything to remember? (optional)" : "What happened, what to remember"} value={noteText} onChange={(e) => setNoteText(e.target.value)} />
          <div className="btn-row" style={{ flexWrap: "wrap", alignItems: "center" }}>
            {isTouch && <WhoSeg value={noteWho} onPick={setNoteWho} />}
            <input className="input" type="date" aria-label="When" style={{ width: "auto" }} max={today()} value={noteOn} onChange={(e) => setNoteOn(e.target.value || today())} />
            <button className="btn pri sm" disabled={!isTouch && !noteText.trim()} onClick={addNote}>Save</button>
          </div>
        </div>
        {(notes.data ?? []).map((n) => (
          <div key={n.id} className="li" style={{ display: "flex", gap: 10 }}>
            <div className="grow" style={{ whiteSpace: "pre-line" }}><div className="sub">{NOTE_ICON[n.kind] ?? "📝"} {shortDate(n.noted_on)} {n.noted_on.slice(0, 4)}{n.kind in TOUCH || n.kind === "contact" || n.kind === "thank" ? ` · ${whatHappened(n)}` : ""}{who(n.partner_id)}</div>{n.note}</div>
            <button className="linklike muted" aria-label="Remove note" onClick={() => removeNote(n)}>✕</button>
          </div>
        ))}
      </div>
      </>)}

      {tab === "admin" && (<>
      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><b>🤝 Promised each month</b><div className="sub">What they said they&apos;d give</div></div>
          <button className="btn ghost sm" onClick={() => setPledgeForm(!pledgeForm)}>{pledgeForm ? "Close" : "Add"}</button>
        </div>
        {pledgeForm && (
          <form className="li" style={{ display: "grid", gap: 8 }} onSubmit={(e) => { e.preventDefault(); addPledge(e.currentTarget); }}>
            <div className="form-2">
              <label className="field"><span>Amount a month</span><input className="input" name="amount" inputMode="decimal" placeholder="$" autoFocus value={newAmount} onChange={(e) => setNewAmount(e.target.value)} /></label>
              <label className="field"><span>Starting</span><input className="input" type="date" name="start" defaultValue={today()} /></label>
            </div>
            {!isAims(P) && <ChangeEffect on={today()} delta={Math.round(parseFloat(newAmount.replace(/[$,]/g, "")) * 100) || 0} />}
            <div className="btn-row"><button className="btn pri sm">Save monthly gift</button></div>
          </form>
        )}
        {[...(pledges.data ?? [])].sort((a, b) => Number(activePledge(b)) - Number(activePledge(a))).map((x) => {
          const on = activePledge(x), future = !!x.start_date && x.start_date > today();
          const st = on ? { t: "● Active", c: "var(--grn)", bg: "var(--grn-s)" } : future ? { t: "Starts soon", c: "var(--blu)", bg: "var(--blu-s)" } : { t: "Ended", c: "var(--muted)", bg: "var(--gry-s)" };
          return (
            <div key={x.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center", borderLeft: `4px solid ${st.c}`, opacity: on || future ? 1 : 0.7 }}>
              <div className="grow"><div className="t">{money(x.amount_cents, true)} a month promised<span className="muted small">{who(x.partner_id)}</span>{" "}
                <span style={{ fontSize: 12, fontWeight: 700, padding: "1px 8px", borderRadius: 10, color: st.c, background: st.bg }}>{st.t}</span></div>
                <div className="sub">{x.start_date ? `since ${shortDate(x.start_date)} ${x.start_date.slice(0, 4)}` : "monthly"}{x.end_date ? ` · ${on ? "ends" : "ended"} ${shortDate(x.end_date)} ${x.end_date.slice(0, 4)}` : ""}</div></div>
              {(on || future) && !x.end_date && (
                <div style={{ display: "grid", gap: 4, justifyItems: "end" }}>
                  <button className="btn ghost sm" onClick={() => { setAdjust(adjust?.pledge.id === x.id && adjust.mode === "change" ? null : { pledge: x, mode: "change" }); setEnding(null); }}>New amount…</button>
                  {on && <button className="btn ghost sm" onClick={() => { setAdjust(adjust?.pledge.id === x.id && adjust.mode === "pause" ? null : { pledge: x, mode: "pause" }); setEnding(null); }}>Taking a break…</button>}
                  {on && <button className="btn ghost sm" onClick={() => { setEnding(ending?.id === x.id ? null : x); setAdjust(null); }}>They stopped…</button>}
                </div>
              )}
            </div>
          );
        })}
        {adjust && <div className="li" style={{ display: "block" }}><PledgeAdjust key={`${adjust.pledge.id}${adjust.mode}`} pledge={adjust.pledge} mode={adjust.mode} isAims={isAims(byPid.get(adjust.pledge.partner_id) ?? P)} onCancel={() => setAdjust(null)} onDone={() => { setAdjust(null); reloadAll(); }} /></div>}
        {ending && <div className="li" style={{ display: "block" }}><Stopped pledges={[ending]} members={ids.map((x) => byPid.get(x)).filter((x): x is Partner => !!x)} onCancel={() => setEnding(null)} onDone={() => { setEnding(null); reloadAll(); }} /></div>}
        {pledges.data && !pledges.data.length && !pledgeForm && <div className="li muted small">No monthly promise. They give when they can.</div>}
      </div>

      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><b>💵 Received</b><div className="sub">{money(thisYear, true)} this year · {money(lifetime, true)} in all</div></div>
          <button className="btn ghost sm" onClick={() => setGiftForm(!giftForm)}>{giftForm ? "Close" : "Log a gift"}</button>
        </div>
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
        {byMonth.slice(0, showAll ? undefined : 12).map((m) => {
          const st = m.promised ? (m.got >= m.promised * 0.98 ? { t: "✓ All of it", c: "var(--grn)", bg: "var(--grn-s)" } : m.got ? { t: `Part: ${money(m.got, true)} of ${money(m.promised, true)}`, c: "var(--amb)", bg: "var(--amb-s)" } : { t: G[0]?.church_report_id && !churchMonths.has(m.key) ? "Waiting for the PDF" : "Nothing came in", c: "var(--muted)", bg: "var(--gry-s)" })
            : { t: "Extra gift", c: "var(--blu)", bg: "var(--blu-s)" };
          const open = openMonth === m.key;
          return (
            <div key={m.key} style={{ borderLeft: `4px solid ${st.c}` }}>
              <button className="li linklike" style={{ width: "100%", padding: "10px 16px", gap: 10 }} onClick={() => setOpenMonth(open ? null : m.key)}>
                <div className="grow"><div className="t">{m.label} · {money(m.got)}</div>
                  <div className="sub">{m.promised ? `${money(m.promised, true)} promised · ` : ""}{m.gifts.length} gift{m.gifts.length === 1 ? "" : "s"}{m.gifts.some((g) => !g.thanked_at) ? " · not all thanked" : ""}</div></div>
                <span style={{ fontSize: 12, fontWeight: 700, padding: "2px 8px", borderRadius: 10, color: st.c, background: st.bg, whiteSpace: "nowrap" }}>{st.t}</span>
                <span className="muted">{open ? "▾" : "›"}</span>
              </button>
              {open && m.gifts.map((g) => (
                <div key={g.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center", paddingLeft: 28 }}>
                  <div className="grow"><div className="t">{money(g.amount_cents)}</div>
                    <div className="sub">{giftWhen(g)}{g.source === "AIMS" ? " · through AIMS" : ""}{who(g.partner_id)}{g.notes ? ` · ${g.notes}` : ""}</div></div>
                  <button className={`btn sm ${g.thanked_at ? "ghost" : ""}`} onClick={() => thankGift(g)}>{g.thanked_at ? "✓ Thanked" : "Mark thanked"}</button>
                </div>
              ))}
            </div>
          );
        })}
        {byMonth.length > 12 && <button className="li linklike" style={{ width: "100%", padding: "12px 16px" }} onClick={() => setShowAll(!showAll)}>{showAll ? "Show less" : `Show ${byMonth.length - 12} earlier months`}</button>}
        {passedOn.length > 0 && <Link href="/partners/springs/" className="li small" style={{ display: "block" }}>{passedOn.length} {passedOn.length === 1 ? "payment" : "payments"} to AIMS passed on gifts that are on other people&apos;s pages, so {passedOn.length === 1 ? "it isn't" : "they aren't"} counted here ›</Link>}
        {gifts.data && !G.length && !passedOn.length && !giftForm && <div className="li muted small">Nothing received yet.</div>}
      </div>
      {(baby.data ?? []).length > 0 && (
        <div className="card row-list">
          <div className="li"><b>🐣 Gifts for our daughter</b></div>
          {(baby.data ?? []).map((g) => (
            <div key={g.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <div className="grow"><div className="t">{money(g.amount_cents)}</div><div className="sub">{shortDate(g.gift_date)}{who(g.partner_id)}{g.note ? ` · ${g.note}` : ""}</div></div>
              <button className={`btn sm ${g.thanked_at ? "ghost" : ""}`} onClick={() => thankBaby(g)}>{g.thanked_at ? "✓ Thanked" : "Thanked"}</button>
            </div>
          ))}
        </div>
      )}

      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><b>🎁 Gift cards</b><div className="sub">Not counted as support</div></div>
          <button className="btn ghost sm" onClick={() => setCardForm(!cardForm)}>{cardForm ? "Close" : "Log a gift card"}</button>
        </div>
        {cardForm && <div className="li"><GiftCardForm partner={{ id: P.id, name: pname(P) }} onDone={(saved) => { setCardForm(false); if (saved) cards.reload(); }} /></div>}
        {(cards.data ?? []).map((c) => <GiftCardRow key={c.id} c={c} showGiver={many} onChange={() => { cards.reload(); p.reload(); }} />)}
        {cards.data && !cards.data.length && !cardForm && <div className="li muted small">No gift cards from them yet.</div>}
      </div>

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        {toggles.map(([k, l]) => <button key={k} className={`btn sm ${P[k] ? "pri" : ""}`} onClick={() => patch({ [k]: !P[k] } as Partial<Partner>)}>{P[k] ? "✓ " : ""}{l}</button>)}
      </div>
      <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
        <div><b>Weekly list</b><div className="small muted">{{ auto: "Automatic: they come round if they give.", in: "Always: they come round even if they don't give.", out: "Never: they won't be on the weekly list." }[weekly ?? "auto"]}</div></div>
        <div className="seg" style={{ justifySelf: "start" }}>{([[null, "Automatic"], ["in", "Always"], ["out", "Never"]] as const).map(([v, l]) => <button key={l} className={weekly === v ? "on" : ""} aria-pressed={weekly === v} onClick={() => setWeekly(v)}>{l}</button>)}</div>
      </div>
      {(hh?.address || P.address) && !editing && <div className="card" style={{ padding: 12, whiteSpace: "pre-line" }}><span className="muted small">Mailing address{hh?.address ? " (household)" : ""}</span><br />{hh?.address || P.address}</div>}
      <div className="card row-list">
        <div className="li" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><b>🏠 {hh ? hh.name : "Household"}</b>{hh && <div className="sub">One card and one follow-up for everyone here</div>}</div>
          {hh && <div className="btn-row"><button className="btn ghost sm" onClick={() => editHousehold("name")}>Rename</button><button className="btn ghost sm" onClick={() => editHousehold("address")}>Address</button></div>}
        </div>
        {hh ? (
          <>
            {members.map((m) => <a key={m.id} href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/p/?id=${m.id}`} className="li">{pname(m)} ›</a>)}
            <div className="li" style={{ display: "flex", gap: 8 }}>
              <button className="btn sm grow" onClick={() => setSearch("member")}>Add someone to this household…</button>
              <button className="btn ghost sm" onClick={() => patch({ household_id: null })}>Leave</button>
            </div>
          </>
        ) : (
          <div className="li" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn sm" onClick={startHousehold}>Start a household</button>
            {(hhs.data ?? []).length > 0 && <select className="input" style={{ flex: 1, minWidth: 160 }} value="" onChange={(e) => e.target.value && joinHousehold(e.target.value)}>
              <option value="">Or join one…</option>{(hhs.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select>}
          </div>
        )}
      </div>
      </>)}
      {search && (
        <PartnerSearch extras={[]} title={search === "member" ? `Add to ${hh?.name ?? "household"}` : `Which listing is a duplicate of ${pname(P)}?`}
          partners={(all.data ?? []).filter((x) => x.id !== P.id && (search === "merge" || x.household_id !== P.household_id))}
          onPick={(v) => { setSearch(null); if (v) { if (search === "member") addMember(v); else mergeIn(v); } }} />
      )}
    </>
  );
}
