"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { build, tabs } from "@/lib/homebase";
import { refreshAll } from "@/lib/data";
import { money } from "@/lib/format";

type Plan = ReturnType<typeof build>;
type Res = Record<string, number>;

// One-time: brings 2026 over from the old Home Base Sheet. The file is read here in the browser
// and goes straight to the database. This screen is removed once it's been used.
export default function BringInHomeBase() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Res | null>(null);

  async function pick(file: File | undefined) {
    setErr(null); setPlan(null); setDone(null);
    if (!file) return;
    try {
      const { default: readXlsxFile } = await import("read-excel-file/browser");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sheets = (await readXlsxFile(file)) as any;
      setPlan(build(tabs(sheets)));
    } catch (e) { setErr((e as Error).message); }
  }

  async function run() {
    if (!plan) return;
    const sb = supabase();
    const total: Res = {};
    const add = (r: Res) => { for (const k of Object.keys(r)) total[k] = (total[k] ?? 0) + r[k]; };
    try {
      setBusy("Funds, partners and gifts…");
      const first = await sb.rpc("pf_import_home_base", { p: { funds: plan.funds, budgets: plan.budgets, partners: plan.partners, pledges: plan.pledges, gifts: plan.gifts, notes: plan.notes } });
      if (first.error) throw new Error(first.error.message);
      add(first.data as Res);
      for (let i = 0; i < plan.transactions.length; i += 400) {
        setBusy(`Purchases ${i + 1}–${Math.min(i + 400, plan.transactions.length)} of ${plan.transactions.length}…`);
        const r = await sb.rpc("pf_import_home_base", { p: { transactions: plan.transactions.slice(i, i + 400) } });
        if (r.error) throw new Error(r.error.message);
        add(r.data as Res);
      }
      setDone(total); refreshAll();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(null); }
  }

  const s = plan?.summary;
  return (
    <div className="card" style={{ maxWidth: 640, display: "grid", gap: 12, padding: 18 }}>
      <h1>Bring in Home Base</h1>
      <p className="muted">Open the old Home Base Sheet, choose File › Download › Microsoft Excel (.xlsx), then pick that file here. It&apos;s read on this device and saved straight to your own database. Nothing is sent anywhere else.</p>
      <input className="input" type="file" accept=".xlsx" onChange={(e) => pick(e.target.files?.[0])} />
      {s && !done && (
        <div className="small" style={{ display: "grid", gap: 4 }}>
          <b>Ready to bring in (2026 on):</b>
          <span>{s.transactions} purchases and deposits{s.unsorted ? `, ${s.unsorted} not sorted yet` : ""}</span>
          <span>{s.categories} categories (your {s.oldCategories} old sub-funds, with month names merged)</span>
          <span>{s.partners} partners, {s.pledges} monthly commitments, {s.notes} notes and prayer requests</span>
          <span>{s.gifts} gifts received, {money(s.giftTotal, true)} in all</span>
          <button className="btn pri" style={{ marginTop: 8 }} disabled={!!busy} onClick={run}>{busy ?? "Bring it in"}</button>
        </div>
      )}
      {done && (
        <p className="small"><b>Done.</b> {done.transactions} purchases ({done.already_here} were already here), {done.new_categories} categories, {done.partners} partners, {done.pledges} commitments, {done.gifts} gifts and {done.notes} notes. You can run it again safely: nothing doubles up.</p>
      )}
      {err && <p className="small" style={{ color: "var(--red)" }}>{err}</p>}
    </div>
  );
}
