// Why it's safe to pay before the work is done (D-018, D-020, D-023, D-028). Only promises that the app and the terms keep.
import { GUARANTEE_DAYS } from '@/domain/care/aftercare.mjs';
import { AftercareNote } from './aftercare';

export function PaymentProtection({ warranty, autoFinish, agreedRefunds }: { warranty: boolean; autoFinish: boolean; agreedRefunds: boolean }) {
  return <div className="journey-protection">
    <h3>You’re protected when you pay upfront</h3>
    <p>You’re paying before you’ve seen the result, so this is what we promise you:</p>
    <ul>
      <li><strong>No extra costs.</strong> The price you accepted is the full price. GST and all fees are already in it.</li>
      <li><strong>Nothing is added without your OK.</strong> If your technician finds more to do, you see the work and its price first. Say no, and your original job stays at the same price.</li>
      <li><strong>Skycar holds your payment.</strong> {autoFinish
        ? `When your technician is done, you check the car and sign off the work, and then they’re paid. If you do nothing by the end of that day, the job finishes by itself and they’re paid. Your ${GUARANTEE_DAYS}-day guarantee still covers you.`
        : 'Your technician is paid only after they’re done and you’ve signed off the work.'}</li>
      <li><strong>If something isn’t right, tell us before you sign off.</strong> Your technician comes back to fix it, and isn’t paid while we sort it out.</li>
      {agreedRefunds && <li><strong>Cancel together, get it all back.</strong> If you and your technician agree to cancel, the job stops and we refund everything you paid straight away.</li>}
    </ul>
    <AftercareNote warranty={warranty} />
  </div>;
}
