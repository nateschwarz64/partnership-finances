const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const money = (cents: number | null | undefined, whole = false) => (whole ? usd0 : usd).format(Math.abs(cents ?? 0) / 100);
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
export const monthLabel = (m: string) => new Date(`${m}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
// Today as YYYY-MM-DD in the phone's own time zone.
export const localToday = () => new Date().toLocaleDateString("en-CA");
export const shortDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const addMonths = (m: string, n: number) => { const d = new Date(`${m}T12:00:00`); d.setMonth(d.getMonth() + n); return monthKey(d); };
// Well-known stores whose bank wording varies a lot ("WAL-MART #3176", "WM SUPERCENTER", "Walmart Supercenter").
const BRANDS: [RegExp, string][] = [
  [/^(wal-?mart|wm supercenter|walmart)/, "Walmart"],
  [/^king soopers?\b.*fuel|^king soopers? fuel/, "King Soopers Fuel"],
  [/^king soopers?/, "King Soopers"],
  [/^costco gas/, "Costco Gas"],
  [/^costco/, "Costco"],
  [/^prime video/, "Prime Video"],
  [/^(amazon|amzn)/, "Amazon"],
  [/^chick-?fil-?a/, "Chick-fil-A"],
  [/^raising canes?/, "Raising Cane's"],
  [/^trader joe/, "Trader Joe's"],
  [/^in-n-out/, "In-N-Out"],
  [/^lowe'?s/, "Lowe's"],
  [/^(the )?home depot/, "Home Depot"],
  [/^target\b/, "Target"],
  [/^goodwill/, "Goodwill"],
  [/^netflix/, "Netflix"],
  [/^(hlu\*)?hulu/, "Hulu"],
  [/^apple\.com|^apple digital/, "Apple"],
  [/^openai/, "ChatGPT"],
  [/^microsoft/, "Microsoft 365"],
  [/^(bkg\*|booking|taxis on booking)/, "Booking.com"],
  [/^(the )?springs chur/, "The Springs Church"],
  [/^payment thank you/, "Card payment"],
  [/^chase credit crd/, "Chase card payment"],
  [/^funds transfer to brokerage/, "Transfer to brokerage"],
  [/^funds transfer from brokerage/, "Transfer from brokerage"],
  [/^venmo/, "Venmo"],
  [/^wci\*|waste ?connect/, "Waste Connections"],
  [/^superstar ?car ?wash/, "Superstar Car Wash"],
  [/^(n )?academy arc|^arc thrift/, "ARC Thrift"],
  [/^spo\*bj'?s ?velvet/, "BJ's Velvet Freeze"],
  [/^yates inc/, "Yates & Yates"],
  [/prkg metr|parking meter/, "Parking meter"],
  [/^blupeak fcu acctverify/, "BluPeak account check"],
];
const CITIES = /\s+(colo(rado)?\s*spr\w*|colo\s*sprngs\w*|denver|monument|seattle|pueblo|castle rock|fountain|kelly john|powers|austin blu|razor)\b.*$/i;

// "SQ *HOLD FAST COFFEE CO #12 DENVER CO" -> "Hold Fast Coffee Co"
export function payee(desc: string, memo?: string | null) {
  // BluPeak puts the real store in the memo and "ACH Withdrawal" in the description.
  const raw = (memo && /^(ach|pos|debit|withdrawal|deposit)\b/i.test(desc) ? memo : desc).trim();
  const low = raw.toLowerCase();
  for (const [re, name] of BRANDS) if (re.test(low)) return name;
  const zelle = low.match(/^zelle (from|to) (.+)/);
  if (zelle) return `Zelle ${zelle[1]} ${title(zelle[2])}`;
  let s = raw
    .replace(/^\d{3,}\s+/, "")                                   // "3965 EL POLLO LOCO"
    .replace(/^(sq|tst|sp|spo|pp|paypal|dd|py|ckc|sqc|par|tm)\s*\*\s*/i, "")  // card-processor prefixes
    .replace(/^google\s*\*\s*/i, "")
    .replace(/\s*~.*$/, "").replace(/\s*\(\d{4}-.*$/, "")
    .replace(/\s*#\s*\d.*$/, "").replace(/\*\s*\w*\d\w*$/, "")
    .replace(/\s+\d{2,}\b.*$/, "")                                // store numbers and what follows
    .replace(/\s+\d{6,}.*$/, "")
    .replace(CITIES, "")
    .replace(/\s+[A-Z]{2}$/, (m) => (raw.length > 18 ? "" : m))       // trailing state
    .replace(/[\s*\-.#]+$/, "").replace(/\s+(inc|llc|ltd)\.?$/i, "").trim();
  if (!s) s = raw;
  return s === s.toUpperCase() ? title(s) : s;
}
function title(s: string) {
  return s.toLowerCase().replace(/\b([a-z])([a-z']*)/g, (_, a: string, b: string) => a.toUpperCase() + b)
    .replace(/\bCo\b$/, "Co.");
}

// Accept "xfinity.com" as well as a full link; only http(s) links are kept.
export function cleanUrl(u?: string | null) {
  const t = u?.trim(); if (!t) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try { const x = new URL(full); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch { return null; }
}
export function siteName(u?: string | null) { const c = cleanUrl(u); return c ? new URL(c).hostname.replace(/^www\./, "") : ""; }
