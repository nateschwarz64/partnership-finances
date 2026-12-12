import type { NextConfig } from "next";

// Static site for GitHub Pages at https://nateschwarz64.github.io/partnership-finances/
// (BASE_PATH is set by the deploy workflow; local dev runs at the root).
const basePath = process.env.BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  reactStrictMode: true,
};

export default nextConfig;
