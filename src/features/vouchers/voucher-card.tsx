import { displayCode, lastDay, voucherMoney } from '@/domain/vouchers/voucher.mjs';
import { SkycarLogo } from '@/components/skycar-logo';

type Props = { amountCents: number; recipient: string; buyer: string; message: string | null; code?: string; expiresAt?: string };

/** The voucher itself: the preview while buying, and the one people keep or print. */
export function VoucherCard({ amountCents, recipient, buyer, message, code, expiresAt }: Props) {
  return <article className="voucher-card" aria-label={code ? 'Gift voucher' : 'Voucher preview'}>
    <header><SkycarLogo/><span>Gift voucher</span></header>
    <p className="voucher-card-value">{voucherMoney(amountCents)}</p>
    <p className="voucher-card-names">For {recipient || '…'}<br />From {buyer || '…'}</p>
    {message && <p className="voucher-card-message">{message}</p>}
    <footer><div><span>Code</span><strong>{code ? displayCode(code) : 'Shown once you’ve paid'}</strong></div>
      <div><span>Use by</span><strong>{expiresAt ? lastDay(expiresAt) : '3 years from today'}</strong></div></footer>
  </article>;
}
