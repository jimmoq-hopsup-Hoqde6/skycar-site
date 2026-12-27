import { redirect } from "next/navigation";
import { CleaningMenu } from "@/features/quoting/cleaning-menu";
import { readSupportContact } from "@/domain/care/support-contact";
import { cleaningPricesOn } from "@/server/care/cleaning";

export const metadata = { title: "Car cleaning prices | Skycar" };
export const dynamic = "force-dynamic";

export default async function CleaningPage({ searchParams }: { searchParams: Promise<{ for?: string | string[] }> }) {
  if (!cleaningPricesOn()) redirect("/care/request?service=cleaning");
  return <CleaningMenu choice={(await searchParams).for === "detailing" ? "detailing" : "cleaning"} supportContact={readSupportContact(process.env)}/>;
}
