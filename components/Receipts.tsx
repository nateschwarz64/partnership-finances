"use client";
import { useEffect, useRef, useState } from "react";
import { checkPhoto, readTotal, receiptUrl, saveReceipt } from "@/lib/receipts";
import { refreshAll, toast } from "@/lib/data";
import { Icon } from "./Icon";

const today = () => new Date().toLocaleDateString("en-CA");

// The photo you just took, big enough to judge, with a gentle note if it looks dark or blurry.
function PhotoCheck({ file, url, onRetake }: { file: File; url: string; onRetake: () => void }) {
  const [q, setQ] = useState<{ dark: boolean; blurry: boolean } | null>(null);
  useEffect(() => { let on = true; setQ(null); checkPhoto(file).then((r) => on && setQ(r)); return () => { on = false; }; }, [file]);
  const issue = q?.dark ? "This looks a bit dark." : q?.blurry ? "This might be a little blurry." : null;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <a href={url} target="_blank" rel="noreferrer" title="See it full size">
        <img src={url} alt="Receipt" style={{ width: "100%", maxHeight: "50vh", objectFit: "contain", borderRadius: 8, background: "var(--bg)" }} />
      </a>
      <div className="small muted">Tap the photo to zoom in and check the total and the store name are readable.</div>
      {issue && <div className="small" style={{ background: "var(--amb-s)", borderRadius: 10, padding: "6px 10px" }}>
        {issue} Retake it if the total is hard to read. <button className="btn sm" onClick={onRetake}>📷 Retake</button></div>}
      {q && !issue && <div className="small" style={{ color: "var(--grn)" }}>✓ Looks clear</div>}
    </div>
  );
}

// Snap a receipt right after buying. The amount is optional but lets it find its purchase.
export function SnapReceipt({ className = "btn", compact = false }: { className?: string; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(today());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);

  function pick(f: File | undefined) {
    if (!f) return;
    const retake = !!file;
    if (preview) URL.revokeObjectURL(preview);
    setFile(f); setPreview(URL.createObjectURL(f));
    if (!retake) { setAmount(""); setNote(""); setOn(today()); }
    if (input.current) input.current.value = "";
  }
  async function readIt() {
    if (!file) return;
    setReading(true);
    try {
      const c = await readTotal(file);
      if (c) { setAmount((c / 100).toFixed(2)); toast("Found the total. Check it matches the receipt"); }
      else toast("Couldn't find the total. Type it in, or skip it");
    } catch { toast("Couldn't read it this time. Type the total, or skip it"); }
    setReading(false);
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
      {compact
        ? <button className="btn icon" aria-label="Snap a receipt" title="Snap a receipt" onClick={() => input.current?.click()}><Icon name="camera" /></button>
        : <button className={className} onClick={() => input.current?.click()}>🧾 Snap receipt</button>}
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {file && (
        <div className="scrim center" onClick={close}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>Receipt</h2><button className="btn ghost sm" onClick={close}>Close</button></header>
            <div className="body">
              {preview && <PhotoCheck file={file} url={preview} onRetake={() => input.current?.click()} />}
              <label className="small">Total on the receipt (optional, helps it find the purchase)
                <input className="input num" inputMode="decimal" placeholder="$0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              {!amount && <button className="btn ghost sm" style={{ justifySelf: "start" }} disabled={reading} onClick={readIt}>{reading ? "Reading the receipt…" : "🔎 Read the total for me"}</button>}
              <label className="small">Date<input className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></label>
              <label className="small">Note (optional)<input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Costco: food, diapers, a lamp" /></label>
            </div>
            <footer><button className="btn" onClick={() => input.current?.click()}>Retake</button><button className="btn pri" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></footer>
          </div>
        </div>
      )}
    </>
  );
}

// Add a receipt straight to one purchase: check the photo, then save.
export function AttachReceipt({ txId, onDone }: { txId: string; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  function pick(f: File | undefined) {
    if (!f) return;
    if (url) URL.revokeObjectURL(url);
    setFile(f); setUrl(URL.createObjectURL(f));
    if (input.current) input.current.value = "";
  }
  function close() { if (url) URL.revokeObjectURL(url); setFile(null); setUrl(null); }
  async function save() {
    if (!file) return;
    setBusy(true);
    try { await saveReceipt(file, { tx_id: txId }); toast("Receipt added"); onDone(); close(); } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }
  return (
    <>
      <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); input.current?.click(); }}>Add receipt</button>
      <input ref={input} type="file" accept="image/*" hidden onClick={(e) => e.stopPropagation()} onChange={(e) => pick(e.target.files?.[0])} />
      {file && url && (
        <div className="scrim center" onClick={(e) => { e.stopPropagation(); close(); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>Receipt</h2><button className="btn ghost sm" onClick={close}>Close</button></header>
            <div className="body"><PhotoCheck file={file} url={url} onRetake={() => input.current?.click()} /></div>
            <footer><button className="btn" onClick={() => input.current?.click()}>Retake</button><button className="btn pri" disabled={busy} onClick={save}>{busy ? "Saving…" : "Use this photo"}</button></footer>
          </div>
        </div>
      )}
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
