import Link from "next/link";
import { SignOutForm } from "@/features/auth/auth-entry";
import { SkycarHome } from "@/components/skycar-logo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign out | Skycar" };

export default function SignOutPage() {
  return <main className="auth-shell">
    <nav className="auth-nav" aria-label="Main navigation"><SkycarHome/><Link href="/garage">Garage</Link></nav>
    <section className="auth-card">
      <p className="eyebrow">YOUR ACCOUNT</p>
      <h1>Sign out</h1>
      <p>This signs you out on this device only. Your cars and jobs stay saved in your account.</p>
      <SignOutForm />
    </section>
  </main>;
}
