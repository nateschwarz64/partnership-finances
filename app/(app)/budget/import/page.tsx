"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { parseBankCsv, type BankFile } from "@/lib/bank";
import { refreshAll, toast } from "@/lib/data";
import { money } from "@/lib/format";

type Result = { added: number; skipped: number; matched: number; held: number };

export default function Import() {
  const [files, setFiles] = useState<(BankFile & { name: string })[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Result | null>(null);

  async function pick(list: FileList | null) {
    setErr(null); setDone(null);
    const out: (BankFile & { name: string })[] = [];
    for (const f of Array.from(list ?? [])) {
      try { out.push({ ...parseBankCsv(await f.text()), name: f.name }); }
      catch (e) { setErr(`${f.name}: ${(e as Error).message}`); }
    }
    setFiles(out);
  }

  async function add() {
    setBusy(true);
    const total: Result = { added: 0, skipped: 0, matched: 0, held: 0 };
    try {
      for (const f of files) {
        for (let i = 0; i < f.rows.length; i += 400) {
          const { data, error } = await supabase().rpc("pf_import_rows", { p_source: "csv", p_rows: f.rows.slice(i, i + 400) });
          if (error) throw new Error(error.message);
          for (const k of Object.keys(total) as (keyof Result)[]) total[k] += (data as Result)[k];
        }
      }
      setDone(total); setFiles([]); refreshAll();
      toast(`Added ${total.added} new lines`);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ maxWidth: 640, display: "grid", gap: 12, padding: 18 }}>
      <h1>Add a bank download</h1>
      <p className="muted">Download activity as a CSV from Chase (card), Schwab or BluPeak, for any dates. Anything already here is skipped, and lines that already came in from an alert email are matched up.</p>
      <input className="input" type="file" accept=".csv,text/csv" multiple onChange={(e) => pick(e.target.files)} />
      {files.map((f) => {
        const out = f.rows.filter((r) => r.amount_cents < 0).reduce((s, r) => s - r.amount_cents, 0);
        const dates = f.rows.map((r) => r.date).sort();
        return <div key={f.name} className="small"><b>{f.account}</b>: {f.rows.length} lines, {dates[0]} to {dates[dates.length - 1]}, {money(out, true)} out</div>;
      })}
      {files.length > 0 && <button className="btn pri" disabled={busy} onClick={add}>{busy ? "Adding…" : `Add ${files.reduce((s, f) => s + f.rows.length, 0)} lines`}</button>}
      {done && <p className="small">{done.added} new, {done.matched} matched to alert emails, {done.skipped} already here{done.held ? `, ${done.held} held to check for repeats` : ""}.</p>}
      {err && <p className="small" style={{ color: "var(--red)" }}>{err}</p>}
    </div>
  );
}
