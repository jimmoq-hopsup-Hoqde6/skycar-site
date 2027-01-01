// Why it's safe to pay before the work is done (D-018, D-020, D-023, D-028). Only promises that the app and the terms keep.
import { GUARANTEE_DAYS } from '@/domain/care/aftercare.mjs';
import { AftercareNote } from './aftercare';

/** One line for the steps before paying. */
export const MoneySafe = () => <p className="care-help"><strong>Your money is safe.</strong> Skycar holds your payment, and your technician is only paid after the job is done.</p>;

export function PaymentProtection({ warranty, autoFinish, agreedRefunds, heading = true }: { heading?: boolean; warranty: boolean; autoFinish: boolean; agreedRefunds: boolean }) {
  return <div className="journey-protection">
    {heading && <h3>How your money is protected</h3>}
    <p>You pay before the work starts. This is how we look after your money:</p>
    <ul>
      <li><strong>Skycar holds your payment.</strong> Your technician isn’t paid until the job is done. {autoFinish
        ? `You check the work and sign it off, and then they’re paid. If you do nothing by the end of the next day, the job finishes by itself and they’re paid. Your ${GUARANTEE_DAYS}-day guarantee still covers you.`
        : 'You check the work and sign it off, and then they’re paid.'}</li>
      <li><strong>If something isn’t right, tell us before you sign off.</strong> Your technician comes back to fix it, and isn’t paid while we sort it out.</li>
      <li><strong>No extra costs.</strong> The price you accepted is the full price. GST and all fees are already in it.</li>
      <li><strong>Nothing is added without your OK.</strong> If your technician finds more to do, you see the work and its price first. Say no, and your original job stays at the same price.</li>
      {agreedRefunds && <li><strong>Cancel together, get it all back.</strong> If you and your technician agree to cancel, the job stops and we refund everything you paid straight away.</li>}
    </ul>
    <AftercareNote warranty={warranty} />
  </div>;
}
