// Same Supabase project as Home HQ (one household login for both apps).
// The publishable key is meant to be public: row-level security in the
// database is what protects the data. Env vars override these if set.
export const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://ynurynrgairthticokox.supabase.co";
export const SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_5kDbwoCegVL5Jrzv7SkZDg_CYIU4DJz";
