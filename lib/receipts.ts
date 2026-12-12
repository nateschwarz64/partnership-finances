"use client";
import { supabase } from "@/lib/supabase";

export type Receipt = { id: string; path: string; taken_on: string; amount_cents: number | null; note: string | null; tx_id: string | null; created_at: string };
const BUCKET = "pf-receipts";

// Phone photos are several MB. Shrink them (usually 200-400 KB) so storage stays free, but keep
// long receipts tall enough to read: short side up to 1100px, long side up to 3000px.
export async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1100 / Math.min(img.width, img.height), 3000 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't read that photo"))), "image/jpeg", 0.8));
}

// A quick look at the photo: too dark, or soft enough that small print may not be readable.
export async function checkPhoto(file: File): Promise<{ dark: boolean; blurry: boolean }> {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 500 / Math.min(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d")!; ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const g = new Float32Array(w * h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) { g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; sum += g[i]; }
    const mean = sum / (w * h);
    // Sharpness: how much edges stand out (variance of the Laplacian).
    let n = 0, m = 0, m2 = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      n++; const d = v - m; m += d / n; m2 += d * (v - m);
    }
    return { dark: mean < 70, blurry: n > 0 && m2 / n < 40 };
  } catch { return { dark: false, blurry: false }; }
}

// Read the total from the photo, on the phone itself (free; downloads the reader once, about 5 MB).
export async function readTotal(file: File): Promise<number | null> {
  const { recognize } = await import("tesseract.js");
  const { data } = await recognize(await shrink(file), "eng");
  const amounts = (line: string) => [...line.matchAll(/(\d{1,4}(?:,\d{3})*[.,]\d{2})(?!\d)/g)].map((x) => Math.round(parseFloat(x[1].replace(/,(?=\d{3})/g, "").replace(",", ".")) * 100));
  const lines = data.text.split("\n");
  const pick = (re: RegExp) => { for (const l of lines) if (re.test(l)) { const a = amounts(l); if (a.length) return Math.max(...a); } return null; };
  return pick(/(?<!sub\s?)total|amount due|balance due/i) ?? pick(/total/i);
}

export async function saveReceipt(file: File, opts: { amount_cents?: number | null; taken_on?: string; note?: string; tx_id?: string | null }) {
  const blob = await shrink(file);
  const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.jpg`;
  const sb = supabase();
  const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
  if (up.error) throw up.error;
  const row: Record<string, unknown> = { path, amount_cents: opts.amount_cents ?? null, note: opts.note || null, tx_id: opts.tx_id ?? null };
  if (opts.taken_on) row.taken_on = opts.taken_on;
  const { data, error } = await sb.from("pf_receipts").insert(row).select().single();
  if (error) { await sb.storage.from(BUCKET).remove([path]); throw error; }
  return data as Receipt;
}

export async function receiptUrl(path: string) {
  const { data } = await supabase().storage.from(BUCKET).createSignedUrl(path, 600);
  return data?.signedUrl ?? null;
}

export async function deleteReceipt(r: Receipt) {
  const sb = supabase();
  await sb.storage.from(BUCKET).remove([r.path]);
  return sb.from("pf_receipts").delete().eq("id", r.id);
}
