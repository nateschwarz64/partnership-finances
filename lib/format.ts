const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const money = (cents: number | null | undefined, whole = false) => (whole ? usd0 : usd).format(Math.abs(cents ?? 0) / 100);
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
export const monthLabel = (m: string) => new Date(`${m}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
export const shortDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const addMonths = (m: string, n: number) => { const d = new Date(`${m}T12:00:00`); d.setMonth(d.getMonth() + n); return monthKey(d); };
// "SQ *BLUE BOTTLE COFFEE #123 DENVER CO" -> "Blue Bottle Coffee"
export function payee(desc: string) {
  const s = desc.replace(/^(SQ|TST|SP|PP|PAYPAL|DD|PY)\s*\*\s*/i, "").replace(/[#*]\s*\d.*$/, "").replace(/\s{2,}.*$/, "").replace(/\b\d{3,}\b.*$/, "").trim() || desc;
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
