"use client";
// Care checkout (#54, D-012): pay once Skycar has confirmed the booking; Skycar holds the money until the
// job is done, the customer has checked the work and both sides agree.
import {useEffect,useRef,useState} from 'react';
import {FriendCode} from '@/features/referrals/friend-code';
import {api,money,type Journey,type JourneyPayment} from './types';

type EmbeddedCheckout={mount:(el:HTMLElement)=>void;destroy:()=>void};
type StripeJs={initEmbeddedCheckout:(o:{fetchClientSecret:()=>Promise<string>})=>Promise<EmbeddedCheckout>};
declare global{interface Window{Stripe?:(key:string)=>StripeJs}}

const STRIPE_JS='https://js.stripe.com/v3/';
let stripeScript:Promise<void>|null=null;
function loadStripe(){
 if(window.Stripe)return Promise.resolve();
 stripeScript??=new Promise<void>((resolve,reject)=>{const s=document.createElement('script');s.src=STRIPE_JS;s.async=true;s.onload=()=>resolve();s.onerror=()=>{stripeScript=null;reject(new Error('Stripe could not load'));};document.head.appendChild(s);});
 return stripeScript;
}
const publishableKey=process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;

export function JourneyPayment({id,account,payment,confirmed,totalCents,credit,friendCodes,onChanged}:{id:string;credit:NonNullable<Journey['credit']>|null;friendCodes:boolean;confirmed:boolean;account:string;payment:JourneyPayment;totalCents:number;onChanged:()=>void}){
 const [phase,setPhase]=useState<'idle'|'starting'|'open'|'confirming'>('idle');
 const [error,setError]=useState<string|null>(null);
 const mountRef=useRef<HTMLDivElement>(null);const checkoutRef=useRef<EmbeddedCheckout|null>(null);

 useEffect(()=>()=>{checkoutRef.current?.destroy();checkoutRef.current=null;},[]);

 // Back from Stripe: confirm the session with the server, then refresh the journey.
 useEffect(()=>{
  const url=new URL(window.location.href);const session=url.searchParams.get('checkout_session');
  if(!session)return;
  url.searchParams.delete('checkout_session');window.history.replaceState(null,'',url.pathname+url.search+url.hash);
  queueMicrotask(()=>setPhase('confirming'));
  void api(`/api/v1/care/journey/${id}/checkout?session=${encodeURIComponent(session)}`).then(({data,account:seen})=>{
   if(seen!==account)return;
   if(data?.status==='not_paid')setError('Your payment was not completed. You can try again below.');
   if(data?.status==='needs_review')setError('We received a payment we need to check. Skycar will contact you; please don’t pay again.');
  }).catch(()=>setError('We could not confirm your payment yet. Refresh in a moment — please don’t pay again.')).finally(()=>{setPhase('idle');onChanged();});
 },[id,account,onChanged]);

 const cardCents=credit?credit.card_cents:totalCents;
 const canEnterCode=friendCodes&&!credit?.credits.some(item=>item.kind!=='voucher');
 async function start(){
  setError(null);setPhase('starting');
  try{
   if(!publishableKey)throw new Error('Payments are not switched on yet.');
   const {data,account:seen}=await api(`/api/v1/care/journey/${id}/checkout`,{method:'POST'});
   if(seen!==account){setPhase('idle');onChanged();return;}
   if(data?.status==='held'){setPhase('idle');onChanged();return;}
   if(typeof data?.client_secret!=='string')throw new Error('We could not start checkout. Please try again.');
   await loadStripe();
   if(!window.Stripe||!mountRef.current)throw new Error('Secure checkout could not load. Please try again.');
   checkoutRef.current?.destroy();
   const checkout=await window.Stripe(publishableKey).initEmbeddedCheckout({fetchClientSecret:async()=>data.client_secret});
   checkoutRef.current=checkout;checkout.mount(mountRef.current);setPhase('open');
  }catch(e){setPhase('idle');setError(e instanceof Error?e.message:'We could not start checkout. Please try again.');}
 }

 if(payment.status==='held')return <section className="journey-panel journey-payment journey-payment-held" aria-label="Payment">
  <p className="eyebrow">{confirmed?'PAYMENT RECEIVED':'PAYMENT HELD BY SKYCAR'}</p><h2>You’ve paid {money(payment.amount_cents)}</h2>
  <CreditLines credit={credit} paid/>
  <p>{confirmed?'You’ve confirmed the work. No further payment is needed.':'Skycar holds your payment until you and your technician confirm the work and there are no open issues.'}</p>
 </section>;
 if(payment.status==='refunding')return <section className="journey-panel journey-payment" aria-label="Payment">
  <p className="eyebrow">REFUND IN PROGRESS</p><h2>Skycar is refunding {money(payment.amount_cents)}</h2>
  <p>We’ve asked our payment provider to refund you. We’ll show it here as soon as the refund is confirmed — please don’t pay again.</p>
 </section>;
 if(payment.status==='refunded')return <section className="journey-panel journey-payment" aria-label="Payment">
  <p className="eyebrow">PAYMENT REFUNDED</p><h2>Skycar refunded {money(payment.amount_cents)}</h2>
  <p>The refund goes back to the card or wallet you paid with. Banks usually show it within 5–10 business days.</p>
 </section>;
 if(payment.status==='unavailable')return <section className="journey-panel journey-payment" aria-label="Payment"><p className="eyebrow">PAYMENT</p><p role="status">We couldn’t check your payment right now. Refresh in a moment — please don’t pay again until it shows.</p></section>;

 return <section className="journey-panel journey-payment" aria-label="Payment">
  <p className="eyebrow">YOUR BOOKING IS CONFIRMED</p>
  <h2>Pay securely: {money(cardCents)} total</h2>
  <CreditLines credit={credit}/>
  <ul className="journey-payment-promise">
   <li>Skycar holds your payment — your technician isn’t paid yet.</li>
   <li>It’s released only after the job is done, you’ve checked the work, and you both agree.</li>
   <li>If something isn’t right, your technician comes back to fix it first.</li>
  </ul>
  {phase==='confirming'&&<p role="status">Confirming your payment…</p>}
  {error&&<p role="alert" className="journey-payment-error">{error}</p>}
  {phase==='idle'&&canEnterCode&&<FriendCode id={id} account={account} onSaved={onChanged}/>}
  {phase!=='open'&&phase!=='confirming'&&<button className="care-entry-button" type="button" disabled={phase==='starting'} onClick={()=>void start()}>{phase==='starting'?'Opening secure checkout…':`Pay ${money(cardCents)} securely`}</button>}
  <div ref={mountRef} className="journey-payment-checkout"/>
  <p className="care-help">Card, Apple Pay and Google Pay are processed by Stripe. Skycar never sees your card number.</p>
 </section>;
}

// How a discount or voucher brings the job total down to what the card pays.
function CreditLines({credit,paid=false}:{credit:NonNullable<Journey['credit']>|null;paid?:boolean}){
 if(!credit)return null;
 return <dl className="journey-credit"><div><dt>Job total</dt><dd>{money(credit.total_cents)}</dd></div>
  {credit.credits.map((item,index)=><div key={index}><dt>{item.label}</dt><dd>−{money(item.amount_cents)}</dd></div>)}
  <div><dt>{paid?'You paid':'You pay'}</dt><dd>{money(credit.card_cents)}</dd></div></dl>;
}
