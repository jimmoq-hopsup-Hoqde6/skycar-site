import { cookies } from "next/headers";
import { after } from "next/server";
import { createAccountEmailLimit, sendAccountEmail } from "@/server/auth/account-email.mjs";
import { createAccountHandlers } from "@/server/auth/account-http.mjs";
import { createAuthHandlers } from "@/server/auth/http.mjs";
import { createTwoStepHandlers } from "@/server/auth/two-step-http.mjs";
import { featureEnabled, requireSupabaseSecretConfig } from "@/server/env";
import { emailSender } from "@/server/notifications/run";
import { createSupabaseSignInClient, createSupabaseTrustedServerClient } from "@/server/supabase/server";
import { DEVICE_COOKIE, DEVICE_DAYS, technicianPhoneMode, textSender } from "@/server/auth/sign-in-code.mjs";
import { createTextCodeHandlers, createTextCodeStep } from "@/server/auth/text-code-http.mjs";

// Kept after signing out, so the next sign-in on this phone needs only the password.
const device = {
  read: async () => (await cookies()).get(DEVICE_COOKIE)?.value ?? null,
  keep: async (value: string) => { (await cookies()).set(DEVICE_COOKIE, value, { httpOnly: true, sameSite: "lax", secure: process.env.SKYCAR_ENV !== "demo", path: "/", maxAge: DEVICE_DAYS * 24 * 60 * 60 }); },
};
const textCode = { db: createSupabaseTrustedServerClient, mode: () => technicianPhoneMode(), device };
const step = createTextCodeStep(textCode);
export const textCodeApi = createTextCodeHandlers({ ...textCode, connect: createSupabaseSignInClient, secret: () => requireSupabaseSecretConfig().secretKey, send: textSender() });
export const authApi = createAuthHandlers({ connect: createSupabaseSignInClient, textCodeNeeded: step.needed, staffStepRequired: () => featureEnabled("STAFF_TWO_STEP") });
export const twoStepApi = createTwoStepHandlers({ connect: createSupabaseSignInClient, textCode: step.missing });
export const accountApi = createAccountHandlers({
  connect: createSupabaseSignInClient,
  textCodeNeeded: step.needed,
  textCodeMissing: step.missing,
  enabled: () => featureEnabled("ACCOUNTS"),
  links: () => createSupabaseTrustedServerClient().auth.admin,
  take: createAccountEmailLimit({ db: createSupabaseTrustedServerClient, secret: () => requireSupabaseSecretConfig().secretKey }),
  sendEmail: async (message: { kind: string; to: string; link: string }) => sendAccountEmail({ ...message, send: emailSender() }),
  later: (task: () => Promise<void>) => after(task),
});
