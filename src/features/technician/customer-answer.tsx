"use client";
// After the technician finishes: ask the customer to sign off the work before leaving, and show the answer (D-020, D-023).
import { useEffect } from 'react';
import { lastDay, type readCustomerAnswer } from '@/domain/care/finish-job.mjs';
import { api } from '@/features/care/journey/types';

type Props = { id: string; account: string; answer: ReturnType<typeof readCustomerAnswer>; onChanged: () => void };
const REFRESH_MS = 15000;

export function CustomerAnswer({ id, account, answer: { answer, finish_by }, onChanged }: Props) {
  useEffect(() => {
    if (answer !== 'waiting') return;
    let over = false;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api(`/api/v1/technician/jobs/${id}`).then(result => {
        if (!over && result.account === account && result.data?.customer_answer?.answer !== 'waiting') onChanged();
      }).catch(() => { /* asked again shortly */ });
    }, REFRESH_MS);
    return () => { over = true; clearInterval(timer); };
  }, [id, account, answer, onChanged]);

  if (answer === 'problem') return null; // The reported problem has its own panel.
  return <section className="technician-panel" aria-label="Customer’s answer">
    {answer === 'finished' ? <><h2>The job is finished</h2><p>Nothing more is needed from the customer.</p></>
      : <><h2>Before you leave, ask the customer to sign off the work</h2>
        <p>They check the work, open their booking on their phone and press <strong>Sign off</strong>. If something isn’t right, fix it now if you can, or they can ask you to come back. This page updates by itself.</p>
        {finish_by && <p>If they don’t answer by the end of {lastDay(finish_by)}, the job finishes by itself.</p>}</>}
  </section>;
}
