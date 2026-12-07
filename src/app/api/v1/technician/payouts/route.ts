// Technician payout setup through Stripe Connect (#54). GET: status. POST: a one-time link to Stripe's
// own onboarding form (bank details and ID go to Stripe, never to Skycar).
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { isTrustedWriteOrigin } from '@/server/http/request-origin.mjs';
import { paymentsEnabled, paymentDependencies, publicUrl } from '@/server/payments/config';
import { payoutOnboardingLink, payoutStatus, PaymentError } from '@/server/payments/payment-service.mjs';
import { StripeError } from '@/server/payments/stripe.mjs';
export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
const fault = (code: string, status: number, message: string) => Response.json({ error: { code, message } }, { status, headers });

async function technician() {
  if (!featureEnabled('CARE')) return null;
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) return 'UNAUTHENTICATED' as const;
  const roles = await session.from('user_roles').select('role').eq('user_id', auth.data.user.id).eq('role', 'technician');
  if (roles.error) return null;
  if (!roles.data?.length) return 'FORBIDDEN' as const;
  const db = createSupabaseTrustedServerClient();
  const link = await db.from('care_technician_accounts').select('expert_id').eq('user_id', auth.data.user.id).eq('active', true).maybeSingle();
  if (link.error) return null;
  if (!link.data) return 'FORBIDDEN' as const;
  const expert = await db.from('care_experts').select('id,business_name').eq('id', link.data.expert_id).single();
  if (expert.error) return null;
  return { expert: expert.data, email: auth.data.user.email ?? null };
}

async function guarded(action: (who: { expert: { id: string; business_name: string }; email: string | null }) => Promise<Response>) {
  try {
    const who = await technician();
    if (who === 'UNAUTHENTICATED') return fault('UNAUTHENTICATED', 401, 'Sign in with your technician account.');
    if (who === 'FORBIDDEN') return fault('FORBIDDEN', 403, 'An active, linked technician account is required.');
    if (!who) return fault('UNAVAILABLE', 503, 'Payout setup is unavailable. Please retry.');
    if (!paymentsEnabled()) return Response.json({ data: { status: 'disabled' } }, { headers });
    return await action(who);
  } catch (error) {
    if (error instanceof PaymentError || error instanceof StripeError) return fault('UNAVAILABLE', 503, 'Payout setup is unavailable. Please retry.');
    throw error;
  }
}

export async function GET() {
  return guarded(async ({ expert }) => Response.json({ data: await payoutStatus({ ...paymentDependencies(), expertId: expert.id }) }, { headers }));
}

export async function POST(request: Request) {
  if (!isTrustedWriteOrigin(request)) return fault('CSRF_FAILED', 403, 'Submit this action from Skycar.');
  return guarded(async ({ expert, email }) => {
    const link = await payoutOnboardingLink({
      ...paymentDependencies(), expert, email,
      refreshUrl: publicUrl('/technician/payouts?retry=1'), returnUrl: publicUrl('/technician/payouts?done=1'),
    });
    return Response.json({ data: link }, { headers });
  });
}
