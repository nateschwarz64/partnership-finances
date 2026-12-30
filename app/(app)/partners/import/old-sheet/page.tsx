"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";
import { PartnerSearch } from "@/components/PartnerSearch";
import { num, parseCsv } from "@/lib/bank";
import { parseOldSheet, type SheetCell, type SheetGift } from "@/lib/oldSheet";

const csvCell = (c: string): SheetCell => { const t = c.trim(); return !t ? null : /^\(?-?\$?[\d,]*\.?\d+\)?$/.test(t) ? num(t) : t; };
const nameKey = (g: { first: string; last: string }) => `${g.first} ${g.last}`.trim().toLowerCase();

// One-time: the 2017–2018 giving sheet. No dates on it, so every gift is dated Jan 1, 2017.
export default function ImportOldSheet() {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const [gifts, setGifts] = useState<SheetGift[]>([]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const P = partners.data ?? [];

  async function read(file: File) {
    try {
      let rows: SheetCell[][];
      if (/\.xlsx$/i.test(file.name)) { const { readSheet } = await import("read-excel-file/browser"); rows = (await readSheet(file)) as SheetCell[][]; }
      else rows = parseCsv(await file.text()).map((r) => r.map(csvCell));
      const list = parseOldSheet(rows);
      if (!list.length) return toast("No gifts found in that file.");
      setGifts(list);
      const byName = new Map<string, string>();
      for (const p of P) for (const n of [...(p.aliases ?? []), pname(p)]) byName.set(n.trim().toLowerCase(), p.id);
      const guess = (first: string, last: string) => {
        const f = first.toLowerCase(), l = last.toLowerCase();
        if (!f || !l) return null;
        const hits = P.filter((p) => p.last_name.toLowerCase() === l && p.first_name && (p.first_name.toLowerCase().startsWith(f) || f.startsWith(p.first_name.toLowerCase())));
        return hits.length === 1 ? hits[0].id : null;
      };
      const next: Record<string, string> = {};
      for (const g of list) if (!(nameKey(g) in next)) next[nameKey(g)] = byName.get(nameKey(g)) ?? byName.get(g.name.toLowerCase()) ?? guess(g.first, g.last) ?? "new";
      setPicks(next);
    } catch (e) { toast((e as Error).message || `Couldn't read ${file.name}`); }
  }

  const names = useMemo(() => {
    const m = new Map<string, { key: string; label: string; count: number; total: number; first: string; last: string; how: string }>();
    for (const g of gifts) {
      const k = nameKey(g); const x = m.get(k) ?? { key: k, label: `${g.first} ${g.last}`.trim(), count: 0, total: 0, first: g.first, last: g.last, how: g.how };
      x.count++; x.total += g.amount_cents; m.set(k, x);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [gifts]);

  async function save() {
    setBusy("Saving…");
    const list = gifts.map((g) => {
      const pick = picks[nameKey(g)] ?? "new";
      return { key: g.key, amount_cents: g.amount_cents, first: g.first, last: g.last, memo: g.memo, monthly: g.monthly, source: g.source,
        partner_id: pick === "none" ? "none" : pick !== "new" ? pick : null, new_partner: pick === "new" };
    });
    const { data, error } = await supabase().rpc("pf_import_old_sheet", { gifts: list });
    setBusy(null);
    if (error) return toastError(error);
    const r = data as { added: number; skipped: number; created: number };
    toast(`${r.added} gifts added${r.skipped ? `, ${r.skipped} brought in before` : ""}${r.created ? `, ${r.created} new partners` : ""}`);
    refreshAll();
    location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/`;
  }
  const current = names.find((n) => n.key === picking);

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>Bring in the 2017–2018 ACTS sheet</h1>
        <p className="muted">There are no dates on it, so a one-time gift is saved on Jan 1, 2017, and a monthly one as 15 gifts, Jan 2017 to Mar 2018, with a note that says so. They're marked as given through ACTS. The file stays between your device and your database.</p>
      </div></div>
      <label className="card" style={{ padding: 16, display: "grid", gap: 6, cursor: "pointer" }}>
        <b>{gifts.length ? "Choose a different file" : "Choose the file (.csv or .xlsx)"}</b>
        <input type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
      </label>

      {gifts.length > 0 && (
        <>
          <div className="card row-list">
            <div className="li"><b>{gifts.length} rows · {money(gifts.reduce((s, g) => s + g.amount_cents * (g.monthly ? 15 : 1), 0))} in all</b>
              <div className="sub">{gifts.filter((g) => g.monthly).length} monthly (15 months each), {gifts.filter((g) => !g.monthly).length} one-time or other</div></div>
          </div>
          <div className="card row-list">
            <div className="li"><b>{names.length} people</b><div className="sub">Check who each one is. Gifts go to that partner.</div>
              <div className="small" style={{ display: "flex", gap: 12, marginTop: 4, flexWrap: "wrap" }}>
                <span style={{ color: "var(--grn)" }}>✓ {names.filter((n) => { const v = picks[n.key]; return v && v !== "new" && v !== "none"; }).length} matched</span>
                <span style={{ color: "var(--amb)" }}>➕ {names.filter((n) => !picks[n.key] || picks[n.key] === "new").length} new</span>
                <span className="muted">– {names.filter((n) => picks[n.key] === "none").length} not linked</span>
              </div></div>
            {names.map((n) => {
              const v = picks[n.key];
              const matched = v && v !== "new" && v !== "none" ? P.find((p) => p.id === v) : undefined;
              return (
                <div key={n.key} className="li" style={{ display: "grid", gap: 6, borderLeft: `4px solid ${matched ? "var(--grn)" : v === "none" ? "var(--muted)" : "var(--amb)"}`, background: matched ? "var(--grn-s)" : v === "none" ? "var(--gry-s)" : "var(--amb-s)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <div className="t">{n.label}</div><span className="muted small">{money(n.total)}{n.how ? ` · ${n.how}` : ""}{n.count > 1 ? ` · ${n.count} rows` : ""}</span>
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span className="small" style={{ color: matched ? "var(--grn)" : v === "none" ? "var(--muted)" : "var(--amb)", fontWeight: 600 }}>{matched ? <>✓ Goes to {pname(matched)}</> : v === "none" ? "– Not linked to anyone" : "➕ No match: will be a new partner"}</span>
                    <button className="btn sm" onClick={() => setPicking(n.key)}>{matched ? "Match to someone else" : "Match to a contact"}</button>
                  </div>
                </div>
              );
            })}
          </div>
          {current && (
            <PartnerSearch partners={P} start={current.last || current.first} title={`Who is ${current.label}?`}
              onPick={(v) => { if (v) setPicks({ ...picks, [current.key]: v }); setPicking(null); }} />
          )}
          <div className="btn-row"><button className="btn pri" disabled={!!busy} onClick={save}>{busy ?? "Save"}</button>
            <button className="btn ghost" onClick={() => { setGifts([]); setPicks({}); }}>Start over</button></div>
        </>
      )}
    </>
  );
}
