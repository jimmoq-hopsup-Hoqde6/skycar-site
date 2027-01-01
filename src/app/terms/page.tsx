import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { agreedRefundsOn } from "@/domain/care/cancel-together.mjs";
import { rushOn } from "@/domain/care/needed.mjs";
import { autoFinishOn } from "@/domain/care/finish-job.mjs";
import { LegalPage } from "@/features/legal/legal-page";
import { PAY_WITHIN_MINUTES } from "@/domain/care/cleaning.mjs";
import { cleaningPricesOn } from "@/server/care/cleaning";
import { cleaningPlansOn } from "@/server/care/cleaning-plans";
import { payerLinksOn } from "@/domain/care/payer-link.mjs";
import { featureEnabled } from "@/server/env";

export const metadata: Metadata = { title: "Terms of service | Skycar", description: "How quotes, bookings, payments and refunds work with Skycar." };

// The commercial rules here follow docs/DECISIONS.md D-011 to D-027, and docs/GIFT_VOUCHERS.md. Change both together.
export default async function TermsPage() {
  await connection();
  return <LegalPage title="Terms of service" other={{ href: "/privacy", label: "Privacy" }}>
    <p>These terms apply when you use Skycar to ask for a car repair or clean. Nothing in them takes away your rights under Australian Consumer Law.</p>
    <h2>Estimates and quotes</h2>
    <p>An estimate from photos or selected damage is a guide only. It is not an offer. A technician reviews the job and confirms the price in a quote. The quote shows one total price in Australian dollars, including GST and Skycar’s service fee, and the date it expires.</p>
    <p>If the technician finds that the job is different from what was described, no extra work is done and no extra amount is charged unless you agree to a new quote first. You approve and pay for any extra work before it starts. If you say no, your original job stays at the price you accepted.</p>
    <h2>Booking</h2>
    <p>You choose a technician’s quote and then a time. If you pick one of the technician’s free times, we hold it for one hour and your booking is confirmed once you have paid. If you don’t pay in that hour, the time is released and you aren’t charged. If you suggest another time, the technician has to agree to it first. Skycar tells you when your booking is confirmed.</p>
    {cleaningPricesOn() && <p>Some technicians set their cleaning and detailing prices in advance. If you book one of those prices, the technician has already agreed to it, so your time is held straight away. Pay within {PAY_WITHIN_MINUTES} minutes to confirm it. If you don’t, the time is released, you aren’t charged, and you can choose another.</p>}
    {cleaningPlansOn() && <p>A regular cleaning plan is a reminder, not a subscription. Nothing is booked or charged until you book and pay for a clean yourself. There is no minimum, and you can skip a clean or stop the plan at any time. Each clean has the price shown when you book it.</p>}
    {rushOn(process.env) && <p>The 24-hour service is optional. Its extra is shown before you send your request and is part of each total price. If the work doesn’t start within 24 hours of your request, you don’t pay the extra. If you have already paid it, we refund it.</p>}
    <h2>Who does the work</h2>
    <p>You buy the service from Skycar. Technicians who run their own businesses carry it out for us. One of them, Mobile Car Scratch Repair Adelaide, belongs to Skycar’s founder. The same prices, guarantee and rights apply whoever does the work.</p>
    <h2>Paying</h2>
    <p>You pay the full price when you book, before the work starts. Stripe processes the payment to Skycar. We pay the technician only after the job is finished, as described below.</p>
    {payerLinksOn(process.env) && <p>You can ask someone else to pay by sending them your booking’s payment link. The booking stays yours: you agree on the time, look over the work and sign it off, and you can cancel it. They pay only the amount shown. If we refund the booking, the money goes back to the card they paid with.</p>}
    <h2>Checking the work</h2>
    <p>When the technician is done, look over the work, in daylight if you can, and the photos. Then sign off the work in your booking, or tell us what is wrong so the technician can come back. While an issue is open, the technician isn’t paid.</p>
    {autoFinishOn(process.env) && <p>If you do neither by the end of the next day, Adelaide time, the job finishes by itself and we pay the technician. We don’t do this while an issue is open. Your satisfaction guarantee and your rights under Australian Consumer Law stay the same.</p>}
    <h2>If something isn’t right</h2>
    <p>Report it from your booking or contact us. Our services come with guarantees that cannot be excluded under Australian Consumer Law, including that they are provided with due care and skill. If we don’t meet them, you may be entitled to have the problem fixed, a refund, or compensation, depending on how serious it is.</p>
    <p>Every service also has our <Link href="/guarantee">satisfaction guarantee</Link>, which adds to those rights.</p>
    <h2>What Skycar is responsible for</h2>
    <p>We are responsible to you for the service you buy from us, including when a technician carries it out. Nothing in these terms limits your rights under Australian Consumer Law, or our responsibility for injury or for damage caused by carelessness.</p>
    <p>We aren’t responsible for faults that were already in the car and couldn’t reasonably be seen before the work started, such as hidden rust or an earlier poor repair. If the technician finds one, they stop and show you before going on.</p>
    <h2>Cancelling and refunds</h2>
    <p>You can ask to cancel from your booking any time before the work starts. If you have already paid and the work hasn’t started, we refund the full amount. If we or the technician cancel, we refund the full amount.{agreedRefundsOn(process.env) && ' If you and the technician agree to cancel, before or during the work, the job stops and we refund everything you paid straight away.'} Refunds go back to the card you paid with. Only Skycar can issue them.</p>
    <h3>Stopping once the work has started</h3>
    <p>You can ask the technician to stop at any time. They make the car safe and take photos. A half-finished repair can leave a panel unpainted or unprotected. We don’t pay the technician while we look at what happened, and we give you an answer within 5 business days.</p>
    <p>If something was wrong with the work or it wasn’t safe, your rights under Australian Consumer Law apply, including a refund where you are entitled to one. If you changed your mind, we refund what you paid, less a fair amount for the work already done and the materials already used. We show you how we worked it out.</p>
    {featureEnabled("VOUCHERS") && <>
      <h2 id="gift-vouchers">Gift vouchers</h2>
      <ul>
        <li>A voucher pays for any Skycar repair or clean. Enter its code before you pay. If the job costs less, the rest stays on the voucher. If it costs more, you pay the difference by card.</li>
        <li>It works for 3 years after the day it was bought. The last day is shown on the voucher. What is left after that can’t be used.</li>
        <li>There are no fees, and you can’t top a voucher up.</li>
        <li>Anyone with the code can use the voucher, so treat it like cash. If you lose it, contact us and we’ll send it to the buyer again.</li>
        <li>If you change your mind, ask us within 30 days of buying it. If none of it has been used, we refund the card it was bought with.</li>
        <li>If we refund a booking paid with a voucher, that part goes back on the voucher, with at least 90 days left to use it. The rest goes back to your card.</li>
        <li>A voucher can’t be swapped for cash, except where the law says so.</li>
      </ul>
    </>}
    <h2>What we need from you</h2>
    <ul>
      <li>Accurate details and photos of a car or other item you own or are allowed to have repaired.</li>
      <li>Safe access to it at the agreed time and place. A car needs to be parked off the street, such as in a driveway or garage.</li>
      <li>A power point within 20 metres of the work. For cleaning and detailing, also a water tap we can use.</li>
      <li>Honest reviews, with no private details about anyone.</li>
    </ul>
    <h2>Your account</h2>
    <p>Keep your password to yourself and tell us if you think someone else has used your account. We may close an account that is used for fraud or abuse.</p>
    <h2>Changes and law</h2>
    <p>If we change these terms, the version in force when you book applies to that booking. South Australian law applies.</p>
  </LegalPage>;
}
