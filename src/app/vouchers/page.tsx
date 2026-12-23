import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { BuyVoucher } from '@/features/vouchers/buy-voucher';
import { emailNotificationsEnabled } from '@/server/notifications/run';
import { vouchersOnSale } from '@/server/vouchers/vouchers';

export const metadata = { title: 'Gift vouchers | Skycar', description: 'Give a car repair or clean. Valid for three years.' };

export default async function VouchersPage() {
  await connection();
  if (!vouchersOnSale()) notFound();
  return <BuyVoucher emailOn={emailNotificationsEnabled()} />;
}
