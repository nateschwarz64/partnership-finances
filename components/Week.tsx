"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, shortDate as plainDate } from "@/lib/format";
import { PEOPLE, TASK_ICON, pname, telHref, today, type Gift, type Partner, type Pledge, type PNote, type Task } from "@/lib/partners";
import { aimsIdsOf, isAims } from "@/lib/support";
import { ChangeEffect } from "@/components/PartnerChanges";
import { ThankRow } from "@/components/PartnerBits";
import { NICK, NOTE_ICON, TOUCH, finishTask, iAm, isThisWeek, logTouch, monthlyCents, touchOf, weekEnd, weekStart, whatHappened, whoAmI, type Person, type Touch } from "@/lib/week";
import { Icon } from "@/components/Icon";

// "Oct 9" stays together at the end of a line.
const shortDate = (d: string) => plainDate(d).replace(" ", "\u00a0");
export type Whose = "both" | Person;
const TILE: Record<string, string> = { text: "b-lav", call: "b-euc", email: "b-lav", meet: "b-butter", update: "b-butter", thank: "b-blush", check: "b-blush" };

export function WhoPill({ who }: { who: string | null }) {
  if (!who) return <span className="pill p-gry">Either</span>;
  return <span className="pill" style={{ background: who === "Nathan" ? "var(--butter)" : "var(--lav)", color: "var(--on-pastel)" }}>{NICK[who] ?? who}</span>;
}
export function WhoSeg({ value, onPick, either }: { value: string | null; onPick: (p: string | null) => void; either?: boolean }) {
  return <div className="seg">{[...PEOPLE, ...(either ? [null] : [])].map((p) => <button key={p ?? "either"} type="button" className={value === p ? "on" : ""} aria-pressed={value === p} onClick={() => onPick(p)}>{p ? NICK[p] : "Either"}</button>)}</div>;
}

// Who to reach out to this week, on Today and on Partners. On Today, the first few thank-yous can be ticked off right there.
export function WeekCare({ whose = "both", thankHere = false, onCount }: { whose?: Whose; thankHere?: boolean; onCount?: (n: number) => void }) {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const pledges = useQuery<Pledge[]>("pledges_all", (sb) => sb.from("pf_pledges").select("*"));
  const tasks = useQuery<Task[]>("tasks_open", (sb) => sb.from("pf_partner_tasks").select("*").is("done_at", null).order("due_on", { ascending: true, nullsFirst: false }));
  const done = useQuery<Task[]>(`tasks_done:${weekStart()}`, (sb) => sb.from("pf_partner_tasks").select("*").eq("skipped", false).gte("done_at", new Date(`${weekStart()}T00:00:00`).toISOString()).order("done_at"));
  const thank = useQuery<Gift[]>("gifts_to_thank", (sb) => sb.rpc("pf_gifts_to_thank"));
  const cards = useQuery<{ id: string; giver: string }[]>("gift_cards_to_thank", (sb) => sb.from("pf_gift_cards").select("*").is("thanked_at", null).not("giver", "is", null).order("given_on"));
  const baby = useQuery<number>("held_to_thank", async (sb) => { const r = await sb.from("pf_fund_gifts").select("id", { count: "exact", head: true }).is("thanked_at", null); return { data: r.count ?? 0, error: r.error }; });
  // Deal this week's list if it hasn't been yet, then show it.
  const [planned, setPlanned] = useState(false);
  useEffect(() => { supabase().rpc("pf_plan_week").then(({ data, error }: { data: number | null; error: unknown }) => { if (error) console.error(error); if (data) tasks.reload(); setPlanned(true); }); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [open, setOpen] = useState<Task | null>(null);
  const [more, setMore] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const byId = useMemo(() => new Map((partners.data ?? []).map((p) => [p.id, p])), [partners.data]);
  const mine = (t: Task) => whose === "both" || !t.assignee || t.assignee === whose;
  // Check-ins first, then what's late or due, then the week's people.
  const order = (t: Task) => (t.plan === "check" ? 0 : !t.plan ? 1 : t.plan === "week" ? 3 : 2);
  const list = (tasks.data ?? []).filter((t) => isThisWeek(t) && mine(t)).sort((a, b) => order(a) - order(b));
  const finished = (done.data ?? []).filter(mine);
  const ready = partners.data && pledges.data && tasks.data && done.data && thank.data && cards.data && baby.data !== null && (planned || list.length > 0);
  const thanks = (thank.data ?? []).length + (cards.data ?? []).length;
  const toGo = list.length + (thanks ? 1 : 0) + (baby.data ? 1 : 0);
  useEffect(() => { if (ready) onCount?.(list.length + thanks + (baby.data ?? 0)); }, [ready, list.length, thanks, baby.data, onCount]);

  const aims = aimsIdsOf(partners.data ?? []);
  const family = (p: Partner) => (p.household_id ? (partners.data ?? []).filter((x) => x.household_id === p.household_id) : [p]);
  const lastTouch = (p: Partner) => family(p).map((x) => x.last_contact_on ?? "").sort().pop() || null;
  const why = (t: Task) => {
    const late = !t.plan && t.due_on && t.due_on < today();
    if (t.kind === "update") return `${t.plan === "signal" ? "For everyone on Signal. " : t.plan === "email" ? "For everyone on the email list. " : ""}${t.due_on ? `Due ${dayName(t.due_on)}.` : ""}`;
    const p = t.partner_id ? byId.get(t.partner_id) : undefined;
    if (t.plan === "check") return "Gives monthly, but a gift hasn't come.";
    if (t.plan === "week" && p) {
      const last = lastTouch(p);
      const what = monthlyCents(pledges.data ?? [], family(p).filter((x) => !aims.has(x.id)).map((x) => x.id)) ? "Monthly partner." : "Gives now and then.";
      return `${what} ${last ? `Last in touch ${shortDate(last)}${last.slice(0, 4) !== today().slice(0, 4) ? ` ${last.slice(0, 4)}` : ""}.` : "No contact written down yet."}`;
    }
    return [p && !t.title.includes(p.first_name) ? pname(p) : "", t.due_on ? (late ? `Was due ${shortDate(t.due_on)}` : `Due ${dayName(t.due_on)}`) : ""].filter(Boolean).join(" · ");
  };

  const row = (t: Task, isDone = false) => (
    <button key={t.id} className="li linklike" style={{ padding: "12px 0", width: "100%", opacity: isDone ? 0.65 : 1 }} disabled={isDone} onClick={() => setOpen(t)}>
      <span className={`itile ${isDone ? "b-euc" : TILE[t.plan === "check" ? "check" : t.kind] ?? "b-butter"}`} style={{ fontSize: 19 }}>{isDone ? <Icon name="check" /> : t.plan === "check" ? "💛" : t.kind === "update" ? "✍️" : TASK_ICON[t.kind]}</span>
      <div className="grow"><div className="t">{t.title}</div>{!isDone && <div className="sub" style={{ whiteSpace: "normal" }}>{why(t)}</div>}</div>
      <WhoPill who={t.assignee} />
    </button>
  );
  const thankRow = (href: string, icon: string, n: number, sub: string) => (
    <Link href={href} className="li" style={{ padding: "12px 0" }}>
      <span className="itile b-blush" style={{ fontSize: 19 }}>{icon}</span>
      <div className="grow"><div className="t">{n === 1 ? "1 thank-you to send" : `${n} thank-yous to send`}</div><div className="sub" style={{ whiteSpace: "normal" }}>{sub}</div></div>
      <span className="muted"><Icon name="chev" /></span>
    </Link>
  );
  const shown = more ? list : list.slice(0, 7);
  return (
    <section className="card" style={{ padding: "14px 16px 6px", scrollMarginTop: 72 }} id="care">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2>Care for partners</h2>
        {ready && (toGo > 0 || finished.length > 0) && <span className="pill p-grn">{finished.length ? `${finished.length} done${toGo ? ", " : ""}` : ""}{toGo ? `${toGo} to go` : ""}</span>}
      </div>
      <div className="row-list" style={{ marginTop: 6 }}>
        {!ready && <div className="muted small" style={{ padding: "12px 0" }}>Getting this week&apos;s list…</div>}
        {ready && shown.map((t) => row(t))}
        {ready && list.length > 7 && <button className="li linklike small" style={{ padding: "12px 0" }} onClick={() => setMore(!more)}>{more ? "Show less" : `Show ${list.length - 7} more`}</button>}
        {ready && thankHere && (thank.data ?? []).slice(0, 3).map((g) => <div key={g.id} className="flush"><ThankRow g={g} partner={g.partner_id ? byId.get(g.partner_id) : undefined} onChange={() => thank.reload()} /></div>)}
        {ready && thanks > (thankHere ? Math.min(3, (thank.data ?? []).length) : 0) && thankRow("/partners/#thanks", "🙏", thanks - (thankHere ? Math.min(3, (thank.data ?? []).length) : 0), thankHere ? "More gifts to thank, on Partners." : "For gifts that haven't been thanked yet.")}
        {ready && !!baby.data && thankRow("/budget/held/", "🐣", baby.data, "For gifts to our daughter's savings.")}
        {ready && !toGo && <div className="empty" style={{ padding: "18px 0" }}><b>{finished.length ? "That's everyone for this week 🎉" : "No one on the list this week"}</b>{finished.length ? "New names come on Monday." : <Link href="/partners/rules/" style={{ textDecoration: "underline" }}>Choose how often we reach out</Link>}</div>}
        {ready && finished.length > 0 && <button className="li linklike small muted" style={{ padding: "12px 0" }} onClick={() => setShowDone(!showDone)}>{showDone ? "Hide what's done" : `See the ${finished.length} done this week`}</button>}
        {ready && showDone && finished.map((t) => row(t, true))}
      </div>
      {open && <TaskSheet t={open} partner={open.partner_id ? byId.get(open.partner_id) : undefined} members={open.partner_id && byId.get(open.partner_id) ? family(byId.get(open.partner_id)!) : []} pledges={pledges.data ?? []} onClose={() => setOpen(null)} />}
    </section>
  );
}
const dayName = (d: string) => (d >= today() && d <= weekEnd() ? (d === today() ? "today" : new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" })) : shortDate(d));

// One thing on the list: reach them from here, say it's done, hand it over, or leave it for another week.
function TaskSheet({ t, partner, members, pledges, onClose }: { t: Task; partner?: Partner; members: Partner[]; pledges: Pledge[]; onClose: () => void }) {
  const [whose, setWhose] = useState(t.assignee);
  const [stopping, setStopping] = useState(false);
  const ids = members.map((m) => m.id);
  const promised = monthlyCents(pledges, ids);
  const reach = !!partner && ["text", "call", "email", "meet"].includes(t.kind);
  const lastGift = useQuery<{ gift_date: string }[]>(`last_gift:${[...ids].sort().join(",")}`, (sb) => sb.from("pf_gifts").select("gift_date").in("partner_id", ids).order("gift_date", { ascending: false }).limit(1));
  async function hand(p: string | null) {
    setWhose(p);
    const { error } = await supabase().from("pf_partner_tasks").update({ assignee: p }).eq("id", t.id);
    if (error) { setWhose(t.assignee); return toastError(error); }
    refreshAll();
  }
  const skip = async () => { if (await finishTask(t, t.plan === "check" ? "Okay, won't ask again unless it happens again" : "Okay, not this week", true)) onClose(); };
  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={t.title} onClick={(e) => e.stopPropagation()}>
        <header><h2>{t.title}</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          {partner && <div className="small muted">{promised ? `${money(promised, true)} a month` : "No monthly promise"} · <Link href={`/partners/p/?id=${partner.id}`} style={{ textDecoration: "underline" }}>See their page</Link></div>}
          {t.plan === "check" && !stopping && (
            <div className="block b-butter" style={{ boxShadow: "none" }}><b>{lastGift.data?.[0] ? `No gift since ${shortDate(lastGift.data[0].gift_date)}` : "A monthly gift hasn't come"}</b><div className="small">It may just be late, or have come another way. A friendly hello is enough.</div></div>
          )}
          {stopping ? <Stopped pledges={pledges.filter((p) => ids.includes(p.partner_id) && (!p.end_date || p.end_date >= today()))} members={members} onDone={onClose} onCancel={() => setStopping(false)} />
            : reach ? <Reach partner={partner!} members={members} task={t} whose={whose} onDone={onClose} />
            : t.kind === "update" ? <UpdateHelp t={t} onDone={onClose} />
            : <button className="btn pri" style={{ minHeight: 46 }} onClick={async () => {
                // Thanking someone is being in touch, so it goes in their history too.
                if (partner && t.kind === "thank" ? await logTouch({ partner: partner.id, kind: "thank", who: whose ?? whoAmI(), task: t.id, said: "Done, and saved to their history" }) : await finishTask(t, "Done")) onClose();
              }}><Icon name="check" />Done</button>}
          {!stopping && <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}><span className="small muted">Whose turn</span><WhoSeg value={whose} either onPick={hand} /></div>
            <div className="btn-row">
              {t.plan === "check" && promised > 0 && <button className="btn sm" onClick={() => setStopping(true)}>They&apos;ve stopped giving</button>}
              <button className="btn ghost sm" onClick={skip}>{t.plan === "check" ? "All good, no need to check" : "Not this week"}</button>
            </div>
          </>}
        </div>
      </div>
    </div>
  );
}

// Text or call from here, then one tap to say it happened. A note is optional.
export function Reach({ partner, members, task, whose, onDone }: { partner: Partner; members: Partner[]; task?: Task; whose?: string | null; onDone?: () => void }) {
  const ids = members.map((m) => m.id).sort();
  const last = useQuery<PNote[]>(`last_notes:${ids.join(",")}`, (sb) => sb.from("pf_partner_notes").select("*").in("partner_id", ids).order("noted_on", { ascending: false }).order("created_at", { ascending: false }).limit(12));
  const [kind, setKind] = useState<Touch>(touchOf(task?.kind ?? "text"));
  const [asked, setAsked] = useState(false);
  const [note, setNote] = useState("");
  const [who, setWho] = useState<string | null>(whose ?? null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setWho(whoAmI() ?? whose ?? null), [whose]);
  const first = partner.first_name || pname(partner);
  const latest = last.data?.find((n) => n.kind !== "prayer" && n.kind !== "note") ?? null;
  const words = last.data?.find((n) => n.note && n.kind !== "prayer") ?? null;
  const pray = last.data?.find((n) => n.kind === "prayer") ?? null;
  const tap = (k: Touch) => { setKind(k); setAsked(true); };
  async function save() {
    if (!who) return toast("Tap who it was first");
    setBusy(true); iAm(who as Person);
    const ok = await logTouch({ partner: partner.id, kind, who, note, task: task?.id, said: `Saved to ${first}'s history` });
    setBusy(false);
    if (ok) { setNote(""); setAsked(false); onDone?.(); }
  }
  const btn = (k: Touch, href: string) => <a key={k} className={`btn ${touchOf(task?.kind ?? "text") === k ? "pri" : ""}`} style={{ flex: 1, minHeight: 46 }} href={href} onClick={() => tap(k)}>{TOUCH[k].icon} {TOUCH[k].label} {first}</a>;
  return (
    <>
      {task && last.data && (
        <div className="card card-pad" style={{ display: "grid", gap: 4, boxShadow: "none" }}>
          <b>Last time</b>
          {latest ? <div className="small">{shortDate(latest.noted_on)} {latest.noted_on.slice(0, 4)} · {whatHappened(latest)}{latest.note ? `. ${latest.note}` : ""}</div> : <div className="small muted">Nothing written down yet. This will be the first.</div>}
          {words && words !== latest && <div className="small muted">{NOTE_ICON[words.kind] ?? "📝"} {shortDate(words.noted_on)}: {words.note}</div>}
          {pray && <div className="small muted">🙏 Praying for: {pray.note}</div>}
        </div>
      )}
      <div className="btn-row">
        {partner.phone && btn("text", `sms:${telHref(partner.phone)}`)}
        {partner.phone && btn("call", `tel:${telHref(partner.phone)}`)}
        {partner.email && (!partner.phone || !task || task.kind === "email") && btn("email", `mailto:${partner.email}`)}
        {!partner.phone && !partner.email && <span className="small muted">No phone or email yet. Add one on their page.</span>}
      </div>
      {(task || asked) && (
        <div className="block b-lav" style={{ gap: 10, boxShadow: "none" }}>
          <h3>{TOUCH[kind].ask(first)}</h3>
          <div className="btn-row" style={{ gap: 6 }}>{(Object.keys(TOUCH) as Touch[]).map((k) => <button key={k} className="btn sm" aria-pressed={kind === k} style={kind === k ? { background: "#2A2A33", color: "#fff", borderColor: "#2A2A33" } : { background: "transparent", color: "#2A2A33", borderColor: "#2A2A33" }} onClick={() => setKind(k)}>{TOUCH[k].icon} {TOUCH[k].label}</button>)}</div>
          <textarea className="input" rows={2} style={{ minHeight: 56, color: "var(--fg)" }} placeholder="Anything to remember? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="btn-row" style={{ color: "var(--fg)" }}><WhoSeg value={who} onPick={setWho} /></div>
          <div className="btn-row">
            <button className="btn" style={{ flex: 1, minHeight: 46, background: "#2A2A33", color: "#fff", borderColor: "#2A2A33" }} disabled={busy} onClick={save}>{TOUCH[kind].yes}</button>
            <button className="btn" style={{ flex: 1, minHeight: 46, background: "#fff", color: "#2A2A33", borderColor: "#2A2A33" }} onClick={() => { setAsked(false); onDone?.(); }}>Not yet</button>
          </div>
        </div>
      )}
    </>
  );
}

// Writing to everyone: who hears it, and which monthly partners don't yet.
function UpdateHelp({ t, onDone }: { t: Task; onDone: () => void }) {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const reach = useQuery<{ hid: string; monthly: boolean }[]>("reach_list", (sb) => sb.rpc("pf_reach_list"));
  const P = partners.data ?? [];
  const on = P.filter((p) => (t.plan === "email" ? p.in_email_list : p.in_signal)).length;
  const missing = (reach.data ?? []).filter((h) => h.monthly && !P.some((p) => (p.household_id ?? p.id) === h.hid && (p.in_signal || p.in_email_list))).length;
  return (
    <>
      {partners.data && reach.data && <div className="card card-pad small" style={{ display: "grid", gap: 6, boxShadow: "none" }}>
        <div><b>{on} {on === 1 ? "person is" : "people are"}</b> on the {t.plan === "email" ? "email" : "Signal"} list.</div>
        {missing > 0 && <div>{missing} monthly {missing === 1 ? "partner isn't" : "partners aren't"} on either list, so they don't hear these. <Link href="/partners/?list=none" style={{ textDecoration: "underline" }}>See who</Link></div>}
      </div>}
      <button className="btn pri" style={{ minHeight: 46 }} onClick={async () => { if (await finishTask(t, "Update sent 🎉")) onDone(); }}><Icon name="check" />It&apos;s sent</button>
    </>
  );
}

// Someone's monthly giving ended: record when, thank them, and maybe send a small gift.
const addDay = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
export function Stopped({ pledges, members, onDone, onCancel }: { pledges: Pledge[]; members: Partner[]; onDone: () => void; onCancel: () => void }) {
  const ids = members.map((m) => m.id).sort();
  const gifts = useQuery<{ gift_date: string }[]>(`last_gift:${ids.join(",")}`, (sb) => sb.from("pf_gifts").select("gift_date").in("partner_id", ids).order("gift_date", { ascending: false }).limit(1));
  const [last, setLast] = useState("");
  const [thank, setThank] = useState(true);
  const [gift, setGift] = useState(false);
  const [busy, setBusy] = useState(false);
  const when = last || gifts.data?.[0]?.gift_date || today();
  async function save() {
    setBusy(true);
    const { error } = await supabase().rpc("pf_giving_stopped", { p_pledges: pledges.map((p) => p.id), p_last: when, p_thank: thank, p_gift: gift });
    setBusy(false);
    if (error) return toastError(error);
    toast("Saved. They stay on your list of partners."); refreshAll(); onDone();
  }
  return (
    <div className="card card-pad" style={{ display: "grid", gap: 12, boxShadow: "none" }}>
      <b>They&apos;ve stopped giving</b>
      <label className="field"><span>Last gift</span><input className="input" type="date" value={when} onChange={(e) => setLast(e.target.value)} /></label>
      <label className="toggle"><input type="checkbox" checked={thank} onChange={(e) => setThank(e.target.checked)} />Remind us to thank them</label>
      <label className="toggle"><input type="checkbox" checked={gift} onChange={(e) => setGift(e.target.checked)} />Remind us to send a small gift</label>
      {!members.some(isAims) && <ChangeEffect on={when >= today() ? addDay(when) : today()} delta={-pledges.filter((p) => !p.end_date || p.end_date > when).reduce((t, p) => t + p.amount_cents, 0)} />}
      <p className="small muted">Their gifts, notes and history stay, and you keep in touch as before.</p>
      <div className="btn-row"><button className="btn pri" disabled={busy || !gifts.data} onClick={save}>Save</button><button className="btn ghost" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
