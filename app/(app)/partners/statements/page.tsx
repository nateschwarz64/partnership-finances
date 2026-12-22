"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { matchPeriods } from "@/lib/statements";

type Stmt = { id: string; pay_date: string; gross_cents: number; fee_cents: number; net_pay_cents: number; from_aims_cents: number; reserve_balance_cents: number | null };

// Every expected AIMS statement for a year: which are in, which are still missing.
export default function Statements() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const stmts = useQuery<Stmt[]>(`statements:${year}`, (sb) => sb.from("pf_support_statements").select("*").gte("pay_date", `${year}-01-20`).lte("pay_date", `${year + 1}-01-20`).order("pay_date"));
  const today = new Date().toLocaleDateString("en-CA");
  const rows = matchPeriods(year, today, stmts.data ?? []);
  const missing = rows.filter((r) => !r.stmt);
  const got = rows.length - missing.length;
  const sum = (k: keyof Stmt) => rows.reduce((s, r) => s + (r.stmt ? Number(r.stmt[k] ?? 0) : 0), 0);

  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>{year} AIMS statements</h1>
        <p className="muted">{!stmts.data ? "Checking…" : `${got} of ${rows.length} in${missing.length ? ` · ${missing.length} missing` : " · all here 🎉"}`}</p>
      </div>
        <div className="btn-row"><button className="btn ghost sm" onClick={() => setYear(year - 1)}>‹ {year - 1}</button>{year < thisYear && <button className="btn ghost sm" onClick={() => setYear(year + 1)}>{year + 1} ›</button>}</div>
      </div>
      <Link href="/partners/missing/" className="small">Which monthly partners missed a gift? ›</Link>
      {missing.length > 0 && <Link href="/partners/import/" className="btn pri" style={{ justifySelf: "start" }}>Bring in the missing ones</Link>}
      {got > 0 && <div className="card" style={{ padding: 12 }}><span className="muted small">So far in {year}</span><br />
        <b>{money(sum("gross_cents"), true)}</b> donations · {money(sum("fee_cents"), true)} AIMS fee · {money(sum("from_aims_cents"), true)} from AIMS · <b>{money(sum("net_pay_cents"), true)}</b> pay</div>}
      <div className="card row-list">
        {rows.slice().reverse().map((r) => (
          <div key={r.label} className="li" style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ width: 22, textAlign: "center", color: r.stmt ? "var(--grn)" : "var(--amb)" }}>{r.stmt ? "✓" : "○"}</span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="t">{r.label} donations</div>
              <div className="sub">{r.stmt ? `Paid ${shortDate(r.stmt.pay_date)} · ${money(r.stmt.gross_cents)} donations · ${money(r.stmt.net_pay_cents)} pay${r.stmt.reserve_balance_cents != null ? ` · reserves ${money(r.stmt.reserve_balance_cents, true)}` : ""}` : `Missing (payday around ${shortDate(r.payday)})`}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
