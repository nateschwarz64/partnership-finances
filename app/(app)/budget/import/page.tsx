"use client";
import { useState } from "react";
import { friendly } from "@/lib/errors";
import { supabase } from "@/lib/supabase";
import { parseBankCsv, type BankFile } from "@/lib/bank";
import { refreshAll, toast, useQuery } from "@/lib/data";
import type { Account } from "@/lib/types";
import { localToday, money } from "@/lib/format";

type Result = { added: number; skipped: number; matched: number; held: number; removed: number };

export default function Import() {
  const accts = useQuery<Account[]>("accounts", (sb) => sb.from("pf_accounts").select("*").is("archived_at", null).order("sort"));
  const [files, setFiles] = useState<(BankFile & { name: string })[]>([]);
  const [pickAcct, setPickAcct] = useState<Record<string, string>>({});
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
    const total: Result = { added: 0, skipped: 0, matched: 0, held: 0, removed: 0 };
    try {
      for (const f of files) {
        const account = pickAcct[f.name] ?? f.account;
        const rows = f.rows.map((r) => ({ ...r, account }));
        for (let i = 0; i < rows.length; i += 400) {
          const { data, error } = await supabase().rpc("pf_import_rows", { p_source: "csv", p_rows: rows.slice(i, i + 400) });
          if (error) throw error;
          for (const k of Object.keys(total) as (keyof Result)[]) total[k] += (data as Result)[k];
        }
      }
      // A bank download covers everything up to today, even if the last purchase was days ago.
      const names = [...new Set(files.map((f) => pickAcct[f.name] ?? f.account))];
      const { error } = await supabase().from("pf_accounts").update({ synced_on: localToday() }).in("name", names);
      if (error) console.error(error); // the lines are in; Home just asks for this account again
      setDone(total); setFiles([]); refreshAll();
      toast(`Added ${total.added} new lines`);
    } catch (e) {
      console.error(e);
      setErr(`${friendly(e)} Some lines may already be in. It's safe to add the same file again: anything already here is skipped.`);
      refreshAll();
    }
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
        return (
          <div key={f.name} className="small" style={{ display: "grid", gap: 4 }}>
            <span><b>{f.name}</b>: {f.rows.length} lines, {dates[0]} to {dates[dates.length - 1]}, {money(out, true)} out</span>
            <label className="field"><span>Which account is this?</span>
              <select className="input" value={pickAcct[f.name] ?? ""} onChange={(e) => setPickAcct({ ...pickAcct, [f.name]: e.target.value })}>
                <option value="" disabled>Pick an account</option>
                {(accts.data ?? []).map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
              </select>
            </label>
          </div>
        );
      })}
      {files.length > 0 && <button className="btn pri" disabled={busy || files.some((f) => !pickAcct[f.name])} onClick={add}>{busy ? "Adding…" : `Add ${files.reduce((s, f) => s + f.rows.length, 0)} lines`}</button>}
      {done && <p className="small">{done.added} new, {done.matched} matched to alert emails, {done.skipped} already here{done.held ? `, ${done.held} held to check for repeats` : ""}{done.removed ? `, ${done.removed} left out because you removed ${done.removed === 1 ? "it" : "them"} before` : ""}.</p>}
      {err && <p className="small" style={{ color: "var(--red)" }}>{err}</p>}
    </div>
  );
}
