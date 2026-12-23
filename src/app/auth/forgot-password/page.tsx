import { EmailLinkForm } from "@/features/auth/account-forms";
import { AccountsClosed, AuthPage } from "@/features/auth/auth-page";
import { featureEnabled } from "@/server/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset your password | Skycar" };

type Props = { searchParams: Promise<{ next?: string | string[] }> };

export default async function Page({ searchParams }: Props) {
  const { next } = await searchParams;
  if (!featureEnabled("ACCOUNTS")) return <AccountsClosed />;
  return <AuthPage eyebrow="ACCOUNT HELP" title="Reset your password" intro="Enter your email and we’ll send you a link to choose a new password.">
    <EmailLinkForm flow="recovery" nextPath={next} />
  </AuthPage>;
}
