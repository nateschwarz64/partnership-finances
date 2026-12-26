"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { friendly } from "@/lib/errors";
import { href } from "@/lib/paths";
import { ThemePicker } from "@/components/ThemePicker";
import { Icon } from "@/components/Icon";

export default function More() {
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const reset = typeof window !== "undefined" && new URLSearchParams(location.search).has("reset");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setMsg("Use at least 8 characters.");
    const { error } = await supabase().auth.updateUser({ password: pw });
    setMsg(error ? friendly(error) : "Password saved.");
  }
  // The email importer proves who it is with this secret. Only its fingerprint is stored.
  async function makeSecret() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const s = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const { error } = await supabase().rpc("pf_set_ingest_token", { p_token: s });
    if (error) return setMsg(friendly(error));
    setSecret(s);
  }
  async function signOut() {
    await supabase().auth.signOut();
    location.href = href("/login/");
  }

  // Everything that used to fill the bottom of Budget and Partners, so those pages stay about the month and the people.
  const groups = [
    { id: "budget-tools", t: "Budget tools", links: [
      { href: "/budget/bills/", t: "📅 Bills", s: "What's due, what's paid, and what's on autopay" },
      { href: "/budget/import/", t: "🏦 Add a bank download", s: "Bring in purchases the alerts missed" },
      { href: "/budget/amazon/", t: "🛒 Amazon orders", s: "Match orders to card charges" },
      { href: "/budget/check/", t: "🔍 Double-check sorting", s: "Look over what's been sorted" },
      { href: "/budget/compare/", t: "📊 Budget, spent & ideal", s: "Every fund side by side" },
      { href: "/budget/ideal/", t: "🌱 Ideal budget", s: "Where we're stepping toward" },
      { href: "/budget/plan/", t: "➕ Where extra money goes", s: "Which funds get leftovers first" },
      { href: "/budget/subscriptions/", t: "🔄 Subscriptions", s: "Everything that renews" },
      { href: "/budget/utilities/", t: "💡 Utilities", s: "Bills that change month to month" },
      { href: "/budget/wars/", t: "⚔️ Wars", s: "Which store is winning" },
    ] },
    { id: "partner-tools", t: "Partner tools", links: [
      { href: "/partners/import/", t: "📄 Bring in AIMS statements", s: "Gifts and paychecks from the monthly statement" },
      { href: "/partners/statements/", t: "🗂️ This year's statements", s: "Which months are in and which are missing" },
      { href: "/partners/missing/", t: "💛 Missed monthly gifts", s: "Monthly partners whose gift didn't come" },
      { href: "/partners/year-end/", t: "✉️ Year-end thank-yous", s: "Everyone who gave this year" },
      { href: "/partners/gift-cards/", t: "🎁 Gift cards", s: "Who gave them and what's left on each" },
    ] },
  ];
  const links = [
    { href: "/more/finances/", t: "Our finances", s: "The report to talk through with someone or save as a PDF", icon: "file", tile: "b-euc" },
    { href: "/review/", t: "Year in review", s: "Each fund month by month, and support against the goal", icon: "chart", tile: "b-lav" },
    { href: "/more/reminders/", t: "Reminders", s: "Medicaid renewal and other dates to keep", icon: "clock", tile: "b-blush" },
    { href: "/more/accounts/", t: "Bank accounts", s: "Names, last digits and balances", icon: "bank", tile: "b-euc" },
    { href: "/more/receipts/", t: "Receipts", s: "Photos you've saved and the purchases they belong to", icon: "camera", tile: "b-butter" },
    { href: "/more/removed/", t: "Removed items", s: "Put back anything you took out", icon: "undo", tile: "b-butter" },
    { href: "/more/copy/", t: "Save a copy", s: "Everything in the app in one file, to keep somewhere safe", icon: "shield", tile: "b-lav" },
  ];
  return (
    <div style={{ maxWidth: 560, display: "grid", gap: 16 }}>
      <h1>More</h1>
      {groups.map((g) => (
        <nav key={g.id} id={g.id} className="card" style={{ padding: "4px 16px", scrollMarginTop: 72 }}>
          <div className="row-list">
            <div style={{ padding: "12px 0 4px" }}><h2>{g.t}</h2></div>
            {g.links.map((l) => (
              <Link key={l.href} className="li" href={l.href} style={{ padding: "12px 0" }}>
                <div className="grow"><div className="t">{l.t}</div><div className="sub" style={{ whiteSpace: "normal" }}>{l.s}</div></div>
                <span className="muted"><Icon name="chev" /></span>
              </Link>
            ))}
          </div>
        </nav>
      ))}
      <section className="card card-pad" style={{ display: "grid", gap: 10 }}><h2>Look</h2><ThemePicker /></section>
      <nav className="card" style={{ padding: "4px 16px" }}>
        <div className="row-list">
          {links.map((l) => (
            <Link key={l.href} className="li" href={l.href} style={{ padding: "12px 0" }}>
              <span className={`itile ${l.tile}`}><Icon name={l.icon} /></span>
              <div className="grow"><div className="t">{l.t}</div><div className="sub" style={{ whiteSpace: "normal" }}>{l.s}</div></div>
              <span className="muted"><Icon name="chev" /></span>
            </Link>
          ))}
        </div>
      </nav>
      {reset && (
        <form onSubmit={save} className="card card-pad" style={{ display: "grid", gap: 8 }}>
          <label className="field"><span>New password</span><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <button className="btn pri">Save password</button>
        </form>
      )}
      {msg && <p className="small">{msg}</p>}
      <section className="card card-pad" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <span className="itile b-blush"><Icon name="mail" /></span>
        <div style={{ display: "grid", gap: 6, flex: 1, minWidth: 0 }}>
          <h3>Email importer</h3>
          <p className="small muted">The hourly script that reads bank alert emails needs a secret. Making a new one stops the old one working.</p>
          {secret
            ? <><input className="input mono" readOnly value={secret} onFocus={(e) => e.target.select()} /><div><button className="btn sm" onClick={() => navigator.clipboard.writeText(secret)}>Copy</button></div><p className="small">Paste it into the script as INGEST_TOKEN. It won&apos;t be shown again.</p></>
            : <div><button className="btn sm" onClick={makeSecret}>Make a secret</button></div>}
        </div>
      </section>
      <button className="btn" style={{ minHeight: 46 }} onClick={signOut}><Icon name="logout" />Sign out</button>
    </div>
  );
}
