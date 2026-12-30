import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { SkycarHome } from "@/components/skycar-logo";
import { FilmPlayer } from "@/features/films/film-player";
import { howItWorksShown } from "@/server/films/how-it-works.mjs";
import "@/features/legal/legal.css";
import "@/features/films/film.css";

export const metadata: Metadata = { title: "How it works | Skycar", description: "From a photo of the damage to the finished repair.", robots: { index: false } };

export default async function HowItWorksPage() {
  await connection();
  if (!howItWorksShown(process.env)) notFound();
  return <main className="film-shell" id="main-content">
    <nav className="legal-nav" aria-label="Main navigation"><SkycarHome/><Link href="/">Back</Link></nav>
    <h1>How it works</h1>
    <p>50 seconds, with sound.</p>
    <FilmPlayer/>
    <p>The alert on the phone when a quote arrives is coming soon. For now, your quotes show in Skycar.</p>
  </main>;
}
