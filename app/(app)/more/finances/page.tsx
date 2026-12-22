"use client";
import Link from "next/link";
import { Overview } from "@/components/Overview";

// The report to talk through with someone or save as a PDF.
export default function Finances() {
  return <><Link href="/more/" className="muted small no-print">‹ More</Link><Overview /></>;
}
