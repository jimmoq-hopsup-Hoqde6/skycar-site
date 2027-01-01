"use client";
/* eslint-disable @next/next/no-img-element -- Private images are fetched after access verification and use local object URLs. */
import Link from 'next/link';
import { panelHeading, photoLabel, photoSlots, type PhotoGroup } from "@/domain/quoting/repair-photos";
import {DamagePhotos} from '@/features/care/damage-photos';
import {useCallback,useEffect,useRef,useState} from 'react';
import {readTechnicianInbox,readTechnicianDetail} from '@/domain/technician/inbox.mjs';
import {quotePriceCents,readTechnicianCommand,readTechnicianCommandResult} from '@/domain/technician/commands.mjs';
import {api,date,dateRange,money,JourneyApiError} from '@/features/care/journey/types';
import {withoutEstimate,MAX_REASON,MIN_REASON,PRICE_REASONS} from '@/domain/quoting/job-estimate.mjs';
import {markDetails,type JobPhotoCheck} from '@/domain/quoting/photo-scan';
import {Rings} from '@/features/quoting/rings';
import {CleaningPricesPanel} from './cleaning-prices';
import {TechnicianFilterSummary} from './filters';
import {ProfilePhotoPanel} from './profile-photo';
import {aboutKm} from '@/domain/technician/travel.mjs';
import {MembershipNotice} from './membership';
import {NewsNotice} from '@/features/news/technician-news';
import {LevelCard} from './level';
import {reloadOldPage} from '@/features/app-version';
import {TechnicianNav} from './nav';
import {GoalsCard} from '@/features/goals/goals';
import type {readCustomerAnswer} from '@/domain/care/finish-job.mjs';
import {CustomerAnswer} from './customer-answer';
import {useKeepChecking} from '@/features/care/keep-checking';
import {QuickQuote,RequestThumb,type QuickOutcome,type QuickRequest} from './quick-quote';
import {quickRequest} from '@/domain/technician/quick-quote.mjs';
import {ContactAddress,TechnicianTripPanel} from './trip';
import {JobSteps} from './job-steps';
import {jobStep} from '@/domain/technician/job-steps.mjs';
import {clock} from '@/domain/care/when.mjs';
import {BoardSummary,BookedJobs,FinishedJobs,NeedsYou,RushLabel,WaitingForCustomer} from './job-board';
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
import {LargePhoto} from './large-photo';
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
  booking_requested:{title:'The customer picked you',detail:'Agree on a day and time with them below. The booking is confirmed as soon as you both say yes.'},
  scheduled:{title:'Booking confirmed',detail:'Your appointment and what to do next are below.'},
  in_progress:{title:'Work started',detail:'When you’ve finished, save your after photos, then finish the job.'},
  completed:{title:'Work completed',detail:'Your photos and the record of the work are saved.'},
  cancellation_requested:{title:'Cancellation requested',detail:'Skycar is checking a cancellation. Keep the time free until it is settled.'},
  cancelled:{title:'Cancelled',detail:'This job will not go ahead.'},
};
// How long a price can be chosen (20270131090000). The list from the server has the exact time.
const QUOTE_DAYS=7;

/** How a price the technician sent is doing. */
const QUOTE_STATUS:Record<string,string>={issued:'sent to the customer',selected:'chosen by the customer',superseded:'replaced',withdrawn:'withdrawn'};
const estimateRange=(low:number|null,high:number|null)=>low===null||high===null?'You price this part':low===high?money(low):`${money(low)} to ${money(high)}`;

function JobEstimatePanel({estimate}:{estimate:JobEstimate}){
  return <section className="technician-panel"><h2>Preliminary AI estimate</h2>
    {estimate.source==='preview'&&<p><strong>Test preview.</strong> Typical prices, not the AI quoting service.</p>}
    <p><strong>{estimateRange(estimate.low_cents,estimate.high_cents)}</strong>{estimate.low_cents===null?'':estimate.status==='estimated'?' before GST and Skycar’s fee':' before GST and Skycar’s fee, for the parts it could price'}</p>
    <ul>{estimate.lines.map((line,index)=><li key={index}>{line.label}: {estimateRange(line.low_cents,line.high_cents)}{line.note&&line.low_cents!==null?`. ${line.note}`:''}</li>)}</ul>
    <p>It is based on the damage the customer selected and, when the AI could see it clearly, the damage in their photos. You confirm the final price.</p>
  </section>;
}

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

// What similar repairs cost helps to price a request. Once the job is booked the price is fixed, so it's left out (D-060).
function PhotoCheckNote({check,prices}:{check:JobPhotoCheck;prices:boolean}){
  return <figcaption><strong>AI photo check · {check.label}</strong><ol>{check.marks.map((mark,index)=><li key={index}>{markDetails(mark)}{prices&&mark.similar.low_cents!==null&&`. ${mark.similar.jobs} similar past repairs: ${estimateRange(mark.similar.low_cents,mark.similar.high_cents)} before GST`}</li>)}</ol></figcaption>;
}

function PrivatePhoto({id,slot,account,set='request',check,prices=false,revision=0,onSettled}:{prices?:boolean;revision?:number;onSettled?:(slot:number,shown:boolean)=>void;id:string;slot:number;account:string;set?:'request'|'arrival'|'completion';check?:JobPhotoCheck}){
  const element=useRef<HTMLImageElement>(null);const[failed,setFailed]=useState(false);const[attempt,setAttempt]=useState(0);const[ready,setReady]=useState(false);const[large,setLarge]=useState('');const settle=useRef(onSettled);useEffect(()=>{settle.current=onSettled;});
  const fail=()=>{setFailed(true);settle.current?.(slot,false);};const loaded=()=>{setReady(true);settle.current?.(slot,true);};
  useEffect(()=>{const controller=new AbortController();let url:string|undefined;const image=element.current;
    void fetch(`/api/v1/technician/jobs/${id}/${set==='request'?'photos':`${set}-photos`}/${slot}`,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{
      if(!response.ok||response.headers.get('X-Skycar-Account')!==account)throw new Error();
      const blob=await response.blob();if(controller.signal.aborted)return;url=URL.createObjectURL(blob);if(image)image.src=url;
    }).catch(()=>{if(!controller.signal.aborted){setFailed(true);settle.current?.(slot,false);}});
    return()=>{controller.abort();if(image)image.removeAttribute('src');if(url)URL.revokeObjectURL(url);};
  },[id,slot,account,set,attempt]);
  // A refresh asks again for a photo that didn't load, and leaves the others alone.
  const broken=useRef(false);useEffect(()=>{broken.current=failed;});
  useEffect(()=>{if(broken.current)queueMicrotask(()=>{setReady(false);setFailed(false);setAttempt(value=>value+1);});},[revision]);
  const name=`${{request:'Request',arrival:'Before',completion:'Completion'}[set]} photo ${slot}`;
  const open=ready&&<button type="button" aria-label={`Open ${name.toLowerCase()} large`} onClick={()=>setLarge(element.current?.src??'')}><span aria-hidden="true">Enlarge</span></button>;
  if(failed)return <figure><figcaption>This photo didn’t load.</figcaption><button type="button" onClick={()=>{setReady(false);setFailed(false);setAttempt(value=>value+1);}}>Try this photo again</button></figure>;
  return <figure><div className="photo-open">{check?<div className="ringed"><img ref={element} onLoad={loaded} onError={fail} alt={`${name} with the damage ringed`}/><Rings marks={check.marks} numbered/></div>:<img ref={element} onLoad={loaded} onError={fail} alt={name}/>}{open}</div>
    {check&&<PhotoCheckNote check={check} prices={prices}/>}{large&&<LargePhoto src={large} label={name} check={check} onClose={()=>setLarge('')}/>}</figure>;
}

function RepairGallery({detail,account,revision,onSettled}:{revision?:number;detail:Detail;account:string;onSettled?:(slot:number,shown:boolean)=>void}) {
  const { job, photo_groups: groups = [], estimate } = detail;
  const pricing = job.access === 'invited';
  const image = (slot:number) => <PrivatePhoto key={slot} prices={pricing} revision={revision} account={account} id={job.id} slot={slot} onSettled={onSettled} check={detail.photo_checks?.find(check => check.slot === slot)}/>;
  const guidance = !!detail.photo_checks?.length && <p>The AI ringed the damage it could see. It can miss marks or get them wrong, so check each photo yourself.</p>;
  if (!groups.length) return job.photos?.length ? <>{guidance}<div className="technician-photos">{job.photos.map(image)}</div></> : <p>The customer didn’t add any photos.</p>;
  const slots = photoSlots(groups);
  return <div>{guidance}{groups.map((group,index) => <article key={index} className="repair-card">
    <h3>{panelHeading(group, groups, index)}</h3>
    <div className="repair-pair">{slots.filter(photo => photo.area === index).map(photo => <div key={photo.slot}>{image(photo.slot)}<small>{photoLabel(photo.view, group.views.length)}</small></div>)}</div>
    {pricing && !groups.slice(index + 1).some(item => item.panel === group.panel) && estimate?.lines.filter(line => line.panel === group.panel).map((line,i) => <p key={i}><strong>{estimateRange(line.low_cents,line.high_cents)}</strong> · {line.label}{line.low_cents !== null && " · before GST"}</p>)}
  </article>)}</div>;
}

/** The price and times that were just sent, until the new list is here. */
const withAnswer=(request:QuickRequest,{times,...quote}:NonNullable<QuickRequest['quote']>&{times?:Slot[]}):QuickRequest=>({...request,quote,...(request.plan&&times?{plan:{...request.plan,offered:times}}:{})});

function InboxRepairQuote({request,account,vehicle,locked,onBusy,onDone}:{request:QuickRequest;account:string;vehicle:string;locked:boolean;onBusy:(busy:boolean)=>void;onDone:(result:QuickOutcome)=>Promise<void>}) {
  const [detail,setDetail] = useState<Detail|null>(null);
  const [failed,setFailed] = useState<false|'signal'|'other'>(false);
  // Every photo that has loaded or failed: a photo that can't be shown never blocks the answer.
  const [settled,setSettled] = useState<Record<number,boolean>>({});
  const [attempt,setAttempt] = useState(0);
  const section=useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const watcher = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      watcher.disconnect();
      void api(`/api/v1/technician/jobs/${request.id}`,{signal:controller.signal}).then(result => {
        if (result.account !== account) throw new Error("Account changed");
        const next:Detail = readTechnicianDetail(result.data,request.id);
        if (!controller.signal.aborted && next.job.access === "invited") {setFailed(false);setDetail(next);}
      }).catch(caught => {if (!controller.signal.aborted) setFailed(caught instanceof JourneyApiError && caught.retryable ? 'signal' : 'other');});
    },{rootMargin:"250px"});
    if(section.current) watcher.observe(section.current);
    return () => {watcher.disconnect(); controller.abort();};
  },[request.id,account,attempt]);
  const reload = () => {setFailed(false);setDetail(null);setSettled({});setAttempt(a=>a+1);};
  useKeepChecking(failed==='signal',() => setAttempt(a=>a+1));
  const photos = detail?.job.photos?.length ?? 0, waiting = !detail || Object.keys(settled).length < photos;
  return <div ref={section}>{detail ? <RepairGallery key={attempt} detail={detail} account={account} onSettled={(slot,shown) => setSettled(prev => ({...prev,[slot]:shown}))}/> : <p role="status">{failed ? `The repair photos couldn’t be loaded.${failed==='signal'?" We’ll keep trying.":""}` : "Loading repair photos…"}</p>}
    {(failed || Object.values(settled).includes(false)) && <button type="button" onClick={reload}>Reload photos</button>}
    {detail && waiting && <p role="status">Loading the photos. Then you can answer.</p>}
    <QuickQuote request={request} vehicle={vehicle} account={account} locked={locked || waiting} onBusy={onBusy} onDone={onDone}/>
  </div>;
}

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
  const jobs=inbox?.jobs.filter(item=>fresh[item.id]!=='gone')??[];
  // A 24-hour job comes first, then the customer who has waited longest.
  const requests=(inbox?.requests??[]).flatMap(request=>{const item=jobs.find(found=>found.id===request.id),answer=fresh[request.id];return item?[{request:answer&&answer!=='gone'?withAnswer(request,answer):request,item}]:[];}).sort((a,b)=>Number(!a.request.plan?.deadline)-Number(!b.request.plan?.deadline)||Date.parse(a.item.created_at)-Date.parse(b.item.created_at));
  const board=jobBoard(jobs.filter(item=>!requests.some(({request})=>request.id===item.id)),inbox?.marks,checkedAt||undefined);
  const waiting=requests.filter(({request})=>!request.quote),sent=requests.filter(({request})=>request.quote);
  const requestCard=({request,item}:(typeof requests)[number])=><li key={item.id} className="quick-card" data-rush={request.plan?.deadline?'':undefined}>
    {request.plan?.deadline&&<RushLabel by={request.plan.deadline}/>}
    <div className="quick-head">{item.service !== "repair" && <RequestThumb id={item.id} account={account}/>}<div><h3>{item.vehicle}</h3><p className="quick-where">{item.service==='repair'?'Repair':'Cleaning'} · {item.postcode}{inbox?.distances?.[item.id]!==undefined&&` · ${aboutKm(inbox.distances[item.id])} away`}</p></div></div>
    <p className="quick-work">{item.description}</p>
    {inbox?.new_messages?.includes(item.id)&&<span className="message-label">New message</span>}
    {item.service === "repair" ? <InboxRepairQuote key={account + item.id} request={request} vehicle={item.vehicle} account={account} locked={answering!==''&&answering!==item.id} onBusy={on=>setAnswering(on?item.id:'')} onDone={answered}/> : <QuickQuote request={request} vehicle={item.vehicle} account={account} locked={answering!==''&&answering!==item.id} onBusy={on=>setAnswering(on?item.id:'')} onDone={answered}/>}
    <Link className="quick-more" href={`/technician/jobs/${item.id}`}>{request.quote?'Messages and details':'All photos and details'} →</Link>
  </li>;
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
  return <main className="technician-shell" data-steps={stepping?'':undefined}>
    <TechnicianNav current={id?undefined:'/technician/jobs'}/>
    <header><p className="technician-eyebrow">TECHNICIAN WORKSPACE</p><h1>{id?'Job details':'Your job inbox'}</h1>{!id&&<p>New requests and booked jobs, all here.</p>}</header>
    <div className="technician-toolbar"><span role="status">{loading?'Loading your jobs…':visible?'Up to date':''}</span><button type="button" disabled={loading||busy||answering!==''} onClick={()=>void load()}>Refresh jobs</button></div>
    {error&&!(visible&&stepping)&&<section className="technician-error" role="alert"><h2>{lost&&!status?'Your signal is weak':status===403?'Technician access required':status===404?'Job unavailable':'We couldn’t load your jobs'}</h2><p>{lost?'Your jobs couldn’t be updated just now. We’ll keep trying by ourselves. Answers you’ve sent are saved.':error}</p>{[401,403].includes(status)&&<Link href={`/auth/sign-in?next=${encodeURIComponent(next)}`}>Sign in as a technician</Link>}{status===404&&<Link href="/technician/jobs">Return to your inbox</Link>}</section>}
    {kept&&<p className="technician-checking" aria-hidden="true">One moment…</p>}
    <div key={`${account}:${profile?.expert_id}:${id||'inbox'}`} className="technician-private" hidden={!visible&&!kept} style={kept?{visibility:'hidden'}:undefined} inert={!visible}>
    {notice&&!stepping&&<section className="technician-panel" role="status"><p>{notice}</p>{!detail&&id&&<Link href="/technician/jobs">Return to your inbox</Link>}</section>}
    {tryAgain&&!stepping&&<section className="technician-panel" role="status">{tryAgain}</section>}
    {job&&profile&&!stepping&&<section className="technician-profile"><h2>{profile.business_name}</h2></section>}
    {inbox&&<BoardSummary parts={[{href:'#needs-you',count:board.you.length,label:board.you.length===1?'needs you':'need you',tone:'amber'},{href:'#to-price',count:waiting.length,label:'to price',tone:waiting.some(({request})=>request.plan?.deadline)?'gold':'plain'},{href:'#booked',count:board.days.reduce((sum,{rows})=>sum+rows.length,0),label:'booked',tone:'green'},{href:board.them.length?'#waiting-for-customer':'#sent',count:board.them.length+sent.length,label:'waiting for the customer',tone:'plain'},{href:'#finished',count:board.months.reduce((sum,{rows})=>sum+rows.length,0),label:'finished',tone:'plain'}]}/>}
    {inbox&&jobs.length===0&&<section className="technician-panel" aria-label="Your technician jobs"><h2>No jobs shared yet</h2><p>Skycar sends you jobs that match the work you can do, the distance you travel and your open hours. Keep your availability up to date so you’re asked.</p></section>}
    {inbox&&<NeedsYou rows={board.you} extras={inbox}/>}
    {waiting.length>0&&<section id="to-price" aria-labelledby="waiting-title"><h2 id="waiting-title" className="quick-title">{waiting.length===1?'1 customer is waiting for your price':`${waiting.length} customers are waiting for your price`}</h2><p className="quick-intro">Approve the price, or change it and say why. Your free times go with it. Skycar adds its fee and GST.</p><ul className="quick-list">{waiting.map(requestCard)}</ul></section>}
    {inbox&&jobs.length>0&&<BookedJobs days={board.days} extras={{...inbox,tap:board.tap}}/>}
    {inbox&&<WaitingForCustomer rows={board.them} extras={inbox}/>}
    {sent.length>0&&<section id="sent" aria-labelledby="sent-title"><h2 id="sent-title" className="quick-title">Prices you’ve sent</h2><ul className="quick-list">{sent.map(requestCard)}</ul></section>}
    {inbox&&profile&&<section className="technician-profile" aria-label="Your profile"><p className="technician-eyebrow">YOUR PROFILE</p><h2>{profile.business_name}</h2><p>{profile.description}</p><p>{profile.services.map(service=>service==='repair'?'Repair':'Cleaning').join(' · ')}</p>{profile.postcodes.length>5?<details><summary>You cover {profile.postcodes.length} postcodes</summary><p>{profile.postcodes.join(', ')}</p></details>:<p>Service postcodes: {profile.postcodes.join(', ')}</p>}<FinishedJobs months={board.months} more={inbox.has_more} extras={inbox}/></section>}
    {inbox&&account&&<GoalsCard key={`goals:${account}`} side="technician" account={account}/>}
    {inbox&&account&&<LevelCard key={`level:${account}`} account={account}/>}
    {inbox?.top&&<section className="technician-panel"><h2>{inbox.top.top?'You’re a top technician':'Become a top technician'}</h2><p>{inbox.top.top?'You see 24-hour jobs an hour before anyone else, and customers see “Top technician” on your price.':`Top technicians see 24-hour jobs an hour before anyone else. It takes ${inbox.top.need_jobs} finished jobs, ${inbox.top.need_ratings} ratings and an average of ${inbox.top.need_average} stars.`}</p>{!inbox.top.top&&<p>You have {inbox.top.jobs} {inbox.top.jobs===1?'job':'jobs'} and {inbox.top.ratings} {inbox.top.ratings===1?'rating':'ratings'}{inbox.top.average!==null&&`, with an average of ${inbox.top.average}`}.</p>}</section>}
    {inbox&&account&&<ProfilePhotoPanel key={`photo:${account}`}/>}
    {inbox&&account&&<><TechnicianFilterSummary key={account} account={account}/><CleaningPricesPanel key={`${account}:prices`} account={account}/></>}
    {inbox&&account&&<NewsNotice key={`news:${account}`} account={account}/>}
    {inbox&&account&&<MembershipNotice key={`membership:${account}`} account={account}/>}
    {job&&<>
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
      {stepping&&<h2 className="quick-title">Job info</h2>}
      <section className="technician-panel"><p className="technician-eyebrow">{job.access==='invited'?'NEW REQUEST · NOT BOOKED YET':'YOUR JOB'}</p><h2>{job.vehicle}</h2><h3>{states[job.state].title}</h3><p>{stateText}</p><p className="technician-description">{booked?withoutEstimate(job.description):job.description}</p><p>Service postcode {job.postcode}{typeof detail?.distance_km==='number'&&` · ${aboutKm(detail.distance_km)} from where you start`}</p>{job.appointment&&<p><strong>{dateRange(job.appointment.starts_at,job.appointment.ends_at)}</strong><br/>{['scheduled','in_progress','completed'].includes(job.state)?'Confirmed appointment':'Not confirmed yet'}</p>}</section>
      {booked&&<section className="technician-panel"><h2>Customer and address</h2>{job.contact?<ContactAddress contact={job.contact}/>:<p>You’ll see the customer’s name, phone and address once the booking is confirmed.</p>}</section>}
      {!booked&&!!detail?.own_quotes?.length&&<section className="technician-panel"><h2>Your price</h2>{detail.own_quotes.map(quote=><article key={quote.id} className="technician-saved-quote"><strong>{quote.technician_price_cents?`Your price ${money(quote.technician_price_cents)} before GST`:money(quote.total_price_cents)} · {QUOTE_STATUS[quote.status]}</strong>{quote.technician_price_cents?<p>Customer total {money(quote.total_price_cents)}, including Skycar’s service fee and GST.</p>:null}<p>{quote.scope_summary}</p><p>{quote.starts_at&&quote.ends_at&&<>{dateRange(quote.starts_at,quote.ends_at)}<br/></>}Valid until {date(quote.expires_at)}</p></article>)}</section>}
      {detail && <section id="customer-photos" className="technician-panel customer-photos"><h2>{job.service==='repair'?'Customer’s photos of the damage':'Customer’s photos'}</h2>{!!job.photos?.length&&<p>The customer sent these with their request. Tap a photo to see it large.</p>}<RepairGallery key={`${account}:${id}:photos`} revision={photoRevision} detail={detail} account={account} onSettled={slot => setReadPhotos(previous => previous.has(slot) ? previous : new Set([...previous,slot]))}/></section>}
      {booked&&<section className="technician-panel" id="your-payment"><h2>Your payment</h2>{pay?.technician_price_cents?<p><strong className="job-pay">{money(pay.technician_price_cents)}</strong> before GST</p>:null}{pay&&<p>{withoutEstimate(pay.scope_summary)}</p>}<p>Skycar pays you{pay?.technician_price_cents?' this':' your agreed price'}, plus GST if you’re registered, once the customer has signed off the finished job.</p><p className="technician-note">Every job has a 7-day satisfaction guarantee. If the customer isn’t happy, you come back and put it right at no extra cost.</p></section>}
      {job.access==='selected'&&<BookingWeather role="technician" forecast={readBookingForecast(detail?.weather)}/>}
      {job.access==='invited'&&detail?.estimate&&<JobEstimatePanel estimate={detail.estimate}/>}
      {job.access==='invited'&&detail?.asked_first_until&&!detail.own_quotes?.some(quote=>quote.status==='issued')&&<section className="technician-panel"><h2>This customer asked for you</h2><p>You’ve worked for them before, so only you have this job until <strong>{date(detail.asked_first_until)}</strong>. After that, other technicians are asked too. If you can’t take it, please decline so they don’t have to wait.</p></section>}
      {job.access==='invited'&&!!detail?.own_quotes?.length&&<Messages key={`${account}:${id}:messages`} role="technician" id={job.id} account={account} name="the customer" revision={photoRevision} quoting/>}
      {quick&&<section className="technician-panel"><h2>{quick.quote?'Your price is with the customer':'Send your price'}</h2>{!quick.quote&&<p>Approve the price, or change it and say why. Your free times go with it. Skycar adds its fee and GST.</p>}{readPhotos.size<(job.photos?.length??0)&&<p role="status">Loading the photos. Then you can answer.</p>}<QuickQuote key={`${account}:${id}:${current?.id??'new'}:quick`} request={quick} vehicle={job.vehicle} account={account} locked={busy||uncertain||loading||readPhotos.size < (job.photos?.length ?? 0)} onBusy={on=>setAnswering(on?job.id:'')} onDone={answered}/></section>}
      {agreeing&&<AgreeTime key={`${account}:${id}:time`} role="technician" id={job.id} account={account} name="the customer" revision={photoRevision} onAgreed={reload}><RainOutlookNote outlook={readRainOutlook(detail?.rain_outlook)} postcode={job.postcode}/></AgreeTime>}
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

      {!booked&&<section className="technician-panel"><h2>Customer and address</h2><p>You’ll see the customer’s name, phone and address once the booking is confirmed.</p></section>}
      {!booked&&<section className="technician-panel"><h2>Expected payout</h2><p>Skycar pays you your quoted price, plus GST if you’re registered, once the job is finished: you’ve recorded the work and the customer has signed it off.</p><p>Every job has a 7-day satisfaction guarantee. If the customer isn’t happy, you come back and put it right at no extra cost.</p></section>}
      {(!booked||agreeing)&&<p className="technician-note">A price doesn’t book the job. It’s booked once you and the customer agree on a time.</p>}
      {stepping&&<section className="technician-profile"><h2>{profile!.business_name}</h2></section>}
    </>}
    </div>
  </main>;
}
