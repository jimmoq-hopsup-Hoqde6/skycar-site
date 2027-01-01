"use client";
import Link from 'next/link';
import type {JobPhotoCheck} from '@/domain/quoting/photo-scan';
import { panelHeading, photoLabel, photoSlots, type PhotoGroup } from "@/domain/quoting/repair-photos";
import {DamagePhotos} from '@/features/care/damage-photos';
import {useCallback,useEffect,useRef,useState} from 'react';
import {readTechnicianInbox,readTechnicianDetail} from '@/domain/technician/inbox.mjs';
import {quotePriceCents,readTechnicianCommand,readTechnicianCommandResult} from '@/domain/technician/commands.mjs';
import {api,date,dateRange,money,JourneyApiError} from '@/features/care/journey/types';
import {withoutEstimate,MAX_REASON,MIN_REASON,PRICE_REASONS} from '@/domain/quoting/job-estimate.mjs';
import {KeepLocationFresh} from './filters';
import {StoppedNotice} from './profile';
import {aboutKm} from '@/domain/technician/travel.mjs';
import {MembershipNotice} from './membership';
import {reloadOldPage} from '@/features/app-version';
import {TechnicianNav} from './nav';
import type {readCustomerAnswer} from '@/domain/care/finish-job.mjs';
import {CustomerAnswer} from './customer-answer';
import {useKeepChecking} from '@/features/care/keep-checking';
import {QuickQuote,type QuickOutcome,type QuickRequest} from './quick-quote';
import {AfterAnswer,RequestPage} from './request-page';
import {CustomersTurn,greeting,MoreBooked,NeedsAnswer,NextJob,WeekPay} from './jobs-home';
import {usePay} from './use-pay';
import {PrivatePhoto} from './private-photo';
import {AppIcon} from '@/components/app-icon';
import {quickRequest} from '@/domain/technician/quick-quote.mjs';
import {ContactAddress,TechnicianTripPanel} from './trip';
import {JobSteps} from './job-steps';
import {jobStep} from '@/domain/technician/job-steps.mjs';
import {clock} from '@/domain/care/when.mjs';
import {jobBoard,type Mark} from '@/domain/technician/job-board.mjs';
import {jobPhotosRequired} from '@/domain/care/job-photos.mjs';
import {WorkProblem} from '@/features/care/journey/work-problem';
import {BookingWeather,RainOutlookNote} from '@/features/care/journey/booking-weather';
import {readBookingForecast,readRainOutlook} from '@/domain/weather/forecast';
import {Messages} from '@/features/care/journey/messages';
import type {Plan,readTopProgress} from '@/domain/care/needed.mjs';
import type {Slot} from '@/domain/care/agree-time.mjs';
import {AgreeTime} from '@/features/care/journey/agree-time';
import {CancelTogether} from '@/features/care/journey/cancel-together';
import {ExtraWork} from '@/features/care/journey/extra-work';
import {PriceSplit} from './price-split';
import {jobSignature,useJobChanges} from '@/features/care/journey/use-job-changes';
import type {readCancelView} from '@/domain/care/cancel-together.mjs';
import './inbox.css';

type Profile={expert_id:string;business_name:string;description:string;services:string[];postcodes:string[];insurance_valid_until:string};
type Job={id:string;kind:'account'|'guest';vehicle:string;service:'repair'|'cleaning';description:string;postcode:string;state:string;access:'invited'|'selected';created_at:string;appointment:{starts_at:string;ends_at:string}|null;contact:Record<string,string>|null;photos?:number[]};
type Inbox={profile:Profile;jobs:Job[];has_more:boolean;requests?:QuickRequest[];rain_jobs?:string[];new_messages?:string[];distances?:Record<string,number>;marks?:Record<string,Mark>;top?:ReturnType<typeof readTopProgress>};
type OwnQuote={id:string;scope_summary:string;technician_price_cents?:number|null;total_price_cents:number;currency:string;status:string;expires_at:string;starts_at:string|null;ends_at:string|null};
type JobEstimate={status:'estimated'|'needs_review';source:'service'|'preview';low_cents:number|null;high_cents:number|null;lines:{panel?:string;label:string;low_cents:number|null;high_cents:number|null;note:string|null}[]};
type Detail={photo_groups?:PhotoGroup[];profile:Profile;job:Job;own_quotes?:OwnQuote[];arrival_photos?:number[];completion_photos?:number[];estimate?:JobEstimate|null;photo_checks?:JobPhotoCheck[];asked_first_until?:string|null;distance_km?:number|null;plan?:Plan;customer_answer?:ReturnType<typeof readCustomerAnswer>|null;cancel_together?:ReturnType<typeof readCancelView>;weather?:unknown;rain_outlook?:unknown};
type Attempt={key:string;account:string;id:string;action:'start'|'complete'|'upload';body?:string;files?:File[];photos?:'arrival'|'completion'};
// The customer's page has its own wording for the same states.
const states:Record<string,{title:string;detail:string}>={
  review:{title:'Waiting for your price',detail:'Check the damage and the photos, then approve the price or change it.'},
  quotes_ready:{title:'Customer is comparing prices',detail:'You can still send or change your price.'},
  booking_requested:{title:'The customer picked you',detail:'Agree on a day and time with them. The booking is confirmed as soon as you both say yes.'},
  scheduled:{title:'Booking confirmed',detail:''},
  in_progress:{title:'Work started',detail:'When you’ve finished, save your after photos, then finish the job.'},
  completed:{title:'Work completed',detail:'Your photos and the record of the work are saved.'},
  cancellation_requested:{title:'Cancellation requested',detail:'Skycar is checking a cancellation. Keep the time free until it is settled.'},
  cancelled:{title:'Cancelled',detail:'This job will not go ahead.'},
};
// How long a price can be chosen (20270131090000). The list from the server has the exact time.
const QUOTE_DAYS=7;

/** How a price the technician sent is doing. */
const QUOTE_STATUS:Record<string,string>={issued:'sent to the customer',selected:'chosen by the customer',superseded:'replaced',withdrawn:'withdrawn'};

function PriceReason({name}:{name:string}){
  return <>
    <label>Main reason for a different price<select name={`${name}_code`} required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(PRICE_REASONS).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>
    <label>In your own words<textarea name={name} required minLength={MIN_REASON} maxLength={MAX_REASON} placeholder="For example: the dent is deeper than it looks"/></label>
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

function RepairGallery({detail,account,revision,onSettled}:{revision?:number;detail:Detail;account:string;onSettled?:(slot:number,shown:boolean)=>void}) {
  const { job, photo_groups: groups = [] } = detail;
  const image = (slot:number) => <PrivatePhoto key={slot} revision={revision} account={account} id={job.id} slot={slot} onSettled={onSettled} check={detail.photo_checks?.find(check => check.slot === slot)}/>;
  const guidance = !!detail.photo_checks?.length && <p>The AI ringed the damage it could see. It can miss marks or get them wrong, so check each photo yourself.</p>;
  if (!groups.length) return job.photos?.length ? <>{guidance}<div className="technician-photos">{job.photos.map(image)}</div></> : <p>The customer didn’t add any photos.</p>;
  const slots = photoSlots(groups);
  return <div>{guidance}{groups.map((group,index) => <article key={index} className="repair-card">
    <h3>{panelHeading(group, groups, index)}</h3>
    <div className="repair-pair">{slots.filter(photo => photo.area === index).map(photo => <div key={photo.slot}>{image(photo.slot)}<small>{photoLabel(photo.view, group.views.length)}</small></div>)}</div>
  </article>)}</div>;
}

/** The price and times that were just sent, until the new copy is here. */
const withAnswer=(request:QuickRequest,{times,...quote}:NonNullable<QuickRequest['quote']>&{times?:Slot[]}):QuickRequest=>({...request,quote,...(request.plan&&times?{plan:{...request.plan,offered:times}}:{})});

export function TechnicianInbox({id}:{id?:string}){
  // Photos that have loaded or failed on this job. Kept through refreshes, so the price form doesn't lock again.
  const [readPhotos,setReadPhotos] = useState<Set<number>>(new Set());
  const[inbox,setInbox]=useState<Inbox|null>(null);const[detail,setDetail]=useState<Detail|null>(null);const[account,setAccount]=useState('');
  const[loading,setLoading]=useState(true);const[error,setError]=useState('');const[status,setStatus]=useState(0);
  const[photoRevision,setPhotoRevision]=useState(0);const[verified,setVerified]=useState(false);const canAct=useRef(false);
  const epoch=useRef(0);const authority=useRef(0);const read=useRef<AbortController|null>(null);
  const attempt=useRef<Attempt|null>(null);const verifiedScope=useRef('');const photosFor=useRef('');const cancelling=useRef(false);const locked=useRef(false);
  const[files,setFiles]=useState<File[]>([]);const[preparing,setPreparing]=useState(false);const[checkedAt,setCheckedAt]=useState(0);const[busy,setBusy]=useState(false);const[uncertain,setUncertain]=useState(false);const[notice,setNotice]=useState('');const[answering,setAnswering]=useState('');
  // `lost`: the list couldn't be fetched, so it is asked for again. `fresh`: answers the server has confirmed since the last list.
  // The job this technician has tapped "I'm on my way" or "I'm already here" for. Its photos and start are open (D-059).
  const[trip,setTrip]=useState<{scope:string;status:'driving'|'paused'|'arrived'|null}|null>(null);
  // An optional photo step that was passed over, and the technician's "no" to the price, for the job at this stage.
  const[skipped,setSkipped]=useState('');const[mismatch,setMismatch]=useState('');const[extra,setExtra]=useState({enabled:false,items:0});
  const[lost,setLost]=useState(false);const[fresh,setFresh]=useState<Record<string,(NonNullable<QuickRequest['quote']>&{times?:Slot[]})|'gone'>>({});
  const clearPrivate=useCallback((cancelRead=false)=>{if(cancelRead){epoch.current++;read.current?.abort();setLoading(false);}authority.current++;canAct.current=false;setVerified(false);setNotice('');setFiles([]);setPreparing(false);attempt.current=null;verifiedScope.current='';setUncertain(false);setLost(false);setFresh({});setAccount('');setInbox(null);setDetail(null);},[]);
  // `quiet` keeps the page on screen, so answering one request doesn't interrupt the next.
  const load=useCallback(async(quiet=false)=>{
    read.current?.abort();const controller=new AbortController();read.current=controller;const version=++epoch.current;
    // Native photo pickers trigger focus/visibility events. Preserve drafts, not visible access.
    if(!quiet){canAct.current=false;setVerified(false);setLoading(true);setError('');setStatus(0);}
    try{
      const result=await api(`/api/v1/technician/jobs${id?`/${id}`:''}`,{signal:controller.signal});if(version!==epoch.current)return;
      if(!result.account||!/^[0-9a-f-]{36}$/i.test(result.account))throw new Error('The technician account could not be verified.');
      const next=id?readTechnicianDetail(result.data,id):readTechnicianInbox(result.data);
      const scope=`${id||'inbox'}:${result.account}:${next.profile.expert_id}`;
      if(verifiedScope.current!==scope){setReadPhotos(new Set());authority.current++;attempt.current=null;setUncertain(false);setNotice('');setFiles([]);setPreparing(false);}
      if(id){setInbox(null);setDetail(next);// Unsaved before photos must never carry over into the after photos.
        if(photosFor.current!==next.job.state){photosFor.current=next.job.state;setFiles([]);setPreparing(false);}}else{setDetail(null);setInbox(next);}
      cancelling.current=!!id&&next.cancel_together?.offer?.status==='open';verifiedScope.current=scope;setPhotoRevision(value=>value+1);setError('');setStatus(0);setLost(false);setFresh({});setAccount(result.account);setCheckedAt(Date.now());canAct.current=true;setVerified(true);
    }catch(caught){if(version!==epoch.current||controller.signal.aborted)return;
      if(!(caught instanceof JourneyApiError)&&reloadOldPage())return;
      // A cancelled job can't be opened any more, so say why it's gone (D-028).
      if(cancelling.current&&caught instanceof JourneyApiError&&caught.status===404){clearPrivate();setVerified(true);setNotice('This job is cancelled. Don’t do any more work on it. The customer gets a full refund.');return;}
      setError(caught instanceof Error?caught.message:'Technician jobs could not be loaded.');setLost(caught instanceof JourneyApiError&&caught.retryable);if(caught instanceof JourneyApiError){setStatus(caught.status);if([401,403,404].includes(caught.status))clearPrivate();}else clearPrivate();}
    finally{if(version===epoch.current)setLoading(false);}
  },[id,clearPrivate]);
  const invalidate=useCallback(()=>{authority.current++;canAct.current=false;epoch.current++;read.current?.abort();},[]);
  useEffect(()=>{const refresh=()=>{void load();};const visible=()=>{if(document.visibilityState==='visible')refresh();};queueMicrotask(refresh);
    window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);document.addEventListener('visibilitychange',visible);
    return()=>{invalidate();window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',visible);};
  },[load,invalidate]);
  const reload=useCallback(()=>load(true),[load]);
  useKeepChecking(lost,()=>locked.current||answering!==''?undefined:load(true));
  // The customer can answer, or ask to cancel, at any moment while the job is on (D-028).
  useJobChanges({url:`/api/v1/technician/jobs/${id}`,account,watching:!!detail?.cancel_together&&(detail.job.state==='in_progress'||detail.cancel_together.offer?.status==='open'),signature:jobSignature(detail),busy:locked,onChanged:reload});
  async function send(action?:'start'|'complete'|'upload',payload?:Record<string,unknown>){
    if(locked.current||!canAct.current||loading||preparing||!account||!id||detail?.job.id!==id)return;
    if(!attempt.current){
      if(!action||detail?.job.access!=='selected'||detail.job.state!==(action==='start'||(action==='upload'&&payload?.photos==='arrival')?'scheduled':'in_progress'))return;
      try{if(action==='upload'){if(!files.length)return;attempt.current={key:crypto.randomUUID(),account,id,action,files:[...files],photos:payload?.photos==='arrival'?'arrival':'completion'};}else{const command=readTechnicianCommand({action,payload});attempt.current={key:crypto.randomUUID(),account,id,action,body:JSON.stringify(command)};}}
      catch{setError('Something isn’t right there. Refresh jobs and try again.');return;}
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
      setNotice(original.photos==='arrival'?'Before photos are saved. The customer sees them once work starts.':original.action==='upload'?'After photos are saved. Now finish the job.':original.action==='complete'?`Work completion is recorded. The customer ${detail?.completion_photos?.length?'sees your before and after photos, and ':''}can sign off the work now.`:'Work has started. The customer can see this saved progress.');
      // The next step opens straight away, also on a weak signal. The fresh copy follows without hiding the page.
      setDetail(current=>!current||current.job.id!==original.id?current:original.files?{...current,[original.photos==='arrival'?'arrival_photos':'completion_photos']:original.files.map((_,index)=>index+1)}:{...current,job:{...current.job,state:original.action==='start'?'in_progress':'completed'}});
      if(!original.files)photosFor.current=original.action==='start'?'in_progress':'completed';
      void load(true);
    }catch(caught){
      if(version!==authority.current)return;
      if(caught instanceof JourneyApiError&&[401,403,404].includes(caught.status)){clearPrivate(true);setStatus(caught.status);}
      else if(caught instanceof JourneyApiError&&!caught.retryable){attempt.current=null;setUncertain(false);}
      setError(caught instanceof Error?caught.message:'The action could not be confirmed. Retry the same action.');
    }finally{locked.current=false;setBusy(false);if(attempt.current)setUncertain(true);}
  }
  // After a quick answer: say what happened, then fetch the new list.
  async function answered(outcome:QuickOutcome){
    if('denied' in outcome){clearPrivate(true);setStatus(outcome.denied.status);setError(outcome.denied.message);return;}
    setNotice(outcome.notice);setError('');
    // Shown straight away: on a weak signal the new list can take a while, and a sent price must not be offered again.
    const answer=outcome.gone?'gone' as const:{price_cents:outcome.price_cents??null,expires_at:new Date(Date.now()+QUOTE_DAYS*86_400_000).toISOString(),times:outcome.times};
    setFresh(current=>({...current,[outcome.id]:answer}));
    // Nothing is left to open on the job's own page.
    if(id&&outcome.gone){epoch.current++;read.current?.abort();setLoading(false);canAct.current=false;setVerified(true);setDetail(null);return;}
    void load(true);
  }
  const profile=inbox?.profile||detail?.profile;const job=detail?.job;
  // The price the customer can choose now.
  const current=job?.access==='invited'?detail?.own_quotes?.find(quote=>quote.status==='issued'&&Date.parse(quote.expires_at)>checkedAt):undefined;
  const quick:QuickRequest|null=job?.access==='invited'?quickRequest(job,detail?.estimate??null,current,detail?.plan):null;
  const justSent=job?fresh[job.id]:undefined;if(quick&&justSent&&justSent!=='gone')Object.assign(quick,withAnswer(quick,justSent));
  // A 24-hour job comes first, then the customer who has waited longest.
  const asked=(inbox?.requests??[]).flatMap(request=>{const item=inbox!.jobs.find(found=>found.id===request.id);return item?[{request,item}]:[];}).sort((a,b)=>Number(!a.request.plan?.deadline)-Number(!b.request.plan?.deadline)||Date.parse(a.item.created_at)-Date.parse(b.item.created_at));
  const waiting=asked.filter(({request})=>!request.quote),sent=asked.filter(({request})=>request.quote);
  const board=inbox?jobBoard(inbox.jobs.filter(item=>!asked.some(({request})=>request.id===item.id)),inbox.marks,checkedAt||undefined):null;
  // The job they are on, or else the first one booked.
  const nextJob=board?(board.you.find(row=>row.job.state==='in_progress'||(row.job.state==='scheduled'&&row.tone==='blue'))??board.days[0]?.rows[0]):undefined;
  const open=board?.you.filter(row=>row!==nextJob)??[];
  const {pay:earned,failed:payFailed}=usePay(id?'':account,photoRevision);
  // Before and after photos are a must for every repair, and optional for cleaning and detailing (D-019).
  const needsPhotos=jobPhotosRequired(job?.service),unsaved=!needsPhotos&&(files.length>0||preparing);
  const stateText=job&&!needsPhotos&&job.state==='in_progress'?'When you’ve finished, finish the job below. Photos are optional.':job?.state==='completed'&&!detail?.arrival_photos?.length&&!detail?.completion_photos?.length?'The record of the work is saved.':job?states[job.state].detail:'';
  // The damage to fix is always one tap away, also when working further down the page.
  const customerPhotosLink=!!job?.photos?.length&&<a className="photo-link" href="#customer-photos">See the customer’s photos</a>;
  const agreeing=job?.access==='selected'&&job.state==='booking_requested'&&!job.appointment;
  const scope=`${account}:${id}:${job?.state}`,booked=job?.access==='selected';
  const step=booked?jobStep({state:job.state,trip:trip?.scope===`${account}:${id}`?trip.status:null,before:detail?.arrival_photos?.length??0,after:detail?.completion_photos?.length??0,skipped:skipped.startsWith(`${scope}:`)?skipped.slice(scope.length+1):''}):null;
  const stepping=!!step&&step!=='finished';
  const startsAt=job?.appointment?Date.parse(job.appointment.starts_at):NaN;
  // The booked time can come while this page is open.
  useEffect(()=>{const wait=startsAt-Date.now();if(!(wait>0&&wait<43_200_000))return;const timer=window.setTimeout(()=>setCheckedAt(Date.now()),wait+500);return()=>window.clearTimeout(timer);},[startsAt]);
  const pay=detail?.own_quotes?.find(quote=>quote.status==='selected');
  const savedPhotos=(set:'arrival'|'completion')=>{const slots=set==='arrival'?detail?.arrival_photos:detail?.completion_photos;return !!slots?.length&&<><p className="job-saved"><span aria-hidden="true">✓</span> {slots.length} {set==='arrival'?'before':'after'} {slots.length===1?'photo':'photos'} saved</p><div className="technician-photos">{slots.map(slot=><PrivatePhoto key={`${account}:${id}:${set}:${slot}`} account={account} id={id!} slot={slot} set={set} revision={photoRevision}/>)}</div></>;};
  // Says what is missing instead of showing a button that can't be used.
  const savePhotos=(set:'arrival'|'completion')=>{const word=set==='arrival'?'before':'after';return files.length||preparing||busy?<button className="job-step-main" disabled={!files.length||held} onClick={()=>void send('upload',{photos:set})}>Save {word} photos</button>
    :<p className="job-missing">No {word} photo saved yet.{needsPhotos&&(set==='arrival'?' You can’t start without one.':' The repair can’t be completed without one.')}</p>;};
  const held=busy||uncertain||loading||preparing;
  const visible=verified&&!loading&&(id?job?.id===id||(!job&&!!notice):!!inbox);
  const next=id?`/technician/jobs/${id}`:'/technician/jobs';
  const afterPicker=<><DamagePhotos key={`${account}:${id}:completion`} purpose="completion" optional={!needsPhotos} files={files} disabled={busy||uncertain} onChange={setFiles} onProcessing={setPreparing}/>
    {step==='after'||files.length||preparing?savePhotos('completion'):null}</>;
  const tryAgain=uncertain&&<><p>We’re not sure your last step went through. Try it again here. It won’t be sent twice.</p><button disabled={busy||loading||!account} onClick={()=>void send()}>Try again</button></>;
  // While the sign-in is checked, everything private is hidden but keeps its place, so the page doesn't jump to the top.
  const kept=!visible&&(id?job?.id===id:!!inbox);
  const request=!!job&&!booked;
  const refresh=<button type="button" className="work-refresh" disabled={loading||busy||answering!==''} onClick={()=>void load()}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.300 6.300M20 4.500V11h-6.500"/></svg><span className="sr-only">Refresh jobs</span></button>;
  return <main className="technician-shell is-work" data-steps={stepping?'':undefined} data-request={request?'':undefined}>
    <TechnicianNav current={id?undefined:'/technician/jobs'}/>
    <header className="work-bar">{id?<Link className="work-back" href="/technician/jobs"><span aria-hidden="true">‹</span> Jobs</Link>:<h1>{checkedAt?greeting(checkedAt):'Your jobs'}</h1>}<span role="status" className={visible&&!loading?'sr-only':undefined}>{loading?'Loading your jobs…':visible?'Up to date':''}</span>{refresh}</header>
    {error&&!(visible&&stepping)&&<section className="technician-error" role="alert"><h2>{lost&&!status?'Your signal is weak':status===403?'Technician access required':status===404?'Job unavailable':'We couldn’t load your jobs'}</h2><p>{lost?'Your jobs couldn’t be updated just now. We’ll keep trying by ourselves. Answers you’ve sent are saved.':error}</p>{[401,403].includes(status)&&<Link href={`/auth/sign-in?next=${encodeURIComponent(next)}`}>Sign in as a technician</Link>}{status===404&&<Link href="/technician/jobs">Back to your jobs</Link>}</section>}
    {kept&&<p className="technician-checking" aria-hidden="true">One moment…</p>}
    <div key={`${account}:${profile?.expert_id}:${id||'inbox'}`} className="technician-private" hidden={!visible&&!kept} style={kept?{visibility:'hidden'}:undefined} inert={!visible}>
    {notice&&!stepping&&<section className="technician-panel" role="status"><p>{notice}</p>{!detail&&id&&(fresh[id]==='gone'&&account?<div className="quick-actions"><AfterAnswer id={id} account={account}/></div>:<Link href="/technician/jobs">Back to your jobs</Link>)}</section>}
    {tryAgain&&!stepping&&<section className="technician-panel" role="status">{tryAgain}</section>}
    {inbox&&board&&account&&<>
      <KeepLocationFresh key={`location:${account}`} account={account}/>
      <WeekPay pay={earned} failed={payFailed} now={checkedAt}/>
      <StoppedNotice key={`stopped:${account}`} account={account}/>
      {inbox.jobs.length===0&&<section className="technician-panel" aria-label="Your technician jobs"><h2>No jobs shared yet</h2><p>Skycar sends you jobs that match the work you can do, the distance you travel and your open hours. Keep your availability up to date so you’re asked.</p></section>}
      {nextJob&&<NextJob key={`next:${account}:${nextJob.job.id}`} row={nextJob} tap={board.tap===nextJob.job.id} account={account} revision={photoRevision} extras={inbox} pay={earned}/>}
      <NeedsAnswer rows={open} asked={waiting} account={account} extras={inbox}/>
      {inbox.jobs.length>0&&!nextJob&&!open.length&&!waiting.length&&<p className="home-empty">Nothing needs you right now. We let you know when a customer asks for a price.</p>}
      <MoreBooked days={board.days} next={nextJob?.job.id} extras={inbox} pay={earned}/>
      <CustomersTurn rows={board.them} sent={sent} extras={inbox}/>
      <MembershipNotice key={`membership:${account}`} account={account}/>
    </>}
    {job&&request&&quick&&<RequestPage key={`${account}:${id}:request`} job={job} account={account} groups={detail?.photo_groups} checks={detail?.photo_checks} estimate={detail?.estimate??null} km={detail?.distance_km} revision={photoRevision}
      onlyYouUntil={!quick.quote?detail?.asked_first_until??null:null} onSettled={slot=>setReadPhotos(previous=>previous.has(slot)?previous:new Set([...previous,slot]))}
      earlier={(detail?.own_quotes??[]).filter(quote=>quote!==current).map(quote=>({id:quote.id,text:`${money(quote.technician_price_cents??quote.total_price_cents)}, ${quote.status==='issued'?'expired':QUOTE_STATUS[quote.status]}`}))}
      messages={!!detail?.own_quotes?.length&&<Messages key={`${account}:${id}:messages`} role="technician" id={job.id} account={account} name="the customer" revision={photoRevision} quoting/>}>
      <QuickQuote key={`${account}:${id}:${current?.id??'new'}:quick`} request={quick} vehicle={job.vehicle} account={account} photosLoading={readPhotos.size<(job.photos?.length??0)} locked={busy||uncertain||loading||readPhotos.size<(job.photos?.length??0)} after={<AfterAnswer id={job.id} account={account}/>} onBusy={on=>setAnswering(on?job.id:'')} onDone={answered}/>
    </RequestPage>}
    {job&&booked&&<>
      <h1>{job.vehicle}</h1>
      {stepping&&<JobSteps step={step} notice={notice} error={error} again={tryAgain||null}>
        {job.state==='scheduled'&&job.appointment&&<TechnicianTripPanel key={`${account}:${id}:trip`} id={job.id} account={account} contact={job.contact} appointment={job.appointment} revision={photoRevision} onView={view=>setTrip({scope:`${account}:${id}`,status:view.trip?.status??null})}/>}
        {step==='before'&&<div id="before-photos"><h2>Your before photos{!needsPhotos&&' (optional)'}</h2>{customerPhotosLink}
          <p>{needsPhotos?'One to three photos.':'You can take up to three photos before you start, if you like.'} Saved photos can’t be replaced.</p>
          <DamagePhotos key={`${account}:${id}:arrival`} purpose="arrival" optional={!needsPhotos} files={files} disabled={busy||uncertain} onChange={setFiles} onProcessing={setPreparing}/>
          {savePhotos('arrival')}
          {!needsPhotos&&<button disabled={unsaved||held} onClick={()=>setSkipped(`${scope}:before`)}>Continue without photos</button>}</div>}
        {step==='price'&&<div><h2>{needsPhotos?'Does the price match the repair?':'Does the price match the job?'}</h2>{savedPhotos('arrival')}{customerPhotosLink}
          <p>{pay?.technician_price_cents?<>You’re paid <strong>{money(pay.technician_price_cents)}</strong> before GST for this work:</>:'Check that this is the work you agreed to:'}</p><blockquote>{withoutEstimate(pay?.scope_summary||job.description)}</blockquote>
          {checkedAt>=startsAt?<p>Look at it on the car first. Starting tells the customer that work has begun.</p>:<p role="status">You can start at the booked time, {clock(job.appointment!.starts_at)}. This opens by itself.</p>}
          <button className="job-step-main" disabled={!(checkedAt>=startsAt)||held} onClick={()=>void send('start',{})}>Yes, start work</button>
          {mismatch!==scope&&!extra.items&&<button disabled={held} onClick={()=>setMismatch(scope)}>No, it doesn’t match</button>}
          {mismatch===scope&&<div className="job-mismatch" role="status">{!extra.enabled&&<p>The booked price never changes. If there’s more to do than what you priced, <a href="#messages">talk to the customer</a> before you start. You can still do the booked work at the booked price.</p>}<p>If the booked work can’t be done properly, stop{detail?.cancel_together?.possible?<> and ask the customer to <a href="#cancel-together">cancel together</a>.</>:' and contact Skycar before you go on.'}</p></div>}</div>}
        {step==='after'&&<div><h2>Your after photos{!needsPhotos&&' (optional)'}</h2>{customerPhotosLink}
          <p>{needsPhotos?'When you’ve finished: one to three photos.':'You can add up to three photos of your finished work, if you like.'} Saved photos can’t be replaced.</p>{afterPicker}
          {!needsPhotos&&<button disabled={unsaved||held} onClick={()=>setSkipped(`${scope}:after`)}>Continue without photos</button>}</div>}
        {step==='done'&&<div><h2>{needsPhotos?'Is the repair completed?':'Is the job completed?'}</h2>{savedPhotos('completion')}
          {!!detail?.completion_photos?.length&&detail.completion_photos.length<3&&<details><summary>Is a photo missing?</summary><p>If sending stopped halfway, choose the same photos in the same order and save them again.</p>{afterPicker}</details>}
          <form key={`${account}:${id}:complete`} onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);
            try{void send('complete',form.has('onsite_price')?{onsite:{price_cents:quotePriceCents(form.get('onsite_price')),reason_code:form.get('onsite_reason_code'),reason:String(form.get('onsite_reason')).trim()}}:{});}catch(caught){setError(caught instanceof Error?caught.message:'Check the price.');}}}>
            {unsaved&&<p>Save or remove the photos you chose first.</p>}
            <fieldset disabled={unsaved||held}>
              <label className="technician-check"><input type="checkbox" required/> I’ve finished the work.</label>
              <OnsitePrice/>
              <button type="submit">{needsPhotos?'Repair completed':'Job completed'}</button>
            </fieldset>
          </form></div>}
        <div className="job-extra" hidden={!extra.items&&!(step==='price'&&mismatch===scope)&&job.state!=='in_progress'}><ExtraWork key={`${account}:${id}:extra`} role="technician" id={job.id} account={account} revision={photoRevision} live={job.state==='in_progress'||(job.state==='scheduled'&&!!job.appointment&&Date.parse(job.appointment.starts_at)-3600000<=checkedAt)} canCancel={detail?.cancel_together?.possible} onView={setExtra} onChanged={reload}/></div>
      </JobSteps>}
      {agreeing&&<AgreeTime key={`${account}:${id}:time`} role="technician" id={job.id} account={account} name="the customer" revision={photoRevision} onAgreed={reload}><RainOutlookNote outlook={readRainOutlook(detail?.rain_outlook)} postcode={job.postcode}/></AgreeTime>}
      {stepping&&<h2 className="quick-title">Job info</h2>}
      <section className="technician-panel"><h2>{states[job.state].title}</h2>{stateText&&<p>{stateText}</p>}<p className="technician-description">{withoutEstimate(job.description)}</p><p>Service postcode {job.postcode}{typeof detail?.distance_km==='number'&&` · ${aboutKm(detail.distance_km)} from where you start`}</p>{job.appointment&&<p><strong>{dateRange(job.appointment.starts_at,job.appointment.ends_at)}</strong><br/>{['scheduled','in_progress','completed'].includes(job.state)?'Confirmed appointment':'Not confirmed yet'}</p>}</section>
      <section className="technician-panel"><h2>Customer and address</h2>{job.contact?<><ContactAddress contact={job.contact}/>{!job.contact.address&&<p className="technician-note">The job is finished, so the address is hidden.</p>}</>:<p>You’ll see the customer’s first name and address once the booking is confirmed.</p>}</section>
      {detail && <section id="customer-photos" className="technician-panel customer-photos"><h2>{job.service==='repair'?'Customer’s photos of the damage':'Customer’s photos'}</h2>{!!job.photos?.length&&<p>The customer sent these with their request. Tap a photo to see it large.</p>}<RepairGallery key={`${account}:${id}:photos`} revision={photoRevision} detail={detail} account={account}/></section>}
      {booked&&<section className="technician-panel" id="your-payment"><h2>Your payment</h2>{pay?.technician_price_cents?<p><strong className="job-pay">{money(pay.technician_price_cents)}</strong> before GST</p>:null}{pay&&<p>{withoutEstimate(pay.scope_summary)}</p>}<p>Skycar pays you{pay?.technician_price_cents?' this':' your agreed price'}, plus GST if you’re registered, once the customer has signed off the finished job.</p><p className="technician-note">Every job has a 7-day satisfaction guarantee. If the customer isn’t happy, you come back and put it right at no extra cost.</p></section>}
      {job.access==='selected'&&<BookingWeather role="technician" forecast={readBookingForecast(detail?.weather)}/>}
      {job.access==='selected'&&<Messages key={`${account}:${id}:messages`} role="technician" id={job.id} account={account} name={job.contact?.name?.trim().split(/\s+/)[0]||'your customer'} revision={photoRevision} agreeing={agreeing}/>}
      {booked&&step!=='price'&&['scheduled','in_progress','completed'].includes(job.state)&&!!detail?.arrival_photos?.length&&<section className="technician-panel"><h2>Your before photos</h2>{savedPhotos('arrival')}</section>}
      {step==='finished'&&<ExtraWork key={`${account}:${id}:extra`} role="technician" id={job.id} account={account} revision={photoRevision} live={false} canCancel={detail?.cancel_together?.possible} onChanged={reload}/>}
      {job.access==='selected'&&job.state==='completed'&&job.service==='repair'&&<PriceSplit key={`${account}:${id}:split`} id={job.id} account={account} revision={photoRevision}/>}
      {detail?.cancel_together&&<div id="cancel-together"><CancelTogether role="technician" id={job.id} account={account} view={detail.cancel_together} state={job.state} onChanged={reload}/></div>}
      {detail?.customer_answer&&<CustomerAnswer id={job.id} account={account} answer={detail.customer_answer} onChanged={reload}/>}
      {booked&&job.state==='completed'&&(needsPhotos||!!detail?.completion_photos?.length)&&<section className="technician-panel">
        <h2>Your after photos</h2>{customerPhotosLink}{savedPhotos('completion')}
        <p>The customer can see the finished work and your photos.</p>
      </section>}
      {job.access==='selected'&&job.state==='completed'&&<WorkProblem key={`${account}:${id}:problem`} role="technician" id={job.id} account={account} revision={photoRevision} onChanged={reload} photosRequired={needsPhotos}>{customerPhotosLink}</WorkProblem>}

      {agreeing&&<p className="technician-note">It’s booked once you and the customer agree on a time.</p>}
    </>}
    </div>
  </main>;
}
