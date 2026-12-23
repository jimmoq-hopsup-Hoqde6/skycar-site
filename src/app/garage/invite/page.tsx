import { notFound } from 'next/navigation';
import { InviteFriends } from '@/features/referrals/invite-friends';
import { referralsOn } from '@/server/referrals/settings.mjs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Invite a friend | Skycar' };

export default function Page() {
  if (!referralsOn()) notFound();
  return <InviteFriends />;
}
