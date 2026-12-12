"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { href } from "@/lib/paths";

type Mode = "signin" | "create" | "forgot";

export default function Login() {
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // Links sent from the Supabase dashboard (invite, password reset) arrive with
  // the session in the URL hash. Pick it up, then send invites and resets to
  // Settings so the person can choose a password.
  useEffect(() => {
    const h = new URLSearchParams(location.hash.slice(1));
    const access_token = h.get("access_token"), refresh_token = h.get("refresh_token");
    if (h.get("error_description")) setMsg({ text: `${h.get("error_description")}. Use "Forgot password" to get a fresh link.` });
    if (!access_token || !refresh_token) {
      supabase().auth.getSession().then(({ data }: { data: { session: unknown } }) => { if (data.session) location.replace(href("/")); });
      return;
    }
    supabase().auth.setSession({ access_token, refresh_token }).then(({ error }: { error: { message: string } | null }) => {
      if (error) return setMsg({ text: error.message });
      const type = h.get("type");
      location.replace(href(type === "recovery" || type === "invite" || type === "signup" ? "/more/?reset=1" : "/"));
    });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const sb = supabase();
    const addr = email.trim().toLowerCase();
    if (!addr.includes("@")) return setMsg({ text: "Enter your email address." });
    setBusy(true);
    try {
      if (mode !== "signin") {
        const { data: allowed } = await sb.rpc("is_household_email", { p_email: addr });
        if (!allowed) return setMsg({ text: "That email isn't on the household list. Nate can add it in Home HQ settings." });
      }
      if (mode === "signin") {
        const { error } = await sb.auth.signInWithPassword({ email: addr, password });
        if (error) return setMsg({ text: error.message === "Invalid login credentials" ? "Email or password doesn't match. First time? Create your password below." : error.message });
        window.location.href = href("/");
      } else if (mode === "create") {
        if (password.length < 8) return setMsg({ text: "Use at least 8 characters." });
        const { data, error } = await sb.auth.signUp({ email: addr, password, options: { emailRedirectTo: `${location.origin}${href("/login/")}` } });
        if (error) return setMsg({ text: error.message });
        if (data.session) window.location.href = href("/");
        else setMsg({ ok: true, text: "Check your email for a confirmation link, then come back and sign in." });
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(addr, { redirectTo: `${location.origin}${href("/login/")}` });
        if (error) return setMsg({ text: error.message });
        setMsg({ ok: true, text: "If that email is on the list, a reset link is on its way." });
      }
    } finally { setBusy(false); }
  }

  return (
    <div className="login-wrap">
      <div className="login">
        <div className="brand" style={{ justifyContent: "center", fontSize: 22 }}>
          <span className="logo" style={{ width: 34, height: 34 }}>
            <svg className="ico" viewBox="0 0 24 24"><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /></svg>
          </span>Partnership &amp; Finances
        </div>
        <form className="card" onSubmit={submit}>
          <h1 style={{ fontSize: 20 }}>{mode === "signin" ? "Sign in" : mode === "create" ? "Create your password" : "Reset password"}</h1>
          {mode === "create" && <p className="muted small">For Nate and Janessa only. Use the email address on the household list.</p>}
          <label className="field"><span>Email</span><input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
          {mode !== "forgot" && (
            <label className="field"><span>Password</span><input className="input" type="password" autoComplete={mode === "create" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          )}
          {msg && <p className="small" style={{ color: msg.ok ? "var(--grn)" : "var(--red)" }}>{msg.text}</p>}
          <button className="btn pri" disabled={busy}>{mode === "signin" ? "Sign in" : mode === "create" ? "Create password" : "Send reset link"}</button>
          <div className="btn-row" style={{ justifyContent: "space-between" }}>
            {mode !== "signin" ? <button type="button" className="btn ghost sm" onClick={() => setMode("signin")}>Back to sign in</button>
              : <button type="button" className="btn ghost sm" onClick={() => setMode("create")}>First time? Create password</button>}
            {mode === "signin" && <button type="button" className="btn ghost sm" onClick={() => setMode("forgot")}>Forgot password</button>}
          </div>
        </form>
      </div>
    </div>
  );
}
