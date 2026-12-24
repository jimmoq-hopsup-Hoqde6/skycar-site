import Link from "next/link";
import { SkycarLogo } from "@/components/skycar-logo";
import { SignInForm } from "@/features/auth/auth-entry";
import { featureEnabled } from "@/server/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in | Skycar" };

type Props = { searchParams: Promise<{ next?: string | string[] }> };

export default async function SignInPage({ searchParams }: Props) {
  const next = (await searchParams).next;
  const accountsOpen = featureEnabled("ACCOUNTS");
  return <main className="auth-shell">
    <nav className="auth-nav" aria-label="Main navigation"><Link className="auth-wordmark" href="/" aria-label="Skycar home"><SkycarLogo/></Link><Link href="/garage">Garage</Link></nav>
    <section className="auth-card">
      <p className="eyebrow">{accountsOpen ? "WELCOME BACK" : "PRIVATE TEST ACCESS"}</p>
      <h1>Sign in to Skycar</h1>
      <p>Your Garage, photos and service requests are private to the signed-in account.</p>
      <SignInForm nextPath={next} accountsOpen={accountsOpen} />
      <p className="auth-boundary"><Link href="/auth/sign-out">Already signed in? Sign out on this device.</Link></p>
    </section>
  </main>;
}
