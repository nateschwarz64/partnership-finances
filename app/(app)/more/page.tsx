"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { href } from "@/lib/paths";

export default function More() {
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const reset = typeof window !== "undefined" && new URLSearchParams(location.search).has("reset");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setMsg("Use at least 8 characters.");
    const { error } = await supabase().auth.updateUser({ password: pw });
    setMsg(error ? error.message : "Password saved.");
  }
  async function signOut() {
    await supabase().auth.signOut();
    location.href = href("/login/");
  }

  return (
    <div className="card" style={{ maxWidth: 480, display: "grid", gap: 12 }}>
      <h1>More</h1>
      {reset && (
        <form onSubmit={save} style={{ display: "grid", gap: 8 }}>
          <label className="field"><span>New password</span><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <button className="btn pri">Save password</button>
        </form>
      )}
      {msg && <p className="small">{msg}</p>}
      <button className="btn" onClick={signOut}>Sign out</button>
    </div>
  );
}
