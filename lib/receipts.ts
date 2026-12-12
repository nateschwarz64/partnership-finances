"use client";
import { supabase } from "@/lib/supabase";

export type Receipt = { id: string; path: string; taken_on: string; amount_cents: number | null; note: string | null; tx_id: string | null; created_at: string };
const BUCKET = "pf-receipts";

// Phone photos are several MB; shrink to ~1400px JPEG (usually 150-300 KB) so storage stays free.
export async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't read that photo"))), "image/jpeg", 0.72));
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
