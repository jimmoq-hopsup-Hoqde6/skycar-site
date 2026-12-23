import Link from "next/link";
import "@/features/legal/legal.css";

export default function NotFound() {
  return <main className="legal-shell" id="main-content">
    <nav className="legal-nav" aria-label="Main navigation"><Link className="legal-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link></nav>
    <h1>We can’t find that page.</h1>
    <p>The link may be old or mistyped. Your bookings and Garage are not affected.</p>
    <p><Link href="/">Go to the home page</Link> or <Link href="/garage/jobs">open My Jobs</Link>.</p>
  </main>;
}
