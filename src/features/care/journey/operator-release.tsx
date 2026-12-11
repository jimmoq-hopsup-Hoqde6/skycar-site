'use client';
import { useEffect, useState } from 'react';
import { api, money } from './types';
type Summary = {
  payment_id: string;
  expert_id: string;
  expert_name: string;
  destination: string | null;
  amount: number | null;
  blocked: string | null;
  transfer: string | null;
  pending: boolean;
  test_mode: boolean;
  issues: { id: string; reason: string }[];
};
const reasons: Record<string, string> = {
  open_issue: 'An issue is open.',
  technician: 'Waiting for technician completion sign-off.',
  customer: 'Waiting for customer sign-off.',
  payment: 'Check the held charge and selected quote.',
  setup: 'Verify technician payout setup.',
};
export function OperatorRelease({ id, operator }: { id: string; operator: string }) {
  const [summary, setSummary] = useState<Summary | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const path = '/api/v1/operations/care/' + id + '/release';
  useEffect(() => {
    let current = true;
    api(path)
      .then((r) => {
        if (current && r.account === operator) setSummary(r.data);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [path, operator]);
  async function submit(action: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await api(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...action, operator }),
      });
      if (r.account !== operator) throw new Error('Account changed. Reopen this booking.');
      setSummary(r.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh to verify the transfer.');
      try {
        const latest = await api(path);
        setSummary(latest.account === operator ? latest.data : null);
      } catch {
        setSummary(null);
      }
    } finally {
      setBusy(false);
    }
  }
  if (!summary && !error) return null;
  const s = summary;
  return (
    <section className="journey-panel technician-payment" aria-label="Technician payment">
      <h2>Technician payment</h2>
      {error && <p role="alert">{error}</p>}
      {s && (
        <>
          <p>
            {s.transfer ? 'Released' : s.pending ? 'Transfer awaiting verification' : 'Payment with Skycar'} ·{' '}
            {s.expert_name}
            {s.amount !== null && <> · {money(s.amount)} AUD</>}
          </p>
          {s.transfer ? (
            <p>Stripe transfer {s.transfer}</p>
          ) : (
            <>
              {s.blocked && <p role="status">{reasons[s.blocked]}</p>}
              {!s.test_mode && <p>Test mode is required for this release workflow.</p>}
              {s.test_mode && !s.destination && (
                <details>
                  <summary>Set up technician payout</summary>
                  <p>
                    Use this technician’s connected test account. Its Stripe metadata must contain{' '}
                    <code>skycar_expert_id</code> set to <code>{s.expert_id}</code>.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void submit({
                        action: 'setup',
                        expert_id: s.expert_id,
                        destination: f.get('destination'),
                        gst: f.get('gst') === 'yes',
                      });
                    }}
                  >
                    <fieldset disabled={busy}>
                      <label className="care-field">
                        Connected Stripe test account
                        <input name="destination" pattern="acct_[A-Za-z0-9]+" required />
                      </label>
                      <label className="care-field">
                        Technician GST registration
                        <select name="gst" defaultValue="" required>
                          <option disabled value="">
                            Choose verified status
                          </option>
                          <option value="yes">Registered</option>
                          <option value="no">Unregistered</option>
                        </select>
                      </label>
                      <button className="journey-text-button">Verify and save payout account</button>
                    </fieldset>
                  </form>
                </details>
              )}
              {s.test_mode && s.amount !== null && (!s.blocked || s.pending) && (
                <form
                  key={s.destination + String(s.amount)}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit({
                      action: 'release',
                      confirmed: true,
                      amount: s.amount,
                      destination: s.destination,
                      payment_id: s.payment_id,
                    });
                  }}
                >
                  <fieldset disabled={busy}>
                    <p>Stripe destination {s.destination}</p>
                    <label>
                      <input type="checkbox" required /> I authorise the {money(s.amount)} AUD test transfer
                      to {s.expert_name}.
                    </label>
                    <button className="care-entry-button">
                      {s.pending ? 'Verify or retry transfer' : 'Release technician payment'}
                    </button>
                  </fieldset>
                </form>
              )}
              {s.test_mode && (
                <details>
                  <summary>Booking issues ({s.issues.length})</summary>
                  {s.issues.map((i) => (
                    <form
                      key={i.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submit({
                          action: 'issue',
                          open: false,
                          issue_id: i.id,
                          reason: new FormData(e.currentTarget).get('reason'),
                        });
                      }}
                    >
                      <p>{i.reason}</p>
                      <label className="care-field">
                        Resolution
                        <input name="reason" maxLength={2000} required />
                      </label>
                      <button disabled={busy}>Resolve issue</button>
                    </form>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = e.currentTarget;
                      const key = f.dataset.issueKey ?? crypto.randomUUID();
                      f.dataset.issueKey = key;
                      void submit({
                        action: 'issue',
                        open: true,
                        issue_id: key,
                        reason: new FormData(f).get('reason'),
                      });
                    }}
                  >
                    <label className="care-field">
                      New issue
                      <input
                        name="reason"
                        onChange={(e) => {
                          if (e.target.form) delete e.target.form.dataset.issueKey;
                        }}
                        maxLength={2000}
                        required
                      />
                    </label>
                    <button disabled={busy}>Record open issue</button>
                  </form>
                </details>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
