"use client";

import Link from "next/link";
import "@/features/legal/legal.css";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="legal-shell" id="main-content">
    <nav className="legal-nav" aria-label="Main navigation"><Link className="legal-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link></nav>
    <h1>Something went wrong.</h1>
    <p role="alert">This page didn’t load. If you were sending a request or paying, check My Jobs before you try again.</p>
    <p><button type="button" onClick={reset}>Try again</button></p>
    <p><Link href="/garage/jobs">Open My Jobs</Link></p>
    {error.digest && <p>Reference: {error.digest}</p>}
  </main>;
}
