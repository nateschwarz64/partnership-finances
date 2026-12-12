"use client";
import { useEffect, useState } from "react";

type Pref = "light" | "dark" | "system";

export function applyTheme(p: Pref) {
  const dark = p === "dark" || (p === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

// Light, Dark, or match the phone's own setting (the default). Saved on this device.
export function ThemePicker() {
  const [pref, setPref] = useState<Pref>("system");
  useEffect(() => { setPref((localStorage.getItem("theme") as Pref) || "system"); }, []);
  function pick(p: Pref) {
    setPref(p);
    if (p === "system") localStorage.removeItem("theme"); else localStorage.setItem("theme", p);
    applyTheme(p);
  }
  const opts: [Pref, string][] = [["light", "☀️ Light"], ["dark", "🌙 Dark"], ["system", "📱 Match phone"]];
  return (
    <div className="btn-row" style={{ flexWrap: "wrap" }}>
      {opts.map(([p, label]) => <button key={p} className={`btn sm ${pref === p ? "pri" : ""}`} onClick={() => pick(p)}>{label}</button>)}
    </div>
  );
}
