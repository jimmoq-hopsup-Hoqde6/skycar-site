"use client";
// Care checkout (#54, D-012): pay once Skycar has confirmed the booking; Skycar holds the money until the
// job is done, the customer has checked the work and both sides agree.
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {mountCheckout,requirePaymentsOn,type EmbeddedCheckout} from '@/features/payments/stripe-js';
import {FriendCode} from '@/features/referrals/friend-code';
import {VoucherCode} from '@/features/vouchers/voucher-code';
import {AskSomeoneToPay} from '@/features/payer/payer-link';
import {startName} from '@/domain/care/payer-link.mjs';
import {useKeepChecking,useSlow} from '@/features/care/keep-checking';
import {JobPoints} from '@/features/goals/job-points';
import {MoneySafe} from './payment-protection';
import {SignalNote} from '@/features/care/signal-note';
import {api,clock,money,JourneyApiError,type Journey,type JourneyPayment} from './types';

const NEEDS_REVIEW='We received a payment we need to check. Skycar will contact you; please don’t pay again.';
// The booking whose payment was just checked.
let cameBackFor='';
export function JourneyPayment({id,payable,account,payment,confirmed,reported,totalCents,credit,friendCodes,giftVouchers,protection,heldUntil=null,payer=null,payerLinks=false,points=null,onChanged}:{points?:Journey['points'];id:string;/** There is an agreed time to pay for. */payable:boolean;payer?:Journey['payer'];payerLinks?:boolean;heldUntil?:string|null;protection:ReactNode;credit:NonNullable<Journey['credit']>|null;friendCodes:boolean;giftVouchers:boolean;confirmed:boolean;reported:boolean;account:string;payment:JourneyPayment;totalCents:number;onChanged:()=>void}){
 const [phase,setPhase]=useState<'idle'|'starting'|'open'|'confirming'>('idle');
 const [error,setError]=useState<string|null>(null);
 const mountRef=useRef<HTMLDivElement>(null);const checkoutRef=useRef<EmbeddedCheckout|null>(null);

 useEffect(()=>()=>{checkoutRef.current?.destroy();checkoutRef.current=null;},[]);

 // Back from Stripe: confirm the session with the server, then refresh the journey. The session stays in the address
 // until there is an answer, so a lost signal or a reload checks the same payment again.
 const [lost,setLost]=useState(false);const confirming=useRef(false);const panel=useRef<HTMLElement>(null);
 const confirmReturn=useCallback(async()=>{
  const url=new URL(window.location.href),session=url.searchParams.get('checkout_session');
  if(!session||confirming.current)return;
  confirming.current=true;cameBackFor=id;setPhase('confirming');
  try{
   const {data,account:seen}=await api(`/api/v1/care/journey/${id}/checkout?session=${encodeURIComponent(session)}`);
   if(seen===account&&data?.status==='not_paid')setError('Your payment was not completed. You can try again below.');
   if(seen===account&&data?.status==='needs_review')setError(NEEDS_REVIEW);
  }catch(e){
   if(e instanceof JourneyApiError&&e.retryable){setLost(true);return;}
   setError('We could not check your payment. Refresh this page. If you were charged, please don’t pay again.');
  }finally{confirming.current=false;}
  url.searchParams.delete('checkout_session');window.history.replaceState(null,'',url.pathname+url.search+url.hash);
  setLost(false);setPhase('idle');onChanged();
 },[id,account,onChanged]);
 useEffect(()=>{queueMicrotask(()=>void confirmReturn());},[confirmReturn]);
 // Only once the short message has taken the place of the long panel, or it ends up off the screen.
 useEffect(()=>{if(phase==='confirming')panel.current?.scrollIntoView({block:'center'});},[phase]);
 // A paid booking shows this panel further down the page, as a new one. Bring the result into view there as well.
 useEffect(()=>{
  if(payment.status!=='held'||cameBackFor!==id)return;
  const timer=window.setTimeout(()=>{cameBackFor='';panel.current?.scrollIntoView({block:'center'});},150);
  return()=>window.clearTimeout(timer);
 },[id,payment.status]);

 const starting=useRef(false);
 const cardCents=credit?credit.card_cents:totalCents;
 const returned=(credit?.credits??[]).reduce((sum,item)=>item.kind==='voucher'?sum+item.amount_cents:sum,0);
 const canEnterCode=friendCodes&&!credit?.credits.some(item=>item.kind!=='voucher');
 async function removeVoucher(credit_id:string){
  setError(null);setPhase('starting');
  try{await api(`/api/v1/care/journey/${id}/voucher`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({credit_id})});}
  catch(e){setError(e instanceof Error?e.message:'We could not take the voucher off. Please try again.');}
  finally{setPhase('idle');onChanged();}
 }
 async function start(){
  if(starting.current)return;
  starting.current=true;setError(null);setPhase('starting');
  try{
   if(cardCents>0)requirePaymentsOn();
   const {data,account:seen}=await api(`/api/v1/care/journey/${id}/checkout`,{method:'POST'});
   if(seen!==account){setPhase('idle');onChanged();return;}
   setLost(false);
   if(data?.status==='held'){setPhase('idle');onChanged();return;}
   if(data?.status==='needs_review'){setPhase('idle');setError(NEEDS_REVIEW);return;}
   if(typeof data?.client_secret!=='string')throw new Error('We could not start checkout. Please try again.');
   checkoutRef.current?.destroy();checkoutRef.current=null;
   checkoutRef.current=await mountCheckout(data.client_secret,mountRef.current);setPhase('open');
  }catch(e){
   // Nothing is charged until the card form is filled in, so opening it again is safe.
   if(e instanceof JourneyApiError&&e.status===0){setLost(true);return;}
   setLost(false);setPhase('idle');setError(e instanceof Error?e.message:'We could not start checkout. Please try again.');
  }finally{starting.current=false;}
 }
 useKeepChecking(lost,()=>phase==='confirming'?confirmReturn():phase==='starting'?start():undefined);
 const slow=useSlow(phase==='starting'||phase==='confirming');

 // Someone else paid (docs/PAYER_LINKS.md): refunds go back to them.
 const paidBy=payer?.status==='paid'?payer.name:null;
 if(payment.status==='held')return <section ref={panel} className="journey-panel journey-payment journey-payment-held" aria-label="Payment">
  <p className="eyebrow">{confirmed?'PAYMENT RECEIVED':'PAYMENT HELD BY SKYCAR'}</p><h2>{paidBy?`${startName(paidBy)} has paid ${money(payment.amount_cents)}`:payment.amount_cents?`You’ve paid ${money(payment.amount_cents)}`:'Paid with your gift voucher'}</h2>
  <CreditLines credit={credit} paid paidBy={paidBy}/>
  <p>{confirmed&&reported?'You don’t pay anything more while the problem is put right.':confirmed?'The job is finished. No further payment is needed.':paidBy?'Your booking is paid and secured. Skycar holds the money until the job is finished and there are no open issues. You sign off the work.':'Skycar holds your payment until the job is finished and there are no open issues.'}</p>
  {!confirmed&&!reported&&<JobPoints points={points} cents={payment.amount_cents-(payment.partial_refunded_cents??0)} step="paid"/>}
 </section>;
 if(payment.status==='refunding')return <section ref={panel} className="journey-panel journey-payment" aria-label="Payment">
  <p className="eyebrow">REFUND IN PROGRESS</p><h2>{payment.amount_cents?`Skycar is refunding ${money(payment.amount_cents)}`:'Skycar is refunding your booking'}</h2>
  <p>We’ve asked our payment provider to refund {paidBy??'you'}. We’ll show it here as soon as the refund is confirmed — please don’t pay again.</p>
 </section>;
 if(payment.status==='refunded')return <section ref={panel} className="journey-panel journey-payment" aria-label="Payment">
  <p className="eyebrow">PAYMENT REFUNDED</p><h2>{payment.amount_cents?`Skycar refunded ${money(payment.amount_cents)}`:'Your booking was refunded'}</h2>
  {payment.amount_cents>0&&<p>The refund goes back to the card or wallet {paidBy??'you'} paid with. Banks usually show it within 5–10 business days.</p>}
  {returned>0&&<p>{money(returned)} went back onto your gift voucher. You have at least 90 days to use it.</p>}
 </section>;
 if(payment.status==='unavailable')return <section ref={panel} className="journey-panel journey-payment" aria-label="Payment"><p className="eyebrow">PAYMENT</p><p role="status">We couldn’t check your payment right now. Refresh in a moment — please don’t pay again until it shows.</p></section>;

 // A checkout was opened, but the time has been let go or cancelled since: nothing to pay, only an answer still to wait for.
 if(!payable&&phase!=='confirming'&&!error)return null;

 return <section ref={panel} className="journey-panel journey-payment" aria-label="Payment">
  {phase==='confirming'?<><p className="eyebrow">PAYMENT</p><h2>Checking your payment</h2><p role="status">{lost||slow?'Your signal is weak, so this is taking longer. Keep this page open and it will update by itself. Please don’t pay again.':'This only takes a moment.'}</p></>:<><p className="eyebrow">{heldUntil?'WE’RE HOLDING YOUR TIME':'LAST STEP'}</p>
  <h2>{cardCents?`Pay securely: ${money(cardCents)} total`:'Your gift voucher covers it all'}</h2>
  {heldUntil&&<p>Pay by <strong>{clock(heldUntil)}</strong> to keep your time. After that, others can book it.</p>}
  <CreditLines credit={credit} onRemove={phase==='idle'?removeVoucher:undefined}/>
  {phase==='starting'&&(lost||slow)&&<SignalNote title="Still opening the secure payment">Your signal is weak. Nothing has been charged. Keep this page open and we’ll keep trying by ourselves.</SignalNote>}
  {error&&<p role="alert" className="journey-payment-error">{error}</p>}
  {phase==='idle'&&canEnterCode&&<FriendCode id={id} account={account}/>}
  {phase==='idle'&&giftVouchers&&cardCents>0&&<VoucherCode id={id} onSaved={onChanged}/>}
  {phase!=='open'&&<JobPoints points={points} cents={cardCents} step="pay"/>}
  {phase!=='open'&&<button className="care-entry-button" type="button" disabled={phase==='starting'} onClick={()=>void start()}>{phase==='starting'?(cardCents?'Opening secure checkout…':'One moment…'):cardCents?`Pay ${money(cardCents)} securely`:'Pay with your voucher'}</button>}
  {phase!=='open'&&<MoneySafe/>}
  {cardCents>0&&<p className="care-help">Card, Apple Pay and Google Pay are processed by Stripe. Skycar never sees your card number.</p>}
  {phase==='idle'&&payer?.status==='expired'&&<p role="status" className="payer-note">{startName(payer.name)} didn’t pay in time, so that link no longer works. Nothing was charged. Pay it yourself, or make a new link.</p>}
  {phase==='idle'&&payerLinks&&cardCents>0&&<AskSomeoneToPay id={id} cents={cardCents} earlier={payer?.status==='expired'?payer:null} onSaved={onChanged}/>}</>}
  <div ref={mountRef} className="journey-payment-checkout"/>
  {phase!=='confirming'&&protection}
 </section>;
}

// How a discount or voucher brings the job total down to what the card pays.
function CreditLines({credit,paid=false,paidBy=null,onRemove}:{paidBy?:string|null;credit:NonNullable<Journey['credit']>|null;paid?:boolean;onRemove?:(id:string)=>void}){
 if(!credit)return null;
 return <dl className="journey-credit"><div><dt>Job total</dt><dd>{money(credit.total_cents)}</dd></div>
  {credit.credits.map((item,index)=><div key={index}><dt>{item.label}{onRemove&&item.id&&<> <button className="journey-text-button" type="button" aria-label={`Take the ${money(item.amount_cents)} voucher off`} onClick={()=>onRemove(item.id!)}>Take off</button></>}</dt><dd>−{money(item.amount_cents)}</dd></div>)}
  <div><dt>{paidBy?`${startName(paidBy)} paid`:paid?'You paid':'You pay'}</dt><dd>{money(credit.card_cents)}</dd></div></dl>;
}
