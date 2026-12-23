"use client";
import Link from "next/link";
import { useState } from "react";
import { churchReports, inWindow, looksLikeChurch, missingMonths, type AimsLine, type ChurchReport } from "@/lib/church";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { localToday, money, monthLabel, shortDate } from "@/lib/format";
import { activePledge, pname, type Partner, type Pledge } from "@/lib/partners";
import { undo } from "@/lib/removed";
import { supabase } from "@/lib/supabase";

type Paid = AimsLine & { pays_report_id: string };
const LINE = "id,donor_name,notes,amount_cents,gift_date,partner_id,import_key";
// Lines on the AIMS statements that a person or a church gave ("From AIMS" is AIMS's own support).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const aimsLines = (since: string) => (sb: any) => sb.from("pf_gifts").select(LINE).not("statement_id", "is", null).is("pays_report_id", null).is("church_report_id", null).gte("gift_date", since).order("gift_date");
const given = (g: AimsLine) => !g.import_key?.startsWith("from-aims:");

// Every Springs Church PDF that's in, and whether the church's own payment has been found on an AIMS statement.
export function ChurchReports({ partners }: { partners: Partner[] }) {
  const reports = useQuery<ChurchReport[]>("church_reports", churchReports);
  const paid = useQuery<Paid[]>("church_paid", (sb) => sb.from("pf_gifts").select(`${LINE},pays_report_id`).not("pays_report_id", "is", null).order("gift_date"));
  const pledges = useQuery<Pledge[]>("pledges_all", (sb) => sb.from("pf_pledges").select("*"));
  const R = reports.data ?? [], name = (id: string | null) => pname(partners.find((p) => p.id === id));
  const unpaid = paid.data ? R.filter((r) => !paid.data!.some((g) => g.pays_report_id === r.id)) : [];
  const since = unpaid.length ? unpaid[unpaid.length - 1].month : "2100-01-01";
  const lines = useQuery<AimsLine[]>(`church_maybe:${since}`, (sb) => aimsLines(since)(sb).or(["donor_name", "notes"].flatMap((c) => ["church", "springs"].map((w) => `${c}.ilike.*${w}*`)).join(",")));
  const [open, setOpen] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<ChurchReport | null>(null);
  const missing = missingMonths(R.map((r) => r.month), localToday());
  const rows = [...R.map((r) => ({ month: r.month, r })), ...missing.map((month) => ({ month, r: null }))].sort((a, b) => b.month.localeCompare(a.month));
  // The church itself with a monthly promise, now that everyone who gives through it is counted by name.
  const payers = new Set((paid.data ?? []).map((g) => g.partner_id));
  const doubled = (pledges.data ?? []).filter((p) => payers.has(p.partner_id) && activePledge(p) && p.amount_cents > 0);

  async function payment(r: ChurchReport, ids: string[]) {
    const { error } = await supabase().rpc("pf_church_payment", { p_report: r.id, p_gifts: ids });
    if (error) return toastError(error);
    setChoosing(null); refreshAll();
    toast(ids.length ? "Got it. That payment doesn't count as a gift now." : "OK. It still counts as a gift.");
  }
  async function takeOut(r: ChurchReport) {
    const { error } = await supabase().rpc("pf_remove_church", { p_report: r.id });
    if (error) return toastError(error);
    setOpen(null); refreshAll();
    toast(`${monthLabel(r.month)} taken out`, { label: "Undo", run: () => undo("pf_church_reports", r.id) });
  }

  if (!R.length) return reports.data ? <p className="muted small">The church passes these gifts on to AIMS in one payment. Once a PDF is in, the app finds that payment and leaves it out, so nothing counts twice.</p> : null;
  return (
    <>
      {doubled.map((p) => (
        <div key={p.id} className="card" style={{ padding: 12, background: "var(--amb-s)" }}>
          <b>{name(p.partner_id) || "The church"}</b> still has a monthly promise of {money(p.amount_cents, true)}. Everyone who gives through the church has their own page now, so that promise may count the same money twice.{" "}
          <Link href={`/partners/p/?id=${p.partner_id}&tab=admin`}>Look at it ›</Link>
        </div>
      ))}
      <div className="card row-list">
        <div className="li" style={{ display: "block" }}><b>Brought in so far</b><div className="sub" style={{ whiteSpace: "normal" }}>The church&apos;s payment to AIMS is left out, so each gift counts once.</div></div>
        {rows.map(({ month, r }) => {
          if (!r) return <div key={month} className="li" style={{ display: "flex", gap: 10 }}><span style={{ width: 22, textAlign: "center", color: "var(--amb)" }}>○</span><div className="grow"><div className="t">{monthLabel(month)}</div><div className="sub">Not in yet</div></div></div>;
          const got = (paid.data ?? []).filter((g) => g.pays_report_id === r.id), sent = got.reduce((t, g) => t + g.amount_cents, 0), off = sent - r.total_cents;
          const maybe = !got.length && !r.by_hand ? lines.data?.find((g) => given(g) && inWindow(g, month) && looksLikeChurch(g, name(g.partner_id))) : undefined;
          const status = !paid.data ? "…" : got.length ? `The church's payment came ${got.map((g) => shortDate(g.gift_date)).join(" and ")}${off ? `, ${money(off)} ${off > 0 ? "more" : "less"} than the PDF` : ""}`
            : r.by_hand ? "The church's payment isn't linked" : "Waiting for the church's payment on an AIMS statement";
          return (
            <div key={month}>
              <button className="li linklike" aria-expanded={open === r.id} style={{ width: "100%", padding: "12px 16px", gap: 10 }} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <span style={{ width: 22, textAlign: "center", color: "var(--grn)" }}>✓</span>
                <div className="grow"><div className="t">{monthLabel(month)} · {money(r.total_cents)}</div><div className="sub" style={{ whiteSpace: "normal" }}>{status}</div></div>
                <span className="muted">{open === r.id ? "▾" : "›"}</span>
              </button>
              {maybe && (
                <div className="small" style={{ margin: "0 16px 12px 48px", padding: 10, borderRadius: 10, background: "var(--amb-s)", display: "grid", gap: 8 }}>
                  <span>Is {money(maybe.amount_cents)} from {maybe.donor_name || name(maybe.partner_id) || "the church"} on {shortDate(maybe.gift_date)} the payment for this month?</span>
                  <div className="btn-row"><button className="btn sm" onClick={() => payment(r, [maybe.id])}>Yes</button><button className="btn ghost sm" onClick={() => setChoosing(r)}>Pick another</button><button className="btn ghost sm" onClick={() => payment(r, [])}>No</button></div>
                </div>
              )}
              {open === r.id && <Givers r={r} partners={partners} onPay={() => setChoosing(r)} onOut={() => takeOut(r)} />}
            </div>
          );
        })}
      </div>
      {choosing && <PickPayment r={choosing} now={(paid.data ?? []).filter((g) => g.pays_report_id === choosing.id)} name={name} onClose={() => setChoosing(null)} onSave={(ids) => payment(choosing, ids)} />}
    </>
  );
}

function Givers({ r, partners, onPay, onOut }: { r: ChurchReport; partners: Partner[]; onPay: () => void; onOut: () => void }) {
  const gifts = useQuery<AimsLine[]>(`church_gifts:${r.id}`, (sb) => sb.from("pf_gifts").select(LINE).eq("church_report_id", r.id));
  const label = (g: AimsLine) => pname(partners.find((p) => p.id === g.partner_id)) || g.donor_name || "Someone";
  return (
    <div style={{ padding: "0 16px 12px 48px", display: "grid", gap: 8 }}>
      {!gifts.data && <span className="muted small">Loading…</span>}
      {[...(gifts.data ?? [])].sort((a, b) => label(a).localeCompare(label(b))).map((g) => (
        <div key={g.id} style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
          {g.partner_id ? <Link href={`/partners/p/?id=${g.partner_id}`}>{label(g)}</Link> : <span>{label(g)}</span>}<span>{money(g.amount_cents)}</span>
        </div>
      ))}
      <div className="btn-row"><button className="btn ghost sm" onClick={onPay}>The church&apos;s payment…</button><button className="btn ghost sm" onClick={onOut}>Take this PDF out</button></div>
    </div>
  );
}

// Lines from the AIMS statements around then, the closest amounts first. More than one when the church sent it in parts.
function PickPayment({ r, now, name, onClose, onSave }: { r: ChurchReport; now: Paid[]; name: (id: string | null) => string; onClose: () => void; onSave: (ids: string[]) => void }) {
  const lines = useQuery<AimsLine[]>(`church_lines:${r.month}`, aimsLines(r.month));
  const [ids, setIds] = useState(now.map((g) => g.id));
  const all = [...now, ...(lines.data ?? []).filter((g) => given(g) && inWindow(g, r.month))].sort((a, b) => Math.abs(a.amount_cents - r.total_cents) - Math.abs(b.amount_cents - r.total_cents) || a.gift_date.localeCompare(b.gift_date));
  const picked = all.filter((g) => ids.includes(g.id)).reduce((t, g) => t + g.amount_cents, 0);
  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Which line is the church&apos;s payment?</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <p className="small muted">{monthLabel(r.month)}&apos;s PDF adds up to {money(r.total_cents)}. The line you tick stops counting as a gift, because everyone in it already has their own.</p>
          <div className="row-list">
            {all.map((g) => (
              <label key={g.id} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <input type="checkbox" checked={ids.includes(g.id)} onChange={(e) => setIds(e.target.checked ? [...ids, g.id] : ids.filter((x) => x !== g.id))} />
                <div className="grow" style={{ minWidth: 0 }}><div className="t">{g.donor_name || name(g.partner_id) || "No name"}</div><div className="sub">{shortDate(g.gift_date)}{g.notes ? ` · ${g.notes}` : ""}</div></div>
                <span>{money(g.amount_cents)}</span>
              </label>
            ))}
            {lines.data && !all.length && <div className="li muted small">No AIMS statement from around then is in yet.</div>}
          </div>
        </div>
        <footer><span className="small muted grow">{ids.length ? `${money(picked)} ticked` : "None ticked"}</span><button className="btn pri" onClick={() => onSave(ids)}>Save</button></footer>
      </div>
    </div>
  );
}
