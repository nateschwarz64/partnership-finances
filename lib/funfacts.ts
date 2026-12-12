// Light, true little facts about a purchase, from your own spending. No points, no scores.
export type FactLine = { payee_key: string; amount_cents: number; tx_date: string };
export type War = { id: string; name: string };
export type Contender = { war_id: string; label: string; match: string };

const ord = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const money = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString()}`;

export function factFor(tx: FactLine & { name: string }, lines: FactLine[], wars: War[], cons: Contender[]): string | null {
  const facts: string[] = [];
  const key = tx.payee_key;
  if (!key || tx.amount_cents >= 0) return tx.amount_cents > 0 ? "Money in! Always a good one to sort. 💸" : null;
  const month = tx.tx_date.slice(0, 7);
  const same = lines.filter((l) => l.payee_key === key);
  const thisMonth = same.filter((l) => l.tx_date.slice(0, 7) === month).sort((a, b) => a.tx_date.localeCompare(b.tx_date));
  const nth = thisMonth.findIndex((l) => l.tx_date === tx.tx_date && l.amount_cents === tx.amount_cents) + 1;
  if (nth >= 2) facts.push(`${ord(nth)} ${tx.name} trip this month.`);
  if (nth === 1 && same.length >= 5) facts.push(`First ${tx.name} trip of the month.`);
  const biggest = Math.min(...thisMonth.map((l) => l.amount_cents));
  if (thisMonth.length >= 3 && tx.amount_cents === biggest) facts.push(`Biggest ${tx.name} run this month (${money(tx.amount_cents)}).`);
  const smallest = Math.max(...same.map((l) => l.amount_cents));
  if (same.length >= 5 && tx.amount_cents === smallest) facts.push(`Your smallest ${tx.name} trip all year. Restraint! 👏`);
  if (same.length === 1) facts.push(`A new place! First time at ${tx.name} this year.`);

  // Wars: where this store stands this year.
  for (const c of cons.filter((c) => key.includes(c.match))) {
    const war = wars.find((w) => w.id === c.war_id);
    if (!war) continue;
    const year = tx.tx_date.slice(0, 4);
    const tally = cons.filter((x) => x.war_id === c.war_id)
      .map((x) => ({ label: x.label, n: lines.filter((l) => l.tx_date.startsWith(year) && l.payee_key.includes(x.match)).length }))
      .sort((a, b) => b.n - a.n);
    if (tally.length < 2) continue;
    const me = tally.find((t) => t.label === c.label)!;
    const top = tally[0], next = tally[1];
    if (top.label === c.label && top.n > next.n) facts.push(`${c.label} leads ${war.name} ${top.n} to ${next.n}. ⚔️`);
    else if (me.n > 0) facts.push(`${c.label} is chasing ${top.label} in ${war.name} (${me.n} to ${top.n}).`);
  }
  if (!facts.length) return null;
  // Same purchase, same fact each time you look at it.
  const h = [...(tx.tx_date + tx.amount_cents)].reduce((s, ch) => s + ch.charCodeAt(0), 0);
  return facts[h % facts.length];
}

const DONE = [
  "All sorted! Go enjoy your day. ☀️",
  "Inbox zero for your money. Nicely done.",
  "Every purchase has a home. 🏡",
  "Sorted! The budget thanks you.",
  "Done! That was faster than a Costco checkout line.",
  "All caught up. Treat yourselves (within budget 😉).",
];
export function doneLine(leaders: string[]) {
  const pool = [...DONE, ...leaders.map((l) => `All sorted! Meanwhile, ${l}`)];
  return pool[Math.floor(Math.random() * pool.length)];
}
