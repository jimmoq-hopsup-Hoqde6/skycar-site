import { customerRewardOn, packOn } from '@/domain/goals/pack.mjs';
import { googleReviewUrl } from "@/domain/care/google-review.mjs";
import type { Metadata } from "next";
import { connection } from "next/server";
import { lookupKeepDays } from "@/server/vehicle/lookup-results";
import { carScanMode } from "@/server/vehicle/identify-http";
import { cleaningPricesOn } from "@/server/care/cleaning";
import { cleaningPlansOn } from "@/server/care/cleaning-plans";
import { invoicesOn } from "@/server/care/invoices";
import { payerLinksOn } from "@/domain/care/payer-link.mjs";
import { featureEnabled } from "@/server/env";
import { LegalPage } from "@/features/legal/legal-page";
import { vouchersOnSale } from "@/server/vouchers/vouchers";
import { referralsOn } from "@/server/referrals/settings.mjs";
import { rewardsTeaserOn } from "@/server/rewards/early-access-http.mjs";
import { weatherMode } from "@/server/weather/met";
import { technicianPhoneMode } from "@/server/auth/sign-in-code.mjs";
import { googleCalendarMode } from "@/server/google/settings.mjs";
import { photoScanEnabled } from "@/server/quoting/photo-scan-http";

export const metadata: Metadata = { title: "Privacy | Skycar", description: "How Skycar collects, uses and protects your details." };

export default async function PrivacyPage() {
  await connection();
  const guestGarage = featureEnabled("ACCOUNTS");
  const keepDays = lookupKeepDays();
  const carLookup = carScanMode() === "on", googleCalendar = googleCalendarMode() === "on", textCodes = technicianPhoneMode() === "on";
  return <LegalPage title="Privacy" other={{ href: "/terms", label: "Terms of service" }}>
    <p>This page explains what Skycar collects when you ask for a repair or clean, why we need it, and who sees it.</p>
    <h2>What we collect</h2>
    <ul>
      <li>Your name, email, phone number, suburb and postcode.</li>
      <li>Your car’s details, and its registration if you save it in your Garage. Also anything else you choose to keep there: kilometres, services, rego and insurance dates, your insurer, VIN, reminders, notes, photos and documents. Technicians don’t see these.</li>
      {carLookup && <li>If you scan the front of your car or type its number plate for a quote, a clean or your Garage, we use the photo and plate to find the make and model. We don’t keep the photo or the plate itself, unless you choose to use the photo in your Garage{guestGarage && ', or send us a request, which keeps the plate as described below'}.{keepDays && ` We keep a scrambled form of the plate with the make, model and style for ${keepDays} days, then delete it, so the same car isn’t looked up twice.`} If you add the car to your Garage, its plate, style and colour are saved there.</li>}
      {guestGarage && <li>If you send a request without an account, we keep your car’s details{carLookup && ', with its number plate if you scanned or typed it,'} together with the request, its photos, invoice and technician, so you can open them in a Garage. Only someone who confirms the email on the request can add it to theirs. Technicians don’t see the plate. If nobody adds it within a year, we delete the saved car details.</li>}
      <li>What you tell us about the damage, the clean or anything else you want done, and any photos you add. Photos can show a number plate or your surroundings, so check them before you send them.</li>
      <li>Your quotes, bookings, messages about a job, payments, invoices, refunds, reviews and the technicians you keep for next time.</li>
      {customerRewardOn(process.env) && <li>If you’ve unlocked a reward from us: the postal address you want it sent to. We only use it for the parcel, and delete it once it’s sent.</li>}
      {cleaningPlansOn() && <li>If you have a regular cleaning plan: how often, and which cleans you booked or skipped. We use your email to remind you of the next one until you stop the plan.</li>}
      {invoicesOn() && <li>If you claim a repair back: your claim number and number plate, if you add them to the itemised invoice{featureEnabled("INVOICE_SENDING") && ", and the email address you ask us to send it to"}. Your technician doesn’t see these.</li>}
      {featureEnabled("CHAT") && <li>The messages you and the technicians who quote for you send each other about a job. Personal details such as phone numbers, emails and addresses are blocked there. If we email you about a new message, the email doesn’t include what it says.</li>}
      {googleReviewUrl(process.env) && <li>A scrambled form of your email address once we’ve asked you for a Google review, so we ask only once and remember if you said no. A review you leave on Google is public, shows your Google name and follows Google’s privacy policy.</li>}
      {vouchersOnSale() && <li>If you buy a gift voucher: your name and email, the name of the person it’s for, your message, and their email if you ask us to send it. We only use their email to send the voucher.</li>}
      {payerLinksOn(process.env) && <li>If you ask someone else to pay for your booking: the name you give them. Whoever opens your payment link sees your first name, the car, the work, the technician, the time and the price. They don’t see your contact details, address, photos or messages. If you were sent a link, Stripe collects your card details, and we keep a record that you paid.</li>}
      {referralsOn() && <li>If you use a friend’s code, whose code it was. We compare your account, email and phone number with earlier bookings to check that you’re new. Your friend sees that someone used their code, not who.</li>}
      {rewardsTeaserOn(process.env) && <li>If you ask to hear about Skycar rewards: your email, when you asked and the words you agreed to. We only use it to email you about rewards. Email us to be taken off the list, and we’ll delete it.</li>}
      <li>For technicians: name, phone number, a photo of themselves, business details, service area, insurance details, working hours, blocked times,{cleaningPricesOn() && ' cleaning prices,'} payout status, any instant payouts and their fees, any warranty reserve,{packOn(process.env) && ' a postal address if they’ve earned a gift from us, which we delete once it’s sent,'} and when they set off, pause and arrive for a booking. If they choose “Use my location”, their latest location to about 100 metres, so we can send them jobs nearby. We only get it while they have Skycar open, keep only the latest one, and delete it after 12 hours or when they turn it off. Customers never see it.</li>
      {textCodes && <li>For technicians: whether their mobile number was confirmed with a code, and which phones they chose to remember for signing in. We compare the number and ABN with other technician accounts, so nobody can open several.</li>}
      {featureEnabled("BUSINESS") && <li>For business accounts: the business name, ABN, and the name and phone number of the person we deal with. Skycar staff use them to check the business.</li>}
      {googleCalendar && <li>For technicians who connect Google Calendar: the times they’re busy in their main calendar for the next 60 days. Google doesn’t tell us what the events are.</li>}
      <li>A scrambled form of your network address when you send a request without an account{photoScanEnabled() && " or have a photo checked"}{carLookup && " or have your car looked up"}{rewardsTeaserOn(process.env) && " or sign up for rewards news"}, so we can stop spam. We don’t keep the address itself.</li>
    </ul>
    <p>We collect these from you. If you leave out the details a form asks for, we may not be able to quote or book the job.</p>
    <h2>Why we use it</h2>
    <p>To quote, book, complete and support your job, take payment, pay technicians, keep your car’s history in your Garage, prevent misuse, meet our tax and legal duties, and improve how accurate our price estimates are. We don’t sell your details.</p>
    <h2>Who sees it</h2>
    <ul>
      <li><strong>Technicians</strong> see the details and photos they need to quote on and complete a job they are invited to or assigned.</li>
      <li><strong>Skycar staff</strong> see requests, bookings{featureEnabled("CHAT") && ", messages between customers and technicians"} and payments so they can run and support them.</li>
      <li><strong>Companies that run parts of Skycar for us:</strong> Supabase (database and photo storage, in Sydney), Vercel (website hosting), Stripe (payments and technician payouts) and Resend (emails).</li>
      {textCodes && <li><strong>Mobile Message,</strong> an Australian text message company, gets a technician’s mobile number to send them a code.</li>}
      <li><strong>Google Maps:</strong> gets the service address when your technician opens directions to it.</li>
      {photoScanEnabled() && <li><strong>Anthropic, our AI photo check:</strong> when you add a photo on the quote screen, it is sent there to find the damage. We remove hidden details such as where it was taken, and don’t send your name or contact details. Anthropic may keep it for up to 30 days.</li>}
      {carLookup && <li><strong>Companies that find your car, if you scan your car, type its plate or use a photo for its colour:</strong> Anthropic (its AI reads the plate, style and colour from your photo, and may keep the photo for up to 30 days) and PlateAPI, in Australia (finds the car for a number plate, and keeps a record of the plate for 12 months).</li>}
      {weatherMode() === "on" && <li><strong>MET Norway, our weather service,</strong> gets the rough location of a booking’s postcode, so we can warn you about rain. It never gets your name, address or booking.</li>}
      {googleCalendar && <li><strong>Google, if a technician connects Google Calendar:</strong> we add their Skycar jobs to a “Skycar jobs” calendar in their own Google account, with the type of job, time, postcode and a link. We don’t send customers’ names, phone numbers, addresses or photos. We use what Google sends us only to block those times. We don’t share it, use it for ads or train AI with it, and we delete it when the technician disconnects. Our use of information received from Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noreferrer">Google API Services User Data Policy</a>, including its Limited Use requirements.</li>}
      {cleaningPricesOn() && <li><strong>Anyone looking for a clean</strong> can see the business name, rating, prices and next free time of technicians who publish cleaning prices.</li>}
      <li><strong>Customers who have booked and paid</strong> see their technician’s Skycar ID card: photo, name, business name, ABN, insurance company, insurance expiry, rating and finished jobs. They don’t see the photo before that. We look at a technician’s photo ID to check it’s them, and don’t keep a copy.</li>
      {featureEnabled("REPAIR_PHOTOS") && <li><strong>The public, only if you say yes,</strong> can see before and after photos of your repair on your technician’s profile. We ask once the job is finished. Skycar staff cover number plates on a copy and check it before it’s shown, and we don’t show your name, address, car details or booking with it. You can take your yes back on your booking at any time. We then delete those copies.</li>}
      {invoicesOn() && <li><strong>Your insurer, or whoever pays you back,</strong> if you give them your itemised invoice{featureEnabled("INVOICE_SENDING") && " or ask us to email it to them"}. It shows your name, your car, any claim number and number plate you added, what was done and paid, the before and after photos, and your technician’s business name and ABN.{featureEnabled("INVOICE_SENDING") && " If we email it, they also get your email address, so they can reply to you."}</li>}
      <li><strong>The public</strong> can see the star rating and comment you leave for a technician. Leave out anything private.</li>
      <li>Authorities, where the law requires it.</li>
    </ul>
    <p>Some of these companies store or handle information outside Australia, including in the United States.</p>
    <h2>Card details</h2>
    <p>Stripe collects your card details directly. Skycar never sees or stores your full card number.</p>
    <h2>Cookies</h2>
    <p>We use cookies only to keep you signed in to let you reopen a request you sent without an account, and to remember technicians you keep without an account.{textCodes && ' Technicians can also let us remember their phone for 180 days, so they don’t need a code each time.'} If you send a request without an account, your phone also remembers it for 30 days so you can find it again: the car, when you sent it and a private code, never your contact details or photos. Your phone also remembers which replies from technicians it has already told you about. Stripe may set its own cookies to prevent fraud when you pay.</p>
    <h2>Keeping it safe, and for how long</h2>
    <p>Photos and account details are private and need the right sign-in to open. We keep information for as long as we need it for your jobs, your Garage and our legal duties, including the five years tax law asks for business records. After that we delete it or remove what identifies you.</p>
    <h2>See, fix or delete your details</h2>
    <p>Email us and we’ll show you what we hold, correct it, or delete it where the law lets us. We may need to check that it’s you first.</p>
    <p>Technicians can change their details and delete their account themselves, under Profile. Deleting removes their sign-in, photo, phone number, description, location, blocked times and prices. We keep the records of jobs they’ve done for tax law and for the customers of those jobs: their name, business name, ABN, insurance, payments, reviews and messages.</p>
    <h2>Complaints</h2>
    <p>Please tell us first so we can put it right. If you’re not happy with our answer, you can contact the <a href="https://www.oaic.gov.au/privacy/privacy-complaints" rel="noreferrer">Office of the Australian Information Commissioner</a>.</p>
  </LegalPage>;
}
