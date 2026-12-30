"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { money, monthLabel } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";

type Who = { partner_id: string; since: string; gifts?: number; years?: number };
export type Gratitude = {
  given_cents: number; gifts: number; givers: number; since: string | null; best_month: { month: string; cents: number } | null;
  new_this_year: number; longest: Who[]; anniversaries: Who[]; prays: number; churches: number; gift_cards: number; gift_card_cents: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Reasons to be grateful: everything partners have done for us, all time. Every gift brought in counts, so it grows when older giving is brought in.
export function GratitudeCard({ partners, households }: { partners: Partner[]; households: { id: string; name: string }[] }) {
  const q = useQuery<Gratitude | null>("gratitude", (sb) => sb.rpc("pf_gratitude"));
  const [more, setMore] = useState(false);
  const g = q.data;
  if (!g || !g.gifts) return null;
  const byId = new Map(partners.map((p) => [p.id, p]));
  const hh = new Map(households.map((h) => [h.id, h.name]));
  // One line per household, named the way the partner list names it.
  const people = (xs: Who[]) => {
    const seen = new Set<string>(), out: (Who & { name: string })[] = [];
    for (const x of xs) {
      const p = byId.get(x.partner_id);
      if (!p) continue;
      const key = p.household_id && hh.get(p.household_id) ? p.household_id : p.id;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...x, name: key === p.id ? pname(p) : hh.get(key)! });
    }
    return out;
  };
  const longest = people(g.longest).slice(0, more ? 12 : 5);
  const anniversaries = people(g.anniversaries);
  const year = new Date().getFullYear();
  const since = (d: string) => monthLabel(d.slice(0, 7) + "-01");
  const Row = ({ icon, children }: { icon: string; children: React.ReactNode }) => (
    <div className="li" style={{ display: "flex", gap: 12, alignItems: "center" }}><span style={{ fontSize: 22 }}>{icon}</span><div className="grow" style={{ minWidth: 0 }}>{children}</div></div>
  );

  return (
    <div className="card row-list">
      <div className="li"><b>💛 Reasons to be grateful</b><div className="sub">Everything partners have done for us{g.since ? `, since ${since(g.since)}` : ""}</div></div>
      <Row icon="🎁">
        <div className="t"><b>{money(g.given_cents, true)}</b> given in all</div>
        <div className="sub">{plural(g.gifts, "gift")} from {plural(g.givers, "person", "people")}{g.best_month ? ` · best month ${monthLabel(g.best_month.month)}, ${money(g.best_month.cents, true)}` : ""}</div>
      </Row>
      {anniversaries.length > 0 && (
        <Row icon="🎉">
          <div className="t">Giving anniversaries this month</div>
          <div className="sub">{anniversaries.map((a, i) => <span key={a.partner_id}>{i ? ", " : ""}<Link href={`/partners/p/?id=${a.partner_id}`}>{a.name}</Link> ({plural(a.years ?? 0, "year")})</span>)}</div>
        </Row>
      )}
      {g.prays > 0 && <Row icon="🙏"><div className="t">{plural(g.prays, "person", "people")} pray for us</div>{g.churches > 0 && <div className="sub">and partners from {plural(g.churches, "church", "churches")}</div>}</Row>}
      {g.new_this_year > 0 && <Row icon="🌱"><div className="t">{plural(g.new_this_year, "new giver")} in {year}</div><div className="sub">Gave for the first time this year</div></Row>}
      {g.gift_cards > 0 && <Row icon="💳"><Link href="/partners/gift-cards/" style={{ color: "inherit" }}><div className="t">{plural(g.gift_cards, "gift card")}, {money(g.gift_card_cents, true)}</div><div className="sub">Given to us over the years ›</div></Link></Row>}
      {longest.length > 0 && (
        <div className="li" style={{ display: "grid", gap: 4 }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}><span style={{ fontSize: 22 }}>🌳</span><div className="grow"><div className="t">Faithful the longest</div><div className="sub">Still giving, by when they first gave</div></div></div>
          {longest.map((x) => (
            <Link key={x.partner_id} href={`/partners/p/?id=${x.partner_id}`} className="small" style={{ display: "flex", justifyContent: "space-between", gap: 8, paddingLeft: 34, color: "inherit" }}>
              <span>{x.name}</span><span className="muted">since {since(x.since)}</span>
            </Link>
          ))}
          {people(g.longest).length > 5 && <button className="linklike small" style={{ justifySelf: "start", paddingLeft: 34 }} onClick={() => setMore(!more)}>{more ? "Show less" : "Show more"}</button>}
        </div>
      )}
    </div>
  );
}
