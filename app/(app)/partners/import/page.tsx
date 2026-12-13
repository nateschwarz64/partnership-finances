"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";
import { isoDate, num, parseCsv } from "@/lib/bank";

type Cell = string | number | boolean | Date | null;
type Donor = { key: string; date: string; amount_cents: number; first: string; last: string; email: string; phone: string; address: string; memo: string; pick: string };
type Statement = { pay_date: string; gross_cents: number; fee_cents: number; to_reserves_cents: number; from_reserves_cents: number; from_aims_cents: number; net_pay_cents: number; reserve_start_cents: number | null; reserve_balance_cents: number | null };

const iso = (v: Cell) => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "string" ? isoDate(v.trim().split(/[ T]/)[0]) ?? "" : "");
// CSV cells come in as text: numbers become numbers so the totals read the same as from Excel.
const csvCell = (c: string): Cell => { const t = c.trim(); return !t ? null : /^\(?-?\$?[\d,]*\.?\d+\)?$/.test(t) ? num(t) : t; };
const str = (v: Cell) => (v == null ? "" : String(v).trim());
const cents = (v: Cell) => Math.round(Math.abs(Number(v) || 0) * 100);

// Read an AIMS payroll statement: a donor list, then the totals (gross, A&D fee, reserves, From AIMS, net pay).
function parse(rows: Cell[][], fileName: string, partners: Partner[]): { st: Statement; donors: Donor[] } {
  const h = rows.findIndex((r) => r.some((c) => str(c) === "Listing") && r.some((c) => str(c) === "Amount"));
  if (h < 0) throw new Error("This doesn't look like an AIMS payroll file (no Listing / Amount columns).");
  const col = (name: string) => rows[h].findIndex((c) => str(c).toLowerCase() === name.toLowerCase());
  const C = { listing: col("Listing"), created: col("Created On"), received: col("Received On"), amount: col("Amount"), batch: col("Batch ID"), fund: col("Fund Name"), first: col("First Name"), last: col("Last Name"), email: col("Email"), phone: col("Mobile Number"), a1: col("Address 1"), a2: col("Address 2"), city: col("City"), state: col("State"), zip: col("Zip"), memo: col("Memo") };
  const get = (r: Cell[], i: number) => (i >= 0 ? r[i] ?? null : null);
  const body: Cell[][] = [];
  for (let i = h + 1; i < rows.length; i++) { const r = rows[i]; if (!str(get(r, C.listing)) || !(Number(get(r, C.amount)) > 0)) break; body.push(r); }
  const funds = new Map<string, number>(); for (const r of body) funds.set(str(get(r, C.fund)), (funds.get(str(get(r, C.fund))) ?? 0) + 1);
  const mainFund = [...funds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const byName = new Map<string, string>();
  for (const p of partners) for (const n of [...(p.aliases ?? []), pname(p)]) byName.set(n.trim().toLowerCase(), p.id);
  // Josh for Joshua, Dan for Daniel: same last name and one first name starts the other, when only one partner fits.
  const guess = (first: string, last: string) => {
    const f = first.toLowerCase(), l = last.toLowerCase();
    if (!f || !l) return null;
    const hits = partners.filter((p) => p.last_name.toLowerCase() === l && p.first_name && (p.first_name.toLowerCase().startsWith(f) || f.startsWith(p.first_name.toLowerCase())));
    return hits.length === 1 ? hits[0].id : null;
  };
  const donors = body.map((r) => {
    const first = str(get(r, C.first)), last = str(get(r, C.last)), date = iso(get(r, C.received)) || iso(get(r, C.created));
    const amount_cents = cents(get(r, C.amount)), fund = str(get(r, C.fund));
    const csz = [str(get(r, C.city)), [str(get(r, C.state)), str(get(r, C.zip))].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    return {
      key: `aims:${str(get(r, C.batch))}:${date}:${amount_cents}:${first} ${last}`.toLowerCase(), date, amount_cents, first, last,
      email: str(get(r, C.email)), phone: str(get(r, C.phone)),
      address: [str(get(r, C.a1)), str(get(r, C.a2)), csz].filter(Boolean).join("\n"),
      memo: [fund && fund !== mainFund ? `Through ${fund}` : "", str(get(r, C.memo))].filter(Boolean).join(" · "),
      pick: byName.get(`${first} ${last}`.trim().toLowerCase()) ?? guess(first, last) ?? "new",
    };
  });
  // Totals: each label sits just right of its number.
  const found = new Map<string, number>();
  for (const r of rows.slice(h + 1 + body.length)) r.forEach((c, i) => { const l = str(c); if (l && typeof c === "string" && i > 0 && typeof r[i - 1] === "number" && !found.has(l)) found.set(l, r[i - 1] as number); });
  const pick = (re: RegExp) => { for (const [l, v] of found) if (re.test(l)) return v; return null; };
  const m = fileName.match(/(\d{1,2})-(\d{1,2})-(\d{2,4})/);
  const pay_date = m ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : new Date().toLocaleDateString("en-CA");
  const c = (v: number | null) => (v == null ? null : cents(v));
  return {
    donors,
    st: {
      pay_date, gross_cents: c(pick(/^gross donations/i)) ?? donors.reduce((s, d) => s + d.amount_cents, 0), fee_cents: c(pick(/^a&d/i)) ?? 0,
      to_reserves_cents: c(pick(/^to partnership reserves/i)) ?? 0, from_reserves_cents: c(pick(/^from partnership reserves/i)) ?? 0,
      from_aims_cents: c(pick(/^from aims/i)) ?? 0, net_pay_cents: c(pick(/^net pay/i)) ?? 0,
      reserve_start_cents: c(pick(/^balance from/i)), reserve_balance_cents: c(pick(/^new balance/i)),
    },
  };
}

// Bring in AIMS payroll files (twice a month; pick one or a whole year): gifts go to each partner,
// the totals are kept, and the AIMS account balance follows the newest statement.
type Loaded = { file: string; st: Statement; donors: Donor[] };
const nameKey = (d: { first: string; last: string }) => `${d.first} ${d.last}`.trim().toLowerCase();

export default function ImportAims() {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const [files, setFiles] = useState<Loaded[]>([]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const P = partners.data ?? [];

  async function read(list: FileList) {
    const out: Loaded[] = [], bad: string[] = [];
    for (const file of Array.from(list)) {
      try {
        let rows: Cell[][];
        if (/\.csv$/i.test(file.name) || file.type === "text/csv") rows = parseCsv(await file.text()).map((r) => r.map(csvCell));
        else { const { readSheet } = await import("read-excel-file/browser"); rows = (await readSheet(file)) as Cell[][]; }
        const r = parse(rows, file.name, P);
        out.push({ file: file.name, ...r });
      } catch { bad.push(file.name); }
    }
    if (bad.length) toast(`Couldn't read ${bad.join(", ")}`);
    const all = [...files, ...out].sort((a, b) => a.st.pay_date.localeCompare(b.st.pay_date));
    setFiles(all);
    const next = { ...picks };
    for (const f of out) for (const d of f.donors) if (!(nameKey(d) in next)) next[nameKey(d)] = d.pick;
    setPicks(next);
  }
  // Everyone across all the files, once each.
  const names = useMemo(() => {
    const m = new Map<string, { key: string; label: string; count: number; total: number; last: string; first: string }>();
    for (const f of files) for (const d of f.donors) {
      const k = nameKey(d); const x = m.get(k) ?? { key: k, label: `${d.first} ${d.last}`.trim(), count: 0, total: 0, last: d.last, first: d.first };
      x.count++; x.total += d.amount_cents; m.set(k, x);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [files]);
  const dupDates = new Set(files.map((f) => f.st.pay_date).filter((d, i, a) => a.indexOf(d) !== i));

  async function save() {
    if (dupDates.size) return toast("Two statements have the same payday. Fix the dates first.");
    const tally = { added: 0, skipped: 0, created: 0, matched: 0 };
    const made = new Map<string, string>(); // new partners made in an earlier file
    for (const f of files) {
      setBusy(`Saving ${f.st.pay_date}…`);
      const gifts = f.donors.map(({ pick: _p, ...d }) => {
        const pick = made.get(nameKey(d)) ?? picks[nameKey(d)] ?? "new";
        return { ...d, partner_id: pick !== "new" && pick !== "none" ? pick : null, new_partner: pick === "new" };
      });
      const { data, error } = await supabase().rpc("pf_import_aims", { statement: f.st, gifts });
      if (error) { setBusy(null); return toast(`${f.file}: ${error.message}`); }
      const r = data as { added: number; skipped: number; created: number; matched: number; new_partners: Record<string, string> };
      tally.added += r.added; tally.skipped += r.skipped; tally.created += r.created; tally.matched += r.matched ?? 0;
      for (const [k, v] of Object.entries(r.new_partners ?? {})) made.set(k, v);
    }
    setBusy(null);
    toast(`${files.length} statement${files.length > 1 ? "s" : ""}: ${tally.added} gifts added${tally.matched ? `, ${tally.matched} matched to gifts already here` : ""}${tally.skipped ? `, ${tally.skipped} already in` : ""}${tally.created ? `, ${tally.created} new partners` : ""}`);
    refreshAll();
    location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/partners/`;
  }
  const pickLabel = (v: string | undefined) => (v === "new" || !v ? "➕ New partner" : v === "none" ? "Not linked" : `✓ ${pname(P.find((p) => p.id === v))}`);
  const current = names.find((n) => n.key === picking);

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>Bring in AIMS statements</h1>
        <p className="muted">Pick one payroll file, or a whole year&apos;s at once. They stay between your phone and your database.</p>
      </div></div>
      <label className="card" style={{ padding: 16, display: "grid", gap: 6, cursor: "pointer" }}>
        <b>{files.length ? "Add more files" : "Choose files (.csv or .xlsx)"}</b>
        <input type="file" multiple accept=".csv,.xlsx,text/csv" onChange={(e) => { if (e.target.files?.length) read(e.target.files); e.target.value = ""; }} />
      </label>

      {files.length > 0 && (
        <>
          <div className="card row-list">
            <div className="li"><b>{files.length} statement{files.length > 1 ? "s" : ""}</b><div className="sub">Payday comes from the file name. Fix any that look wrong.</div></div>
            {files.map((f, i) => (
              <div key={f.file + i} className="li" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input className="input" type="date" value={f.st.pay_date} style={{ maxWidth: 160, borderColor: dupDates.has(f.st.pay_date) ? "var(--amb)" : undefined }}
                  onChange={(e) => setFiles(files.map((x, j) => (j === i ? { ...x, st: { ...x.st, pay_date: e.target.value } } : x)))} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="t">{money(f.st.gross_cents)} donations · {f.donors.length} gifts</div>
                  <div className="sub">{money(f.st.fee_cents)} fee · {money(f.st.net_pay_cents)} pay{f.st.reserve_balance_cents != null ? ` · reserves ${money(f.st.reserve_balance_cents, true)}` : ""}</div>
                </div>
                <button className="linklike muted" aria-label="Remove file" onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
          </div>
          <div className="card row-list">
            <div className="li"><b>{names.length} people</b><div className="sub">Check who each one is. You only do this once per name, for every statement.</div></div>
            {names.map((n) => (
              <div key={n.key} className="li" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <div className="grow" style={{ minWidth: 0 }}><div className="t">{n.label}</div><div className="sub">{n.count} gift{n.count > 1 ? "s" : ""} · {money(n.total)}</div></div>
                <button className={`btn sm ${picks[n.key] === "new" ? "" : "ghost"}`} onClick={() => setPicking(n.key)}>{pickLabel(picks[n.key])}</button>
              </div>
            ))}
          </div>
          {current && (
            <PartnerSearch partners={P} start={current.last || current.first} title={current.label}
              onPick={(v) => { if (v) setPicks({ ...picks, [current.key]: v }); setPicking(null); }} />
          )}
          <div className="btn-row"><button className="btn pri" disabled={!!busy} onClick={save}>{busy ?? `Save ${files.length} statement${files.length > 1 ? "s" : ""}`}</button>
            <button className="btn ghost" onClick={() => { setFiles([]); setPicks({}); }}>Start over</button></div>
        </>
      )}
    </>
  );
}

// Find a partner by typing; A to Z by first name. Also "add as new" or "don't link".
function PartnerSearch({ partners, start, title, onPick }: { partners: Partner[]; start: string; title: string; onPick: (v: string | null) => void }) {
  const [q, setQ] = useState(start);
  const sorted = useMemo(() => [...partners].sort((a, b) => pname(a).localeCompare(pname(b))), [partners]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = sorted.filter((p) => { const n = `${pname(p)} ${(p.aliases ?? []).join(" ")} ${p.email ?? ""}`.toLowerCase(); return words.every((w) => n.includes(w)); });
  return (
    <div className="scrim center" onClick={() => onPick(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Who is {title}?</h2><button className="btn ghost sm" onClick={() => onPick(null)}>Close</button></header>
        <div className="body">
          <input className="input" style={{ fontSize: 16 }} type="search" placeholder="Type a name" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div className="row-list" style={{ maxHeight: 340, overflowY: "auto" }}>
            {hits.map((p) => <button key={p.id} className="li linklike" style={{ width: "100%", textAlign: "left" }} onClick={() => onPick(p.id)}><div className="t">{pname(p)}</div>{(p.aliases?.length || p.email) && <div className="sub">{[(p.aliases ?? []).length ? `also ${p.aliases.join(", ")}` : "", p.email ?? ""].filter(Boolean).join(" · ")}</div>}</button>)}
            {!hits.length && <div className="small muted">No partner matches “{q}”.</div>}
          </div>
          <div className="btn-row"><button className="btn" onClick={() => onPick("new")}>➕ Add as a new partner</button><button className="btn ghost" onClick={() => onPick("none")}>Don&apos;t link</button></div>
        </div>
      </div>
    </div>
  );
}
