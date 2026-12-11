'use client';
import { useState, useEffect } from 'react';
import { api, money } from '@/features/care/journey/types';
export function PaymentSignoff({ id, account }: { id: string; account: string }) {
  const [confirmed, setConfirmed] = useState<boolean | null>(null),
    [amount, setAmount] = useState<number | null>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const path = '/api/v1/technician/jobs/' + id + '/signoff';
  useEffect(() => {
    let current = true;
    api(path)
      .then((r) => {
        if (current && r.account === account) {
          setConfirmed(r.data.confirmed);
          setAmount(r.data.amount);
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [account, path]);
  return (
    <section className="technician-panel">
      <h2>Completion and payment</h2>
      {error && <p role="alert">{error}</p>}
      {confirmed && <p>You confirmed the completed work.</p>}
      {confirmed === false && (
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              const r = await api(path, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ confirmed: true, account }),
              });
              if (r.account === account) setConfirmed(r.data.confirmed);
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not confirm the work.');
            } finally {
              setBusy(false);
            }
          }}
        >
          Confirm I completed this job
        </button>
      )}
      {confirmed !== null && (
        <p>
          {amount === null
            ? 'A transfer has not been recorded.'
            : money(amount) + ' AUD transferred to your Stripe account.'}
        </p>
      )}
    </section>
  );
}
