// Full URL path inside the site (GitHub Pages serves it under /partnership-finances).
export const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
export const href = (p: string) => `${BASE}${p}`;
