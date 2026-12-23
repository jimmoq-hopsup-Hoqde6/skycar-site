import { redirect } from 'next/navigation';
import { cleanCode, REFERRAL_CODE } from '@/domain/care/credit.mjs';
import { FriendInvite } from '@/features/referrals/friend-invite';
import { referralsOn } from '@/server/referrals/settings.mjs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'A friend sent you a discount | Skycar', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const code = cleanCode((await params).code);
  if (!referralsOn() || !REFERRAL_CODE.test(code)) redirect('/');
  return <FriendInvite code={code} />;
}
