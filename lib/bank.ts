// Reads Chase card, Schwab checking and BluPeak checking CSV exports.
// Ported from Home Base (Imports.gs) so import keys match the old app's: re-importing never duplicates.

export type BankRow = {
  key: string; account: string; date: string; post_date: string | null;
  amount_cents: number; description: string; memo: string | null;
};

// Commas, or tabs when the first line has more tabs than commas (a file saved as "tab separated").
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0];
  const sep = first.split("\t").length > first.split(",").length ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  const push = () => { row.push(field); field = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; push(); }
    else field += c;
  }
  push();
  return rows;
}

export function num(s: string | undefined): number {
  s = String(s ?? "").trim();
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s.replace(/[$\s]/g, ""));
  const n = Number(s.replace(/[^0-9.]/g, ""));
  return isNaN(n) ? 0 : neg ? -n : n;
}

// "12/01/2026", "12/1/26", "2026-12-01" -> "2026-12-01"
export function isoDate(s: string | undefined): string | null {
  s = String(s ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

const normDesc = (d: string) => String(d || "").toUpperCase().replace(/[\s*]+/g, " ").trim();

export type BankFile = { bank: "card" | "schwab" | "blupeak" | "checking"; account: string; rows: BankRow[] };

export function parseBankCsv(text: string): BankFile {
  const all = parseCsv(text);
  let hi = -1;
  for (let r = 0; r < Math.min(all.length, 10); r++) {
    const c = all[r].map((x) => x.trim());
    if (c.includes("Transaction Date") || c.includes("Posting Date") || (c.includes("Date") && (c.includes("Withdrawal") || c.includes("Amount Debit")))) { hi = r; break; }
  }
  if (hi < 0) throw new Error("This doesn't look like a Chase, Schwab or BluPeak download.");
  const h = all[hi].map((x) => x.trim());
  const items = all.slice(hi + 1).map((row) => Object.fromEntries(h.map((k, i) => [k, String(row[i] ?? "").trim()])) as Record<string, string>);
  const bank: BankFile["bank"] = h.includes("Transaction Date") ? "card" : h.includes("Posting Date") ? "checking" : h.includes("Amount Debit") ? "blupeak" : "schwab";
  const account = bank === "card" ? "Chase card" : bank === "schwab" ? "Schwab checking" : bank === "blupeak" ? "BluPeak checking" : "Chase checking";
  const seen: Record<string, number> = {};
  const rows: BankRow[] = [];
  for (const it of items) {
    const date = isoDate(bank === "card" ? it["Transaction Date"] : bank === "checking" ? it["Posting Date"] : it.Date);
    if (!date) continue;
    if (bank === "schwab" && /pending/i.test(it.Status || "")) continue; // pending rows change when they post
    const amount = bank === "schwab" ? num(it.Deposit) - Math.abs(num(it.Withdrawal))
      : bank === "blupeak" ? Math.abs(num(it["Amount Credit"])) - Math.abs(num(it["Amount Debit"])) : num(it.Amount);
    let description = it.Description || "";
    let memo = it.Memo || it["Check or Slip #"] || (it.CheckNumber ? `Check ${it.CheckNumber}` : "");
    if (bank === "blupeak") {
      // BluPeak puts the real payee in Memo and only "ACH Withdrawal" in Description.
      const m = it.Memo || "";
      description = m ? m.replace(/\b\d{6,}\b/g, " ").replace(/\s+/g, " ").trim() || it.Description : it.Description;
      if (!m && it["Check Number"]) description = `Check ${it["Check Number"]}`;
      memo = [m, it["Check Number"] ? `Check ${it["Check Number"]}` : ""].filter(Boolean).join(" · ");
    }
    const base = [bank, date, amount.toFixed(2), normDesc(description) + (bank === "blupeak" && it["Transaction Number"] ? ` ${it["Transaction Number"]}` : "")].join("|");
    seen[base] = (seen[base] || 0) + 1;
    rows.push({
      key: `${base}#${seen[base]}`, account, date,
      post_date: bank === "card" ? isoDate(it["Post Date"]) : null,
      amount_cents: Math.round(amount * 100), description, memo: memo || null,
    });
  }
  return { bank, account, rows };
}
