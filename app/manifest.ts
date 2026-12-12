import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Partnership & Finances", short_name: "P&F", start_url: "/", display: "standalone",
    background_color: "#EEF2F7", theme_color: "#0F7C6E",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
