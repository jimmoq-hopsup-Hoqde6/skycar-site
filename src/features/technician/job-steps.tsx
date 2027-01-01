"use client";
// The booked job as one step at a time, always at the top of the job's page (D-060).
import { useEffect, useRef, type ReactNode } from 'react';
import { JOB_STEPS, STEP_NAMES } from '@/domain/technician/job-steps.mjs';
import './job-steps.css';

/** `children` stay mounted from step to step, so an action that isn't confirmed yet is never lost. */
export function JobSteps({ step, notice, error, again, children }: { step: string; notice: string; error: string; again: ReactNode; children: ReactNode }) {
  const at = JOB_STEPS.indexOf(step), next = JOB_STEPS[at + 1] as keyof typeof STEP_NAMES | undefined;
  const card = useRef<HTMLElement>(null), last = useRef(step);
  // The page stays where it is. Only when the new step would be out of sight does it come into view.
  useEffect(() => {
    if (last.current === step) return;
    last.current = step;
    const box = card.current!.getBoundingClientRect();
    if (box.top < 0 || box.top > window.innerHeight / 2) card.current!.scrollIntoView({ block: 'start' });
  }, [step]);
  return <section ref={card} className="technician-panel job-steps" id="next-job" aria-label="Your next step">
    <ol aria-label="Steps of this job">{JOB_STEPS.map((name, index) => <li key={name} data-step={index < at ? 'past' : index === at ? 'now' : undefined} aria-current={index === at ? 'step' : undefined}>
      <span aria-hidden="true">{index < at ? '✓' : index + 1}</span>{STEP_NAMES[name as keyof typeof STEP_NAMES]}{index < at && <span className="job-steps-words"> done</span>}</li>)}</ol>
    {notice && <p role="status" className="job-steps-notice">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {again && <div role="status">{again}</div>}
    <div className="job-steps-now">{children}</div>
    {next && <p className="technician-note">Next: {STEP_TITLES[next]}</p>}
  </section>;
}
const STEP_TITLES = { drive: 'start driving', arrive: 'tap when you’ve arrived', before: 'before photos', price: 'check the price matches', after: 'after photos', done: 'mark it completed' };
