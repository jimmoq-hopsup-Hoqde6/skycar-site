import { EmailLinkForm } from "@/features/auth/account-forms";
import { AccountsClosed, AuthPage } from "@/features/auth/auth-page";
import { featureEnabled } from "@/server/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create your account | Skycar" };

type Props = { searchParams: Promise<{ next?: string | string[] }> };

export default async function Page({ searchParams }: Props) {
  const { next } = await searchParams;
  if (!featureEnabled("ACCOUNTS")) return <AccountsClosed />;
  return <AuthPage eyebrow="FREE SKYCAR ACCOUNT" title="Create your account" intro="Keep your car, photos and bookings together. Start with your email.">
    <EmailLinkForm flow="signup" nextPath={next} />
  </AuthPage>;
}
