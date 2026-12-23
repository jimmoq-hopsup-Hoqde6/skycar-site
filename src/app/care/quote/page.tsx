import { QuoteScreen } from "@/features/quoting/quote-screen";
import { getPublicEnvironment } from "@/server/env";
import { photoScanEnabled } from "@/server/quoting/photo-scan-http";

export const metadata = { title: "Get a repair estimate | Skycar" };
export const dynamic = "force-dynamic";

export default function CareQuotePage() {
  // The sample photo and sample technician offers exist only in the demo.
  return <QuoteScreen demo={getPublicEnvironment() === "demo"} photoScan={photoScanEnabled()}/>;
}
