"use client";
import { useMemo, useState } from "react";
import { pname, type Partner } from "@/lib/partners";

// Find a partner by typing; A to Z by first name. Also "add as new" or "don't link".
export function PartnerSearch({ partners, start = "", title, onPick, extras = [["new", "➕ Add as a new partner"], ["none", "Don't link"]] }: { partners: Partner[]; start?: string; title: string; onPick: (v: string | null) => void; extras?: [string, string][] }) {
  const [q, setQ] = useState(start);
  const sorted = useMemo(() => [...partners].sort((a, b) => pname(a).localeCompare(pname(b))), [partners]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = sorted.filter((p) => { const n = `${pname(p)} ${(p.aliases ?? []).join(" ")} ${p.email ?? ""}`.toLowerCase(); return words.every((w) => n.includes(w)); });
  return (
    <div className="scrim center" onClick={() => onPick(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="btn ghost sm" onClick={() => onPick(null)}>Close</button></header>
        <div className="body">
          <input className="input" style={{ fontSize: 16 }} type="search" placeholder="Type a name" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div className="row-list" style={{ maxHeight: 340, overflowY: "auto" }}>
            {hits.map((p) => <button key={p.id} className="li linklike" style={{ width: "100%", textAlign: "left" }} onClick={() => onPick(p.id)}><div className="t">{pname(p)}</div>{(p.aliases?.length || p.email) && <div className="sub">{[(p.aliases ?? []).length ? `also ${p.aliases.join(", ")}` : "", p.email ?? ""].filter(Boolean).join(" · ")}</div>}</button>)}
            {!hits.length && <div className="small muted">No partner matches “{q}”.</div>}
          </div>
          {extras.length > 0 && <div className="btn-row">{extras.map(([v, l], i) => <button key={v} className={`btn ${i ? "ghost" : ""}`} onClick={() => onPick(v)}>{l}</button>)}</div>}
        </div>
      </div>
    </div>
  );
}
