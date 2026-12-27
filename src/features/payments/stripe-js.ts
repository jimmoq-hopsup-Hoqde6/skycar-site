"use client";
// Stripe's embedded checkout, shared by bookings and gift vouchers.
export type EmbeddedCheckout = { mount: (el: HTMLElement) => void; destroy: () => void };
type StripeJs = { initEmbeddedCheckout: (options: { fetchClientSecret: () => Promise<string> }) => Promise<EmbeddedCheckout> };
declare global { interface Window { Stripe?: (key: string) => StripeJs } }

const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
let script: Promise<void> | null = null;

function loadStripe() {
  if (window.Stripe) return Promise.resolve();
  script ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://js.stripe.com/v3/'; tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => { script = null; reject(new Error('The payment form didn’t open. Your signal may be weak. Nothing has been charged. Please try again.')); };
    document.head.appendChild(tag);
  });
  return script;
}

export function requirePaymentsOn() { if (!publishableKey) throw new Error('Payments are not switched on yet.'); }

/** Shows Stripe's payment form inside `element`. Call destroy() on the result when leaving the page. */
export async function mountCheckout(clientSecret: string, element: HTMLElement | null) {
  requirePaymentsOn();
  await loadStripe();
  if (!window.Stripe || !element) throw new Error('Secure checkout could not load. Please try again.');
  const checkout = await window.Stripe(publishableKey ?? '').initEmbeddedCheckout({ fetchClientSecret: async () => clientSecret });
  checkout.mount(element);
  return checkout;
}
