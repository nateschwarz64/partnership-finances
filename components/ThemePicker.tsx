"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";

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
  const opts: [Pref, string, string][] = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "Match phone", "mobile"]];
  return (
    <div className="seg" role="group" aria-label="Light or dark" style={{ display: "flex" }}>
      {opts.map(([p, label, icon]) => (
        <button key={p} type="button" aria-pressed={pref === p} className={pref === p ? "on" : ""} onClick={() => pick(p)}
          style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, whiteSpace: "nowrap", minHeight: 40 }}>
          <Icon name={icon} size="sm" />{label}
        </button>
      ))}
    </div>
  );
}
