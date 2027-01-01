"use client";
import { reloadOldPage } from '@/features/app-version';
import Link from 'next/link';
import {levelLabel} from '@/domain/technician/levels.mjs';
import {useCallback,useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {DamagePhotos} from '../damage-photos';
import {forgetCheckedPostcode,readCheckedPostcode} from '../checked-postcode';
import {PrivateJourneyPhoto} from './private-photo';
import {JourneyPayment} from './payment';
import {JobPoints} from '@/features/goals/job-points';
import {WaitingForPayer} from '@/features/payer/payer-link';
import {REFERRAL_POINTS} from '@/domain/care/credit.mjs';
import {wholeDollars} from '@/features/referrals/dollars';
import {MoneySafe,PaymentProtection} from './payment-protection';
import {CancelTogether} from './cancel-together';
import {ExtraWork} from './extra-work';
import {jobSignature,useJobChanges} from './use-job-changes';
import {FinishJob} from './finish-job';
import {WorkProblem} from './work-problem';
import {FixVisitPhotos} from './fix-photos';
import {Messages} from './messages';
import {AgreeTime} from './agree-time';
import {RushNote} from './rush';
import {TechnicianTrip} from './technician-trip';
import {BookingWait,QuotesAnswered,QuoteWait} from './quote-wait';
import {Aftercare,AftercareNote} from './aftercare';
import {RateTechnician} from './technician-review';
import {PastRepairs,ShareRepair} from './past-repairs';
import {AskedFirstPanel} from '../saved-technicians';
import {MobileService} from '@/features/care/mobile-service';
import {BookCleaning,ChooseCleaning} from './cleaning';
import {CleaningPlanPanel} from './cleaning-plan';
import {CleaningAdvert} from '../cleaning-advert';
import {BookingWeather,QuoteWeather} from './booking-weather';
import {BookingInvoices} from '@/features/invoices/invoices';
import {InsurerInvoicePanel} from '@/features/invoices/insurer-invoice';
import {TechnicianIdCard} from './technician-id-card';
import {TechnicianProfileFacts} from './technician-profile';
import {shortName,api,readJourney,stateDetail,states,events,problemReported,confirmedBefore,money,dateRange,date,JourneyApiError,type Journey,type Quote} from './types';
import {orderQuotes} from '@/domain/care/quote-order.mjs';
import {readCustomerCompletionReviewResult} from '@/domain/care/completion-review.mjs';
import '../request-form.css';
import '../guest-request-form.css';
import {useKeepChecking,useSlow} from '@/features/care/keep-checking';
import {SignalNote} from '@/features/care/signal-note';
import {repliesChanged,REPLY_ARRIVED,REPLY_OPENED} from '@/features/care/replies/signals';
import './journey.css';
import { SkycarHome } from '@/components/skycar-logo';
type Attempt={key:string;account:string;action?:string;body?:string;photos?:File[]};
function canSelectQuote(quote:Quote, now:number){
 return quote.status==='issued' && Date.parse(quote.expires_at)>now;
}
function scheduleQuoteExpiry(expiresAt:number, onExpiry:(now:number)=>void){
 // Browsers limit a single timeout to a signed 32-bit delay.
 const delay=Math.min(Math.max(0,expiresAt-Date.now()),2_147_483_647);
 const timer=window.setTimeout(()=>onExpiry(Date.now()),delay);
 return ()=>window.clearTimeout(timer);
}
const offers=(quote:Quote)=>!quote.from_price_list&&!quote.starts_at&&!!quote.times?.length;
const offeredTime=(quote:Quote|null|undefined,starts:string)=>quote?.times?.find(item=>item.starts_at===starts);
const bookingNext=(quote:Quote)=>offers(quote)?'Next: tap one of their free times, or agree on another.':quote.from_price_list?'Next: pick a time, then pay.':quote.starts_at?'Next: add your address. You pay once the time is confirmed.':'Next: pick a day and time. You pay once it’s agreed.';
// The way to book, with what comes next right under it.
function BookButton({quote,yes=false,disabled,onBook}:{quote:Quote;yes?:boolean;disabled:boolean;onBook:(quote:Quote,now:number)=>void}){
 return <><button type="button" className="care-entry-button journey-booking-button" disabled={disabled} onClick={()=>onBook(quote,Date.now())}>{yes?'Yes, book':'Book'} {shortName(quote.expert_name)}</button><p>{bookingNext(quote)}</p></>;
}
// Free times that came with the price (D-047). Tapping one chooses the technician and the time together.
function OfferedTimes({quote,picked,deadline,disabled,onPick}:{quote:Quote;picked:string;deadline:string|null;disabled:boolean;onPick:(quote:Quote,time:string,now:number)=>void}){
 return <><p>Tap a time to book {shortName(quote.expert_name)}:</p><div className="journey-offered" role="group" aria-label={`Free times of ${quote.expert_name}`}>{quote.times!.map(time=><button key={time.starts_at} type="button" aria-pressed={picked===time.starts_at} disabled={disabled} onClick={()=>onPick(quote,time.starts_at,Date.now())}>{dateRange(time.starts_at,time.ends_at)}{deadline&&!!quote.extra_cents&&Date.parse(time.starts_at)>Date.parse(deadline)&&<small>After the 24 hours, so {wholeDollars(quote.extra_cents)} less</small>}</button>)}</div><button type="button" className="journey-text-button" disabled={disabled} onClick={()=>onPick(quote,'',Date.now())}>None of these suit me</button></>;
}
const bringIntoView=(part:HTMLElement|null)=>part?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
export function CustomerJourney({id,warranty=false,autoFinish=false,agreedRefunds=false,terms={},supportEmail=null,cleaningPlans=false}:{id:string;cleaningPlans?:boolean;warranty?:boolean;autoFinish?:boolean;agreedRefunds?:boolean;terms?:{repair?:ReactNode;cleaning?:ReactNode};supportEmail?:string|null}){
 const[data,setData]=useState<Journey|null>(null);const[account,setAccount]=useState('');const[loading,setLoading]=useState(true);
 const[error,setError]=useState('');const[busy,setBusy]=useState(false);const[uncertain,setUncertain]=useState(false);
 // The page couldn't be read over a weak signal. It is tried again by itself.
 const[unread,setUnread]=useState<false|'signal'|'server'>(false);const[wentThrough,setWentThrough]=useState(false);
 // Manifest slots may exist before every image has uploaded. Recovery resends the original set.
 const[recoveringPhotos,setRecoveringPhotos]=useState(false);const recovering=useRef(false);
 const setPhotoRecovery=useCallback((value:boolean)=>{recovering.current=value;setRecoveringPhotos(value);},[]);
 const[files,setFiles]=useState<File[]>([]);const[preparing,setPreparing]=useState(false);const[chosen,setChosen]=useState<Quote|null>(null);
 // One of the chosen technician's free times, or nothing: then the two agree on it afterwards.
 const[time,setTime]=useState('');
 const[quoteTime,setQuoteTime]=useState(0);
 const[issueDetails,setIssueDetails]=useState('');const[verified,setVerified]=useState(false);const[justConfirmed,setJustConfirmed]=useState(false);
 const canAct=useRef(false);const followed=useRef(false);const[photoRevision,setPhotoRevision]=useState(0);
 const verifiedScope=useRef('');const attempt=useRef<Attempt|null>(null);const epoch=useRef(0);const authority=useRef(0);const locked=useRef(false);const read=useRef<AbortController|null>(null);
 const clearPrivate=useCallback((cancelRead=false)=>{
  if(cancelRead){epoch.current++;read.current?.abort();setLoading(false);}
  authority.current++;canAct.current=false;setVerified(false);verifiedScope.current='';attempt.current=null;
  setData(null);setAccount('');setChosen(null);setPhotoRecovery(false);setFiles([]);setIssueDetails('');setPreparing(false);setUncertain(false);
 },[setPhotoRecovery]);
 const load=useCallback(async()=>{
  read.current?.abort();const controller=new AbortController();read.current=controller;const version=++epoch.current;
  // Keep draft components mounted during revalidation, but hide them until access is verified.
  canAct.current=false;setVerified(false);setLoading(true);setError('');
  try{const result=await api(`/api/v1/care/journey/${id}`,{signal:controller.signal});if(version!==epoch.current)return;if(!result.account)throw new Error('We could not verify access to this request.');
   const next=readJourney(result.data,id);const observedAt=Date.now();setQuoteTime(observedAt);const scope=`${id}:${result.account}`;
   if(verifiedScope.current!==scope){authority.current++;attempt.current=null;setUncertain(false);setFiles([]);setPreparing(false);setPhotoRecovery(false);setIssueDetails('');setChosen(null);}
   else setChosen(current=>next.state==='quotes_ready'?next.quotes.find(quote=>quote.id===current?.id&&canSelectQuote(quote,observedAt))||null:null);
   if(!['review','quotes_ready'].includes(next.state)){setPhotoRecovery(false);setFiles([]);setPreparing(false);}
   else if(next.photos.length&&!recovering.current){setFiles([]);setPreparing(false);}
   verifiedScope.current=scope;
   setUnread(false);setPhotoRevision(value=>value+1);setData(next);setAccount(result.account);canAct.current=true;setVerified(true);
  }catch(e){if(version!==epoch.current||controller.signal.aborted)return;if(!(e instanceof JourneyApiError)&&reloadOldPage())return;if(e instanceof JourneyApiError&&e.retryable){setUnread(e.status?'server':'signal');return;}setUnread(false);setError(e instanceof Error?e.message:'Unable to load request.');if(!(e instanceof JourneyApiError)||[401,403,404].includes(e.status))clearPrivate();}
  finally{if(version===epoch.current)setLoading(false);}
 },[id,clearPrivate,setPhotoRecovery]);
 const invalidate=useCallback(()=>{authority.current++;canAct.current=false;epoch.current++;read.current?.abort();},[]);
 useEffect(()=>{const refresh=()=>{void load();};const visible=()=>{if(document.visibilityState==='visible')refresh();};queueMicrotask(refresh);window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);document.addEventListener('visibilitychange',visible);return()=>{invalidate();window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',visible);};},[load,invalidate]);
 // The technician can finish (D-020) or ask to cancel (D-028) while they are with the customer.
 useJobChanges({url:`/api/v1/care/journey/${id}`,account,watching:data?.state==='in_progress'||data?.payer?.status==='waiting'||data?.cancel_together?.offer?.status==='open',signature:jobSignature(data),busy:locked,onChanged:load});
 // Quotes and confirmations appear by themselves (D-030). Applied quietly, so the page never flickers or loses what is being typed.
 const waiting=!!data&&['review','quotes_ready','booking_requested'].includes(data.state);const connecting=data?.state==='review'&&!data.wait;
 useEffect(()=>{
  if(!waiting||!account)return;
  let over=false;
  const look=()=>{
   if(document.visibilityState!=='visible'||locked.current||!canAct.current)return;
   const version=epoch.current,from=authority.current;
   api(`/api/v1/care/journey/${id}`).then(result=>{
    if(over||locked.current||attempt.current||version!==epoch.current||from!==authority.current||result.account!==account)return;
    const next=readJourney(result.data,id),now=Date.now();
    if(!['review','quotes_ready','booking_requested'].includes(next.state)){void load();return;}
    setData(next);setQuoteTime(now);
    setChosen(current=>next.state==='quotes_ready'?next.quotes.find(quote=>quote.id===current?.id&&canSelectQuote(quote,now))||null:null);
   }).catch(()=>{/* asked again shortly */});
  };
  const timer=window.setInterval(look,connecting?4000:15000);window.addEventListener(REPLY_ARRIVED,look);
  return()=>{over=true;window.clearInterval(timer);window.removeEventListener(REPLY_ARRIVED,look);};
 },[waiting,connecting,account,id,load]);
 // Something new on this page is news for the reply note too, so its sound comes with it (docs/REPLIES.md).
 const news=data&&!data.staff_view?`${data.state}:${data.quotes.map(quote=>quote.id).sort().join()}`:'',lastNews=useRef('');
 useEffect(()=>{if(news&&lastNews.current&&news!==lastNews.current)repliesChanged();lastNews.current=news||lastNews.current;},[news]);
 // The note's button leads to the answer: from another page through the address, on this page by moving to it.
 useEffect(()=>{
  if(!news)return;
  const go=(place:string)=>{if(place==='quotes'||place==='time')document.getElementById(place)?.scrollIntoView({block:'start'});};
  if(!followed.current){followed.current=true;go(window.location.hash.slice(1));}
  const opened=(event:Event)=>go((event as CustomEvent<string>).detail);
  window.addEventListener(REPLY_OPENED,opened);return()=>window.removeEventListener(REPLY_OPENED,opened);
 },[news]);
 const availableQuotes=data?.state==='quotes_ready'?orderQuotes(data.quotes.filter(quote=>canSelectQuote(quote,quoteTime))):[];
 const nextExpiry=availableQuotes.reduce((first,quote)=>Math.min(first,Date.parse(quote.expires_at)),Infinity);
 const updateQuoteTime=useCallback((now:number)=>{
  setQuoteTime(now);
  setChosen(current=>current&&canSelectQuote(current,now)?current:null);
 },[]);
 useEffect(()=>{
  if(!Number.isFinite(nextExpiry))return;
  return scheduleQuoteExpiry(nextExpiry,updateQuoteTime);
 },[nextExpiry,quoteTime,updateQuoteTime]);
 function checkCurrentQuote(quote:Quote,now:number){
  if(canSelectQuote(quote,now))return true;
  updateQuoteTime(now);
  return false;
 }
 function book(quote:Quote,now:number){
  if(!checkCurrentQuote(quote,now))return;
  if(chosen?.id===quote.id)bringIntoView(document.getElementById('book'));
  else setTime('');
  setChosen(quote);
 }
 function bookTime(quote:Quote,starts:string,now:number){book(quote,now);setTime(starts);}
 async function send(action?:string,payload?:unknown,upload=false){
  if(locked.current||!canAct.current||loading||verifiedScope.current!==`${id}:${account}`||!account||preparing)return;
  if(!attempt.current)attempt.current={key:crypto.randomUUID(),account,action,...(upload?{photos:[...files]}:{body:JSON.stringify({action,payload})})};
  const original=attempt.current;if(original.account!==account)return;
  const again=uncertain;locked.current=true;setBusy(true);setError('');setWentThrough(false);
  // Refreshes supersede reads, not writes from the same verified scope.
  const version=authority.current;
  try{
   let body:BodyInit=original.body||'';const headers:Record<string,string>={'Idempotency-Key':original.key};
   if(original.photos){const form=new FormData();original.photos.forEach(file=>form.append('photos',file));body=form;}else headers['Content-Type']='application/json';
   const result=await api(`/api/v1/care/journey/${id}${original.photos?'/photos':''}`,{method:'POST',headers,body});
   if(version!==authority.current)return;if(result.account!==account)throw new JourneyApiError('Your account changed. Refresh before continuing.',403,false);
   if(original.photos&&(!result.data||Object.keys(result.data).length!==1||result.data.stored!==original.photos.length))throw new Error('We could not verify that every selected photo was saved. Retry the same upload.');
   if(original.action==='confirm_completion'||original.action==='report_completion_issue')readCustomerCompletionReviewResult(result.data,id,original.action);
   attempt.current=null;setUncertain(false);if(original.photos){setFiles([]);setPhotoRecovery(false);}setIssueDetails('');if(original.action==='update_details')forgetCheckedPostcode(id);if(original.action==='confirm_completion')setJustConfirmed(true);if(again)setWentThrough(true);await load();
  }catch(e){
   if(version!==authority.current)return;
   if(e instanceof JourneyApiError&&[401,403,404].includes(e.status))clearPrivate(true);
   // Most likely another customer was faster: show the times that are left.
   else if(e instanceof JourneyApiError&&e.status===409&&original.action==='select_quote'&&original.body?.includes('starts_at')){attempt.current=null;setUncertain(false);setTime('');await load();}
   else{const retry=e instanceof JourneyApiError?e.retryable:true;setUncertain(retry);if(!retry)attempt.current=null;}
   setError(e instanceof Error?e.message:'Could not confirm this action.');
  }
  finally{locked.current=false;setBusy(false);if(attempt.current)setUncertain(true);}
 }
 const visible=verified&&!loading&&data?.id===id;
 // A step that went through brings the next one into view, but never while somebody is typing.
 const status=useRef<HTMLElement>(null),lastState=useRef<string|undefined>(undefined);const stateNow=data?.state;
 useEffect(()=>{const before=lastState.current;lastState.current=stateNow;if(before&&stateNow&&before!==stateNow&&['booking_requested','scheduled'].includes(stateNow)&&!document.activeElement?.matches('textarea'))bringIntoView(status.current);},[stateNow]);
 useKeepChecking(!!unread,load);useKeepChecking(uncertain,()=>send());
 useEffect(()=>{if(!wentThrough)return;const timer=window.setTimeout(()=>setWentThrough(false),10000);return()=>window.clearTimeout(timer);},[wentThrough]);
 const slow=useSlow(busy),slowRead=useSlow(loading);
 const refunded=data?.payment.status==='refunded'&&['booking_requested','scheduled'].includes(data.state);
 // Booked from a price list, but not paid yet (D-027).
 const held=data?.state==='scheduled'&&['not_requested','awaiting_payment'].includes(data.payment.status)?data.held_until??data.cleaning?.held_until??null:null;
 // Someone else was asked to pay, and hasn't yet (docs/PAYER_LINKS.md).
 const otherPays=data?.state==='scheduled'&&['not_requested','awaiting_payment'].includes(data.payment.status)&&data.payer?.status==='waiting'&&!data.staff_view?data.payer:null;
 const selected=data?.quotes.find(q=>q.id===data.selected_quote_id);
 // Chosen, and now the two agree on a time (D-034).
 const agreeing=data?.state==='booking_requested'&&!data.appointment&&!refunded;
 const letGo=agreeing&&data.events.findLast(event=>event.type==='booking_released'||event.type==='booking_confirmed')?.type==='booking_released';
 // The chosen quote as it is now: one of its times may just have gone.
 const bookable=chosen&&availableQuotes.find(quote=>quote.id===chosen.id)||chosen;const chosenTime=offeredTime(bookable,time);const deadline=data?.needed?.rush?.active?data.needed.rush.deadline:null;
 const offLate=!!chosenTime&&!!deadline&&Date.parse(chosenTime.starts_at)>Date.parse(deadline);const bookingTotal=bookable?bookable.total_price_cents-(offLate?bookable.extra_cents??0:0):0;
 function submitChoice(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!chosen||!checkCurrentQuote(chosen,Date.now()))return;
  void send('select_quote',{quote_id:chosen.id,address:new FormData(event.currentTarget).get('address'),...(chosenTime?{starts_at:time}:{})});
 }
 const onlyQuote=availableQuotes.length===1?availableQuotes[0]:null;const state=data?data.state==='quotes_ready'&&onlyQuote?{...states.quotes_ready,title:'Your quote is ready',detail:`${shortName(onlyQuote.expert_name)} can do the job for ${money(onlyQuote.total_price_cents)}. Happy with that?`}:refunded?{...states[data.state],title:'Your booking was refunded',detail:'Skycar refunded your payment, so this appointment won’t go ahead.'}:agreeing?{...states.booking_requested,title:`You’ve chosen ${selected?shortName(selected.expert_name):'your technician'}`,detail:letGo?'Your time wasn’t paid within the hour, so others can book it again. Your technician and price stay the same. Pick a time below.':'Next, pick a day and time. Then you pay to secure it.'}:otherPays?{...states.scheduled,title:`Waiting for ${otherPays.name} to pay`,detail:`Your time with ${selected?shortName(selected.expert_name):'your technician'} is held until then. Your booking is secured once it’s paid.`}:held?{...states.scheduled,title:'Pay to keep your time',detail:'We’re holding this appointment for you. It’s confirmed once you’ve paid.'}:data.state==='scheduled'&&['not_requested','awaiting_payment'].includes(data.payment.status)&&!data.staff_view?{...states.scheduled,title:'Last step: pay to secure your booking',detail:`Your time with ${selected?shortName(selected.expert_name):'your technician'} is agreed.`}:states[data.state]:null;const signedOff=data?.completion_review.state==='confirmed';
 const reported=data?problemReported(data):false;const everConfirmed=data?confirmedBefore(data):false;const finishedItself=data?.events.findLast(event=>event.type==='completion_confirmed'||event.type==='completion_auto_confirmed')?.type==='completion_auto_confirmed';const reportedBefore=!!data?.events.some(event=>event.type==='completion_issue_reported');
 // The job is done, confirmed and paid, so ask for the rating first thing. Hidden while a problem or refund is open.
 const rate=data?.completion_review.state==='confirmed'&&data.payment.status==='held'&&(data.technician_review==='available'||data.technician_review==='submitted');
 // Regular cleans (D-042): the next visit starts from the usual cleaner and time.
 const plan=data?.cleaning?.plan,nextVisit=plan&&!plan.latest&&plan.next_visit===id?plan:null;const usualCleaner=(q:Quote)=>!!nextVisit&&!!q.expert_id&&q.expert_id===nextVisit.expert_id;
  const shownQuotes=[...availableQuotes].sort((a,b)=>Number(usualCleaner(b))-Number(usualCleaner(a)));
 const quoteCard=(q:Quote)=>data&&<article className="journey-quote journey-booking-card" key={q.expert_id??q.id} aria-label={`Quote from ${q.expert_name}`}>
    <div className="technician-quote-header"><p className="eyebrow">{usualCleaner(q)?'YOUR USUAL CLEANER':q.from_price_list?'READY TO BOOK':'YOUR QUOTE'} · {q.expert_name}</p>
     {(q.top||levelLabel(q.level))&&<p className="journey-top">{levelLabel(q.top?3:q.level)}</p>}
     {q.technician&&<TechnicianProfileFacts profile={q.technician} km={q.distance_km} first={(q.times??[]).map(item=>item.starts_at).sort((a,b)=>Date.parse(a)-Date.parse(b))[0]}/>}
     {q.expert_id&&<Link className="technician-profile-link" href={'/care/technicians/'+q.expert_id+'/reviews'} aria-label={`Profile and reviews for ${q.expert_name}`}>Profile and reviews</Link>}
    </div>
    <div className="journey-booking-total"><strong className="journey-price">{money(q.total_price_cents)} total</strong><span>All fees included{!!q.extra_cents&&`, with ${wholeDollars(q.extra_cents)} for the 24-hour service`}</span></div>
    <div className="journey-booking-go">{offers(q)?<OfferedTimes quote={q} picked={chosen?.id===q.id?time:''} deadline={deadline} disabled={busy||uncertain} onPick={bookTime}/>:<BookButton quote={q} disabled={busy||uncertain} onBook={book}/>}</div>
    <h3 className="journey-booking-title">{data.request.description}</h3>
    <p className="journey-booking-meta">{data.request.vehicle}{data.details.suburb?<><br/><span className="journey-booking-place">At your address in {data.details.suburb}</span></>:null}</p>
    <div className="journey-booking-scope">{!!data.photos.length&&<PrivateJourneyPhoto key={`${account}:quote:${q.id}:${data.photos[0]}:${photoRevision}`} id={id} slot={data.photos[0]} account={account}/>}<div><h4>What’s included</h4><p>{q.scope_summary}</p></div></div>
    {q.repairs&&q.expert_id&&<PastRepairs gallery={q.repairs} name={shortName(q.expert_name)} profile={'/care/technicians/'+q.expert_id+'/reviews#past-repairs'}/>}
    {q.price_reason&&<div className="journey-booking-change"><h4>{q.far_above_estimate?'Well above the AI estimate':'Why the price differs from the AI estimate'}</h4>{q.far_above_estimate&&<p>This price is a lot higher than Skycar’s estimate for the damage you selected. The technician’s reason:</p>}<p>{q.price_reason}</p></div>}
    <dl><dt>{q.from_price_list?'Next free time':q.starts_at?'Proposed time':'Day and time'}</dt><dd>{q.starts_at&&q.ends_at?<>{dateRange(q.starts_at,q.ends_at)}<QuoteWeather forecast={q.weather}/></>:offers(q)?'Tap one of the times above, or agree on another together':'You agree on it together after you book'}</dd><dt>{q.from_price_list?'Price held until':'Quote valid until'}</dt><dd>{date(q.expires_at)}</dd></dl>
    {q.expert_id&&account&&!data.staff_view&&<Messages role="customer" id={id} account={account} name={q.expert_name} revision={photoRevision} expert={q.expert_id} quoteId={q.id} onQuoteChanged={load}/>}
   </article>;
 // The photos sit right under the sign-off while the customer decides.
 const deciding=data?.state==='completed'&&data.completion_review.state==='awaiting_review'&&!['refunding','refunded'].includes(data.payment.status);
 const jobPhotos=data&&!!(data.arrival_photos.length||data.completion_photos.length||data.fix_visits.length)&&<section className="journey-panel"><p className="eyebrow">{data.state==='completed'?'THE RESULT':'ON ARRIVAL'}</p>
   <h2>{data.fix_visits.length||(data.arrival_photos.length&&data.completion_photos.length)?'Before and after photos':data.arrival_photos.length?'Before photos':'Completion photos'}</h2>
   <div className="journey-before-after">{(['arrival','completion'] as const).map(set=>{const slots=set==='arrival'?data.arrival_photos:data.completion_photos;return !!slots.length&&<div key={set}>
    {(!!data.fix_visits.length||(!!data.arrival_photos.length&&!!data.completion_photos.length))&&<h3>{set==='arrival'?'Before':'After'}</h3>}
    <div className="journey-private-photos">{slots.map(slot=><PrivateJourneyPhoto key={`${account}:${set}:${slot}:${photoRevision}`} id={id} slot={slot} account={account} set={set}/>)}</div>
   </div>;})}</div>
   <FixVisitPhotos key={photoRevision} base={`/api/v1/care/journey/${id}`} id={id} account={account} visits={data.fix_visits}/>
  </section>;
 // Paying is the next thing to do on a confirmed booking, so it comes right after the status.
 const payNow=data?.state==='scheduled'&&['not_requested','awaiting_payment'].includes(data.payment.status);
 const payment=data&&selected&&account&&!(data.staff_view&&['not_requested','awaiting_payment'].includes(data.payment.status))&&(data.state==='scheduled'||data.payment.status!=='not_requested')&&(otherPays?<WaitingForPayer id={id} payer={otherPays} cents={data.credit?.card_cents??selected.total_price_cents} service={data.request.service} onChanged={load}/>:<JourneyPayment key={data.state==='scheduled'?data.appointment?.starts_at:'none'} id={id} payable={data.state==='scheduled'} payer={data.payer} payerLinks={data.payer_links===true} points={data.completion_review.state==='confirmed'?null:data.points} account={account} payment={data.payment} confirmed={everConfirmed} reported={reported} totalCents={selected.total_price_cents} credit={data.credit??null} friendCodes={data.friend_codes===true} giftVouchers={data.gift_vouchers===true} protection={<PaymentProtection warranty={warranty&&data.request.service==='repair'} autoFinish={autoFinish} agreedRefunds={agreedRefunds}/>} heldUntil={held} onChanged={load}/>);
 const hasContact=Boolean(data?.details.name&&data.details.phone);
 const suggestedPostcode=data?.kind==='account'&&!data.details.postcode?readCheckedPostcode(id):'';
 return <main className="journey-shell">
  <nav className="journey-nav"><SkycarHome/><Link href="/garage/jobs">My Jobs ↗</Link></nav>
  <header className="journey-header"><p className="eyebrow">YOUR BOOKING</p><h1>{visible?data.request.vehicle:'Your booking'}</h1><p>Your quotes, your technician and every update, in one place.</p></header>
  <div className="journey-toolbar"><span>{loading||unread?'Opening your booking…':visible?'Up to date':'Request unavailable'}</span><button type="button" disabled={loading||busy} onClick={()=>void load()}>Refresh</button></div>
  {error&&!uncertain&&<div className="care-entry-warning" role="alert"><p>{error}</p>{!visible&&<Link href={`/auth/sign-in?next=${encodeURIComponent(`/care/journey/${id}`)}`}>Sign in for a Garage request</Link>}{!visible&&<p>Booked without an account on another phone? Sign in with the email you used and <Link href="/garage">open your Garage</Link>.</p>}</div>}
  {(unread||slowRead)&&<SignalNote title="Still opening your booking">{unread==='server'?'Skycar is taking longer than usual.':'Your signal is weak.'} Everything you’ve sent is saved. Keep this page open and it will appear by itself.</SignalNote>}
  {uncertain&&<div className="signal-note" role="status"><strong>Still checking your last step</strong><p>We haven’t had an answer yet. Keep this page open and we’ll keep trying by ourselves. Nothing is sent twice.</p><button className="journey-text-button" disabled={busy||!visible||!account} onClick={()=>void send()}>Check again</button></div>}
  {!uncertain&&slow&&<SignalNote title="Still sending">Your connection is slow. Please keep this page open.</SignalNote>}
  {wentThrough&&visible&&<SignalNote title="That went through">Your last step is saved. This page shows where things are now.</SignalNote>}
  {data&&state&&<div key={`${data.id}:${account}`} hidden={!visible} inert={!visible}>
   {data.staff_view&&<div className="care-entry-warning" role="note"><p>You’re signed in as Skycar staff. Only the customer can pay for this job or finish it. To do that, <Link href="/auth/sign-out">sign out</Link> and sign in as the customer.</p></div>}
   <ol className="journey-progress" aria-label="Service progress">{['Review','Quote','Appointment','Service','Sign off'].map((label,index)=><li key={label} aria-current={index===state.step?'step':undefined} data-done={index<state.step||signedOff}><span>{index<state.step||signedOff?'✓':index+1}</span>{label}</li>)}</ol>
   {data.state==='review'&&account?<QuoteWait data={data} account={account} supportEmail={supportEmail}/>:<section ref={status} className="journey-status"><p className="eyebrow">{data.request.service==='repair'?'REPAIR':'CLEANING'}</p><h2>{state.title}</h2><p>{deciding&&!reported?`Check ${data.completion_photos.length?'the photos and the work itself':'the work'}, then sign it off.`:state.detail===states[data.state].detail?stateDetail(data):state.detail}</p>{data.state==='quotes_ready'&&availableQuotes.length>0&&<div className="journey-booking-go">{onlyQuote&&!offers(onlyQuote)?<><BookButton quote={onlyQuote} yes disabled={busy||uncertain} onBook={book}/></>:<button type="button" className="care-entry-button journey-booking-button" onClick={()=>bringIntoView(document.getElementById('quotes'))}>{onlyQuote?'Choose a time':`Compare ${availableQuotes.length} prices`}</button>}</div>}{data.state==='booking_requested'&&!refunded&&!agreeing&&<BookingWait data={data}/>}{data.appointment&&!refunded&&data.state!=='cancelled'&&<div className="journey-appointment"><strong>{dateRange(data.appointment.starts_at,data.appointment.ends_at)}</strong><span>{otherPays?'Secured once it’s paid':held?'Held until you pay':payNow?'Agreed. Pay below to secure it':['scheduled','in_progress','completed'].includes(data.state)?'Confirmed appointment':'Not confirmed yet'}</span></div>}</section>}
   {payNow&&payment}
   {data.needed?.rush&&!refunded&&!['cancelled','cancellation_requested'].includes(data.state)&&!data.staff_view&&<RushNote id={id} rush={data.needed.rush} state={data.state} paid={data.payment.status==='held'} onChanged={load}/>}
   {data.state==='scheduled'&&!refunded&&data.appointment&&selected&&account&&<TechnicianTrip key={`${account}:trip`} id={id} account={account} name={selected.expert_name} appointment={data.appointment} onStarted={load}/>}
   {data.technician_card&&<TechnicianIdCard key={`${account}:id-card`} journey={id} card={data.technician_card}/>}
   {agreeing&&selected&&account&&!data.staff_view&&<AgreeTime key={`${account}:time`} role="customer" id={id} account={account} name={selected.expert_name} revision={photoRevision} wait={data.wait} price={money(selected.total_price_cents)} onAgreed={load}/>}
   {selected&&account&&!data.staff_view&&['booking_requested','scheduled','in_progress','completed','cancellation_requested','cancelled'].includes(data.state)&&<Messages key={`${account}:messages`} role="customer" id={id} account={account} name={selected.expert_name} revision={photoRevision} agreeing={agreeing}/>}
   {deciding&&<FinishJob journey={data} paidBefore={everConfirmed} reportedBefore={reportedBefore} details={issueDetails} disabled={busy||uncertain} onDetails={setIssueDetails} onFinish={()=>void send('confirm_completion',{})} onReport={()=>void send('report_completion_issue',{details:issueDetails})}/>}
   {deciding&&jobPhotos}
   {!!data.invoices?.length&&account&&<BookingInvoices id={id} account={account} invoices={data.invoices} guest={data.kind==='guest'} focus={justConfirmed} onSaved={load}/>}
   {!!data.invoices?.length&&account&&data.request.service==='repair'&&<InsurerInvoicePanel key={`${account}:insurer`} id={id} account={account} revision={photoRevision} staff={data.staff_view===true}/>}
   {rate&&<RateTechnician id={id} focus={justConfirmed&&!data.invoices?.length}/>}
   {data.repair_share&&account&&!data.staff_view&&<ShareRepair key={`${account}:share`} id={id} account={account} share={data.repair_share}/>}
   {data.asked_first&&account&&['review','quotes_ready'].includes(data.state)&&<AskedFirstPanel id={id} account={account} asked={data.asked_first} quoted={availableQuotes.length>0} onChanged={load}/>}
   {data.cleaning&&account&&!data.staff_view&&<CleaningPlanPanel key={`${account}:plan`} id={id} account={account} vehicle={data.request.vehicle} cleaning={data.cleaning} state={data.state} paid={data.payment.status==='held'} now={quoteTime} onChanged={load}/>}
   {cleaningPlans&&!data.staff_view&&data.request.service==='repair'&&signedOff&&!reported&&data.payment.status==='held'&&<CleaningAdvert place="repaired"/>}
   {data.cleaning&&account&&!data.staff_view&&['review','quotes_ready'].includes(data.state)&&<ChooseCleaning id={id} account={account} cleaning={data.cleaning} onChanged={load}/>}
   {data.state==='quotes_ready'&&<section id="quotes" className="journey-section"><div className="journey-section-title"><div><p className="eyebrow">YOUR OPTIONS</p><h2>{availableQuotes.length===1?'Book your technician':'Choose your technician'}</h2><QuotesAnswered data={data} quotes={availableQuotes.length}/></div></div>{!availableQuotes.length?<p role="status">There are no quotes to choose from right now. Refresh to check again.</p>:<>
    {availableQuotes.length>1&&<p className="care-help">{availableQuotes.some(usualCleaner)?'Your usual cleaner first, then the best rated and closest.':'Best rated and closest first.'}</p>}
    <div className="journey-quote-grid">{shownQuotes.map(quoteCard)}</div>
   </>}
   {/* True of every quote, so it is said once under them instead of on each card. */}
   {availableQuotes.length>0&&<div className="journey-every-quote"><AftercareNote warranty={warranty&&data.request.service==='repair'}/>
    <div><h3>{data.request.service==='cleaning'?'If your car needs more work':'If the damage is different in person'}</h3><p>{data.request.service==='cleaning'?'Your technician will explain why and ask you to approve a new price before any extra work starts.':'Your technician will explain what’s changed and ask you to approve a revised quote before any extra work starts.'}</p></div></div>}
   {availableQuotes.length>0&&data.quotes.some(q=>q.status==='issued'&&!canSelectQuote(q,quoteTime))&&<p role="status">An earlier quote has expired. You can choose a current quote or refresh for updates.</p>}
   {chosen?.from_price_list&&account&&<div key={chosen.id} id="book" ref={bringIntoView}><BookCleaning key={chosen.id} id={id} account={account} quote={chosen} area={`${data.details.suburb??''} ${data.details.postcode??''}`.trim()} usual={nextVisit&&usualCleaner(chosen)?nextVisit.next_at:undefined} usualAddress={nextVisit?.address} ready={hasContact} onBooked={load} onBack={()=>setChosen(null)}><MobileService service={data.request.service} brief/></BookCleaning></div>}
   {chosen&&bookable&&!chosen.from_price_list&&<form key={chosen.id} id="book" className="journey-panel journey-choice" ref={bringIntoView} onSubmit={submitChoice}><h3>Book {shortName(chosen.expert_name)} · {money(bookingTotal)} total, all fees included</h3>{chosenTime&&<p className="journey-chosen-time">{dateRange(chosenTime.starts_at,chosenTime.ends_at)}</p>}{offLate&&<p>This is after the 24 hours, so the extra {wholeDollars(bookable.extra_cents??0)} is off.</p>}{chosen.starts_at&&chosen.ends_at&&<p className="journey-booking-meta">{dateRange(chosen.starts_at,chosen.ends_at)}</p>}<p>{chosen.scope_summary}</p><label className="care-field">Service street address<input name="address" minLength={5} maxLength={250} required autoComplete="street-address" placeholder="Street address for this appointment" disabled={busy||uncertain}/></label><MobileService service={data.request.service} brief/><p className="care-help">{data.details.suburb} {data.details.postcode}. {chosenTime?'Your time is booked as soon as you tap the button. You then pay to secure it, before the work starts.':chosen.starts_at?'Skycar confirms the time with your technician first. You pay once it’s confirmed, before the work starts.':`Next, you and ${shortName(chosen.expert_name)} agree on a day and time. You pay once it’s agreed, before the work starts.`}</p><MoneySafe/><details className="journey-protection-details"><summary>See how your money is protected</summary><PaymentProtection warranty={warranty&&data.request.service==='repair'} autoFinish={autoFinish} agreedRefunds={agreedRefunds}/></details>{!hasContact&&<p className="care-entry-warning" role="status">Add your name and phone under “Service details” below first, so your technician can reach you.</p>}<button className="care-entry-button" disabled={busy||uncertain||!hasContact} type="submit">{chosenTime?'Book this time':chosen.starts_at?'Request this appointment':'Continue to day and time'}</button><button className="journey-text-button" disabled={busy||uncertain} onClick={()=>setChosen(null)} type="button">Back to quotes</button></form>}</section>}
   {data.state==='scheduled'&&!refunded&&<MobileService service={data.request.service} booked/>}
   {!refunded&&<BookingWeather role="customer" forecast={data.weather} supportEmail={supportEmail}/>}
   {account&&['scheduled','in_progress','completed'].includes(data.state)&&<ExtraWork role="customer" id={id} account={account} revision={photoRevision} live={data.state!=='completed'&&data.payment.status==='held'} onChanged={load}/>}
   {account&&data.cancel_together&&<CancelTogether role="customer" id={id} account={account} view={data.cancel_together} state={data.state} onChanged={load}/>}
   {selected&&<section className="journey-panel"><p className="eyebrow">YOUR TECHNICIAN</p><h2>{selected.expert_name}</h2><strong className="journey-price">{money(selected.total_price_cents)}</strong><p>{selected.scope_summary}</p><p>{data.details.address} {data.details.suburb} {data.details.postcode}</p>{(data.payment.status==='not_requested'||data.payment.status==='awaiting_payment')&&<p className="care-help">{otherPays?`Waiting for ${otherPays.name} to pay.`:data.state==='scheduled'?held?'Pay above to keep your time.':'Your booking is confirmed. Pay above to secure it and see your technician’s Skycar ID card.':'No payment has been taken through Skycar.'}</p>}</section>}
   {selected?.expert_id&&<Link className="technician-profile-link" href={'/care/technicians/'+selected.expert_id+'/reviews'}>Verified reviews for {selected.expert_name}</Link>}
   {!payNow&&payment}
   <div className="journey-columns"><section className="journey-panel"><p className="eyebrow">THE WORK</p><h2>Your request</h2><p className="journey-description">{data.request.description}</p><div className="journey-private-photos">{data.photos.map(slot=><PrivateJourneyPhoto key={`${account}:${slot}:${photoRevision}`} id={id} slot={slot} account={account}/>)}</div>
   {['review','quotes_ready'].includes(data.state)&&<>
    {/* Rarely needed, so it stays folded away: most customers would only wonder what went wrong. */}
    {!!data.photos.length&&!recoveringPhotos?<details className="journey-missing-photo"><summary>Is a photo missing?</summary>
     <p className="care-help">If sending stopped halfway, choose all the same photos again, in the same order, on the same browser and device. Saved photos can’t be replaced.</p>
     <button className="journey-text-button" disabled={busy||uncertain} onClick={()=>setPhotoRecovery(true)}>Send the photos again</button>
    </details>:<>
     <DamagePhotos files={files} disabled={busy||uncertain} onChange={setFiles} onProcessing={setPreparing}/>
     <button className="care-entry-button" disabled={!files.length||preparing||busy||uncertain} onClick={()=>void send(undefined,undefined,true)}>{data.photos.length?'Send the same photos':'Save photos'}</button>
     <p className="care-help">{data.photos.length?'Choose all the same photos, in the same order, on the same browser and device. This can’t add, replace or remove saved photos.':'Choose all your photos before you save. You can’t change them afterwards.'}</p>
     {recoveringPhotos&&<button className="journey-text-button" disabled={busy||uncertain} onClick={()=>{setFiles([]);setPreparing(false);setPhotoRecovery(false);}}>Cancel</button>}
    </>}
   </>}
   </section>
   <section className="journey-panel"><p className="eyebrow">WHERE &amp; WHO</p><h2>Service details</h2>{['review','quotes_ready'].includes(data.state)?<form key={JSON.stringify(data.details)} onSubmit={e=>{e.preventDefault();void send('update_details',Object.fromEntries(new FormData(e.currentTarget)));}}><fieldset disabled={busy||uncertain}><label className="care-field">Contact name<input name="name" required minLength={2} maxLength={100} defaultValue={data.details.name||''} autoComplete="name"/></label><label className="care-field">Phone<input name="phone" type="tel" required minLength={8} maxLength={24} defaultValue={data.details.phone||''} autoComplete="tel"/></label><label className="care-field">Suburb<input name="suburb" required minLength={2} maxLength={100} defaultValue={data.details.suburb||''} autoComplete="address-level2"/></label><label className="care-field">Postcode<input name="postcode" required pattern="[0-9]{4}" maxLength={4} defaultValue={data.details.postcode||suggestedPostcode} autoComplete="postal-code"/></label>{!data.details.postcode&&suggestedPostcode&&<p className="care-help" data-testid="postcode-prefill">Filled in from the postcode you used for the area check. Check it, then save.</p>}<button className="care-entry-button" type="submit">Save your details</button></fieldset></form>:<p>{data.details.name}<br/>{data.details.phone}<br/>{data.details.suburb} {data.details.postcode}</p>}<p className="care-help">{data.kind==='guest'?'To come back, open Skycar on this phone and tap My Jobs.':'This booking is saved with the car in your Garage.'}</p></section></div>
   {!deciding&&jobPhotos}
   {reported&&account&&<WorkProblem role="customer" id={id} account={account} revision={photoRevision} onChanged={load}/>}
   {data.state==='completed'&&data.completion_review.state==='confirmed'&&<section className="journey-panel journey-completion-outcome"><p className="eyebrow">ALL DONE</p><h2>Your job is finished</h2>
     <p>{finishedItself?'We didn’t hear from you on the day, so the job finished by itself.':'Thanks for signing off the work.'} Skycar handles the technician’s payout automatically.</p>
     {!rate&&data.technician_review==='available'&&<Link className="care-entry-button technician-review-link" href={'/care/journey/'+id+'/review'}>Review your technician</Link>}
     {!rate&&data.technician_review==='submitted'&&<p role="status">Your verified booking review is published.</p>}
     {data.technician_review==='unavailable'&&<p role="status">We couldn’t check your technician review. Refresh to try again.</p>}
     {data.payment.status==='held'&&<JobPoints points={data.points} cents={data.payment.amount_cents-(data.payment.partial_refunded_cents??0)} step="finished"/>}
     {data.friend_codes&&<p><Link href="/garage/invite">Invite a friend and get {REFERRAL_POINTS} points</Link></p>}
   </section>}
   {data.state==='completed'&&data.completion_review.state==='issue_reported'&&<section className="journey-panel journey-completion-outcome"><p className="eyebrow">REPORT SAVED</p><h2>You reported a problem</h2><blockquote>{data.completion_review.issue_details}</blockquote><p className="care-help">{!everConfirmed&&'Your payment stays held by Skycar. '}Only you, your technician and Skycar can see this.</p></section>}
   <Aftercare journey={data} now={quoteTime} terms={terms[data.request.service==='repair'?'repair':'cleaning']} details={issueDetails} disabled={busy||uncertain} onDetails={setIssueDetails} onReport={()=>void send('report_completion_issue',{details:issueDetails})}/>
   <section className="journey-panel"><h2>Updates</h2><ol className="journey-events"><li><span>Request sent</span><time>{date(data.request.created_at)}</time></li>{data.events.map(event=><li key={event.id}><span>{events[event.type]}</span><time>{date(event.occurred_at)}</time></li>)}</ol></section>
   <footer className="journey-footer"><p>Booking reference <span>{id}</span></p>{['review','quotes_ready','booking_requested','scheduled'].includes(data.state)&&<button className="journey-text-button" disabled={busy||uncertain} onClick={()=>void send('request_cancel',{})}>Request cancellation</button>}</footer>
  </div>}
 </main>;
}
