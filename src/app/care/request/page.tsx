import { connection } from "next/server";
import { readSupportContact } from "@/domain/care/support-contact";
import { featureEnabled } from "@/server/env";
import { GuestRequestForm } from "@/features/care/guest-request-form";

export const metadata = { title: "Repair or clean your car | Skycar" };

export default async function CareRequestPage({ searchParams }: { searchParams: Promise<{ service?: string | string[]; from?: string | string[] }> }) {
  await connection();
  const { service, from } = await searchParams;
  return <GuestRequestForm initialService={service === "cleaning" ? "cleaning" : "repair"} supportContact={readSupportContact(process.env)} fromQuote={from === "quote"} fromScan={from === "scan"} accountsOpen={featureEnabled("ACCOUNTS")} />;
}
