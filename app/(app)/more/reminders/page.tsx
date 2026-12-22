"use client";
import { useState } from "react";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { supabase } from "@/lib/supabase";
import { cleanUrl, siteName } from "@/lib/format";
import { MEDICAID, isShowing, repeatText, whenText, type Reminder } from "@/lib/reminders";
import { Icon } from "@/components/Icon";

const longDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const REPEATS: [string, number | null][] = [["One time", null], ["Every year", 12], ["Every 6 months", 6], ["Every 3 months", 3], ["Every month", 1]];

// Dated things to remember that don't come through the bank. They show on Home a while before they're due.
export default function Reminders() {
  const list = useQuery<Reminder[]>("reminders", (sb) => sb.from("pf_reminders").select("*").is("done_on", null).order("due_on"));
  const [edit, setEdit] = useState<Partial<Reminder> | null>(null);
  const rows = list.data ?? [];
  const hasMedicaid = rows.some((r) => /medicaid|health first/i.test(r.title));

  async function save(r: Partial<Reminder>) {
    if (!r.title?.trim()) return toast("Give it a name");
    if (!r.due_on) return toast("Pick the date it's due");
    const row = { title: r.title.trim(), note: r.note?.trim() || null, url: r.url?.trim() || null, due_on: r.due_on,
      heads_up_days: r.heads_up_days ?? 30, repeat_months: r.repeat_months ?? null };
    const sb = supabase();
    const { error } = r.id ? await sb.from("pf_reminders").update(row).eq("id", r.id) : await sb.from("pf_reminders").insert(row);
    if (error) return toastError(error);
    setEdit(null); toast("Saved"); refreshAll();
  }
  async function done(r: Reminder) {
    const { data, error } = await supabase().rpc("pf_reminder_done", { p_id: r.id });
    if (error) return toastError(error);
    const next = data as Reminder;
    toast(next.done_on ? "Done" : `Done · next one ${longDate(next.due_on)}`);
    setEdit(null); refreshAll();
  }
  async function remove(r: Partial<Reminder>) {
    if (!r.id || !window.confirm(`Remove "${r.title}"?`)) return;
    const { error } = await supabase().from("pf_reminders").delete().eq("id", r.id);
    if (error) return toastError(error);
    setEdit(null); toast("Removed"); refreshAll();
  }

  return (
    <div style={{ maxWidth: 640, display: "grid", gap: 16 }}>
      <div className="page-head">
        <div><h1>Reminders</h1><p className="muted">Renewals and other dates to keep. Each one shows on Home ahead of time.</p></div>
        <button className="btn pri sm" onClick={() => setEdit({ heads_up_days: 30, repeat_months: 12 })}>+ Reminder</button>
      </div>
      {list.data && !hasMedicaid && (
        <section className="card card-pad" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <span className="itile b-lav"><Icon name="shield" /></span>
          <div style={{ display: "grid", gap: 6, flex: 1 }}>
            <h3>Medicaid renewal</h3>
            <p className="small muted">Health First Colorado renews once a year. Add your renewal date (it&apos;s on your last renewal letter and in PEAK) and it shows on Home two months before.</p>
            <div><button className="btn sm" onClick={() => setEdit({ ...MEDICAID })}>Add Medicaid renewal</button></div>
          </div>
        </section>
      )}
      <div className="card row-list" style={{ padding: "4px 16px" }}>
        {rows.map((r) => {
          const on = isShowing(r);
          return (
            <div key={r.id} className="li" style={{ padding: "12px 0", alignItems: "flex-start" }}>
              <button className="linklike grow" onClick={() => setEdit(r)}>
                <div className="t">{r.title}</div>
                <div className="sub" style={{ whiteSpace: "normal" }}>{longDate(r.due_on)} · {repeatText(r.repeat_months)}</div>
                {on && <span className={`pill ${/past/.test(whenText(r.due_on)) ? "p-red" : "p-amb"}`} style={{ marginTop: 4 }}>{whenText(r.due_on)}</span>}
              </button>
              {on && <button className="btn sm" onClick={() => done(r)}><Icon name="check" size="sm" />Done</button>}
            </div>
          );
        })}
        {list.data && !rows.length && <div className="empty"><b>No reminders yet</b>Add one for anything that renews on a date.</div>}
      </div>

      {edit && (
        <div className="scrim center" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>{edit.id ? "Reminder" : "New reminder"}</h2><button className="btn ghost sm" onClick={() => setEdit(null)}>Close</button></header>
            <div className="body">
              <label className="small">What<input className="input" value={edit.title ?? ""} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="e.g. Car insurance renews" /></label>
              <div style={{ display: "flex", gap: 8 }}>
                <label className="small" style={{ flex: 1 }}>Due<input className="input" type="date" value={edit.due_on ?? ""} onChange={(e) => setEdit({ ...edit, due_on: e.target.value })} /></label>
                <label className="small" style={{ flex: 1 }}>Repeats<select className="input" value={String(edit.repeat_months ?? "")} onChange={(e) => setEdit({ ...edit, repeat_months: e.target.value ? +e.target.value : null })}>
                  {REPEATS.map(([t, m]) => <option key={t} value={m ?? ""}>{t}</option>)}</select></label>
              </div>
              <label className="small">Show on Home this many days before<input className="input num" type="number" min={0} max={365} value={edit.heads_up_days ?? 30} onChange={(e) => setEdit({ ...edit, heads_up_days: Math.max(0, Math.min(365, +e.target.value || 0)) })} /></label>
              <label className="small">Notes <span className="muted">(optional)</span><textarea className="input" rows={3} value={edit.note ?? ""} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></label>
              <label className="small">Website <span className="muted">(optional)</span><input className="input" inputMode="url" autoCapitalize="off" autoCorrect="off" value={edit.url ?? ""} onChange={(e) => setEdit({ ...edit, url: e.target.value })} /></label>
              {cleanUrl(edit.url) && <a className="small" href={cleanUrl(edit.url)!} target="_blank" rel="noopener noreferrer" style={{ justifySelf: "start" }}>Open {siteName(edit.url)} ↗</a>}
              {edit.last_done_on && <div className="small muted">Last done {longDate(edit.last_done_on)}</div>}
            </div>
            <footer>
              {edit.id && <button className="btn" style={{ marginRight: "auto" }} onClick={() => remove(edit)}>Remove</button>}
              {edit.id && <button className="btn" onClick={() => done(edit as Reminder)}>Mark done</button>}
              <button className="btn" onClick={() => setEdit(null)}>Cancel</button>
              <button className="btn pri" onClick={() => save(edit)}>Save</button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
