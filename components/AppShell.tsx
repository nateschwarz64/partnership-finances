"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { refreshAll, useLoadProblem } from "@/lib/data";
import { Icon } from "./Icon";
import { Toaster } from "./ui";

// Four places, in the order the week flows: what's next, money, people, the rest.
const NAV = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/budget", label: "Budget", icon: "money" },
  { href: "/partners", label: "Partners", icon: "users" },
  { href: "/more", label: "More", icon: "more" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <>
      <nav className="top">
        <Link href="/" className="brand"><span className="logo"><Icon name="spark" size="sm" /></span>Partnership &amp; Finances</Link>
        <div className="tabs">
          {NAV.map((n) => <Link key={n.href} href={n.href} className={`tab ${on(n.href) ? "on" : ""}`}>{n.label}</Link>)}
        </div>
      </nav>
      <Loaded key={path}>{children}</Loaded>
      <nav className="bottom-nav">
        {NAV.map((n) => <Link key={n.href} href={n.href} className={on(n.href) ? "on" : ""}><span className="nav-ico"><Icon name={n.icon} /></span>{n.label}</Link>)}
      </nav>
      <Toaster />
    </>
  );
}

// When part of a page can't load, its totals and "all done" messages would be wrong. Say so instead of showing them,
// and keep trying: on a tap, when the phone is back online, and when the app is opened again.
function Loaded({ children }: { children: ReactNode }) {
  const problem = useLoadProblem();
  const [anyway, setAnyway] = useState(false);
  const [trying, setTrying] = useState(false);
  useEffect(() => {
    if (!problem) return;
    const again = () => { if (document.visibilityState === "visible") refreshAll(); };
    window.addEventListener("online", again); document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("online", again); document.removeEventListener("visibilitychange", again); };
  }, [problem]);
  function retry() { setTrying(true); refreshAll(); setTimeout(() => setTrying(false), 1500); }
  const again = <button className="btn sm" onClick={retry} disabled={trying}>{trying ? "Trying…" : "Try again"}</button>;
  return (
    <main className={`page ${problem === "missing" && !anyway ? "page-off" : ""}`}>
      {problem === "missing" && !anyway && (
        <div className="card load-note empty" role="status">
          <b>Couldn&apos;t load this page</b>
          <p>Nothing is lost. Check your internet, then try again.</p>
          <div className="btn-row" style={{ justifyContent: "center" }}>{again}<button className="btn ghost sm" onClick={() => setAnyway(true)}>Show what did load</button></div>
        </div>
      )}
      {(problem === "old" || (problem === "missing" && anyway)) && (
        <div className="banner load-note no-print" role="status">
          <span className="sub"><b>{problem === "old" ? "Couldn't refresh just now." : "Some of this page didn't load."}</b> {problem === "old" ? "This is what was here before, so it may be out of date." : "Totals and lists here may be wrong or missing things."}</span>{again}
        </div>
      )}
      {children}
    </main>
  );
}
