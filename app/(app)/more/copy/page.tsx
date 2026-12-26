"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { copyName, lastCopy, makeCopy, markCopied, rowsIn, type Copy } from "@/lib/backup";
import { toast, toastError } from "@/lib/data";
import { shortDate } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { Icon } from "@/components/Icon";
import { MidnightCopy } from "@/components/MidnightCopy";

// Everything in the app as one file to keep, in case something ever goes wrong.
export default function SaveCopy() {
  const [copy, setCopy] = useState<Copy | null>(null);
  const [at, setAt] = useState<number | null>(null); // percent while reading
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => setLast(lastCopy()), []);

  async function make() {
    setAt(0); setCopy(null);
    try { setCopy(await makeCopy(supabase(), (n, of) => setAt(Math.round((100 * n) / of)))); }
    catch (e) { toastError(e); }
    setAt(null);
  }
  // Its own tap: phones only open the save sheet straight from one.
  async function save() {
    if (!copy) return;
    const file = new File([JSON.stringify(copy)], copyName(copy), { type: "application/json" });
    const phone = window.matchMedia("(pointer: coarse)").matches;
    if (phone && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); } catch { return; } // closed without saving
    } else {
      const url = URL.createObjectURL(file);
      const a = document.createElement("a"); a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    markCopied(); setLast(lastCopy()); toast("Copy saved");
  }

  return (
    <div style={{ maxWidth: 560, display: "grid", gap: 16 }}>
      <div><Link href="/more/" className="muted small">‹ More</Link><h1>Save a copy</h1>
        <p className="muted">Everything in the app in one file: partners, gifts, notes, purchases, budgets and bills. If something ever goes wrong, it can be put back from this file.</p></div>
      <section className="card card-pad" style={{ display: "grid", gap: 12 }}>
        {!copy ? <button className="btn pri" style={{ minHeight: 46 }} onClick={make} disabled={at !== null}><Icon name="download" />{at !== null ? `Getting everything… ${at}%` : "Make a copy"}</button>
          : <>
            <b><Icon name="check" size="sm" /> Ready: {rowsIn(copy).toLocaleString("en-US")} records</b>
            <button className="btn pri" style={{ minHeight: 46 }} onClick={save}><Icon name="download" />Save the file</button>
          </>}
        <p className="small muted">{last ? `Last saved from this device ${shortDate(last)}. ` : ""}Today reminds you after two weeks, unless the midnight copy is on.</p>
      </section>
      <MidnightCopy />
      <section className="card card-pad small" style={{ display: "grid", gap: 6 }}>
        <b>Good to know</b>
        <p>Keep it somewhere private, like your own Google Drive or computer. It has names and amounts in it, so don&apos;t email it or share it.</p>
        <p>Receipt photos aren&apos;t in the file. The purchases they belong to are.</p>
      </section>
    </div>
  );
}
