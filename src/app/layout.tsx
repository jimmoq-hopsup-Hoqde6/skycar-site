import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AppDock } from "@/components/app-dock";
import { OPENING_SCRIPT } from "@/features/opening/launch";
import { Opening } from "@/features/opening/opening";
import { ReplyNote } from "@/features/care/replies/reply-note";
import "./globals.css";
import "./ui-polish.css";
import "./finish.css";
// Phones don't have Inter, so it comes with the app: every phone shows the same letters.
const inter = localFont({ src: "./fonts/inter-latin.woff2", weight: "100 900", variable: "--font-inter", display: "swap", fallback: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"] });
export const metadata: Metadata = { title: "Skycar", description: "The digital home for your car.", applicationName: "Skycar", appleWebApp: { capable: true, title: "Skycar", statusBarStyle: "black-translucent" }, formatDetection: { telephone: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#060708" };
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) { return <html lang="en" className={inter.variable} suppressHydrationWarning><body><script dangerouslySetInnerHTML={{ __html: OPENING_SCRIPT }}/>{children}<AppDock /><ReplyNote /><Opening /></body></html>; }
