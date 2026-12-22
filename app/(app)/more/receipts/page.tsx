"use client";
import Link from "next/link";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import { deleteReceipt, type Receipt } from "@/lib/receipts";
import { ReceiptImage, SnapReceipt } from "@/components/Receipts";

type Row = Receipt & { tx: { payee_key: string; description: string; memo: string | null; amount_cents: number; tx_date: string } | null };

// Every saved receipt, newest first, with the purchase it attached to (if it has found one yet).
export default function Receipts() {
  const store = useStoreNames();
  const list = useQuery<Row[]>("receipts_all", (sb) => sb.from("pf_receipts")
    .select("*,tx:pf_transactions!pf_receipts_tx_id_fkey(payee_key,description,memo,amount_cents,tx_date)").order("created_at", { ascending: false }).limit(200));
  async function remove(r: Row) {
    if (!window.confirm("Delete this receipt photo? The photo can't be brought back.")) return;
    list.set((list.data ?? []).filter((x) => x.id !== r.id));
    const { error } = await deleteReceipt(r);
    if (error) { toastError(error); list.reload(); } else { toast("Deleted"); refreshAll(); }
  }
  const rows = list.data ?? [];
  return (
    <>
      <div className="page-head"><div><h1>Receipts</h1><p className="muted">Optional. Snap one when it helps, like a Costco run you&apos;ll split.</p></div><SnapReceipt /></div>
      <div className="card row-list">
        {rows.map((r) => (
          <div key={r.id} className="li" style={{ alignItems: "flex-start", gap: 12 }}>
            <div style={{ width: 90, flex: "none" }}><ReceiptImage path={r.path} height={110} /></div>
            <div className="grow">
              <div className="t">{r.tx ? store.name(r.tx) : "Waiting for its purchase"}</div>
              <div className="sub">
                {r.tx ? `${shortDate(r.tx.tx_date)} · ${money(r.tx.amount_cents)}` : `${shortDate(r.taken_on)}${r.amount_cents ? ` · ${money(r.amount_cents)}` : " · no total typed"}`}
                {r.note ? ` · ${r.note}` : ""}
              </div>
            </div>
            <button className="btn ghost sm" onClick={() => remove(r)}>Delete</button>
          </div>
        ))}
        {list.data && !rows.length && <div className="empty"><b>No receipts yet</b>Tap Snap receipt after a purchase. It attaches itself when the bank line arrives.</div>}
      </div>
      <p className="small muted"><Link href="/more/">Back to More</Link></p>
    </>
  );
}
