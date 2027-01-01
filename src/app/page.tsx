import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { AppIcon } from "@/components/app-icon";
import { OTHER_CHOICE, SERVICE_CHOICES } from "@/domain/care/service-choices";
import { readSupportContact, telHref } from "@/domain/care/support-contact";
import { CleaningAdvert } from "@/features/care/cleaning-advert";
import { MobileService } from "@/features/care/mobile-service";
import { featureEnabled, getPublicEnvironment } from "@/server/env";
import { cleaningPlansOn } from "@/server/care/cleaning-plans";
import { howItWorksShown } from "@/server/films/how-it-works.mjs";
import { carScanMode } from "@/server/vehicle/identify-http";
import { vouchersOnSale } from "@/server/vouchers/vouchers";
import { RewardsTeaser } from "@/features/rewards/rewards-teaser";
import { rewardsTeaserOn } from "@/server/rewards/early-access-http.mjs";
import "./home.css";
import { YourRequest } from "@/features/care/your-request";
import { SkycarHome, SkycarLogo } from "@/components/skycar-logo";

const services = [
  { title: "Repair", detail: "Scratches & dents", label: "Request a repair", service: "repair", icon: "garage" },
  { title: "Refresh", detail: "Cleaning & detailing", label: "Request a clean", service: "cleaning", icon: "care" },
] as const;
const REVIEWED_STEPS = [
  ["Tell us what you need", "Choose repair or cleaning and share the details."],
  ["We get back to you", "A technician confirms your price and a time that suits you."],
  ["Keep the details together", "Save your reference. Account requests are tracked in My Jobs."],
] as const;
// Only repairs get an estimate straight away; a clean is priced by the technicians.
const PRICED_STEPS = [
  ["Show us your car", "Tap the damage and add a photo, or tell us what kind of clean you need."],
  ["See the price", "Repairs show an estimate straight away. Local technicians confirm it or send their own price, and they price every clean."],
  ["Choose who does the work", "Compare the quotes, then pick the technician and time that suit you."],
] as const;
function StudioCar({ className }: { className: string }) {
  return <div className={className}><Image src="/images/skycar-studio-car-v2.webp" alt="" width={1536} height={1024} sizes="(max-width: 720px) 100vw, 640px" preload/><div className="home-car-caption"><span>CARE THAT FITS YOUR LIFE</span><span aria-hidden="true">↗</span></div></div>;
}
export default async function Home() {
  // Read the settings on each visit, so switching the car scan on or off shows here too.
  await connection();
  const demo = getPublicEnvironment() === "demo", contact = readSupportContact(process.env);
  const scan = carScanMode() !== "off";
  const priced = scan || demo;
  const film = howItWorksShown(process.env);
  const cards = scan ? SERVICE_CHOICES.map(item => ({ ...item, label: item.title })) : [...services.map(item => ({ ...item, href: `/care/request?service=${item.service}` })), { ...OTHER_CHOICE, label: "Get a price" }];
  return <main className="home-shell" id="main-content">
    <nav className="home-nav" aria-label="Main navigation"><SkycarHome/><div><Link href="/garage">Your Garage</Link><Link href="/garage/jobs">My Jobs</Link><Link className="home-signin" href="/auth/sign-in">Sign in <span aria-hidden="true">↗</span></Link></div></nav>
    {/* Requests live in My Jobs. Here only whether one that was being sent has arrived. */}
    <YourRequest sendingOnly/>
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-hero-copy"><p className="eyebrow">THE DIGITAL HOME FOR YOUR CAR</p><h1 id="home-title">Your car.<br/><span>In good hands.</span></h1><StudioCar className="home-car-mobile"/><p className="home-intro">{demo ? "Photograph the damage, get a price range, then choose a local technician who comes to you." : "From the little scratches to a fresh start. Car care that keeps life moving."}</p><div className="home-actions">{scan && <Link className="home-primary" href="/care/start">Book a service <AppIcon name="arrow"/></Link>}{demo && <>{!scan && <Link className="home-primary" href="/care/quote">Get a price estimate <AppIcon name="arrow"/></Link>}<Link className="home-secondary home-example" href="/care/example">See a real repair <AppIcon name="arrow"/></Link></>}{!scan && !demo && <Link className="home-primary" href="/care/request" aria-label="Request a service — no account needed">Find the care you need <AppIcon name="arrow"/></Link>}<Link className="home-secondary" href="/garage">Open your Garage <AppIcon name="arrow"/></Link></div><p className="home-guest-note"><AppIcon name="shield"/> {scan ? "No account needed." : "Request a service. No account needed."}</p>{film && <Link className="home-film" href="/how-it-works" prefetch={false}>See how it works</Link>}<Link className="home-film" href="/protection">How your money is protected</Link></div>
      <StudioCar className="home-car-scene"/>
    </section>
    <section className="home-services" aria-labelledby="services-title"><div className="home-section-heading"><div><p className="eyebrow">A LITTLE CARE GOES A LONG WAY</p><h2 id="services-title">{scan ? "How can we help?" : "What does your car need?"}</h2></div><p>Choose a service to start.</p></div><div className="home-service-grid">{cards.map(item=><Link className="home-service-card" href={item.href} key={item.href} aria-label={item.label}><span className="home-service-icon"><AppIcon name={item.icon}/></span><h3>{item.title}</h3><p>{item.detail}</p><span className="home-service-link">{scan ? "Get a price" : item.label}<AppIcon name="arrow"/></span></Link>)}</div></section>
    {cleaningPlansOn() && <CleaningAdvert place="home"/>}
    <MobileService/>
    <section className="home-garage-section"><div className="home-garage-mark"><AppIcon name="garage"/></div><div><p className="eyebrow">MADE PERSONAL</p><h2>A home for every car.</h2><p>Your vehicle details, saved history and service requests. Together in your private Garage.</p><Link href="/garage">Explore your Garage <AppIcon name="arrow"/></Link></div></section>
    {rewardsTeaserOn(process.env) && <RewardsTeaser/>}
    <section className="home-process" aria-labelledby="process-title"><p className="eyebrow">CLEAR FROM THE START</p><h2 id="process-title">Your next step, always clear.</h2><ol>{(priced ? PRICED_STEPS : REVIEWED_STEPS).map(([title, detail], index) => <li key={title}><span>0{index + 1}</span><div><h3>{title}</h3><p>{detail}</p></div></li>)}</ol></section>
    <section className="home-about" aria-labelledby="about-title"><p className="eyebrow">WHO WE ARE</p><h2 id="about-title">Built by someone who repairs cars.</h2><p>Skycar was founded by Marcel Kuhn, owner of Mobile Car Scratch Repair Adelaide.</p><p className="home-contact">{contact.email && <a href={`mailto:${contact.email}`}>{contact.email}</a>}{contact.phone && <a href={telHref(contact.phone)}>{contact.phone}</a>}</p></section>
    <footer className="home-footer"><span><SkycarLogo/>Smart. Simple. Shine.</span><p>{demo ? "Demo version. Estimates are preliminary, and sample offers and bookings aren’t real." : priced ? "Repairs show a price estimate first. A technician confirms the final price before you book." : "You see the price and the time before anything is booked."}</p><p className="home-legal">{featureEnabled("BUSINESS") && <Link href="/business">Car dealers and fleets</Link>}{vouchersOnSale() && <Link href="/vouchers">Gift vouchers</Link>}<Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/guarantee">Guarantee</Link><Link href="/protection">How you’re protected</Link></p></footer>
  </main>;
}
