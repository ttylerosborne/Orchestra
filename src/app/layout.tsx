import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, DM_Sans, Geist_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { COLORS_COOKIE, colorSet } from "@/lib/colors";
import { OWNER_TZ } from "@/lib/dates";
import { startupImage } from "@/lib/launch-screens";
import "./globals.css";

const body = DM_Sans({ variable: "--font-body", subsets: ["latin"] });
const display = Bricolage_Grotesque({ variable: "--font-display-face", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], preload: false }); // few pages show code, so it loads when one does

export const metadata: Metadata = {
  title: { default: "Orchestra", template: "%s · Orchestra" },
  description: "Tasks, docs and messages shared between Tyler and his agents.",
  manifest: "/manifest.webmanifest",
  applicationName: "Orchestra",
  appleWebApp: { capable: true, title: "Orchestra", statusBarStyle: "default", startupImage },
  // Next.js writes only the newer name of this tag, and launch screens on the iPhone need the old one.
  other: { "apple-mobile-web-app-capable": "yes" },
  icons: { icon: "/favicon.png", apple: "/apple-touch-icon.png" },
  robots: { index: false, follow: false },
};

async function colors() {
  return colorSet((await cookies()).get(COLORS_COOKIE)?.value);
}

export async function generateViewport(): Promise<Viewport> {
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: (await colors()).ground,
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-tz={OWNER_TZ} data-colors={(await colors()).id} className={`${body.variable} ${display.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
