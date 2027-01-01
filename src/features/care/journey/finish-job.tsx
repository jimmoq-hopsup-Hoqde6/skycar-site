"use client";
// The customer's answer once the technician is done (D-020, D-023): sign off the work, or a smaller way to get the technician back.
import { GUARANTEE_DAYS } from '@/domain/care/aftercare.mjs';
import { lastDay } from '@/domain/care/finish-job.mjs';
import type { Journey } from './types';

type Props = { journey: Journey; paidBefore: boolean; reportedBefore: boolean; details: string; disabled: boolean; onDetails: (value: string) => void; onFinish: () => void; onReport: () => void };

export function FinishJob({ journey, paidBefore, reportedBefore, details, disabled, onDetails, onFinish, onReport }: Props) {
  const held = journey.payment.status === 'held' && !paidBefore;
  const work = journey.request.service === 'cleaning' ? 'service' : 'repair';
  const support = reportedBefore && !paidBefore;
  return <section className="journey-panel journey-finish" aria-label="Sign off the work"><p className="eyebrow">LAST STEP · YOUR TECHNICIAN IS DONE</p>
    <h2>Sign off the {work}{journey.invoice_next ? ' to get your invoice' : ''}</h2>
    <p>Look over the work while your technician is still with you if you can, and again in daylight.{!!journey.completion_photos.length && ' The photos are below.'}</p>
    <button className="care-entry-button" type="button" disabled={disabled} onClick={onFinish}>Sign off the {work}</button>
    <p className="care-help">Press this if you’re happy with the work.{journey.invoice_next && ' Your invoice appears here straight away.'}{held && ' Skycar then pays your technician.'} Your {GUARANTEE_DAYS}-day satisfaction guarantee still covers you.</p>
    {journey.finish_by && <p className="journey-finish-by">If you don’t sign off or report a problem by the end of <strong>{lastDay(journey.finish_by)}</strong>, the job finishes by itself{held && ' and your technician is paid'}.</p>}
    <details className="journey-finish-problem"><summary>{support ? 'Still not right? Get help from Skycar' : 'Not happy with the work? Reschedule technician'}</summary>
      <form onSubmit={event => { event.preventDefault(); onReport(); }}><fieldset disabled={disabled}>
        <p>{support ? 'Skycar support will contact you to sort it out.' : 'Your technician comes back and puts it right at no extra cost. If they’re still with you, show them first.'}{held && ' Your payment stays held.'}</p>
        <label className="care-field">What isn’t right?<textarea value={details} onChange={event => onDetails(event.target.value)} minLength={10} maxLength={2000} required placeholder="For example: the paint on the left door is rough." /></label>
        <button className="journey-text-button" type="submit">{support ? 'Ask Skycar for help' : 'Reschedule technician'}</button>
      </fieldset></form></details>
  </section>;
}
