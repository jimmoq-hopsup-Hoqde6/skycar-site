"use client";
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { mountCheckout, requirePaymentsOn, type EmbeddedCheckout } from '@/features/payments/stripe-js';
import { ApplicationApiError, applicationApi } from '@/features/technician/application-api';
import { VOUCHER_MESSAGE_MAX, VOUCHER_PRESETS, voucherMoney } from '@/domain/vouchers/voucher.mjs';
import { VoucherCard } from './voucher-card';
import './vouchers.css';

const blank = { recipient_name: '', buyer_name: '', buyer_email: '', recipient_email: '', message: '' };

export function BuyVoucher({ emailOn }: { emailOn: boolean }) {
  const [amount, setAmount] = useState(10000);
  const [other, setOther] = useState<string | null>(null);
  const [form, setForm] = useState(blank);
  const [phase, setPhase] = useState<'form' | 'starting' | 'paying'>('form');
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const mount = useRef<HTMLDivElement>(null);
  const checkout = useRef<EmbeddedCheckout | null>(null);
  useEffect(() => () => { checkout.current?.destroy(); checkout.current = null; }, []);

  const amountCents = other === null ? amount : /^\d{1,4}$/.test(other) ? Number(other) * 100 : 0;
  const set = (name: keyof typeof blank) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [name]: event.target.value }));

  async function pay(event: React.FormEvent) {
    event.preventDefault();
    if (phase !== 'form') return;
    setPhase('starting'); setError(''); setFields({});
    try {
      requirePaymentsOn();
      const data = await applicationApi('/api/v1/vouchers', { amount_cents: amountCents, ...form }) as { client_secret?: unknown } | null;
      if (typeof data?.client_secret !== 'string') throw new Error('We couldn’t start checkout. Please try again.');
      checkout.current = await mountCheckout(data.client_secret, mount.current);
      setPhase('paying');
    } catch (caught) {
      if (caught instanceof ApplicationApiError) setFields(caught.fieldErrors);
      setError(caught instanceof Error ? caught.message : 'We couldn’t start checkout. Please try again.');
      setPhase('form');
    }
  }

  function edit() { checkout.current?.destroy(); checkout.current = null; setPhase('form'); }

  const field = (name: keyof typeof blank, error: string, label: string, input: React.InputHTMLAttributes<HTMLInputElement>, help?: string) => <label className="voucher-field">{label}
    <input name={name} value={form[name]} onChange={set(name)} aria-invalid={!!fields[error]} {...input} />
    {fields[error] ? <span className="voucher-field-error">{fields[error]}</span> : help && <span className="voucher-help">{help}</span>}</label>;

  return <main className="voucher-shell" id="main-content">
    <nav className="voucher-nav" aria-label="Main navigation"><Link className="voucher-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link></nav>
    <h1>Give a gift voucher</h1>
    <p className="voucher-lede">For a scratch or dent repair, or a car clean, at their place. Valid for 3 years, with no fees.</p>
    <div className="voucher-columns">
      <VoucherCard amountCents={amountCents} recipient={form.recipient_name.trim()} buyer={form.buyer_name.trim()} message={form.message.trim() || null} />
      <div>
        <form className="voucher-form" hidden={phase === 'paying'} onSubmit={pay}><fieldset disabled={phase !== 'form'}>
          <div role="radiogroup" aria-label="Amount" className="voucher-amounts">
            {VOUCHER_PRESETS.map(cents => <label key={cents}><input type="radio" name="amount" checked={other === null && amount === cents} onChange={() => { setOther(null); setAmount(cents); }} /><span>{voucherMoney(cents)}</span></label>)}
            <label><input type="radio" name="amount" checked={other !== null} onChange={() => setOther(other ?? '')} /><span>Other</span></label>
          </div>
          {other !== null && <label className="voucher-field">Amount in dollars<input inputMode="numeric" required maxLength={4} pattern="[0-9]{2,4}" value={other} onChange={event => setOther(event.target.value.replace(/\D/g, ''))} aria-invalid={!!fields.amount} /><span className={fields.amount ? 'voucher-field-error' : 'voucher-help'}>{fields.amount ?? '$20 to $1,000'}</span></label>}
          {field('recipient_name', 'recipientName', 'Who is it for?', { required: true, maxLength: 60, autoComplete: 'off' })}
          {field('buyer_name', 'buyerName', 'Your name', { required: true, maxLength: 60, autoComplete: 'name' })}
          <label className="voucher-field">Message (optional)<textarea name="message" rows={3} maxLength={VOUCHER_MESSAGE_MAX} value={form.message} onChange={set('message')} aria-invalid={!!fields.message} />{fields.message && <span className="voucher-field-error">{fields.message}</span>}</label>
          {field('buyer_email', 'buyerEmail', 'Your email', { type: 'email', required: true, maxLength: 254, autoComplete: 'email' }, emailOn ? 'We’ll send your copy here.' : 'So we can help if you lose the voucher.')}
          {emailOn && field('recipient_email', 'recipientEmail', 'Their email (optional)', { type: 'email', maxLength: 254, autoComplete: 'off' }, 'We’ll email the voucher to them as soon as you pay. Leave this out to give it yourself.')}
          {!emailOn && <p className="voucher-help">Once you’ve paid, you’ll see the voucher to print or share.</p>}
          {error && <p className="voucher-error" role="alert">{error}</p>}
          <button className="voucher-primary" type="submit">{phase === 'starting' ? 'Opening secure checkout…' : amountCents ? `Pay ${voucherMoney(amountCents)}` : 'Pay'}</button>
          <p className="voucher-help">Anyone with the code can use the voucher. <Link href="/terms#gift-vouchers">Voucher terms</Link> · <Link href="/privacy">Privacy</Link></p>
        </fieldset></form>
        <div ref={mount} className="voucher-checkout" />
        {phase === 'paying' && <button className="voucher-secondary" type="button" onClick={edit}>Change the details</button>}
      </div>
    </div>
  </main>;
}
