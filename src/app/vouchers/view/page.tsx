import { VoucherView } from '@/features/vouchers/voucher-view';

// Stays up while sales are switched off, so vouchers already sold still open.
export const metadata = { title: 'Your gift voucher | Skycar', robots: { index: false }, referrer: 'no-referrer' as const };
export default function VoucherPage() { return <VoucherView />; }
