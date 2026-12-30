import { QuoteScreen } from "@/features/quoting/quote-screen";
import { warrantyOffered } from "@/domain/care/aftercare.mjs";
import { garageCarId } from "@/domain/care/service-choices";
import { readSupportContact } from "@/domain/care/support-contact";
import { getPublicEnvironment } from "@/server/env";
import { photoScanEnabled } from "@/server/quoting/photo-scan-http";
import { carScanMode } from "@/server/vehicle/identify-http";

export const metadata = { title: "Get a repair estimate | Skycar" };
export const dynamic = "force-dynamic";

export default async function CareQuotePage({ searchParams }: { searchParams: Promise<{ for?: string | string[]; car?: string | string[] }> }) {
  // The service chosen on the home page, so the customer doesn't pick scratch or dent twice.
  const { for: service, car } = await searchParams;
  const wanted = service === "scratch" || service === "dent" ? service : "unsure";
  // The sample photo and sample technician offers exist only in the demo.
  return <QuoteScreen demo={getPublicEnvironment() === "demo"} photoScan={photoScanEnabled()} carScan={carScanMode()} wanted={wanted} carId={garageCarId(car)} supportContact={readSupportContact(process.env)} warranty={warrantyOffered(process.env)}/>;
}
