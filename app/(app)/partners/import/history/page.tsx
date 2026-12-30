"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";
import { PartnerSearch } from "@/components/PartnerSearch";
import { num, parseCsv } from "@/lib/bank";
import { goodStatus, parseHistory, type HistoryCell, type HistoryGift } from "@/lib/aimsHistory";

const csvCell = (c: string): HistoryCell => { const t = c.trim(); return !t ? null : /^\(?-?\$?[\d,]*\.?\d+\)?$/.test(t) ? num(t) : t; };
const nameKey = (g: { first: string; last: string }) => `${g.first} ${g.last}`.trim().toLowerCase();

// Bring in every gift AIMS has on record, from their giving list. Gifts already here are found, not added twice.
export default function ImportAimsHistory() {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const [gifts, setGifts] = useState<HistoryGift[]>([]);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const P = partners.data ?? [];

  async function read(file: File) {
    try {
      let rows: HistoryCell[][];
      if (/\.xlsx$/i.test(file.name)) { const { readSheet } = await import("read-excel-file/browser"); rows = (await readSheet(file)) as HistoryCell[][]; }
      else rows = parseCsv(await file.text()).map((r) => r.map(csvCell));
      const list = parseHistory(rows);
      if (!list.length) return toast("No gifts found in that file.");
      setGifts(list);
      setSkip(new Set(list.map((g) => g.status).filter((s) => !goodStatus(s))));
      const byName = new Map<string, string>();
      for (const p of P) for (const n of [...(p.aliases ?? []), pname(p)]) byName.set(n.trim().toLowerCase(), p.id);
      // Josh for Joshua: same last name and one first name starts the other, when only one partner fits.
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

  const kept = useMemo(() => gifts.filter((g) => g.amount_cents > 0 && !skip.has(g.status)), [gifts, skip]);
  const statuses = useMemo(() => {
    const m = new Map<string, { n: number; total: number }>();
    for (const g of gifts) { const x = m.get(g.status) ?? { n: 0, total: 0 }; x.n++; x.total += g.amount_cents; m.set(g.status, x); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [gifts]);
  const names = useMemo(() => {
    const m = new Map<string, { key: string; label: string; count: number; total: number; first: string; last: string; latest: string }>();
    for (const g of kept) {
      const k = nameKey(g); const x = m.get(k) ?? { key: k, label: `${g.first} ${g.last}`.trim(), count: 0, total: 0, first: g.first, last: g.last, latest: "" };
      x.count++; x.total += g.amount_cents; if (g.date > x.latest) x.latest = g.date; m.set(k, x);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [kept]);
  const dates = kept.map((g) => g.date).sort();

  async function save() {
    const tally = { added: 0, skipped: 0, created: 0, matched: 0 };
    const made = new Map<string, string>();
    // Oldest first, a few hundred at a time, so a long list doesn't time out.
    const list = [...kept].sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < list.length; i += 300) {
      setBusy(`Saving ${Math.min(i + 300, list.length)} of ${list.length}…`);
      const chunk = list.slice(i, i + 300).map((g) => {
        const pick = made.get(nameKey(g)) ?? picks[nameKey(g)] ?? "new";
        return { key: g.key, date: g.date, amount_cents: g.amount_cents, first: g.first, last: g.last, memo: g.memo, recurring: g.recurring,
          partner_id: pick === "none" ? "none" : pick !== "new" ? pick : null, new_partner: pick === "new" };
      });
      const { data, error } = await supabase().rpc("pf_import_aims_history", { gifts: chunk });
      if (error) { setBusy(null); return toastError(error); }
      const r = data as { added: number; skipped: number; created: number; matched: number; new_partners: Record<string, string> };
      tally.added += r.added; tally.skipped += r.skipped; tally.created += r.created; tally.matched += r.matched;
      for (const [k, v] of Object.entries(r.new_partners ?? {})) made.set(k, v);
    }
    setBusy(null);
    toast(`${tally.added} gifts added${tally.matched ? `, ${tally.matched} were already here` : ""}${tally.skipped ? `, ${tally.skipped} brought in before` : ""}${tally.created ? `, ${tally.created} new partners` : ""}`);
    refreshAll();
    location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/`;
  }
  const current = names.find((n) => n.key === picking);

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/import/" className="muted small">‹ AIMS statements</Link>
        <h1>Bring in all AIMS giving</h1>
        <p className="muted">Pick the giving list from AIMS (Received On, Status, Amount, Fund, Donor). Gifts already in the app are found, not added twice. The file stays between your phone and your database.</p>
      </div></div>
      <label className="card" style={{ padding: 16, display: "grid", gap: 6, cursor: "pointer" }}>
        <b>{gifts.length ? "Choose a different file" : "Choose the file (.csv or .xlsx)"}</b>
        <input type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
      </label>

      {gifts.length > 0 && (
        <>
          <div className="card row-list">
            <div className="li"><b>{kept.length} gifts · {money(kept.reduce((s, g) => s + g.amount_cents, 0))}</b>
              {dates.length > 0 && <div className="sub">{shortDate(dates[0])}, {dates[0].slice(0, 4)} to {shortDate(dates[dates.length - 1])}, {dates[dates.length - 1].slice(0, 4)}</div>}</div>
            {statuses.length > 1 && <div className="li"><div className="sub">Bring in gifts marked:</div>
              <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                {statuses.map(([s, x]) => (
                  <label key={s} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input type="checkbox" checked={!skip.has(s)} onChange={(e) => { const n = new Set(skip); if (e.target.checked) n.delete(s); else n.add(s); setSkip(n); }} />
                    <span>{s || "(no status)"}</span><span className="muted small">{x.n} · {money(x.total)}</span>
                  </label>
                ))}
              </div></div>}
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
                    <div className="t">{n.label}</div><span className="muted small">{n.count} gift{n.count > 1 ? "s" : ""} · {money(n.total)} · last {shortDate(n.latest)}, {n.latest.slice(0, 4)}</span>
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
          <div className="btn-row"><button className="btn pri" disabled={!!busy || !kept.length} onClick={save}>{busy ?? `Save ${kept.length} gifts`}</button>
            <button className="btn ghost" onClick={() => { setGifts([]); setPicks({}); }}>Start over</button></div>
        </>
      )}
    </>
  );
}
