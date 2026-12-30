import { redirect } from "next/navigation";
import { CleaningMenu } from "@/features/quoting/cleaning-menu";
import { PLAN_WEEKS, cleaningPackage } from "@/domain/care/cleaning.mjs";
import { readSupportContact } from "@/domain/care/support-contact";
import { cleaningPricesOn } from "@/server/care/cleaning";
import { cleaningPlansOn } from "@/server/care/cleaning-plans";

export const metadata = { title: "Car cleaning prices | Skycar" };
export const dynamic = "force-dynamic";

export default async function CleaningPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!cleaningPricesOn()) redirect("/care/request?service=cleaning");
  const query = await searchParams, plans = cleaningPlansOn();
  return <CleaningMenu choice={query.for === "detailing" ? "detailing" : "cleaning"} plans={plans} wanted={cleaningPackage(query.package)?.id}
    weeks={plans ? PLAN_WEEKS.find(value => String(value) === query.every) ?? null : null} supportContact={readSupportContact(process.env)}/>;
}
