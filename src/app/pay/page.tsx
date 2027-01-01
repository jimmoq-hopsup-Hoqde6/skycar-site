import { connection } from 'next/server';
import { PayerPage } from '@/features/payer/payer-page';
import { invoicesOn } from '@/server/care/invoices';

// Stays up while the setting is off, so links already sent still open. Says nothing about the booking to link previews.
export const metadata = { title: 'Pay for a Skycar booking', description: 'A private link to pay for someone’s car repair or clean.', robots: { index: false }, referrer: 'no-referrer' as const };
export default async function Page() { await connection(); return <PayerPage invoices={Boolean(invoicesOn())} />; }
