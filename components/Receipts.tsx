"use client";
import { useEffect, useRef, useState } from "react";
import { receiptUrl, saveReceipt } from "@/lib/receipts";
import { refreshAll, toast } from "@/lib/data";

const today = () => new Date().toLocaleDateString("en-CA");

// Snap a receipt right after buying. The amount is optional but lets it find its purchase.
export function SnapReceipt({ className = "btn" }: { className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(today());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  function pick(f: File | undefined) {
    if (!f) return;
    setFile(f); setPreview(URL.createObjectURL(f)); setAmount(""); setNote(""); setOn(today());
  }
  function close() { if (preview) URL.revokeObjectURL(preview); setFile(null); setPreview(null); if (input.current) input.current.value = ""; }
  async function save() {
    if (!file) return;
    setBusy(true);
    try {
      const cents = amount ? Math.round(parseFloat(amount.replace(/[$,]/g, "")) * 100) : null;
      const r = await saveReceipt(file, { amount_cents: cents && cents > 0 ? cents : null, taken_on: on, note });
      toast(r.tx_id ? "Saved and attached to its purchase" : cents ? "Saved. It'll attach when the purchase shows up" : "Saved");
      refreshAll(); close();
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }

  return (
    <>
      <button className={className} onClick={() => input.current?.click()}>🧾 Snap receipt</button>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {file && (
        <div className="scrim center" onClick={close}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>Receipt</h2><button className="btn ghost sm" onClick={close}>Close</button></header>
            <div className="body">
              {preview && <img src={preview} alt="Receipt" style={{ maxHeight: 260, objectFit: "contain", borderRadius: 8 }} />}
              <label className="small">Total on the receipt (optional, helps it find the purchase)
                <input className="input num" inputMode="decimal" placeholder="$0.00" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
              </label>
              <label className="small">Date<input className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></label>
              <label className="small">Note (optional)<input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Costco: food, diapers, a lamp" /></label>
            </div>
            <footer><button className="btn" onClick={close}>Cancel</button><button className="btn pri" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></footer>
          </div>
        </div>
      )}
    </>
  );
}

// Add a receipt straight to one purchase.
export function AttachReceipt({ txId, onDone }: { txId: string; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try { await saveReceipt(f, { tx_id: txId }); toast("Receipt added"); onDone(); } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }
  return (
    <>
      <button className="btn ghost sm" disabled={busy} onClick={(e) => { e.stopPropagation(); input.current?.click(); }}>{busy ? "Adding…" : "Add receipt"}</button>
      <input ref={input} type="file" accept="image/*" hidden onClick={(e) => e.stopPropagation()} onChange={(e) => pick(e.target.files?.[0])} />
    </>
  );
}

// The photo itself (signed link, good for 10 minutes).
export function ReceiptImage({ path, height = 320 }: { path: string; height?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { receiptUrl(path).then(setUrl); }, [path]);
  if (!url) return <div className="small muted">Loading receipt…</div>;
  return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Receipt" style={{ maxHeight: height, maxWidth: "100%", objectFit: "contain", borderRadius: 8 }} /></a>;
}

export function ViewReceipt({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setOpen(true); }}>🧾 Receipt</button>
      {open && (
        <div className="scrim center" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>Receipt</h2><button className="btn ghost sm" onClick={() => setOpen(false)}>Close</button></header>
            <div className="body"><ReceiptImage path={path} height={600} /></div>
          </div>
        </div>
      )}
    </>
  );
}
