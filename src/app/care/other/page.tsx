import { connection } from "next/server";
import { readSupportContact } from "@/domain/care/support-contact";
import { rushOffer } from "@/server/care/needed";
import { GuestRequestForm } from "@/features/care/guest-request-form";

export const metadata = { title: "Get a price for anything else | Skycar" };

/** Anything that isn't a car: no scan, just photos and a description, priced by technicians (docs/OTHER_JOBS.md). */
export default async function OtherJobPage() {
  await connection();
  return <GuestRequestForm other supportContact={readSupportContact(process.env)} rush={await rushOffer()}/>;
}
