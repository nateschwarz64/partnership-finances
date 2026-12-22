"use client";
import { useMemo, useState } from "react";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { supabase } from "@/lib/supabase";

type P = { id: string; first_name: string; last_name: string; is_org: boolean };
export type Giver = { partner_id: string | null; giver: string };
const full = (p: P) => [p.first_name, p.last_name].filter(Boolean).join(" ");

// Pick who gave a gift from your partners, add them as a new partner, or type a name for someone who isn't one.
export function GiverPicker({ title, onDone }: { title: string; onDone: (g: Giver | null) => void }) {
  const partners = useQuery<P[]>("partners_names", (sb) => sb.from("pf_partners").select("id,first_name,last_name,is_org").is("archived_at", null).order("last_name").limit(1000));
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  // New partner from the typed name: last word is the last name ("Mary Ann Smith" -> Mary Ann / Smith).
  async function addNew() {
    const name = q.trim().replace(/\s+/g, " ");
    if (!name || saving) return;
    const i = name.lastIndexOf(" ");
    const row = i > 0 ? { first_name: name.slice(0, i), last_name: name.slice(i + 1) } : { first_name: name, last_name: "" };
    setSaving(true);
    const { data, error } = await supabase().from("pf_partners").insert(row).select("id").single();
    setSaving(false);
    if (error) return toastError(error);
    toast(`${name} added to your partners`); partners.reload(); refreshAll();
    onDone({ partner_id: data.id, giver: name });
  }
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    const all = partners.data ?? [];
    return (s ? all.filter((p) => full(p).toLowerCase().includes(s)) : all).slice(0, 30);
  }, [partners.data, q]);
  return (
    <div className="scrim center" onClick={() => onDone(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="btn ghost sm" onClick={() => onDone(null)}>Skip</button></header>
        <div className="body">
          <input className="input" style={{ fontSize: 16 }} placeholder="Search your partners" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div className="row-list" style={{ maxHeight: 320, overflowY: "auto" }}>
            {hits.map((p) => (
              <button key={p.id} className="li linklike" style={{ width: "100%" }} onClick={() => onDone({ partner_id: p.id, giver: full(p) })}>
                <div className="t">{full(p)}</div>
              </button>
            ))}
            {partners.data && !hits.length && <div className="small muted">No partner matches “{q}”.</div>}
          </div>
          {q.trim() && <div className="btn-row" style={{ flexWrap: "wrap" }}>
            <button className="btn pri" disabled={saving} onClick={addNew}>➕ Add “{q.trim()}” as a new partner</button>
            <button className="btn ghost" onClick={() => onDone({ partner_id: null, giver: q.trim() })}>Just use the name</button>
          </div>}
          {!q.trim() && <div className="small muted">Not listed? Type their name to add them as a new partner.</div>}
        </div>
      </div>
    </div>
  );
}
