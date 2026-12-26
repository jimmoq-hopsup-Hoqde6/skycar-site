import Link from "next/link";
import "./auth-entry.css";
import { SkycarHome } from "@/components/skycar-logo";

export function AuthPage({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro: string; children?: React.ReactNode }) {
  return <main className="auth-shell">
    <nav className="auth-nav" aria-label="Main navigation"><SkycarHome/><Link href="/auth/sign-in">Sign in</Link></nav>
    <section className="auth-card">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      <p>{intro}</p>
      {children}
    </section>
  </main>;
}

export function AccountsClosed() {
  return <AuthPage eyebrow="SKYCAR ACCOUNTS" title="Not open just yet" intro="Skycar accounts are by invitation for now. You can still request a repair or clean without one.">
    <div className="auth-form"><Link href="/care/request">Request a service</Link></div>
  </AuthPage>;
}
