import type { Bit } from "./springs";

// Pulls the text out of a PDF on this device, with where each bit sits on the page. Only loaded when a PDF is picked.
// The "legacy" build is the one that runs on older iPhones.
export async function pdfText(file: Blob): Promise<Bit[][]> {
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
  try {
    pdf.GlobalWorkerOptions.workerPort = worker;
    return await bitsIn(pdf, new Uint8Array(await file.arrayBuffer()));
  } finally { pdf.GlobalWorkerOptions.workerPort = null; worker.terminate(); }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function bitsIn(pdf: any, data: Uint8Array): Promise<Bit[][]> {
  const doc = await pdf.getDocument({ data }).promise;
  const pages: Bit[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), turn = page.getViewport({ scale: 1 }).transform; // a page printed sideways reads the right way up
    const { items } = await page.getTextContent();
    pages.push(items.filter((i: { str?: string }) => i.str?.trim()).map((i: { str: string; width: number; transform: number[] }) => {
      const t = pdf.Util.transform(turn, i.transform) as number[];
      return { x: t[4], y: t[5], w: i.width, size: Math.hypot(t[2], t[3]) || 10, text: i.str };
    }));
  }
  return pages;
}
