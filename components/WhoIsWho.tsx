"use client";
import { useState } from "react";
import { money } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";
import { PartnerSearch } from "@/components/PartnerSearch";

// On every gift list we bring in (AIMS statements, Springs Church PDFs): who is each name? A pick is a partner's id,
// "new" for a new partner, "none" for a gift that isn't tied to anyone, or "skip" to leave the gift out.
type Named = { first: string; last: string; amount_cents: number };
export type Person = { key: string; label: string; count: number; total: number; last: string; first: string };
export const nameKey = (d: { first: string; last: string }) => `${d.first} ${d.last}`.trim().toLowerCase();
export const isPartner = (pick: string | undefined) => !!pick && !["new", "none", "skip"].includes(pick);

// Everyone across all the files, once each.
export function peopleIn(gifts: Named[]): Person[] {
  const m = new Map<string, Person>();
  for (const d of gifts) {
    const k = nameKey(d), x = m.get(k) ?? { key: k, label: `${d.first} ${d.last}`.trim(), count: 0, total: 0, last: d.last, first: d.first };
    x.count++; x.total += d.amount_cents; m.set(k, x);
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
}

const LOOK = {
  ok: { c: "var(--grn)", bg: "var(--grn-s)" }, new: { c: "var(--amb)", bg: "var(--amb-s)" }, off: { c: "var(--muted)", bg: "var(--gry-s)" },
};

export function WhoIsWho({ names, picks, setPicks, partners, sub, extras, notes }: {
  names: Person[]; picks: Record<string, string>; setPicks: (p: Record<string, string>) => void; partners: Partner[]; sub: string; extras?: [string, string][]; notes?: Map<string, string>;
}) {
  const [picking, setPicking] = useState<string | null>(null);
  const current = names.find((n) => n.key === picking);
  const count = (f: (v: string) => boolean) => names.filter((n) => f(picks[n.key] ?? "new")).length;
  const off = count((v) => v === "none"), out = count((v) => v === "skip");
  return (
    <>
      <div className="card row-list">
        <div className="li" style={{ display: "block" }}><b>{names.length} {names.length === 1 ? "person" : "people"}</b><div className="sub" style={{ whiteSpace: "normal" }}>{sub}</div>
          <div className="small" style={{ display: "flex", gap: 12, marginTop: 4, flexWrap: "wrap" }}>
            <span style={{ color: "var(--grn)" }}>✓ {count(isPartner)} matched</span>
            <span style={{ color: "var(--amb)" }}>➕ {count((v) => v === "new")} new</span>
            {off > 0 && <span className="muted">– {off} not linked</span>}
            {out > 0 && <span className="muted">– {out} left out</span>}
          </div></div>
        {names.map((n) => {
          const v = picks[n.key] ?? "new", matched = isPartner(v) ? partners.find((p) => p.id === v) : undefined;
          const look = matched ? LOOK.ok : v === "none" || v === "skip" ? LOOK.off : LOOK.new;
          return (
            <div key={n.key} className="li" style={{ display: "grid", gap: 6, borderLeft: `4px solid ${look.c}`, background: look.bg }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div className="t">{n.label}</div><span className="muted small" style={{ whiteSpace: "nowrap" }}>{n.count} gift{n.count > 1 ? "s" : ""} · {money(n.total)}</span>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span className="small" style={{ color: look.c, fontWeight: 600 }}>{matched ? <>✓ Goes to {pname(matched)}</> : v === "none" ? "– Not linked to anyone" : v === "skip" ? "– Left out" : "➕ No match: will be a new partner"}</span>
                <button className="btn sm" onClick={() => setPicking(n.key)}>{matched ? "Match to someone else" : "Match to a contact"}</button>
              </div>
              {notes?.has(n.key) && <div className="small" style={{ color: "var(--amb)" }}>{notes.get(n.key)}</div>}
            </div>
          );
        })}
      </div>
      {current && (
        <PartnerSearch partners={partners} start={current.last || current.first} title={`Who is ${current.label}?`} extras={extras}
          onPick={(v) => { if (v) setPicks({ ...picks, [current.key]: v }); setPicking(null); }} />
      )}
    </>
  );
}
