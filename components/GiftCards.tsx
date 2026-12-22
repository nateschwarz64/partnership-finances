"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { today } from "@/lib/partners";
import { GiverPicker } from "@/components/GiverPicker";

// A gift card a partner gave us. Thank-yous and "did we use it?" only: it isn't support or budget money.
export type GiftCard = {
  id: string; partner_id: string | null; giver: string | null; store: string; amount_cents: number; given_on: string;
  occasion: string | null; note: string | null; thanked_at: string | null; used_up_on: string | null; left_cents: number | null; kind: string | null; last4: string | null;
};
// Kinds of gift card, in the order the lists show them.
export const KINDS: [string, string][] = [["restaurant", "🍽️ Restaurants"], ["coffee", "☕ Coffee"], ["grocery", "🛒 Grocery"], ["online", "📦 Online"], ["store", "🛍️ Stores"], ["fun", "🎟️ Fun"], ["anywhere", "💳 Use anywhere"], ["other", "🎁 Other"]];
const GUESS: [string, RegExp][] = [
  ["coffee", /starbucks|dutch bros|coffee|caf[eé]|peet|dunkin|scooter|\btea\b/i],
  ["grocery", /king soopers|safeway|kroger|grocery|trader joe|whole foods|sprouts|aldi|natural grocers|sam'?s club|costco|walmart|market/i],
  ["online", /amazon|etsy|apple|itunes|google play|app store|uber eats|doordash|grubhub|online|steam|xbox|playstation|nintendo|audible|kindle/i],
  ["anywhere", /visa|mastercard|amex|american express|discover|vanilla|prepaid/i],
  ["fun", /movie|cinema|amc|harkins|theater|theatre|bowling|zoo|museum|spa|massage|golf|fandango|regal/i],
  ["store", /target|kohl|tj ?maxx|marshalls|home depot|lowe|best buy|old navy|gap|ross|hobby lobby|michaels|ikea|bed bath|barnes|rei|dick'?s|ulta|sephora|macy|nordstrom|mall|store/i],
  ["restaurant", /restaurant|grill|bar\b|pizza|olive garden|chili|applebee|texas roadhouse|outback|red robin|panera|chipotle|chick|culver|qdoba|cheesecake|darden|longhorn|ihop|denny|subway|noodles|mcdonald|wendy|burger|taco|steak|sushi|thai|bistro|kitchen|diner|eat/i],
];
export const guessKind = (store: string) => GUESS.find(([, r]) => r.test(store))?.[0] ?? "other";
export const kindOf = (c: GiftCard) => c.kind ?? guessKind(c.store);
// Cards grouped by kind, groups in KINDS order, empty groups left out.
export const byKind = (cards: GiftCard[]) => KINDS.map(([k, label]) => ({ kind: k, label, cards: cards.filter((c) => kindOf(c) === k) })).filter((g) => g.cards.length);
// What's still on a card: the full amount until some is spent.
export const leftOn = (c: GiftCard) => (c.used_up_on ? 0 : c.left_cents ?? c.amount_cents);
const partly = (c: GiftCard) => !c.used_up_on && c.left_cents != null && c.left_cents < c.amount_cents;

// "Spent some": ask how much, take it off what's left, and mark the card used once it hits zero.
async function spendSome(c: GiftCard, onChange: () => void) {
  const v = window.prompt(`How much did you spend from the ${c.store}${c.last4 ? ` ••${c.last4}` : ""} card? (${money(leftOn(c))} left)`);
  if (v === null) return;
  const cents = Math.round(parseFloat(v.replace(/[$,]/g, "")) * 100);
  if (!(cents > 0)) return toast("Type the amount you spent, e.g. 12.50");
  const left = Math.max(0, leftOn(c) - cents);
  const { error } = await supabase().from("pf_gift_cards").update({ left_cents: left, used_up_on: left === 0 ? today() : null }).eq("id", c.id);
  if (error) return toastError(error);
  toast(left === 0 ? `${c.store} card used up 🎉` : `${money(left)} left on the ${c.store} card`); onChange(); refreshAll();
}
// Add or change the last 4 digits on a card already logged.
async function editLast4(c: GiftCard, onChange: () => void) {
  const v = window.prompt(`Last 4 digits of the ${c.store} card (leave empty to clear)`, c.last4 ?? "");
  if (v === null) return;
  const d = v.replace(/\D/g, "");
  if (d && d.length !== 4) return toast("Just the last 4 numbers");
  const { error } = await supabase().from("pf_gift_cards").update({ last4: d || null }).eq("id", c.id);
  if (error) return toastError(error);
  onChange();
}
const Last4 = ({ c, onChange }: { c: GiftCard; onChange: () => void }) => (
  <button className="linklike small" style={{ marginLeft: 6 }} onClick={() => editLast4(c, onChange)}>{c.last4 ? `••${c.last4}` : "+ last 4"}</button>
);

export const OCCASIONS = ["Christmas", "Birthday", "For the baby", "Thank you", "Just because"];
const STORES = ["Amazon", "Target", "Walmart", "Starbucks", "Costco", "King Soopers", "Olive Garden", "Visa"];

// Log a gift card. On a partner's page the giver is already known; elsewhere, pick them.
export function GiftCardForm({ partner, onDone }: { partner?: { id: string; name: string }; onDone: (saved: boolean) => void }) {
  const [giver, setGiver] = useState(partner?.name ?? "");
  const [partnerId, setPartnerId] = useState<string | null>(partner?.id ?? null);
  const [picking, setPicking] = useState(false);
  const [store, setStore] = useState("");
  const [amt, setAmt] = useState("");
  const [on, setOn] = useState(today());
  const [occasion, setOccasion] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [last4, setLast4] = useState("");
  const [thanked, setThanked] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [kind, setKind] = useState<string | null>(null); // null = follow the guess from the store name
  const shownKind = kind ?? (store.trim() ? guessKind(store) : null);
  async function save() {
    const cents = Math.round(parseFloat(amt.replace(/[$,]/g, "") || "0") * 100);
    if (!unknown && !giver.trim()) return toast("Who gave it? Or tap Not sure.");
    if (!store.trim()) return toast("Where's it for? (the store)");
    if (!(cents > 0)) return toast("Add how much it's for");
    if (last4 && !/^\d{4}$/.test(last4)) return toast("Last 4 digits: just 4 numbers");
    const { error } = await supabase().from("pf_gift_cards").insert({
      partner_id: unknown ? null : partnerId, giver: unknown ? null : giver.trim(), store: store.trim(), amount_cents: cents, given_on: on,
      kind: shownKind ?? "other", occasion, note: note.trim() || null, last4: last4 || null, thanked_at: thanked && !unknown ? today() : null,
    });
    if (error) return toastError(error);
    toast("Gift card saved 🎁"); refreshAll(); onDone(true);
  }
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {!partner && <div className="btn-row">
        <button type="button" className={`btn grow ${unknown ? "ghost" : ""}`} style={{ justifyContent: "flex-start" }} onClick={() => { setUnknown(false); setPicking(true); }}>{giver && !unknown ? `From ${giver}` : "Who gave it?"}</button>
        <button type="button" className={`btn ${unknown ? "pri" : "ghost"}`} onClick={() => setUnknown(!unknown)}>{unknown ? "✓ " : ""}Not sure / we just have it</button>
      </div>}
      {picking && <GiverPicker title="Who gave it?" onDone={(g) => { setPicking(false); if (g) { setGiver(g.giver); setPartnerId(g.partner_id); } }} />}
      <div className="form-2">
        <label className="field"><span>Where it&apos;s for</span><input className="input" style={{ fontSize: 16 }} list="gc-stores" placeholder="e.g. Target" value={store} onChange={(e) => setStore(e.target.value)} /></label>
        <label className="field"><span>Amount</span><input className="input num" style={{ fontSize: 16 }} inputMode="decimal" placeholder="$" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
        <label className="field"><span>{unknown ? "Date (today is fine)" : "Date we got it"}</span><input className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></label>
        <label className="field"><span>Last 4 digits (optional)</span><input className="input num" style={{ fontSize: 16 }} inputMode="numeric" maxLength={4} placeholder="1234" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
      </div>
      <div className="field"><span>Kind</span><div className="btn-row" style={{ flexWrap: "wrap" }}>
        {KINDS.map(([k, l]) => <button key={k} type="button" className={`btn sm ${shownKind === k ? "pri" : ""}`} onClick={() => setKind(k)}>{l}</button>)}
      </div></div>
      <datalist id="gc-stores">{STORES.map((s) => <option key={s} value={s} />)}</datalist>
      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        {OCCASIONS.map((o) => <button key={o} type="button" className={`btn sm ${occasion === o ? "pri" : ""}`} onClick={() => setOccasion(occasion === o ? null : o)}>{o}</button>)}
      </div>
      <input className="input" style={{ fontSize: 16 }} placeholder="Note (optional), e.g. for a date night, came in a Christmas card" value={note} onChange={(e) => setNote(e.target.value)} />
      {!unknown && <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={thanked} onChange={(e) => setThanked(e.target.checked)} /> Already thanked them</label>}
      <div className="btn-row"><button type="button" className="btn pri sm" onClick={save}>Save gift card</button><button type="button" className="btn ghost sm" onClick={() => onDone(false)}>Cancel</button></div>
      <div className="small muted">Only the last 4 digits, never the whole number or PIN. Keep the card itself somewhere safe.</div>
    </div>
  );
}

// One gift card: who, where, how much, and the two things to do with it (thank them, use it).
export function GiftCardRow({ c, showGiver = true, onChange }: { c: GiftCard; showGiver?: boolean; onChange: () => void }) {
  async function set(row: Partial<GiftCard>, touch = false) {
    const { error } = await supabase().from("pf_gift_cards").update(row).eq("id", c.id);
    if (error) return toastError(error);
    if (touch && c.partner_id) { const { error } = await supabase().from("pf_partners").update({ last_contact_on: today() }).eq("id", c.partner_id); if (error) toastError(error); }
    onChange(); refreshAll();
  }
  async function remove() {
    if (!window.confirm(`Remove the ${c.store} gift card${c.giver ? ` from ${c.giver}` : ""}?`)) return;
    const { error } = await supabase().from("pf_gift_cards").delete().eq("id", c.id);
    if (error) return toastError(error);
    onChange(); refreshAll();
  }
  return (
    <div className="li" style={{ display: "flex", gap: 10, alignItems: "center", opacity: c.used_up_on ? 0.7 : 1 }}>
      <span style={{ fontSize: 22 }}>🎁</span>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t">{partly(c) ? `${money(leftOn(c))} left of ${money(c.amount_cents)}` : money(c.amount_cents)} · {c.store}<Last4 c={c} onChange={onChange} />{showGiver && c.giver ? <> from {c.partner_id ? <Link href={`/partners/p/?id=${c.partner_id}`}>{c.giver}</Link> : c.giver}</> : ""}</div>
        <div className="sub">{shortDate(c.given_on)} {c.given_on.slice(0, 4)}{c.occasion ? ` · ${c.occasion}` : ""}{c.note ? ` · ${c.note}` : ""}{c.used_up_on ? ` · used ${shortDate(c.used_up_on)}` : ""}</div>
        <div className="btn-row" style={{ marginTop: 6, flexWrap: "wrap" }}>
          {c.giver && <button className={`btn sm ${c.thanked_at ? "ghost" : ""}`} onClick={() => set({ thanked_at: c.thanked_at ? null : today() }, !c.thanked_at)}>{c.thanked_at ? "✓ Thanked" : "Mark thanked"}</button>}
          {!c.used_up_on && <button className="btn sm" onClick={() => spendSome(c, onChange)}>Spent some</button>}
          <button className={`btn sm ${c.used_up_on ? "ghost" : ""}`} onClick={() => set(c.used_up_on ? { used_up_on: null, left_cents: c.left_cents === 0 ? null : c.left_cents } : { used_up_on: today() })}>{c.used_up_on ? "✓ Used up" : "Used it up"}</button>
          <span className="grow" />
          <select className="input" style={{ width: "auto", padding: "4px 8px", fontSize: 13 }} aria-label="Kind" value={kindOf(c)} onChange={(e) => set({ kind: e.target.value })}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn ghost sm" aria-label="Remove" onClick={remove}>✕</button>
        </div>
      </div>
    </div>
  );
}

// Budget: the gift cards waiting to be used, so they get spent instead of forgotten in a drawer.
export function GiftCardsToUse({ cards, onChange }: { cards: GiftCard[]; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false); // folded by default: just the total, tap to see the cards
  const unused = cards.filter((c) => !c.used_up_on);
  const total = unused.reduce((t, c) => t + leftOn(c), 0);
  async function usedUp(c: GiftCard) {
    const { error } = await supabase().from("pf_gift_cards").update({ used_up_on: today() }).eq("id", c.id);
    if (error) return toastError(error);
    toast(`Enjoy it! ${c.store} card marked used 🎉`); onChange(); refreshAll();
  }
  return (
    <div className="card row-list">
      <button className="li linklike" style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left" }} aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="grow"><b>🎁 Gift cards to use</b><div className="sub">{unused.length ? `${money(total, true)} on ${unused.length} card${unused.length === 1 ? "" : "s"}${open ? ". Use these before spending from a fund." : ""}` : "None waiting. Tap to log one."}</div></div>
        <span className="muted">{open ? "▾" : "›"}</span>
      </button>
      {open && <>
      <div className="li"><button className="btn ghost sm" onClick={() => setAdding(!adding)}>{adding ? "Close" : "+ Log a gift card"}</button></div>
      {adding && <div className="li"><GiftCardForm onDone={(saved) => { setAdding(false); if (saved) onChange(); }} /></div>}
      {byKind(unused).map((g) => [
        <div key={g.kind} className="li small" style={{ fontWeight: 700, background: "var(--gry-s)" }}>{g.label} · {money(g.cards.reduce((t, c) => t + leftOn(c), 0))}</div>,
        ...g.cards.map((c) => (
        <div key={c.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <div className="grow" style={{ minWidth: 0 }}><div className="t">{money(leftOn(c))}{partly(c) ? ` left of ${money(c.amount_cents)}` : ""} · {c.store}<Last4 c={c} onChange={onChange} /></div>
            <div className="sub">{c.giver ? `from ${c.giver} · ` : ""}{shortDate(c.given_on)}{c.note ? ` · ${c.note}` : ""}</div></div>
          <button className="btn sm" onClick={() => spendSome(c, onChange)}>Spent some</button>
          <button className="btn ghost sm" onClick={() => usedUp(c)}>Used it up</button>
        </div>
      ))])}
      <Link href="/partners/gift-cards/" className="li muted small">All gift cards and thank-yous ›</Link>
      </>}
    </div>
  );
}

// Which budget funds each kind of gift card can pay for (by fund slug). Shopping now lives in
// Health & personal care (slug "health"). "Use anywhere" cards show on the everyday funds.
const FUNDS_FOR_KIND: Record<string, string[]> = {
  grocery: ["food"], restaurant: ["food"], coffee: ["food"],
  online: ["health"], store: ["health"], fun: ["fun"], anywhere: ["food", "health"],
};
export const cardsForFund = (cards: GiftCard[], slug: string) => cards.filter((c) => !c.used_up_on && (FUNDS_FOR_KIND[kindOf(c)] ?? []).includes(slug));

// On a fund's Budget card: the gift cards that could pay for this kind of spending, so you reach for them first.
export function GiftCardHint({ cards, slug }: { cards: GiftCard[]; slug: string }) {
  const mine = cardsForFund(cards, slug);
  if (!mine.length) return null;
  const total = mine.reduce((t, c) => t + leftOn(c), 0);
  return (
    <Link href="/partners/gift-cards/" className="small" style={{ display: "block", color: "inherit", background: "var(--gry-s)", borderRadius: 8, padding: "6px 10px" }}>
      🎁 <b>{money(total, true)}</b> in gift cards you can use here · {mine.length} card{mine.length === 1 ? "" : "s"} ›
    </Link>
  );
}
