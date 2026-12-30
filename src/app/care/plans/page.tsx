import Link from "next/link";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/app-icon";
import { SkycarHome } from "@/components/skycar-logo";
import { cleaningPackage, durationText } from "@/domain/care/cleaning.mjs";
import { garageCarId, withCar } from "@/domain/care/service-choices";
import { MobileService } from "@/features/care/mobile-service";
import { CleaningIncludes } from "@/features/quoting/cleaning-includes";
import { PlanPicker } from "@/features/quoting/plan-picker";
import { cleaningPlansOn } from "@/server/care/cleaning-plans";
import "@/features/quoting/cleaning-menu.css";
import "./plans.css";

export const metadata = { title: "Regular car cleaning | Skycar", description: "A clean car every 2 or 4 weeks, at your home or work. Pay visit by visit, skip or stop any time." };
export const dynamic = "force-dynamic";

const STEPS = [
  ["Book your first clean", "See prices for your car, pick a cleaner and a free time."],
  ["We remind you", "A week before the next one, your usual day and time are ready to book."],
  ["Book, skip or stop", "You pay for each clean when you book it. No contract and no minimum."],
] as const;

export default async function PlansPage({ searchParams }: { searchParams: Promise<{ car?: string | string[] }> }) {
  const car = garageCarId((await searchParams).car);
  if (!cleaningPlansOn()) redirect(withCar("/care/scan?for=cleaning", car));
  const sale = cleaningPackage("pre_sale")!;
  return <main className="plans-shell">
    <SkycarHome/>
    <h1>Always a <span>clean car.</span></h1><p className="plans-intro">A regular clean at your home or work. Choose what you want done and how often.</p>
    <PlanPicker car={car}/>
    <section className="plans-steps" aria-labelledby="plans-how"><h2 id="plans-how">How it works</h2><ol>{STEPS.map(([title, detail], index) => <li key={title}><span aria-hidden="true">{index + 1}</span><div><h3>{title}</h3><p>{detail}</p></div></li>)}</ol></section>
    <section className="clean-card plans-sale" aria-labelledby="plans-sale"><div className="clean-head"><div><h2 id="plans-sale">Selling your car?</h2><p>{sale.name}: cleaned and polished inside and out, ready for photos and buyers.</p></div><span className="clean-time">About {durationText(sale.minutes)}</span></div>
      <CleaningIncludes item={sale} folded/>
      <Link className="clean-button" href={withCar("/care/scan?for=detailing&package=pre_sale", car)}>See my price</Link></section>
    <p className="plans-other">Want stains out or a polish? <Link href={withCar("/care/scan?for=detailing", car)}>See all detailing <AppIcon name="arrow"/></Link></p>
    <MobileService service="cleaning"/>
  </main>;
}
