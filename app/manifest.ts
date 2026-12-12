import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Partnership & Finances", short_name: "P&F", start_url: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/`, display: "standalone",
    background_color: "#EEF2F7", theme_color: "#0F7C6E",
    icons: [
      { src: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icon.svg`, sizes: "any", type: "image/svg+xml" },
      { src: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icon-192.png`, sizes: "192x192", type: "image/png" },
      { src: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icon-512.png`, sizes: "512x512", type: "image/png" },
      { src: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
