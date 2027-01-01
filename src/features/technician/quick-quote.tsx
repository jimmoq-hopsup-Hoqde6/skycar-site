"use client";
/* eslint-disable @next/next/no-img-element -- Private images are fetched after access verification and use local object URLs. */
// Answer a request in one tap: approve the price, or change it and say why (D-034). Used in the list and on the job page.
import {useEffect,useRef,useState} from 'react';
import {quotePriceCents,readTechnicianCommand,readTechnicianCommandResult} from '@/domain/technician/commands.mjs';
import {MAX_REASON,MIN_FAR_ABOVE_REASON,MIN_REASON,PRICE_REASONS,estimateDecision,isFarAbove,suggestedPriceCents} from '@/domain/quoting/job-estimate.mjs';
import {needsWords,priceReason} from '@/domain/technician/quick-quote.mjs';
import type {Slot} from '@/domain/care/agree-time.mjs';
import type {Plan} from '@/domain/care/needed.mjs';
import {OfferTimes,WhenWanted} from './offer-times';
import {useKeepChecking} from '@/features/care/keep-checking';
import {api,date,dateRange,money,JourneyApiError} from '@/features/care/journey/types';

export type QuickEstimate={status:'estimated'|'needs_review';source:'service'|'preview';low_cents:number|null;high_cents:number|null;lines:{label:string;low_cents:number|null;high_cents:number|null;note:string|null}[]};
export type QuickRequest={id:string;estimate:QuickEstimate|null;scope:string;quote:{price_cents:number|null;expires_at:string}|null;
 /** When the customer needs it and the technician's free times. Absent when it couldn't be read. */
 plan?:Plan};
/** `gone`: the job left this technician's list. `denied` means the account can't act any more, so the page has to clear what it shows. */
export type QuickOutcome={notice:string;id:string;gone?:boolean;price_cents?:number;times?:Slot[]}|{denied:JourneyApiError};

const dollars=(cents:number)=>money(cents).replace(/\.00$/,'');
const STEP=5000;

function Estimate({estimate}:{estimate:QuickEstimate|null}){
  if(!estimate||estimate.low_cents===null||estimate.high_cents===null)return <p className="quick-estimate">No AI estimate for this one, so you set the price.</p>;
  const range=estimate.low_cents===estimate.high_cents?dollars(estimate.low_cents):`${dollars(estimate.low_cents)} to ${dollars(estimate.high_cents)}`;
  return <p className="quick-estimate">{estimate.status==='estimated'?'AI estimate':'AI estimate for part of the work'} <strong>{range}</strong> before GST</p>;
}

function PriceForm({estimate,first,disabled,onSend,onCancel}:{estimate:QuickEstimate|null;first:number|null;disabled:boolean;onSend:(cents:number,code:string,words:string)=>void;onCancel:()=>void}){
  const [price,setPrice]=useState(first===null?'':String(first/100));
  const [code,setCode]=useState('');const [words,setWords]=useState('');const [problem,setProblem]=useState('');
  let cents:number|null=null;try{cents=quotePriceCents(price);}catch{/* the price is still being typed */}
  const changed=cents!==null&&estimateDecision(estimate,cents)==='changed',far=cents!==null&&isFarAbove(estimate,cents);
  const explain=changed&&!!code&&needsWords(code,estimate,cents!);
  const step=(by:number)=>setPrice(String(Math.max(STEP,(cents??first??0)+by)/100));
  return <form className="quick-form" onSubmit={event=>{event.preventDefault();
    if(cents===null){setProblem('Enter your price in dollars.');return;}
    if(changed&&!code){setProblem('Choose why your price is different.');return;}
    setProblem('');onSend(cents,changed?code:'',explain?words:'');}}>
    <fieldset disabled={disabled}>
      <div className="quick-price"><button type="button" aria-label="$50 less" onClick={()=>step(-STEP)}>− $50</button>
        <label><span className="sr-only">Your price before GST, in dollars</span><span className="quick-dollar"><span aria-hidden="true">$</span><input inputMode="decimal" autoComplete="off" value={price} placeholder="0" onChange={event=>setPrice(event.currentTarget.value.replace(/[$,\s]/g,''))}/></span></label>
        <button type="button" aria-label="$50 more" onClick={()=>step(STEP)}>+ $50</button></div>
      {changed&&<fieldset className="quick-reasons"><legend>Why is your price different?</legend><div>{Object.entries(PRICE_REASONS).map(([value,label])=><label key={value}><input type="radio" name="reason" value={value} checked={code===value} onChange={()=>{setCode(value);setProblem('');}}/><span>{label}</span></label>)}</div></fieldset>}
      {explain&&<label className="quick-words">{far?'This is far above the estimate, so tell the customer why':'Tell the customer why'}<textarea required minLength={far?MIN_FAR_ABOVE_REASON:MIN_REASON} maxLength={MAX_REASON} value={words} onChange={event=>setWords(event.currentTarget.value)} placeholder="For example: the dent is deeper than it looks"/></label>}
      {problem&&<p role="alert">{problem}</p>}
      <div className="quick-actions"><button type="submit" className="quick-main">{cents===null?'Send price':`Send ${dollars(cents)}`}</button><button type="button" onClick={onCancel}>Back</button></div>
    </fieldset>
  </form>;
}

type Command={action:'quote'|'decline';payload:Record<string,unknown>};
/**
 * The buttons for one request. `locked` is true while another one is being sent.
 */
export function QuickQuote({request,vehicle,account,locked,onBusy,onDone}:{request:QuickRequest;vehicle:string;account:string;locked:boolean;onBusy:(busy:boolean)=>void;onDone:(outcome:QuickOutcome)=>Promise<void>}){
  const {id,estimate,quote,scope,plan}=request;
  // The times that go with the price: those already offered, or the ones Skycar found, until the technician changes them.
  const [own,setOwn]=useState<Slot[]|null>(null);const times=own??(quote&&plan?.offered.length?plan.offered:plan?.times)??[];
  const [mode,setMode]=useState<'choose'|'price'|'decline'>('choose');const [sending,setSending]=useState(false);const [error,setError]=useState('');const [unsure,setUnsure]=useState(false);
  // Kept until the answer is known, so trying again can never send a second, different quote.
  const attempt=useRef<{key:string;command:Command;notice:string}|null>(null);const sendingNow=useRef(false);
  const suggested=suggestedPriceCents(estimate),disabled=locked||sending||unsure;

  async function send(command?:Command,notice=''){
    if(sendingNow.current||locked)return;
    if(!attempt.current){
      if(!command)return;
      try{readTechnicianCommand(command);}catch{setError('Something in this quote isn’t right. Refresh jobs and try again.');return;}
      attempt.current={key:crypto.randomUUID(),command,notice};
    }
    const current=attempt.current;sendingNow.current=true;setSending(true);setError('');onBusy(true);
    try{
      const result=await api(`/api/v1/technician/jobs/${id}`,{method:'POST',headers:{'Content-Type':'application/json','X-Skycar-Account':account,'Idempotency-Key':current.key},body:JSON.stringify(current.command)});
      if(result.account!==account)throw new JourneyApiError('Your technician account changed. Refresh before continuing.',403,false);
      readTechnicianCommandResult(result.data,id,current.command.action);
      attempt.current=null;setUnsure(false);setMode('choose');setOwn(null);
      await onDone({notice:current.notice,id,...(current.command.action==='decline'?{gone:true}:{price_cents:Number(current.command.payload.total_price_cents),times:(current.command.payload.times as Slot[]|undefined)??[]})});
    }catch(caught){
      if(caught instanceof JourneyApiError&&[401,403].includes(caught.status)){attempt.current=null;await onDone({denied:caught});}
      else if(caught instanceof JourneyApiError&&caught.status===404){attempt.current=null;await onDone({notice:`The ${vehicle} request is no longer open.`,id,gone:true});}
      else if(caught instanceof JourneyApiError&&!caught.retryable){attempt.current=null;setUnsure(false);setError(caught.message);}
      else setUnsure(true);
    }finally{sendingNow.current=false;setSending(false);onBusy(false);}
  }
  useKeepChecking(unsure,()=>send());
  const quoteFor=(cents:number,code='',words='')=>void send({action:'quote',payload:{scope_summary:scope,total_price_cents:cents,...priceReason(code,words),...(times.length?{times}:{})}},`${dollars(cents)} sent for the ${vehicle}${times.length?` with ${times.length===1?'1 free time':`${times.length} free times`}`:''}. The customer can choose you now.`);

  if(unsure)return <div className="quick-quote" role="status"><p>Your signal is weak. We’ll keep checking by ourselves whether that went through. It won’t be sent twice.</p><div className="quick-actions"><button type="button" className="quick-main" disabled={sending||locked} onClick={()=>void send()}>{sending?'Sending…':'Try now'}</button></div></div>;
  return <div className="quick-quote">
    {plan&&<WhenWanted plan={plan}/>}
    {!quote&&<Estimate estimate={estimate}/>}
    {quote&&<p className="quick-time">Your price: <strong>{quote.price_cents===null?'sent':dollars(quote.price_cents)}</strong>. The customer can choose you until {date(quote.expires_at)}.{!!plan?.offered.length&&<> You offered {plan.offered.map(item=>dateRange(item.starts_at,item.ends_at)).join(', or ')}.</>}</p>}
    {error&&<p role="alert" className="quick-error">{error}</p>}
    {plan&&(mode==='price'||(mode==='choose'&&!quote))&&<OfferTimes plan={plan} picked={times} disabled={disabled} onPick={setOwn}/>}
    {mode==='price'?<PriceForm estimate={estimate} first={quote?.price_cents??suggested} disabled={disabled} onSend={quoteFor} onCancel={()=>setMode('choose')}/>
      :mode==='decline'?<div><p>Decline this request? {quote?'Your price is withdrawn and the':'The'} job leaves your list.</p><div className="quick-actions"><button type="button" className="quick-main" disabled={disabled} onClick={()=>void send({action:'decline',payload:{}},`You declined the ${vehicle}.`)}>Yes, decline</button><button type="button" disabled={disabled} onClick={()=>setMode('choose')}>Keep it</button></div></div>
      :<div className="quick-actions">
        {!quote&&suggested!==null&&<button type="button" className="quick-main" disabled={disabled} onClick={()=>quoteFor(suggested)}>{sending?'Sending…':`Approve ${dollars(suggested)}`}</button>}
        <button type="button" className={!quote&&suggested===null?'quick-main':undefined} disabled={disabled} onClick={()=>{setError('');setMode('price');}}>{quote&&plan?'Change price or times':quote||suggested!==null?'Change price':'Set your price'}</button>
        <button type="button" className="quick-quiet" disabled={disabled} onClick={()=>{setError('');setMode('decline');}}>{quote?'Withdraw':'Can’t do it'}</button>
      </div>}
  </div>;
}

/** The first photo of a request, fetched when its card is near the screen. Nothing shows when there is none. */
export function RequestThumb({id,account}:{id:string;account:string}){
  const holder=useRef<HTMLSpanElement>(null);const [url,setUrl]=useState('');const [none,setNone]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();let made='';
    const watcher=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      watcher.disconnect();
      fetch(`/api/v1/technician/jobs/${id}/photos/1`,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{
        if(!response.ok||response.headers.get('X-Skycar-Account')!==account)throw new Error();
        const blob=await response.blob();if(controller.signal.aborted)return;made=URL.createObjectURL(blob);setUrl(made);
      }).catch(()=>{if(!controller.signal.aborted)setNone(true);});
    },{rootMargin:'300px'});
    if(holder.current)watcher.observe(holder.current);
    return()=>{controller.abort();watcher.disconnect();if(made)URL.revokeObjectURL(made);};
  },[id,account]);
  return none?null:<span ref={holder} className="quick-thumb">{url&&<img src={url} alt="The customer’s first photo"/>}</span>;
}
