"use client";
/* eslint-disable @next/next/no-img-element -- Private images are fetched after access verification and use local object URLs. */
import Link from 'next/link';
import {DamagePhotos} from '@/features/care/damage-photos';
import {useCallback,useEffect,useRef,useState} from 'react';
import {readTechnicianInbox,readTechnicianDetail} from '@/domain/technician/inbox.mjs';
import {quotePriceCents,quoteInstant,readTechnicianCommand,readTechnicianCommandResult} from '@/domain/technician/commands.mjs';
import {api,date,money,JourneyApiError} from '@/features/care/journey/types';
import {MAX_REASON,MIN_FAR_ABOVE_REASON,MIN_REASON,PRICE_REASONS,estimateDecision,isFarAbove,suggestedPriceCents} from '@/domain/quoting/job-estimate.mjs';
import {markDetails,type JobPhotoCheck} from '@/domain/quoting/photo-scan';
import {Rings} from '@/features/quoting/rings';
import {CleaningPricesPanel} from './cleaning-prices';
import {TechnicianJobTypes} from './job-types';
import {ProfilePhotoPanel} from './profile-photo';
import {TechnicianTravel} from './travel';
import {aboutKm} from '@/domain/technician/travel.mjs';
import {MembershipNotice} from './membership';
import {TechnicianNav} from './nav';
import type {readCustomerAnswer} from '@/domain/care/finish-job.mjs';
import {CustomerAnswer} from './customer-answer';
import {QuoteTimeField} from './quote-time-field';
import {ContactAddress,TechnicianSchedule,TechnicianTripPanel} from './trip';
import {WorkProblem} from '@/features/care/journey/work-problem';
import {BookingWeather,RainOutlookNote} from '@/features/care/journey/booking-weather';
import {readBookingForecast,readRainOutlook} from '@/domain/weather/forecast';
import {Messages} from '@/features/care/journey/messages';
import {CancelTogether} from '@/features/care/journey/cancel-together';
import {ExtraWork} from '@/features/care/journey/extra-work';
import {jobSignature,useJobChanges} from '@/features/care/journey/use-job-changes';
import type {readCancelView} from '@/domain/care/cancel-together.mjs';
import './inbox.css';

type Profile={expert_id:string;business_name:string;description:string;services:string[];postcodes:string[];insurance_valid_until:string};
type Job={id:string;kind:'account'|'guest';vehicle:string;service:'repair'|'cleaning';description:string;postcode:string;state:string;access:'invited'|'selected';created_at:string;appointment:{starts_at:string;ends_at:string}|null;contact:Record<string,string>|null;photos?:number[]};
type Inbox={profile:Profile;jobs:Job[];has_more:boolean;rain_jobs?:string[];new_messages?:string[];distances?:Record<string,number>};
type OwnQuote={id:string;scope_summary:string;technician_price_cents?:number|null;total_price_cents:number;currency:string;status:string;expires_at:string;starts_at:string;ends_at:string};
type JobEstimate={status:'estimated'|'needs_review';source:'service'|'preview';low_cents:number|null;high_cents:number|null;lines:{label:string;low_cents:number|null;high_cents:number|null;note:string|null}[]};
type Detail={profile:Profile;job:Job;own_quotes?:OwnQuote[];arrival_photos?:number[];completion_photos?:number[];estimate?:JobEstimate|null;photo_checks?:JobPhotoCheck[];asked_first_until?:string|null;distance_km?:number|null;customer_answer?:ReturnType<typeof readCustomerAnswer>|null;cancel_together?:ReturnType<typeof readCancelView>;weather?:unknown;rain_outlook?:unknown};
type Attempt={key:string;account:string;id:string;action:'quote'|'decline'|'start'|'complete'|'upload';body?:string;files?:File[];photos?:'arrival'|'completion'};
// The customer's page has its own wording for the same states.
const states:Record<string,{title:string;detail:string}>={
  review:{title:'Waiting for your price',detail:'Check the damage and the photos, then send your price and a time you can do it.'},
  quotes_ready:{title:'Customer is comparing prices',detail:'At least one technician has sent a price. You can still send or change yours.'},
  booking_requested:{title:'The customer picked you',detail:'Skycar is checking the time. You’ll see here when it is confirmed.'},
  scheduled:{title:'Booking confirmed',detail:'Your appointment and what to do next are below.'},
  in_progress:{title:'Work started',detail:'Save your completion photos when you have finished, then complete the work.'},
  completed:{title:'Work completed',detail:'Your photos and the record of the work are saved.'},
  cancellation_requested:{title:'Cancellation requested',detail:'Skycar is checking a cancellation. Keep the time free until it is settled.'},
  cancelled:{title:'Cancelled',detail:'This job will not go ahead.'},
};
// Matches the database rule: before photos can be saved from one hour before the appointment.
const BEFORE_PHOTOS_OPEN_MS=3_600_000;

const estimateRange=(low:number|null,high:number|null)=>low===null||high===null?'You price this part':low===high?money(low):`${money(low)} to ${money(high)}`;

function JobEstimatePanel({estimate}:{estimate:JobEstimate}){
  return <section className="technician-panel"><h2>Preliminary AI estimate</h2>
    {estimate.source==='preview'&&<p><strong>Test preview.</strong> Typical prices, not the AI quoting service.</p>}
    <p><strong>{estimateRange(estimate.low_cents,estimate.high_cents)}</strong>{estimate.low_cents===null?'':estimate.status==='estimated'?' before GST and Skycar’s fee':' before GST and Skycar’s fee, for the parts it could price'}</p>
    <ul>{estimate.lines.map((line,index)=><li key={index}>{line.label}: {estimateRange(line.low_cents,line.high_cents)}{line.note&&line.low_cents!==null?`. ${line.note}`:''}</li>)}</ul>
    <p>It is based on the damage the customer selected and, when the AI could see it clearly, the damage in their photos. You confirm the final price.</p>
  </section>;
}

function PriceFields({estimate,quoted}:{estimate:JobEstimate|null;quoted?:number|null}){
  const suggested=suggestedPriceCents(estimate),first=quoted??suggested;
  const [price,setPrice]=useState(first===null?'':(first/100).toFixed(2));
  let decision:'confirmed'|'changed'|null=null,farAbove=false;
  try{const cents=quotePriceCents(price);decision=estimateDecision(estimate,cents);farAbove=isFarAbove(estimate,cents);}catch{/* the price is still being typed */}
  return <>
    <label>Your price before GST (AUD)<input name="total_price" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" placeholder="200.00" value={price} onChange={event=>setPrice(event.currentTarget.value)}/></label>
    {suggested!==null&&<p className={farAbove?'technician-price-check':'care-help'} role="status">{farAbove?`Please check this price. It is far above the AI estimate of ${estimateRange(estimate!.low_cents,estimate!.high_cents)}. You can still send it, but the customer will see “Well above the AI estimate” on your quote, with your reason.`:decision==='changed'?'Your price is outside the AI estimate, so please say why. The customer sees what you write.':decision==='confirmed'?'Your price is within the AI estimate. Sending it confirms the estimate.':'Enter your price.'}</p>}
    {decision==='changed'&&<PriceReason name="estimate_reason" minLength={farAbove?MIN_FAR_ABOVE_REASON:MIN_REASON}/>}
  </>;
}

function PriceReason({name,minLength=MIN_REASON}:{name:string;minLength?:number}){
  return <>
    <label>Main reason for a different price<select name={`${name}_code`} required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(PRICE_REASONS).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>
    <label>In your own words<textarea name={name} required minLength={minLength} maxLength={MAX_REASON} placeholder="For example: the dent is deeper than it looks"/></label>
  </>;
}

// Optional. Teaches the quoting AI; the customer's price and the technician's payout stay as booked.
function OnsitePrice(){
  const [different,setDifferent]=useState(false);
  return <>
    <label className="technician-check"><input type="checkbox" checked={different} onChange={event=>setDifferent(event.currentTarget.checked)}/> This job was worth a different price than I quoted.</label>
    {different&&<>
      <p className="care-help">This helps the AI estimate the next job better. It doesn’t change what the customer pays or what you’re paid.</p>
      <label>What the job was worth, before GST (AUD)<input name="onsite_price" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?"/></label>
      <PriceReason name="onsite_reason"/>
    </>}
  </>;
}

function PhotoCheckNote({check}:{check:JobPhotoCheck}){
  return <figcaption><strong>AI photo check · {check.label}</strong><ol>{check.marks.map((mark,index)=><li key={index}>{markDetails(mark)}{mark.similar.low_cents!==null&&`. ${mark.similar.jobs} similar past repairs: ${estimateRange(mark.similar.low_cents,mark.similar.high_cents)} before GST`}</li>)}</ol></figcaption>;
}

function PrivatePhoto({id,slot,account,set='request',check}:{id:string;slot:number;account:string;set?:'request'|'arrival'|'completion';check?:JobPhotoCheck}){
  const element=useRef<HTMLImageElement>(null);const[failed,setFailed]=useState(false);
  useEffect(()=>{const controller=new AbortController();let url:string|undefined;const image=element.current;
    void fetch(`/api/v1/technician/jobs/${id}/${set==='request'?'photos':`${set}-photos`}/${slot}`,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{
      if(!response.ok||response.headers.get('X-Skycar-Account')!==account)throw new Error();
      const blob=await response.blob();if(controller.signal.aborted)return;url=URL.createObjectURL(blob);if(image)image.src=url;
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return()=>{controller.abort();if(image)image.removeAttribute('src');if(url)URL.revokeObjectURL(url);};
  },[id,slot,account,set]);
  return <figure>{failed?<figcaption>Private photo unavailable. Refresh to retry.</figcaption>:check?<><div className="ringed"><img ref={element} alt={`Request photo ${slot} with the damage ringed`}/><Rings marks={check.marks} numbered/></div><PhotoCheckNote check={check}/></>:<img ref={element} alt={`${{request:'Request',arrival:'Before',completion:'Completion'}[set]} photo ${slot}`}/>}</figure>;
}

export function TechnicianInbox({id}:{id?:string}){
  const[inbox,setInbox]=useState<Inbox|null>(null);const[detail,setDetail]=useState<Detail|null>(null);const[account,setAccount]=useState('');
  const[loading,setLoading]=useState(true);const[error,setError]=useState('');const[status,setStatus]=useState(0);
  const[photoRevision,setPhotoRevision]=useState(0);const[verified,setVerified]=useState(false);const canAct=useRef(false);
  const epoch=useRef(0);const authority=useRef(0);const read=useRef<AbortController|null>(null);
  const attempt=useRef<Attempt|null>(null);const verifiedScope=useRef('');const photosFor=useRef('');const cancelling=useRef(false);const locked=useRef(false);
  const[files,setFiles]=useState<File[]>([]);const[preparing,setPreparing]=useState(false);const[checkedAt,setCheckedAt]=useState(0);const[busy,setBusy]=useState(false);const[uncertain,setUncertain]=useState(false);const[notice,setNotice]=useState('');
  const clearPrivate=useCallback((cancelRead=false)=>{if(cancelRead){epoch.current++;read.current?.abort();setLoading(false);}authority.current++;canAct.current=false;setVerified(false);setNotice('');setFiles([]);setPreparing(false);attempt.current=null;verifiedScope.current='';setUncertain(false);setAccount('');setInbox(null);setDetail(null);},[]);
  const load=useCallback(async()=>{
    read.current?.abort();const controller=new AbortController();read.current=controller;const version=++epoch.current;
    // Native photo pickers trigger focus/visibility events. Preserve drafts, not visible access.
    canAct.current=false;setVerified(false);setLoading(true);setError('');setStatus(0);
    try{
      const result=await api(`/api/v1/technician/jobs${id?`/${id}`:''}`,{signal:controller.signal});if(version!==epoch.current)return;
      if(!result.account||!/^[0-9a-f-]{36}$/i.test(result.account))throw new Error('The technician account could not be verified.');
      const next=id?readTechnicianDetail(result.data,id):readTechnicianInbox(result.data);
      const scope=`${id||'inbox'}:${result.account}:${next.profile.expert_id}`;
      if(verifiedScope.current!==scope){authority.current++;attempt.current=null;setUncertain(false);setNotice('');setFiles([]);setPreparing(false);}
      if(id){setInbox(null);setDetail(next);// Unsaved before photos must never carry over into the after photos.
        if(photosFor.current!==next.job.state){photosFor.current=next.job.state;setFiles([]);setPreparing(false);}}else{setDetail(null);setInbox(next);}
      cancelling.current=!!id&&next.cancel_together?.offer?.status==='open';verifiedScope.current=scope;setPhotoRevision(value=>value+1);setAccount(result.account);setCheckedAt(Date.now());canAct.current=true;setVerified(true);
    }catch(caught){if(version!==epoch.current||controller.signal.aborted)return;
      // A cancelled job can't be opened any more, so say why it's gone (D-028).
      if(cancelling.current&&caught instanceof JourneyApiError&&caught.status===404){clearPrivate();setVerified(true);setNotice('This job is cancelled. Don’t do any more work on it. The customer gets a full refund.');return;}
      setError(caught instanceof Error?caught.message:'Technician jobs could not be loaded.');if(caught instanceof JourneyApiError){setStatus(caught.status);if([401,403,404].includes(caught.status))clearPrivate();}else clearPrivate();}
    finally{if(version===epoch.current)setLoading(false);}
  },[id,clearPrivate]);
  const invalidate=useCallback(()=>{authority.current++;canAct.current=false;epoch.current++;read.current?.abort();},[]);
  useEffect(()=>{const refresh=()=>{void load();};const visible=()=>{if(document.visibilityState==='visible')refresh();};queueMicrotask(refresh);
    window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);document.addEventListener('visibilitychange',visible);
    return()=>{invalidate();window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',visible);};
  },[load,invalidate]);
  // The customer can answer, or ask to cancel, at any moment while the job is on (D-028).
  useJobChanges({url:`/api/v1/technician/jobs/${id}`,account,watching:!!detail?.cancel_together&&(detail.job.state==='in_progress'||detail.cancel_together.offer?.status==='open'),signature:jobSignature(detail),busy:locked,onChanged:load});
  async function send(action?:'quote'|'decline'|'start'|'complete'|'upload',payload?:Record<string,unknown>){
    if(locked.current||!canAct.current||loading||preparing||!account||!id||detail?.job.id!==id)return;
    if(!attempt.current){
      if(!action||(['start','complete','upload'].includes(action)?(detail?.job.access!=='selected'||detail.job.state!==(action==='start'||(action==='upload'&&payload?.photos==='arrival')?'scheduled':'in_progress')):detail?.job.access!=='invited'))return;
      try{if(action==='upload'){if(!files.length)return;attempt.current={key:crypto.randomUUID(),account,id,action,files:[...files],photos:payload?.photos==='arrival'?'arrival':'completion'};}else{const command=readTechnicianCommand({action,payload});attempt.current={key:crypto.randomUUID(),account,id,action,body:JSON.stringify(command)};}}
      catch{setError('Check the scope, AUD price and proposed times.');return;}
    }
    const original=attempt.current;if(original.account!==account||original.id!==id)return;
    locked.current=true;setBusy(true);setError('');setNotice('');
    // A focus read must not invalidate a same-scope save response.
    const version=authority.current;
    try{
      let body:BodyInit=original.body||'';const headers:Record<string,string>={'X-Skycar-Account':original.account};if(original.files){const form=new FormData();original.files.forEach(file=>form.append('photos',file));body=form;}else{headers['Content-Type']='application/json';headers['Idempotency-Key']=original.key;}
      const result=await api(`/api/v1/technician/jobs/${original.id}${original.files?`/${original.photos}-photos`:''}`,{method:'POST',headers,body});
      if(version!==authority.current)return;
      if(result.account!==original.account)throw new JourneyApiError('Your technician account changed. Refresh before continuing.',403,false);
      if(original.files){if(!result.data||Object.keys(result.data).length!==1||result.data.stored!==original.files.length)throw new Error('The photo upload could not be verified.');}else readTechnicianCommandResult(result.data,original.id,original.action);attempt.current=null;setFiles([]);setUncertain(false);
      if(original.action==='decline'){epoch.current++;read.current?.abort();setLoading(false);canAct.current=false;setVerified(true);setDetail(null);setInbox(null);setNotice('You declined this request. It has been removed from your review inbox.');}
      else{setNotice(original.photos==='arrival'?'Before photos are saved. The customer sees them once work starts.':original.action==='upload'?'Completion photos are saved privately. Confirm completion when ready.':original.action==='complete'?'Work completion is recorded. The customer sees your before and after photos, and can sign off the work now.':original.action==='start'?'Work has started. The customer can see this saved progress.':'Your proposal is saved for the customer to review. The appointment is not confirmed.');await load();}
    }catch(caught){
      if(version!==authority.current)return;
      if(caught instanceof JourneyApiError&&[401,403,404].includes(caught.status)){clearPrivate(true);setStatus(caught.status);}
      else if(caught instanceof JourneyApiError&&!caught.retryable){attempt.current=null;setUncertain(false);}
      setError(caught instanceof Error?caught.message:'The action could not be confirmed. Retry the same action.');
    }finally{locked.current=false;setBusy(false);if(attempt.current)setUncertain(true);}
  }
  const profile=inbox?.profile||detail?.profile;const job=detail?.job;
  // The quote the customer can book now. A new day, time or price agreed in the chat goes on it.
  const current=job?.access==='invited'?detail?.own_quotes?.find(quote=>quote.status==='issued'&&Date.parse(quote.expires_at)>checkedAt):undefined;
  const visible=verified&&!loading&&(id?job?.id===id||(!job&&!!notice):!!inbox);
  const next=id?`/technician/jobs/${id}`:'/technician/jobs';
  return <main className="technician-shell">
    <TechnicianNav current={id?undefined:'/technician/jobs'}/>
    <header><p className="technician-eyebrow">TECHNICIAN WORKSPACE</p><h1>{id?'Job review':'Your job inbox'}</h1><p>Review the work Skycar has shared with your account.</p></header>
    <div className="technician-toolbar"><span role="status">{loading?'Verifying your account and jobs…':visible?'Latest saved status':'Access not verified'}</span><button type="button" disabled={loading||busy} onClick={()=>void load()}>Refresh jobs</button></div>
    {error&&<section className="technician-error" role="alert"><h2>{status===403?'Technician access required':status===404?'Job unavailable':'Unable to load technician jobs'}</h2><p>{error}</p>{[401,403].includes(status)&&<Link href={`/auth/sign-in?next=${encodeURIComponent(next)}`}>Sign in as a technician</Link>}{status===404&&<Link href="/technician/jobs">Return to your inbox</Link>}</section>}
    <div key={`${account}:${profile?.expert_id}:${id||'inbox'}`} hidden={!visible} inert={!visible}>
    {notice&&<section className="technician-panel" role="status"><p>{notice}</p>{!detail&&<Link href="/technician/jobs">Return to your inbox</Link>}</section>}
    {uncertain&&<section className="technician-panel" role="status"><p>The previous action has not been confirmed. Its original details are kept for a safe retry.</p><button disabled={busy||loading||!account} onClick={()=>void send()}>Retry same action</button></section>}
    {profile&&<section className="technician-profile"><h2>{profile.business_name}</h2>{!job&&<><p>{profile.description}</p><p>{profile.services.map(service=>service==='repair'?'Repair':'Cleaning').join(' · ')}</p>{profile.postcodes.length>5?<details><summary>You cover {profile.postcodes.length} postcodes</summary><p>{profile.postcodes.join(', ')}</p></details>:<p>Service postcodes: {profile.postcodes.join(', ')}</p>}</>}</section>}
    {inbox&&account&&<ProfilePhotoPanel key={`photo:${account}`}/>}
    {inbox&&account&&<><TechnicianJobTypes key={account} account={account}/><CleaningPricesPanel key={`${account}:prices`} account={account}/></>}
    {inbox&&account&&<TechnicianTravel key={`travel:${account}`} account={account}/>}
    {inbox&&account&&<MembershipNotice key={`membership:${account}`} account={account}/>}
    {inbox&&<TechnicianSchedule jobs={inbox.jobs}/>}
    {inbox&&<section aria-label="Your technician jobs">{inbox.jobs.length===0?<div className="technician-panel"><h2>No jobs shared yet</h2><p>Skycar sends you jobs that match the work you can do, the distance you travel and your open hours. Keep your availability up to date so you’re asked.</p></div>:<ul className="technician-jobs">{inbox.jobs.map(item=><li key={item.id}><Link href={`/technician/jobs/${item.id}`}><span className="technician-eyebrow">{item.service==='repair'?'REPAIR':'CLEANING'} · {item.access==='invited'?'INVITED TO REVIEW':'YOUR JOB'}</span><h2>{item.vehicle}</h2><p>{item.description}</p><strong>{states[item.state].title}</strong><span>Service postcode {item.postcode}{inbox.distances?.[item.id]!==undefined&&` · ${aboutKm(inbox.distances[item.id])} away`}</span>{inbox.rain_jobs?.includes(item.id)&&<span className="rain-label">Rain likely at this booking</span>}{inbox.new_messages?.includes(item.id)&&<span className="message-label">New message</span>}<span className="technician-open">Review job →</span></Link></li>)}</ul>}{inbox.has_more&&<p>Showing your latest 50 jobs. Ask operations about older work.</p>}</section>}
    {job&&<>
      <section className="technician-panel"><p className="technician-eyebrow">{job.access==='invited'?'INVITATION TO REVIEW — NO BOOKING':'YOUR SELECTED JOB'}</p><h2>{job.vehicle}</h2><h3>{states[job.state].title}</h3><p>{states[job.state].detail}</p><p className="technician-description">{job.description}</p><p>Service postcode {job.postcode}{typeof detail?.distance_km==='number'&&` · ${aboutKm(detail.distance_km)} from where you start`}</p>{job.appointment&&<p><strong>{date(job.appointment.starts_at)}</strong><br/>Until {date(job.appointment.ends_at)} · Adelaide time<br/>{['scheduled','in_progress','completed'].includes(job.state)?'Confirmed appointment':'Appointment requires confirmation'}</p>}</section>
      {job.access==='selected'&&<BookingWeather role="technician" forecast={readBookingForecast(detail?.weather)}/>}
      {!!detail?.own_quotes?.length&&<section className="technician-panel"><h2>Your saved proposals</h2><p>Only your own prices are shown. A proposal does not reserve a slot.</p>{detail.own_quotes.map(quote=><article key={quote.id} className="technician-saved-quote"><strong>{quote.technician_price_cents?`Your price ${money(quote.technician_price_cents)} before GST`:money(quote.total_price_cents)} · {quote.status}</strong>{quote.technician_price_cents?<p>Customer total {money(quote.total_price_cents)}, including Skycar’s service fee and GST.</p>:null}<p>{quote.scope_summary}</p><p>{date(quote.starts_at)} to {date(quote.ends_at)} · Adelaide time<br/>Valid until {date(quote.expires_at)}</p></article>)}</section>}
      {job.access==='invited'&&detail?.estimate&&<JobEstimatePanel estimate={detail.estimate}/>}
      {job.access==='invited'&&detail?.asked_first_until&&!detail.own_quotes?.some(quote=>quote.status==='issued')&&<section className="technician-panel"><h2>This customer asked for you</h2><p>You’ve worked for them before, so only you have this job until <strong>{date(detail.asked_first_until)}</strong>. After that, other technicians are asked too. If you can’t take it, please decline so they don’t have to wait.</p></section>}
      {job.access==='invited'&&!!detail?.own_quotes?.length&&<Messages key={`${account}:${id}:messages`} role="technician" id={job.id} account={account} name="the customer" revision={photoRevision} quoting/>}
      {job.access==='invited'&&<section className="technician-panel"><h2>{current?'Change your quote':'Propose your work and appointment'}</h2><p>{current?'Agreed on another day, time or price with the customer? Change it here and send it. They book what is on your quote, not what was said in the chat.':'Submit the complete AUD price and a time you can offer. Skycar operations confirms capacity after the customer selects a proposal.'}</p><form key={`${account}:${id}:${current?.id??''}`} onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);
        const time=(name:string)=>quoteInstant(form.get(name),String(form.get(`${name}_occurrence`)??''));
        try{if(time('expires_at')>time('starts_at'))throw new Error('“Quote valid until” must be before the appointment starts.');
          void send('quote',{scope_summary:form.get('scope_summary'),total_price_cents:quotePriceCents(form.get('total_price')),...(form.has('estimate_reason')?{estimate_reason:String(form.get('estimate_reason')).trim(),estimate_reason_code:form.get('estimate_reason_code')}:{}),expires_at:time('expires_at'),starts_at:time('starts_at'),ends_at:time('ends_at')});}catch(caught){setError(caught instanceof Error?caught.message:'Check your proposal.');}}}>
        <fieldset disabled={busy||uncertain||loading}><label>Work and inspection scope<textarea name="scope_summary" required minLength={10} maxLength={2000} defaultValue={current?.scope_summary}/></label><PriceFields estimate={detail?.estimate??null} quoted={current?.technician_price_cents}/><p className="care-help">Skycar adds its 15% service fee and GST, and the customer sees one total. You are paid your full price, plus GST if you are GST-registered.</p><div className="technician-form-grid">
          <QuoteTimeField name="expires_at" label="Quote valid until" initial={current?.expires_at}/>
          <QuoteTimeField name="starts_at" label="Proposed appointment start" initial={current?.starts_at}/>
          <QuoteTimeField name="ends_at" label="Proposed appointment end" initial={current?.ends_at}/>
        </div><RainOutlookNote outlook={readRainOutlook(detail?.rain_outlook)} postcode={job.postcode}/><p>Enter times in this device’s timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Saved appointments display in Adelaide time.</p><button type="submit">{current?'Send changed quote':'Send proposal to customer'}</button></fieldset>
      </form><form onSubmit={event=>{event.preventDefault();void send('decline',{});}}><fieldset disabled={busy||uncertain||loading}><label className="technician-check"><input type="checkbox" required/> I cannot take this request and want to withdraw my current proposal.</label><button type="submit">Decline request</button></fieldset></form></section>}
      {job.access==='selected'&&job.state==='scheduled'&&job.appointment&&<TechnicianTripPanel key={`${account}:${id}:trip`} id={job.id} account={account} contact={job.contact} appointment={job.appointment} revision={photoRevision}/>}
      {job.access==='selected'&&<Messages key={`${account}:${id}:messages`} role="technician" id={job.id} account={account} name={job.contact?.name?.trim().split(/\s+/)[0]||'your customer'} revision={photoRevision}/>}
      {job.access==='selected'&&job.state==='scheduled'&&<section className="technician-panel"><h2>Before photos</h2>
        {detail?.arrival_photos?.length?<><p>Saved. The customer sees them once work starts.</p><div className="technician-photos">{detail.arrival_photos.map(slot=><PrivatePhoto key={`${account}:${id}:arrival:${slot}:${photoRevision}`} account={account} id={job.id} slot={slot} set="arrival"/>)}</div></>
        :job.appointment&&Date.parse(job.appointment.starts_at)-BEFORE_PHOTOS_OPEN_MS<=checkedAt?<>
          <p>Every job needs one to three photos of the car when you arrive. Save them before you start work. Saved photos can’t be replaced.</p>
          <DamagePhotos key={`${account}:${id}:arrival`} purpose="arrival" files={files} disabled={busy||uncertain} onChange={setFiles} onProcessing={setPreparing}/>
          <button disabled={!files.length||busy||uncertain||loading||preparing} onClick={()=>void send('upload',{photos:'arrival'})}>Save before photos</button>
        </>:<p>Every job needs photos of the car when you arrive. You can add them from one hour before the appointment.</p>}
      </section>}
      {job.access==='selected'&&job.state==='scheduled'&&<section className="technician-panel"><h2>Start your confirmed work</h2><p>Start when you are ready to work at the confirmed appointment and the customer has paid. Skycar holds their payment until the job is finished. The customer will see the saved progress.</p>{job.appointment&&Date.parse(job.appointment.starts_at)<=checkedAt?<form key={`${account}:${id}:start`} onSubmit={event=>{event.preventDefault();void send('start',{});}}>{!detail?.arrival_photos?.length&&<p>Save your before photos first.</p>}<fieldset disabled={!detail?.arrival_photos?.length||busy||uncertain||loading||preparing}><label className="technician-check"><input type="checkbox" required/> I am ready to start this confirmed job.</label><button type="submit">Start work</button></fieldset></form>:<p>Work can start at the appointment time. Refresh jobs when it is due.</p>}</section>}
      {job.access==='selected'&&['in_progress','completed'].includes(job.state)&&!!detail?.arrival_photos?.length&&<section className="technician-panel"><h2>Before photos</h2><div className="technician-photos">{detail.arrival_photos.map(slot=><PrivatePhoto key={`${account}:${id}:arrival:${slot}:${photoRevision}`} account={account} id={job.id} slot={slot} set="arrival"/>)}</div></section>}
      {job.access==='selected'&&['scheduled','in_progress','completed'].includes(job.state)&&<ExtraWork key={`${account}:${id}:extra`} role="technician" id={job.id} account={account} revision={photoRevision} live={job.state==='in_progress'||(job.state==='scheduled'&&!!job.appointment&&Date.parse(job.appointment.starts_at)-3600000<=checkedAt)} canCancel={detail?.cancel_together?.possible} onChanged={load}/>}
      {detail?.cancel_together&&<CancelTogether role="technician" id={job.id} account={account} view={detail.cancel_together} state={job.state} onChanged={load}/>}
      {detail?.customer_answer&&<CustomerAnswer id={job.id} account={account} answer={detail.customer_answer} onChanged={load}/>}
      {job.access==='selected'&&['in_progress','completed'].includes(job.state)&&<section className="technician-panel">
        <h2>Completion evidence</h2>
        {!!detail?.completion_photos?.length&&<div className="technician-photos">{detail.completion_photos.map(slot=><PrivatePhoto key={`${account}:${id}:completion:${slot}:${photoRevision}`} account={account} id={job.id} slot={slot} set="completion"/>)}</div>}
        {job.state==='in_progress'&&<>
          <p>Save one to three clear photos of your finished work. The saved set cannot be replaced; select the original files in the same order to retry an interrupted upload.</p>
          <DamagePhotos key={`${account}:${id}:completion`} purpose="completion" files={files} disabled={busy||uncertain} onChange={setFiles} onProcessing={setPreparing}/>
          <button disabled={!files.length||busy||uncertain||loading||preparing} onClick={()=>void send('upload',{photos:'completion'})}>Save completion photos</button>
          <form key={`${account}:${id}:complete`} onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);
            try{void send('complete',form.has('onsite_price')?{onsite:{price_cents:quotePriceCents(form.get('onsite_price')),reason_code:form.get('onsite_reason_code'),reason:String(form.get('onsite_reason')).trim()}}:{});}catch(caught){setError(caught instanceof Error?caught.message:'Check the price.');}}}>
            <fieldset disabled={!detail?.completion_photos?.length||busy||uncertain||loading||preparing}>
              <label className="technician-check"><input type="checkbox" required/> I have finished the confirmed work and saved its completion photos.</label>
              <OnsitePrice/>
              <button type="submit">Complete work</button>
            </fieldset>
          </form>
        </>}
        {job.state==='completed'&&<p>The completed work and photos are saved on the customer’s journey.</p>}
      </section>}
      {job.access==='selected'&&job.state==='completed'&&<WorkProblem key={`${account}:${id}:problem`} role="technician" id={job.id} account={account} revision={photoRevision} onChanged={load}/>}
      <section className="technician-panel"><h2>Private request photos</h2>{!!detail?.photo_checks?.length&&<p>The AI ringed the damage it could see. It can miss marks or get them wrong, so check each photo yourself.</p>}{job.photos?.length?<div className="technician-photos">{job.photos.map(slot=><PrivatePhoto key={`${account}:${id}:${slot}:${photoRevision}`} account={account} id={job.id} slot={slot} check={detail?.photo_checks?.find(item=>item.slot===slot)}/>)}</div>:<p>No request photos are saved.</p>}</section>
      <section className="technician-panel"><h2>Service contact</h2>{job.contact?<ContactAddress contact={job.contact}/>:<p>Contact and street address are shared with the selected technician after appointment confirmation.</p>}</section>
      <section className="technician-panel"><h2>Expected payout</h2><p>Skycar pays you your quoted price, plus GST if you’re registered, once the job is finished: you’ve recorded the work and the customer has signed it off.</p><p>Every job has a 7-day satisfaction guarantee. If the customer isn’t happy, you come back and put it right at no extra cost.</p></section>
      <p className="technician-note">An invitation and proposal do not reserve an appointment. Work updates and completion photos stay with this job.</p>
    </>}
    </div>
  </main>;
}
