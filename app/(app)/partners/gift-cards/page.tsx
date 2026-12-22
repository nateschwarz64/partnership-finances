"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { GiftCardForm, GiftCardRow, byKind, leftOn, type GiftCard } from "@/components/GiftCards";

// Every gift card partners have given: log new ones, thank the giver, and remember to use them.
export default function GiftCards() {
  const cards = useQuery<GiftCard[]>("gift_cards", (sb) => sb.from("pf_gift_cards").select("*").order("given_on", { ascending: false }).limit(1000));
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState<"unused" | "thank" | "all">("unused");
  const C = cards.data ?? [];
  const unused = C.filter((c) => !c.used_up_on);
  const toThank = C.filter((c) => c.giver && !c.thanked_at);
  const list = show === "unused" ? unused : show === "thank" ? toThank : C;
  const yr = new Date().getFullYear().toString();
  const thisYear = C.filter((c) => c.given_on.startsWith(yr)).reduce((t, c) => t + c.amount_cents, 0);

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>🎁 Gift cards</h1>
        <p className="muted">{unused.length ? `${money(unused.reduce((t, c) => t + leftOn(c), 0), true)} on ${unused.length} card${unused.length === 1 ? "" : "s"} still to use` : cards.data ? "None waiting to be used" : "Checking…"}{thisYear ? ` · ${money(thisYear, true)} given this year` : ""}</p>
      </div><div className="btn-row"><button className="btn pri" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Log a gift card"}</button></div></div>

      {adding && <div className="card" style={{ padding: 14 }}><GiftCardForm onDone={(saved) => { setAdding(false); if (saved) cards.reload(); }} /></div>}

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        <button className={`btn sm ${show === "unused" ? "pri" : ""}`} onClick={() => setShow("unused")}>Still to use ({unused.length})</button>
        <button className={`btn sm ${show === "thank" ? "pri" : ""}`} onClick={() => setShow("thank")}>To thank ({toThank.length})</button>
        <button className={`btn sm ${show === "all" ? "pri" : ""}`} onClick={() => setShow("all")}>All ({C.length})</button>
      </div>
      <div className="card row-list">
        {byKind(list).map((g) => [
          <div key={g.kind} className="li small" style={{ fontWeight: 700, background: "var(--gry-s)" }}>{g.label} ({g.cards.length})</div>,
          ...g.cards.map((c) => <GiftCardRow key={c.id} c={c} onChange={() => cards.reload()} />),
        ])}
        {cards.data && !list.length && <div className="li muted">{C.length ? "Nothing here." : "No gift cards logged yet. Tap Log a gift card when one comes in."}</div>}
      </div>
      <p className="small muted">Gift cards are kept for thank-yous and so they get used (they also show on the Budget tab). They don&apos;t count toward partner support or your fund budgets.</p>
    </>
  );
}
