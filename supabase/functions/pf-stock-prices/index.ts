// Today's stock prices for pf_stocks (the kids' shares). The app calls this when the money page opens.
// It acts only as the signed-in person: their own login reads the tickers and saves the prices, so the
// database's household rules decide what it can touch. No secret is kept here.
// Deploy: supabase functions deploy pf-stock-prices --no-verify-jwt (the database checks the login instead).

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Quote = { price: number; at: string };

// Yahoo's chart data first (stocks, funds and ETFs), then Stooq (US stocks and ETFs) if Yahoo says no.
async function yahoo(t: string): Promise<Quote | null> {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t)}?range=1d&interval=1d`,
    { headers: { "User-Agent": "Mozilla/5.0 (compatible; partnership-finances)" } });
  if (!r.ok) return null;
  const meta = (await r.json())?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  if (!(price > 0)) return null;
  return { price, at: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : new Date().toISOString() };
}
async function stooq(t: string): Promise<Quote | null> {
  const r = await fetch(`https://stooq.com/q/l/?s=${encodeURIComponent(t.toLowerCase().replace(/\./g, "-"))}.us&f=sd2t2c&h&e=csv`);
  if (!r.ok) return null;
  const [, line] = (await r.text()).trim().split(/\r?\n/);
  const [, date, , close] = (line ?? "").split(",");
  const price = Number(close);
  if (!(price > 0)) return null;
  // Stooq gives the day only: count it as that day's close (4 PM New York), or now if that close is still ahead.
  const close4pm = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T21:00:00Z`) : new Date();
  return { price, at: (close4pm > new Date() ? new Date() : close4pm).toISOString() };
}
async function quote(t: string): Promise<Quote | null> {
  try { const q = await yahoo(t); if (q) return q; } catch { /* try the next one */ }
  try { return await stooq(t); } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const auth = req.headers.get("Authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey) return reply({ error: "Sign in first" }, 401);
  const headers = { apikey, Authorization: auth, "Content-Type": "application/json" };

  const list = await fetch(`${SUPABASE_URL}/rest/v1/pf_stocks?select=ticker`, { headers });
  if (!list.ok) return reply({ error: "Couldn't read the stocks" }, list.status);
  const tickers = [...new Set(((await list.json()) as { ticker: string }[]).map((r) => r.ticker))];

  const updated: string[] = [], missed: string[] = [];
  await Promise.all(tickers.map(async (t) => {
    const q = await quote(t);
    if (!q) { missed.push(t); return; }
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/pf_set_stock_price`, { method: "POST", headers, body: JSON.stringify({ p_ticker: t, p_price: q.price, p_at: q.at }) });
    (r.ok ? updated : missed).push(t);
  }));
  return reply({ updated, missed });
});
