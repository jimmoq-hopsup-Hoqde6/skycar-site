import { redirect } from "next/navigation";
import { CleaningScan } from "@/features/quoting/cleaning-scan";
import { carScanMode } from "@/server/vehicle/identify-http";

export const metadata = { title: "Scan your car | Skycar" };
export const dynamic = "force-dynamic";

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ for?: string | string[] }> }) {
  const mode = carScanMode();
  if (mode === "off") redirect("/care/request?service=cleaning");
  return <CleaningScan choice={(await searchParams).for === "detailing" ? "detailing" : "cleaning"} practice={mode === "practice"}/>;
}
