import { ConfirmLinkForm } from "@/features/auth/account-forms";
import { AuthPage } from "@/features/auth/auth-page";
import Link from "next/link";

export const dynamic = "force-dynamic";
// The address holds a one-time token, so never pass it on to another site.
export const metadata = { title: "Confirm your email | Skycar", referrer: "same-origin", robots: { index: false } };

type Query = Record<"flow" | "token_hash" | "code" | "next", string | string[] | undefined>;
const text = (value: string | string[] | undefined) => typeof value === "string" && value ? value : undefined;

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const flow = query.flow === "recovery" ? "recovery" : "signup";
  const tokenHash = text(query.token_hash);
  const code = text(query.code);
  if (!tokenHash && !code) return <AuthPage eyebrow="ACCOUNT HELP" title="This link didn’t work" intro="It may have expired or already been used. We can send you a new one.">
    <div className="auth-form"><Link href="/auth/forgot-password">Email me a new link</Link></div>
  </AuthPage>;
  return <AuthPage eyebrow={flow === "signup" ? "ALMOST DONE" : "ACCOUNT HELP"}
    title={flow === "signup" ? "Confirm your email" : "Reset your password"}
    intro="Press continue, then choose your password.">
    <ConfirmLinkForm flow={flow} tokenHash={tokenHash} code={code} nextPath={query.next} />
  </AuthPage>;
}
