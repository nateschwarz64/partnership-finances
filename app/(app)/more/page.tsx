"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { href } from "@/lib/paths";

export default function More() {
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const reset = typeof window !== "undefined" && new URLSearchParams(location.search).has("reset");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setMsg("Use at least 8 characters.");
    const { error } = await supabase().auth.updateUser({ password: pw });
    setMsg(error ? error.message : "Password saved.");
  }
  // The email importer proves who it is with this secret. Only its fingerprint is stored.
  async function makeSecret() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const s = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const { error } = await supabase().rpc("pf_set_ingest_token", { p_token: s });
    if (error) return setMsg(error.message);
    setSecret(s);
  }
  async function signOut() {
    await supabase().auth.signOut();
    location.href = href("/login/");
  }

  return (
    <div className="card" style={{ maxWidth: 480, display: "grid", gap: 12 }}>
      <h1>More</h1>
      <div className="row-list">
        <Link className="li" href="/more/accounts/"><div className="grow"><div className="t">Bank accounts</div><div className="sub">Names and last 4 digits</div></div></Link>
        <Link className="li" href="/more/home-base/"><div className="grow"><div className="t">Bring in Home Base</div><div className="sub">One time: 2026 purchases, categories, partners and gifts from the old Sheet</div></div></Link>
      </div>
      {reset && (
        <form onSubmit={save} style={{ display: "grid", gap: 8 }}>
          <label className="field"><span>New password</span><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <button className="btn pri">Save password</button>
        </form>
      )}
      {msg && <p className="small">{msg}</p>}
      <div style={{ display: "grid", gap: 8 }}>
        <h3>Email importer</h3>
        <p className="small muted">The hourly script that reads bank alert emails needs a secret. Making a new one stops the old one working.</p>
        {secret
          ? <><input className="input mono" readOnly value={secret} onFocus={(e) => e.target.select()} /><button className="btn sm" onClick={() => navigator.clipboard.writeText(secret)}>Copy</button><p className="small">Paste it into the script as INGEST_TOKEN. It won&apos;t be shown again.</p></>
          : <button className="btn" onClick={makeSecret}>Make a secret</button>}
      </div>
      <button className="btn" onClick={signOut}>Sign out</button>
    </div>
  );
}
