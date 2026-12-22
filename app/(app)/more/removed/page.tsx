"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { bringBack, describe, putBack, type RemovedRow } from "@/lib/removed";

const SHOW = 200;
type Hidden = { table: string; id: string; name: string; kind: string; archived_at: string };
const day = (t: string) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const plainName = (n: string) => n.replace(/ \(removed \d{4}-\d{2}-\d{2}\)$/, "");

// Everything taken out of the app that hasn't been put back, newest first. One line for each tap that removed something.
export default function Removed() {
  const list = useQuery<RemovedRow[]>("removed", (sb) => sb.from("pf_removed").select("batch,seq,table_name,data,removed_at").is("put_back_at", null)
    .order("removed_at", { ascending: false }).order("batch").order("seq").limit(SHOW));
  // These keep their history, so they're hidden rather than taken out.
  const hidden = useQuery<Hidden[]>("removed_hidden", async (sb) => {
    const get = (table: string, cols: string) => sb.from(table).select(`id,archived_at,${cols}`).not("archived_at", "is", null);
    const [bills, goals, accts, people] = await Promise.all([get("pf_bills", "name"), get("pf_funds", "name").eq("saving", true), get("pf_accounts", "name"), get("pf_partners", "first_name,last_name")]);
    const error = bills.error ?? goals.error ?? accts.error ?? people.error;
    if (error) return { data: null, error };
    const as = (table: string, kind: string, rows: (Omit<Hidden, "table" | "kind"> & { first_name?: string; last_name?: string })[]) =>
      rows.map((r) => ({ table, kind, id: r.id, archived_at: r.archived_at, name: r.name ?? `${r.first_name} ${r.last_name}`.trim() }));
    return { data: [...as("pf_bills", "Bill", bills.data), ...as("pf_funds", "Saving goal", goals.data), ...as("pf_accounts", "Bank account", accts.data), ...as("pf_partners", "Partner", people.data)]
      .sort((a, b) => b.archived_at.localeCompare(a.archived_at)), error: null };
  });
  const [busy, setBusy] = useState<string | null>(null);
  const batches = new Map<string, RemovedRow[]>();
  for (const r of list.data ?? []) batches.set(r.batch, [...(batches.get(r.batch) ?? []), r]);

  return (
    <div style={{ maxWidth: 640, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
      <div><Link href="/more/" className="muted small">‹ More</Link><h1>Removed items</h1>
        <p className="muted">Put back anything you took out, with everything that went with it.</p></div>
      <div className="card row-list">
        {[...batches.entries()].map(([batch, rows]) => {
          const d = describe(rows[0]), more = rows.length - 1;
          return (
            <div key={batch} className="li">
              <span style={{ fontSize: 22 }}>{d.icon}</span>
              <div className="grow"><div className="t" style={{ whiteSpace: "nowrap" }}>{d.title}</div>
                <div className="sub" style={{ whiteSpace: "normal" }}>{[d.sub, more ? `and ${more} more with it` : "", `removed ${day(rows[0].removed_at)}`].filter(Boolean).join(" · ")}</div></div>
              <button className="btn sm" disabled={busy !== null} onClick={async () => { setBusy(batch); await putBack(batch); setBusy(null); }}>{busy === batch ? "…" : "Put back"}</button>
            </div>
          );
        })}
        {list.data && !list.data.length && <div className="empty"><b>Nothing removed</b>Things you take out will show up here.</div>}
        {!list.data && <div className="li muted">Checking…</div>}
      </div>
      {(list.data?.length ?? 0) >= SHOW && <p className="small muted">Showing the newest ones.</p>}
      {!!hidden.data?.length && (
        <details className="card">
          <summary className="li" style={{ cursor: "pointer" }}><b className="grow">Bills, goals, accounts and partners you hid ({hidden.data.length})</b></summary>
          <div className="row-list" style={{ borderTop: "1px solid var(--line)" }}>
            {hidden.data.map((h) => (
              <div key={h.id} className="li">
                <div className="grow"><div className="t">{plainName(h.name)}</div><div className="sub">{h.kind} · {day(h.archived_at)}</div></div>
                <button className="btn sm" disabled={busy !== null} onClick={async () => { setBusy(h.id); await bringBack(h.table, h.id, h.table === "pf_accounts" ? { name: plainName(h.name) } : {}); setBusy(null); }}>{busy === h.id ? "…" : "Put back"}</button>
              </div>
            ))}
          </div>
        </details>
      )}
      <p className="small muted">Bank downloads leave out purchases you removed, so a repeat doesn&apos;t come back. Deleted receipt photos are gone for good.</p>
    </div>
  );
}
