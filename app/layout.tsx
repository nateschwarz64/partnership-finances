import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Partnership & Finances",
  description: "Our partners and our monthly budget, in one place.",
  appleWebApp: { capable: true, title: "P&F", statusBarStyle: "default" },
};
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#FFFFFF" }, { media: "(prefers-color-scheme: dark)", color: "#1A2336" }],
};

// Sets light/dark before first paint so there's no flash.
// When matching the phone, it also follows the phone switching between light and dark.
const themeScript = `try{var m=matchMedia('(prefers-color-scheme: dark)');var f=function(){var p=localStorage.getItem('theme')||'system';var d=p==='dark'||(p!=='light'&&m.matches);document.documentElement.dataset.theme=d?'dark':'light'};f();m.addEventListener('change',f)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" />
        <style>{`:root{--font-ui:"Manrope"}`}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
