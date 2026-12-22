"use client";
import { useEffect, useState } from "react";
import { copyStopped, type CopyStatus } from "@/lib/backup";
import { toast, toastError, useQuery } from "@/lib/data";
import { href } from "@/lib/paths";
import { supabase } from "@/lib/supabase";

const when = (t: string) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Turning the midnight copy on (make a key, paste a script into your own Google account) and seeing how it's going.
export function MidnightCopy() {
  const status = useQuery<CopyStatus>("copy_status", (sb) => sb.from("pf_copy_status").select("on_since,checked_at,saved_at").single());
  const [key, setKey] = useState<string | null>(null);
  const [files, setFiles] = useState<{ code: string; settings: string } | null>(null);
  // Fetched ahead, because phones and Safari only allow copying straight from a tap.
  useEffect(() => {
    const get = (f: string) => fetch(href(`/midnight-copy/${f}`)).then((r) => { if (!r.ok) throw new Error("Couldn't load the script. Reload the page and try again."); return r.text(); });
    if (key) Promise.all([get("Code.gs.txt"), get("appsscript.json")]).then(([code, settings]) => setFiles({ code: code.replace("PASTE_KEY_HERE", key), settings }), toastError);
  }, [key]);

  async function turnOn() {
    if (status.data?.on_since && !window.confirm("Make a new key? The script you have now stops until you paste in the new one.")) return;
    const k = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
    const { error } = await supabase().rpc("pf_set_copy_key", { p_key: k });
    if (error) return toastError(error);
    setKey(k); status.reload();
  }
  async function turnOff() {
    if (!window.confirm("Turn off the midnight copy? The copies already in your Drive stay there.")) return;
    const { error } = await supabase().rpc("pf_set_copy_key", { p_key: null });
    if (error) return toastError(error);
    setKey(null); setFiles(null); status.reload(); toast("Turned off");
  }
  const copy = (text: string, said: string) => navigator.clipboard.writeText(text).then(() => toast(said), () => toast("Couldn't copy. Try again."));
  const s = status.data;

  return (
    <section className="card card-pad" style={{ display: "grid", gap: 10 }}>
      <h2>Midnight copy</h2>
      <p className="small muted">Saves a copy to your own Google Drive a little after midnight, only when something changed.</p>
      {s && !s.on_since && <>
        <p className="small">It runs as a small script in your Google account, with a key that can read everything in the app but change nothing. The key lives only in that script, and you can turn it off here anytime. Set it up on a computer.</p>
        <div><button className="btn" onClick={turnOn}>Set it up</button></div>
      </>}
      {s?.on_since && !key && <>
        {copyStopped(s) ? <p className="small" style={{ fontWeight: 700, color: "var(--amb)" }}>It hasn&apos;t run {s.checked_at ? `since ${when(s.checked_at)}` : "yet"}. Set it up again with a new key.</p>
          : <p className="small" style={{ fontWeight: 700 }}>{s.checked_at ? `Working. Last looked ${when(s.checked_at)}.` : "Waiting for its first run."}</p>}
        {s.saved_at && <p className="small muted">Last new copy: {when(s.saved_at)}</p>}
        <div className="btn-row"><button className="btn sm" onClick={turnOn}>Make a new key</button><button className="btn ghost sm" onClick={turnOff}>Turn off</button></div>
      </>}
      {key && (
        <ol className="small" style={{ display: "grid", gap: 12, paddingLeft: 20, margin: 0 }}>
          <li>On a computer, open <a href="https://script.google.com/create" target="_blank" rel="noreferrer">a new Google script</a>, signed in to your own account.</li>
          <li>Clear what&apos;s in the box and paste this in. <button className="btn sm" disabled={!files} onClick={() => copy(files!.code, "Script copied")}>Copy the script</button></li>
          <li>Click the gear (Project Settings) and tick &quot;Show appsscript.json&quot;. Back in the editor, open appsscript.json, clear it, and paste this. <button className="btn sm" disabled={!files} onClick={() => copy(files!.settings, "Settings copied")}>Copy the settings</button></li>
          <li>Save. Open Code.gs, pick <b>setup</b> at the top, and click Run. Google asks you to allow it and may say it hasn&apos;t checked this app. That&apos;s because it&apos;s your own script: choose Advanced, then Go to it.</li>
          <li>Look for &quot;Partnership &amp; Finances copies&quot; in your Drive. <button className="btn sm" onClick={() => { setKey(null); setFiles(null); status.reload(); }}>I&apos;m done</button></li>
        </ol>
      )}
      {key && <p className="small muted">The script has the key in it, so don&apos;t share it. It isn&apos;t shown again after you leave this page.</p>}
    </section>
  );
}
