"use client";
import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { href } from "@/lib/paths";

// The site is static, so the login check happens here in the browser.
// The data itself is protected in Supabase: without a household login every query returns nothing.
export function AuthGate({ children }: { children: ReactNode }) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    const sb = supabase();
    sb.auth.getSession().then(({ data }: { data: { session: unknown } }) => {
      if (data.session) setOk(true);
      else location.replace(href("/login/"));
    });
    const { data: sub } = sb.auth.onAuthStateChange((_e: string, session: unknown) => {
      if (!session) location.replace(href("/login/"));
    });
    return () => sub.subscription.unsubscribe();
  }, []);
  if (!ok) return <div className="page muted">Loading…</div>;
  return <>{children}</>;
}
