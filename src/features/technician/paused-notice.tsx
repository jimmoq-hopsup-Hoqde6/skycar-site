"use client";
// On the job page of a technician whom Skycar paused (D-066). It never says why: Skycar tells them itself.
import { useEffect, useState } from 'react';
import { api } from '@/features/care/journey/types';

export function PausedNotice({ account }: { account: string }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api('/api/v1/technician/pause', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && result.account === account) setPaused((result.data as { paused?: unknown } | null)?.paused === true); })
      .catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  if (!paused) return null;
  return <section className="technician-panel" role="status"><h2>Your account is paused</h2><p>You don’t get new jobs right now, and prices customers haven’t chosen yet are taken back. Jobs that are already booked stay as they are, unless Skycar tells you otherwise. Skycar will contact you.</p></section>;
}
