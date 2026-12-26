import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/app-icon";
import { SERVICE_CHOICES } from "@/domain/care/service-choices";
import { MobileService } from "@/features/care/mobile-service";
import { carScanMode } from "@/server/vehicle/identify-http";
import "./start.css";

export const metadata = { title: "How can we help? | Skycar" };

export default async function StartPage() {
  await connection();
  if (carScanMode() === "off") redirect("/care/request");
  return <main className="start-shell">
    <Link className="start-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link>
    <h1>How can we help?</h1><p>Choose a service.</p>
    <div className="start-grid">{SERVICE_CHOICES.map(item => <Link key={item.id} href={item.href} className="start-tile">
      <AppIcon name={item.icon}/><strong>{item.title}</strong><span>{item.detail}</span></Link>)}</div>
    <MobileService/>
  </main>;
}
