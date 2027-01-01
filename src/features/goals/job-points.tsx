import Link from 'next/link';
import { AppIcon } from '@/components/app-icon';
import { jobPoints, type JobPoints as Saved } from '@/domain/goals/pack.mjs';
import './job-points.css';

/** What this job adds to the customer's reward bar: before paying, once paid and once finished (docs/GOALS.md).
 * The points only count once the job is finished, so nothing before that says they are already there. */
export function JobPoints({ points, cents, step }: { points: Saved | null | undefined; cents: number; step: 'pay' | 'paid' | 'finished' }) {
  if (!points || points.bar === 'done' || points.bar === 'unlocked' && step !== 'finished') return null;
  const count = jobPoints(cents + (step === 'finished' ? points.extra_cents : 0)), closed = points.bar === 'closed';
  const amount = <strong>{count.toLocaleString('en-AU')} {count === 1 ? 'point' : 'points'}</strong>;
  const garage = closed ? <>Set up your Garage to collect them.</> : null;
  if (points.bar === 'unlocked') return <p className="job-points"><AppIcon name="gift"/><span><strong>You’ve unlocked a reward.</strong> <Link href="/garage#reward">Collect it in your Garage</Link></span></p>;
  if (!count) return null;
  return <p className="job-points"><AppIcon name="gift"/><span>{step === 'finished' ? <>You earned {amount} towards a surprise reward. <Link href={closed ? '/garage' : '/garage#reward'}>{closed ? 'Set up your Garage to collect them' : 'See your reward bar'}</Link></>
    : <>You’ll earn {amount} towards a surprise reward once the job is finished. {garage}</>}</span></p>;
}
