import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { SkycarHome } from "@/components/skycar-logo";
import { agreedRefundsOn } from "@/domain/care/cancel-together.mjs";
import { autoFinishOn } from "@/domain/care/finish-job.mjs";
import { PaymentProtection } from "@/features/care/journey/payment-protection";
import "@/features/legal/legal.css";

export const metadata: Metadata = { title: "How you’re protected | Skycar", description: "Skycar holds your payment until the job is done." };

/** The same promises as next to the Pay button, for someone who hasn't booked yet. */
export default async function ProtectionPage() {
  await connection();
  return <main className="legal-shell" id="main-content">
    <nav className="legal-nav" aria-label="Main navigation"><SkycarHome/><Link href="/guarantee">Guarantee</Link></nav>
    <h1>How your money is protected</h1>
    <PaymentProtection heading={false} warranty={false} autoFinish={autoFinishOn(process.env)} agreedRefunds={agreedRefundsOn(process.env)}/>
    <p><Link href="/care/start">Book a service</Link></p>
  </main>;
}
