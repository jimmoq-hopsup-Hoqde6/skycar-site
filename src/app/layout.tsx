import type { Metadata, Viewport } from "next";
import { AppDock } from "@/components/app-dock";
import { OPENING_SCRIPT } from "@/features/opening/launch";
import { Opening } from "@/features/opening/opening";
import { ReplyNote } from "@/features/care/replies/reply-note";
import "./globals.css";
import "./ui-polish.css";
import "./finish.css";
export const metadata: Metadata = { title: "Skycar", description: "The digital home for your car.", applicationName: "Skycar", appleWebApp: { capable: true, title: "Skycar", statusBarStyle: "black-translucent" }, formatDetection: { telephone: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#060708" };
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) { return <html lang="en" suppressHydrationWarning><body><script dangerouslySetInnerHTML={{ __html: OPENING_SCRIPT }}/>{children}<AppDock /><ReplyNote /><Opening /></body></html>; }
