import type { Metadata } from "next";
import { connection } from "next/server";
import { AftercareTerms } from "@/features/legal/aftercare-terms";
import { LegalPage } from "@/features/legal/legal-page";

export const metadata: Metadata = { title: "Satisfaction guarantee | Skycar", description: "What Skycar does if you’re not happy with the work." };

export default async function GuaranteePage() {
  await connection();
  return <LegalPage title="If you’re not happy with the work" other={{ href: "/terms", label: "Terms of service" }}><AftercareTerms/></LegalPage>;
}
