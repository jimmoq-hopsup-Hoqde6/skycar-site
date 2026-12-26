import { after } from "next/server";
import { createAccountEmailLimit, sendAccountEmail } from "@/server/auth/account-email.mjs";
import { createAccountHandlers } from "@/server/auth/account-http.mjs";
import { createAuthHandlers } from "@/server/auth/http.mjs";
import { featureEnabled, requireSupabaseSecretConfig } from "@/server/env";
import { emailSender } from "@/server/notifications/run";
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from "@/server/supabase/server";

export const authApi = createAuthHandlers({ connect: createSupabaseServerClient });
export const accountApi = createAccountHandlers({
  connect: createSupabaseServerClient,
  enabled: () => featureEnabled("ACCOUNTS"),
  links: () => createSupabaseTrustedServerClient().auth.admin,
  take: createAccountEmailLimit({ db: createSupabaseTrustedServerClient, secret: () => requireSupabaseSecretConfig().secretKey }),
  sendEmail: async (message: { kind: string; to: string; link: string }) => sendAccountEmail({ ...message, send: emailSender() }),
  later: (task: () => Promise<void>) => after(task),
});
