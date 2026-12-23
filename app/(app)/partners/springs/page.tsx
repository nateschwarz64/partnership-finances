"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChurchReports } from "@/components/ChurchReports";
import { WhoIsWho, isPartner, nameKey, peopleIn } from "@/components/WhoIsWho";
import { churchReports } from "@/lib/church";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { addMonths, localToday, money, monthKey, monthLabel } from "@/lib/format";
import { nameFinder, type Partner } from "@/lib/partners";
import { pdfText } from "@/lib/pdf";
import { readSprings, type SpringsReport } from "@/lib/springs";
import { supabase } from "@/lib/supabase";

type Loaded = SpringsReport & { file: string; checked: boolean };
const EXTRAS: [string, string][] = [["new", "➕ Add as a new partner"], ["skip", "Leave this one out"]];
const sum = (f: SpringsReport) => f.people.reduce((t, p) => t + p.amount_cents, 0);
const addsUp = (f: SpringsReport) => f.total_cents === sum(f);

// Bring in the monthly PDFs from Springs Church (one, or all of them at once): each person's gift goes to them,
// and the church's own payment to AIMS is left out so nothing counts twice.
export default function Springs() {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const reports = useQuery<{ month: string }[]>("church_reports", churchReports);
  const [files, setFiles] = useState<Loaded[]>([]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const P = partners.data ?? [];
  const months = useMemo(() => Array.from({ length: 36 }, (_, i) => addMonths(monthKey(), -i)), []);
  const names = useMemo(() => peopleIn(files.flatMap((f) => f.people)), [files]);
  const inMonths = files.map((f) => f.month).filter((m): m is string => !!m).sort();
  const twice = new Set(inMonths.filter((m, i) => inMonths.indexOf(m) !== i));
  const already = new Set((reports.data ?? []).map((r) => r.month));

  // What else these people gave around then: a gift that was typed in, or one through AIMS, could be the same money.
  const [from, to] = [inMonths[0], inMonths[inMonths.length - 1]];
  const others = useQuery<{ partner_id: string; amount_cents: number; gift_date: string; statement_id: string | null }[]>(`gifts_near:${from}:${to}`, (sb) => sb.from("pf_gifts").select("partner_id,amount_cents,gift_date,statement_id")
    .is("church_report_id", null).is("pays_report_id", null).not("partner_id", "is", null).gte("gift_date", from ?? "2100-01-01").lte("gift_date", to ? `${addMonths(to, 1).slice(0, 7)}-16` : "2100-01-01"));
  const notes = new Map<string, string>();
  for (const f of files) for (const p of f.people) {
    const k = nameKey(p), id = picks[k];
    if (p.amount_cents < 0) notes.set(k, "This one is money going back, not a gift.");
    if (p.short) notes.set(k, "The PDF cuts this name short. Match it to a contact if you know who it is.");
    if (!f.month || !isPartner(id)) continue;
    const month = monthLabel(f.month), theirs = (others.data ?? []).filter((g) => g.partner_id === id), then = theirs.filter((g) => g.gift_date.slice(0, 7) === f.month!.slice(0, 7));
    const typed = then.filter((g) => !g.statement_id), typedSum = typed.reduce((t, g) => t + g.amount_cents, 0);
    // pf_import_church ties a typed-in gift of the same amount to this one: any day that month, or up to the 16th of the next.
    if (theirs.some((g) => !g.statement_id && g.amount_cents === p.amount_cents && g.gift_date >= f.month! && g.gift_date <= `${addMonths(f.month!, 1).slice(0, 7)}-16`)) notes.set(k, "Already typed in, so it won't be added twice.");
    else if (then.some((g) => g.statement_id && g.amount_cents === p.amount_cents)) notes.set(k, `Also gave ${money(p.amount_cents)} through AIMS in ${month}. If that's the same gift, leave this one out.`);
    else if (typed.length) notes.set(k, `Already has ${money(typedSum)} typed in for ${month}. If that's the same money, leave this one out.`);
  }

  async function read(list: FileList) {
    const out: Loaded[] = [], bad: string[] = [];
    setBusy("Reading…");
    for (const file of Array.from(list)) {
      try {
        const r = readSprings(await pdfText(file), localToday());
        if (!r.people.length) throw new Error("There are no gifts on this PDF.");
        out.push({ ...r, month: r.month && months.includes(r.month) ? r.month : null, file: file.name, checked: false });
      } catch (e) {
        console.error(e);
        bad.push(`${file.name}: ${(e as Error)?.name === "Error" ? (e as Error).message : "This file couldn't be opened. Is it the PDF from the church?"}`);
      }
    }
    setBusy(null); setProblems(bad);
    setFiles([...files, ...out].sort((a, b) => (a.month ?? "").localeCompare(b.month ?? "")));
    const next = { ...picks }, find = nameFinder(P);
    for (const f of out) for (const p of f.people) next[nameKey(p)] ??= find(p.first, p.last) ?? "new";
    setPicks(next);
  }
  const change = (i: number, x: Partial<Loaded>) => setFiles(files.map((f, j) => (j === i ? { ...f, ...x } : f)));
  const startOver = () => { setFiles([]); setPicks({}); setProblems([]); };

  const stop = files.some((f) => !f.month) ? "Pick the month for each PDF first."
    : twice.size ? "Two PDFs are for the same month. Fix the month or take one out."
    : files.some((f) => !addsUp(f) && !f.checked) ? "Check the amounts on the PDF marked above first."
    : files.some((f) => f.people.every((p) => picks[nameKey(p)] === "skip")) ? "Everyone on one of the PDFs is left out." : null;

  async function save() {
    if (stop) return toast(stop);
    const t = { added: 0, matched: 0, changed: 0, removed: 0, created: 0, same: 0 };
    let made: Record<string, string> = {};
    for (const [i, f] of files.entries()) {
      setBusy(`Saving ${monthLabel(f.month!)}…`);
      const gifts = f.people.filter((p) => picks[nameKey(p)] !== "skip").map(({ short: _s, ...p }) => {
        const pick = made[nameKey(p)] ?? picks[nameKey(p)] ?? "new";
        return { ...p, partner_id: isPartner(pick) ? pick : null, new_partner: pick === "new" };
      });
      const { data, error } = await supabase().rpc("pf_import_church", { report: { month: f.month, total_cents: f.total_cents ?? sum(f) }, gifts });
      if (error) { setBusy(null); setFiles(files.slice(i)); setPicks({ ...picks, ...made }); refreshAll(); return toastError(error, `${monthLabel(f.month!)}: `); }
      for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += data[k];
      made = { ...made, ...data.new_partners };
    }
    setBusy(null); startOver(); refreshAll();
    const said = [t.added && `${t.added} ${t.added === 1 ? "gift" : "gifts"} added`, t.matched && `${t.matched} already typed in`, t.changed && `${t.changed} updated`, t.removed && `${t.removed} taken out`, t.created && `${t.created} new ${t.created === 1 ? "partner" : "partners"}`].filter(Boolean).join(", ");
    toast(said ? `Saved: ${said}` : "Nothing new. These gifts were already in.");
  }

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>Springs Church gifts</h1>
        <p className="muted">Bring in the PDF the church sends each month, or a few at once. It&apos;s read on this device, and only the gifts are saved.</p>
      </div></div>
      <label className="card" style={{ padding: 16, display: "grid", gap: 6, cursor: "pointer" }}>
        <b>{files.length ? "Add another PDF" : "Choose the PDF"}</b>
        <input type="file" multiple disabled={!partners.data || !!busy} accept=".pdf,application/pdf" onChange={(e) => { if (e.target.files?.length) read(e.target.files); e.target.value = ""; }} />
        {busy === "Reading…" && <span className="muted small">Reading…</span>}
      </label>
      {problems.map((x) => <div key={x} className="card" style={{ padding: 12, background: "var(--amb-s)" }}>{x}</div>)}

      {files.length > 0 && (
        <>
          <div className="card row-list">
            {files.map((f, i) => (
              <div key={f.file + i} className="li" style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select className="input" aria-label="Month" value={f.month ?? ""} style={{ maxWidth: 190, borderColor: !f.month || twice.has(f.month) ? "var(--amb)" : undefined }} onChange={(e) => change(i, { month: e.target.value || null })}>
                    <option value="">Which month?</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                  </select>
                  <div className="grow" style={{ minWidth: 0 }}><div className="t">{money(sum(f))}</div><div className="sub">{f.people.length} {f.people.length === 1 ? "gift" : "gifts"}</div></div>
                  <button className="linklike muted" aria-label="Leave this PDF out" onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button>
                </div>
                {addsUp(f) ? <div className="small" style={{ color: "var(--grn)" }}>✓ Adds up to the total on the PDF</div> : (
                  <label className="small" style={{ background: "var(--amb-s)", borderRadius: 10, padding: 10, display: "flex", gap: 8, alignItems: "flex-start" }}>
                    <input type="checkbox" checked={f.checked} onChange={(e) => change(i, { checked: e.target.checked })} style={{ marginTop: 3 }} />
                    <span>{f.total_cents === null ? "I couldn't find a total at the bottom of this PDF." : `These add up to ${money(sum(f))}, but the PDF says ${money(f.total_cents)}.`} Compare the amounts below with the PDF, then tick this.</span>
                  </label>
                )}
                {f.month && already.has(f.month) && <div className="small muted">{monthLabel(f.month)} is already in. Saving makes it match this PDF.</div>}
              </div>
            ))}
          </div>
          <WhoIsWho names={names} picks={picks} setPicks={setPicks} partners={P} extras={EXTRAS} notes={notes} sub="Check who each one is. The app remembers for next month." />
          {stop && <p className="small" style={{ color: "var(--amb)" }}>{stop}</p>}
          <div className="btn-row"><button className="btn pri" disabled={!!busy || !!stop} onClick={save}>{busy ?? `Save ${files.length === 1 ? "these gifts" : `${files.length} months`}`}</button>
            <button className="btn ghost" onClick={startOver}>Start over</button></div>
        </>
      )}
      <ChurchReports partners={P} />
    </>
  );
}
