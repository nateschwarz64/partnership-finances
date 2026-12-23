// Reads the monthly PDF Springs Church sends: a spreadsheet printed to PDF, one row per giver, whose last columns
// often run over onto their own pages. A PDF has no rows or columns, only bits of text at positions, so this puts
// the table back together from where things sit on the page. lib/pdf.ts gets the bits out of the file.
export type Bit = { x: number; y: number; w: number; size: number; text: string }; // y counts down from the top of the page
export type Giver = { last: string; first: string; amount_cents: number; email: string; phone: string; address: string; short: boolean }; // short: the PDF cuts their name off
export type SpringsReport = { month: string | null; total_cents: number | null; people: Giver[] };

const LABELS = {
  last: /^last( name)?$/, first: /^first( name)?$/, amount: /^(amount|total)$/, email: /^e-?mail( address)?$/, phone: /^(phone|mobile|cell)( number)?$/,
  street: /^(street|address)( address)?( 1)?$/, city: /^city$/, state: /^(state|st)$/, zip: /^(zip|postal)( ?code)?$/,
};
type Col = keyof typeof LABELS;
type Word = { x: number; end: number; y: number; size: number; text: string };
type Line = { y: number; size: number; words: Word[]; starts: number[] };
type Head = { y: number; cols: { col: Col; x: number; end: number }[] };
type Row = Partial<Record<Col, string>> & { y: number; size: number; cut?: boolean; short?: boolean };

const MONEY = /^\(?-?\$? ?[\d,]*\.\d\d\)?$|^\(?-?\$ ?[\d,]+\)?$/;
const PHONE = /(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]{0,2}\d{3}[-. ]?\d{4}(?!\d)/;

// How wide each letter is next to the others, near enough to say where a word starts inside a longer bit of text.
const wide = (c: string) => (/[ilj.,:;'|!]/.test(c) ? 0.25 : /[ ftrI()[\]/-]/.test(c) ? 0.32 : /[mwMW@%]/.test(c) ? 0.88 : /[A-Z&]/.test(c) ? 0.68 : 0.54);
function words(b: Bit): Word[] {
  const all = [...b.text].reduce((s, c) => s + wide(c), 0) || 1, k = b.w / all, out: Word[] = [];
  let x = b.x, cur: Word | null = null;
  for (const c of b.text) {
    const to = x + wide(c) * k;
    if (/\s/.test(c)) cur = null;
    else if (cur) { cur.text += c; cur.end = to; }
    else out.push((cur = { x, end: to, y: b.y, size: b.size, text: c }));
    x = to;
  }
  return out;
}

function lines(page: Bit[]): Line[] {
  const out: (Line & { bits: Bit[] })[] = [];
  for (const b of page.filter((b) => b.text.trim()).sort((a, b) => a.y - b.y)) {
    let l = out[out.length - 1];
    if (!l || b.y - l.y > Math.min(l.size, b.size) * 0.5) out.push((l = { y: b.y, size: b.size, words: [], starts: [], bits: [] }));
    l.bits.push(b);
  }
  for (const l of out) for (const b of l.bits.sort((a, b) => a.x - b.x)) { l.words.push(...words(b)); l.starts.push(b.x); }
  return out;
}

// The row of column names. "Last Name" may come as one bit, two, or joined to its neighbour.
function heading(ls: Line[]): Head | null {
  for (const l of ls) {
    const cols: Head["cols"] = [];
    for (let i = 0; i < l.words.length; i++) {
      for (const n of [3, 2, 1]) {
        const ws = l.words.slice(i, i + n), t = ws.map((w) => w.text).join(" ").toLowerCase();
        const col = ws.length === n && (Object.keys(LABELS) as Col[]).find((c) => LABELS[c].test(t) && !cols.some((x) => x.col === c));
        if (col) { cols.push({ col, x: ws[0].x, end: ws[n - 1].end }); i += n - 1; break; }
      }
    }
    // Most of the line has to be column names, so a title or a street called "State" isn't mistaken for it.
    if (cols.length >= 2 && cols.length * 2 >= l.words.length - cols.length) return { y: l.y, cols };
    if (cols.length === 1 && l.words.length === 1 && l === ls[0]) return { y: l.y, cols };
  }
  return null;
}

// Which column a stretch of text belongs to: the first one it sits under (long text runs over to the right), or else the closest.
const under = (h: Head, x: number, end: number) => (h.cols.find((c) => c.end > x && c.x < end)
  ?? h.cols.reduce((a, b) => (Math.max(b.x - end, x - b.end) < Math.max(a.x - end, x - a.end) ? b : a))).col;

function cells(l: Line, h: Head, lefts: Map<Col, number>): Row {
  const row: Row = { y: l.y, size: l.size }, em = l.size;
  const add = (c: Col, t: string) => { row[c] = row[c] ? `${row[c]} ${t}` : t; };
  const edges = [...lefts.values()], solo = (t: string) => MONEY.test(t) || t.includes("@") || t === "$";
  // A long name can be cut off right where the next column starts, which joins the two ("FitzgeralAnna"). Take them apart there.
  const ws = l.words.flatMap((w) => {
    const x = solo(w.text) ? undefined : edges.find((x) => w.x < x - em * 0.5 && w.end > x + em * 0.5);
    if (x === undefined) return [w];
    const guess = Math.round(((x - w.x) / (w.end - w.x)) * w.text.length);
    const at = [0, -1, 1, -2, 2].map((d) => guess + d).find((i) => i > 0 && i < w.text.length && /[A-Z\d(]/.test(w.text[i]) && !/[\s\d(]/.test(w.text[i - 1]));
    return at ? [{ ...w, text: w.text.slice(0, at), end: x }, { ...w, text: w.text.slice(at), x }] : [w];
  });
  // Break the line into stretches: at gaps, at a column's left edge, and around amounts and emails, which can sit right against each other.
  const parts: Word[] = [];
  ws.forEach((w, i) => {
    const p = parts[parts.length - 1], prev = ws[i - 1], gap = prev ? w.x - prev.end : 0;
    const edge = p && edges.some((x) => Math.abs(w.x - x) < em * 0.45 && p.x < x - em);
    if (!p || gap > em * 0.6 || gap < em * -0.3 || edge || solo(w.text) || solo(prev.text)) parts.push({ ...w });
    else { p.text += ` ${w.text}`; p.end = w.end; }
  });
  parts.forEach((p, i) => {
    // Text that stops exactly where the next column's starts was cut off there. (Text that's all there, but covered up, runs on past it.)
    const gap = parts[i + 1] ? parts[i + 1].x - p.end : Infinity, cut = gap > em * -0.3 && gap < em * 0.2;
    if (p.text.includes("@")) {
      const e = p.text.match(/[^\s@<>()]+@[^\s@()]+\.[a-z]{2,}/i)?.[0];
      if (e && !cut) add("email", e); // half an email is worse than none
      return;
    }
    if (h.cols.some((c) => c.col === "amount") && (MONEY.test(p.text) || p.text === "$")) return add("amount", p.text);
    const c = under(h, p.x, p.end), phone = (c === "email" || c === "phone") && p.text.match(PHONE)?.[0];
    if (phone) return add("phone", phone);
    if (c === "email") return;
    const over = edges.some((x) => p.x < x - em && p.end > x + em * 0.5) && gap > em * -0.3;
    if ((cut || over) && (c === "street" || c === "city")) row.cut = true;
    if (cut && (c === "last" || c === "first")) row.short = true;
    add(c, p.text);
  });
  return row;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NAMES = "\\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
export function monthIn(text: string, today: string): string | null {
  const at = (y: number | string, m: number) => `${y}-${String(m).padStart(2, "0")}-01`;
  const num = (n: string) => MONTHS.indexOf(n.slice(0, 3).toLowerCase()) + 1;
  let m = text.match(new RegExp(`${NAMES}[\\s,/-]*(?:\\d{1,2}(?:st|nd|rd|th)?[,\\s]+)?(20\\d\\d)`, "i"));
  if (m) return at(m[2], num(m[1]));
  if ((m = text.match(new RegExp(`${NAMES}[\\s-]*['’-]?(\\d\\d)\\b(?!\\s*[-–,])`, "i"))) && +m[2] >= 20) return at(`20${m[2]}`, num(m[1]));
  if ((m = text.match(/\b(0?[1-9]|1[0-2])\s*[/-]\s*(?:\d{1,2}\s*[/-]\s*)?(20\d\d)\b/))) return at(m[2], +m[1]);
  if ((m = text.match(/\b(20\d\d)[-/](0[1-9]|1[0-2])\b/))) return at(m[1], +m[2]);
  // Only a month name: the latest one that has started.
  const all = [...text.matchAll(new RegExp(NAMES, "gi"))];
  if (!all.length) return null;
  const n = num(all[all.length - 1][1]), y = +today.slice(0, 4);
  return at(n > +today.slice(5, 7) ? y - 1 : y, n);
}

export const centsIn = (t: string | undefined): number | null => {
  const s = (t ?? "").replace(/[\s$,]/g, "");
  const m = s.match(/^(\()?(-)?(\d*\.?\d+)\)?(-)?$/);
  return m ? Math.round(Number(m[3]) * 100) * (m[1] || m[2] || m[4] ? -1 : 1) : null;
};

export function readSprings(pages: Bit[][], today: string): SpringsReport {
  const all = pages.map(lines).filter((l) => l.length);
  if (!all.length) throw new Error("This PDF is only a picture, so the app can't read the names in it. Ask the church for the original file, or type the gifts in.");
  // A wide sheet prints its first columns on some pages and the rest on others, either all of one then all of the other, or in turn.
  const heads = all.map(heading), kinds: Head[] = [], sameAs = (a: Head, b: Head) => a.cols.map((c) => c.col).join() === b.cols.map((c) => c.col).join();
  for (const h of heads) if (h && !kinds.some((k) => sameAs(k, h))) kinds.push(h);
  const firsts = kinds.map((k) => heads.indexOf(k)), inTurn = all.length > kinds.length && firsts.every((p, i) => p === i) && kinds.length > 1;
  const main = kinds.findIndex((k) => k.cols.some((c) => c.col === "amount") && k.cols.some((c) => c.col === "last" || c.col === "first"));
  if (main < 0) throw new Error("This doesn't look like the Springs Church list (it needs Last Name, First Name and Amount at the top).");
  let last = main;
  const kindOf = all.map((_, i) => { const h = heads[i]; return h ? (last = kinds.findIndex((k) => sameAs(k, h))) : inTurn ? i % kinds.length : last; });

  const sheets = kinds.map((k, n) => {
    const mine = all.map((ls, i) => ({ ls, head: heads[i] })).filter((_, i) => kindOf[i] === n);
    const body = mine.map(({ ls, head }) => ls.filter((l) => !head || l.y > head.y));
    // Where each column's text really starts: the spot most rows share. A centred column name sits to the right of it.
    const lefts = new Map<Col, number>();
    for (const c of k.cols) {
      const count = new Map<number, number>();
      for (const l of body.flat()) for (const x of l.starts) if (under(k, x, x + l.size * 2) === c.col) count.set(Math.round(x), (count.get(Math.round(x)) ?? 0) + 1);
      const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
      lefts.set(c.col, best && best[1] > 1 ? best[0] : c.x);
    }
    return mine.map(({ head }, i) => ({ top: head?.y ?? 0, rows: body[i].map((l) => cells(l, k, lefts)) }));
  });

  // Put the other pages' columns back beside their rows: same page in order, same height on the page.
  const people: Giver[] = []; let total: number | null = null;
  sheets[main].forEach((page, i) => {
    const rows = page.rows;
    const near = (y: number, size: number, reach: number) => rows.filter((r) => Math.abs(r.y - y) < size * reach).sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
    sheets.forEach((s, n) => { if (n !== main && s[i]) for (const r of s[i].rows) { const to = near(r.y, r.size, 0.7); if (!to) continue; to.cut ||= r.cut; for (const c of Object.keys(LABELS) as Col[]) if (r[c]) to[c] ??= r[c]; } });
    for (const r of rows) {
      const label = `${r.last ?? ""} ${r.first ?? ""}`.trim(), cents = centsIn(r.amount);
      if (cents === null) {
        // The second line of a long address belongs to the row it's closest to.
        const to = !label && rows.filter((x) => x !== r && centsIn(x.amount) !== null).sort((a, b) => Math.abs(a.y - r.y) - Math.abs(b.y - r.y))[0];
        if (to && Math.abs(to.y - r.y) < r.size * 1.6) for (const c of ["street", "city"] as const) if (r[c]) to[c] = to.y < r.y ? `${to[c] ?? ""} ${r[c]}`.trim() : `${r[c]} ${to[c] ?? ""}`.trim();
      }
    }
    for (const r of rows) {
      const cents = centsIn(r.amount), label = `${r.last ?? ""} ${r.first ?? ""}`.trim();
      if (cents === null) continue;
      if (!label || /^(grand |sub ?)?totals?\b/i.test(label)) { total = cents; continue; }
      if (!cents) continue; // on the list, but gave nothing this month
      const place = [r.city, [r.state, r.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      people.push({ last: r.last ?? "", first: r.first ?? "", amount_cents: cents, email: r.email ?? "", phone: r.phone ?? "", address: r.cut ? "" : [r.street, place].filter(Boolean).join("\n"), short: !!r.short });
    }
  });
  const pageOne = all[kindOf.indexOf(main)], top = heads[kindOf.indexOf(main)];
  const title = pageOne.filter((l) => top && l.y < top.y).map((l) => l.words.map((w) => w.text).join(" ")).join(" ");
  return { month: monthIn(title, today), total_cents: total, people };
}
