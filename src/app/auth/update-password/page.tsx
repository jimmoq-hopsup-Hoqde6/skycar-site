import { PasswordForm } from "@/features/auth/account-forms";
import { AuthPage } from "@/features/auth/auth-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose your password | Skycar" };

type Props = { searchParams: Promise<{ flow?: string | string[]; next?: string | string[] }> };

export default async function Page({ searchParams }: Props) {
  const { flow, next } = await searchParams;
  return <AuthPage eyebrow={flow === "signup" ? "EMAIL CONFIRMED" : "ACCOUNT HELP"} title="Choose your password"
    intro="You’ll use this with your email whenever you sign in.">
    <PasswordForm nextPath={next} />
  </AuthPage>;
}
