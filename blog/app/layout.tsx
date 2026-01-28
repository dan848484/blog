import "./global.css";
import type { Metadata } from "next";
import localFont from "next/font/local";
import { Navbar } from "./components/nav";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import Footer from "./components/footer";
import { baseUrl } from "./sitemap";

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: {
    default: "Dan's Blog",
    template: "%s | Dan's Blog",
  },
  description: "Dan's blog",
  openGraph: {
    title: "Dan's Blog",
    description: "Dan's blog",
    url: baseUrl,
    siteName: "Dan's Blog",
    locale: "en_US",
    type: "website",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

// Path rules:
// - Files in `public/` are served at the site root. URL access is `/fonts/YourFont.woff2`.
// - `next/font/local` expects a filesystem path relative to this file, not a URL.
// - From `app/layout.tsx`, reference fonts in `public/fonts` via `../public/fonts/...`.
//   (Alternatively, move fonts to `app/fonts` and reference `./fonts/...`.)
const lineSeed = localFont({
  src: [
    {
      path: "./public/fonts/LINESeedJP_OTF_Bd.woff2",
      weight: "700",
      style: "normal",
    },
    {
      path: "./public/fonts/LINESeedJP_OTF_Eb.woff2",
      weight: "800",
      style: "normal",
    },
    {
      path: "./public/fonts/LINESeedJP_OTF_Rg.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./public/fonts/LINESeedJP_OTF_Th.woff2",
      weight: "300",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-line-seed",
});

const cx = (...classes) => classes.filter(Boolean).join(" ");

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={cx("text-black bg-white dark:text-white dark:bg-black", lineSeed.variable)}>
      <body className="antialiased max-w-xl mx-4 mt-8 lg:mx-auto">
        <main className="flex-auto min-w-0 mt-6 flex flex-col px-2 md:px-0">
          <Navbar />
          {children}
          <Footer />
          <Analytics />
          <SpeedInsights />
        </main>
      </body>
    </html>
  );
}
