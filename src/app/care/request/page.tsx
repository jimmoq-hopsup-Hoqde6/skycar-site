import { redirect } from "next/navigation";
import { connection } from "next/server";
import { readSupportContact } from "@/domain/care/support-contact";
import { featureEnabled } from "@/server/env";
import { carScanMode } from "@/server/vehicle/identify-http";
import { rushOffer } from "@/server/care/needed";
import { GuestRequestForm } from "@/features/care/guest-request-form";

export const metadata = { title: "Repair or clean your car | Skycar" };

export default async function CareRequestPage({ searchParams }: { searchParams: Promise<{ service?: string | string[]; from?: string | string[] }> }) {
  await connection();
  const { service, from } = await searchParams;
  // One way to book: without the steps before it, this last step would ask for less and look like another form.
  if (from !== "quote" && from !== "scan" && carScanMode() !== "off") redirect("/care/start");
  return <GuestRequestForm initialService={service === "cleaning" ? "cleaning" : "repair"} supportContact={readSupportContact(process.env)} fromQuote={from === "quote"} fromScan={from === "scan"} accountsOpen={featureEnabled("ACCOUNTS")} rush={await rushOffer()} />;
}
