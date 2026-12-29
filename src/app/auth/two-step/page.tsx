import { AuthPage } from "@/features/auth/auth-page";
import { TwoStepForm } from "@/features/auth/two-step";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your phone code | Skycar" };

type Props = { searchParams: Promise<{ flow?: string | string[]; next?: string | string[] }> };

export default async function Page({ searchParams }: Props) {
  const { flow, next } = await searchParams;
  return <AuthPage eyebrow="STAFF SIGN-IN" title="Your phone code" intro="A second check, so a stolen password isn’t enough to open Skycar’s staff pages.">
    <TwoStepForm flow={typeof flow === "string" ? flow : undefined} nextPath={next} />
  </AuthPage>;
}
