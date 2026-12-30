import { redirect } from "next/navigation";
import { CleaningScan } from "@/features/quoting/cleaning-scan";
import { garageCarId } from "@/domain/care/service-choices";
import { cleaningPricesOn } from "@/server/care/cleaning";
import { carScanMode } from "@/server/vehicle/identify-http";

export const metadata = { title: "Scan your car | Skycar" };
export const dynamic = "force-dynamic";

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ for?: string | string[]; car?: string | string[] }> }) {
  const mode = carScanMode();
  const { for: wanted, car } = await searchParams;
  const choice = wanted === "detailing" ? "detailing" : "cleaning", prices = cleaningPricesOn();
  if (mode === "off") redirect(prices ? `/care/cleaning?for=${choice}` : "/care/request?service=cleaning");
  return <CleaningScan choice={choice} practice={mode === "practice"} prices={prices} carId={garageCarId(car)}/>;
}
