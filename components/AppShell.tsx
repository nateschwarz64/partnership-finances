"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { Toaster } from "./ui";

// Four places, in the order the week flows: what's next, money, people, the rest.
const NAV = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/budget", label: "Budget", icon: "money" },
  { href: "/partners", label: "Partners", icon: "users" },
  { href: "/overview", label: "Overview", icon: "file" },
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
      <main className="page">{children}</main>
      <nav className="bottom-nav">
        {NAV.map((n) => <Link key={n.href} href={n.href} className={on(n.href) ? "on" : ""}><Icon name={n.icon} />{n.label}</Link>)}
      </nav>
      <Toaster />
    </>
  );
}
