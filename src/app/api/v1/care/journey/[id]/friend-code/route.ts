// A new customer enters a friend's code on their own booking, before paying (docs/REFERRALS.md).
import { cleanCode, REFERRAL_CODE } from '@/domain/care/credit.mjs';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
import { referralsOn } from '@/server/referrals/settings.mjs';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const body = await commandBody(request);
    if (!referralsOn()) throw new JourneyError('NOT_FOUND');
    const access = await journeyAccess(request, (await params).id);
    if (access.admin) throw new JourneyError('FORBIDDEN');
    const code = cleanCode(body.code);
    if (!REFERRAL_CODE.test(code)) throw new JourneyError('REFERRAL_CODE_UNKNOWN');
    const { error } = await access.db.rpc('care_referral_enter', { p_journey: access.id, p_code: code });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return journeyJson({ saved: true }, 200, access.account);
  });
}
