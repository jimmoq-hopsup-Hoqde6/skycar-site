"use client";
/* eslint-disable @next/next/no-img-element -- Private images are fetched after access verification and use local object URLs. */
import Link from 'next/link';
import {DamagePhotos} from '@/features/care/damage-photos';
import {useCallback,useEffect,useRef,useState} from 'react';
import {readTechnicianInbox,readTechnicianDetail} from '@/domain/technician/inbox.mjs';
import {quotePriceCents,quoteInstant,quoteTimeOptions,readTechnicianCommand,readTechnicianCommandResult} from '@/domain/technician/commands.mjs';
import {api,states,date,money,JourneyApiError} from '@/features/care/journey/types';
import './inbox.css';
import {customerTotalCents,technicianShareCents} from '@/domain/care/service-fee.mjs';
// With payments on, technicians enter what they receive; the customer quote has Skycar's fee built in.
const feeIncluded=Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
const feeBps=Number(process.env.NEXT_PUBLIC_SKYCAR_FEE_BPS??'1500');
function QuotePriceField(){
  const [customer,setCustomer]=useState('');
  if(!feeIncluded)return <label>Total quote price (AUD)<input name="total_price" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" placeholder="495.00"/></label>;
  return <div><label>Your price, what you receive (AUD)<input name="total_price" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" placeholder="200.00" onChange={event=>{try{setCustomer(money(customerTotalCents(quotePriceCents(event.currentTarget.value),feeBps)));}catch{setCustomer('');}}}/></label><p>{customer?`The customer sees one total of ${customer}, which includes Skycar’s service fee. You receive your full price.`:'The customer sees one total that includes Skycar’s service fee. You receive your full price.'}</p></div>;
}

type Profile={expert_id:string;business_name:string;description:string;services:string[];postcodes:string[];insurance_valid_until:string};
type Job={id:string;kind:'account'|'guest';vehicle:string;service:'repair'|'cleaning';description:string;postcode:string;state:string;access:'invited'|'selected';created_at:string;appointment:{starts_at:string;ends_at:string}|null;contact:Record<string,string>|null;photos?:number[]};
type Inbox={profile:Profile;jobs:Job[];has_more:boolean};
type OwnQuote={id:string;scope_summary:string;total_price_cents:number;currency:string;status:string;expires_at:string;starts_at:string;ends_at:string};
type Detail={profile:Profile;job:Job;own_quotes?:OwnQuote[];completion_photos?:number[]};
type Attempt={key:string;account:string;id:string;action:'quote'|'decline'|'start'|'complete'|'upload';body?:string;files?:File[]};

function QuoteTimeField({name,label}:{name:string;label:string}){
  const [entry,setEntry]=useState<{value:string;options:string[]}>({value:'',options:[]});
  const skipped=Boolean(entry.value)&&entry.options.length===0;
  const hint='This time is skipped when the clocks move forward. Choose a time before or after the change.';
  return <div>
    <label>{label}<input type="datetime-local" name={name} required
      aria-invalid={skipped||undefined} aria-describedby={skipped?`${name}-hint`:undefined}
      onChange={event=>{
        const {value}=event.currentTarget;
        const options=quoteTimeOptions(value);
        event.currentTarget.setCustomValidity(value&&options.length===0?hint:'');
        setEntry({value,options});
      }}/></label>
    {skipped&&<p id={`${name}-hint`} role="status">{hint}</p>}
    {entry.options.length>1&&<label>{label} occurrence
      <select key={entry.value} name={`${name}_occurrence`} required defaultValue="">
        <option value="">Choose an occurrence</option>
        {entry.options.map((value,index)=>{
          const parts=new Intl.DateTimeFormat('en-AU',{timeZoneName:'longOffset'}).formatToParts(new Date(value));
          const offset=parts.find(part=>part.type==='timeZoneName')?.value;
          return <option key={value} value={value}>{index===0?'First':'Second'} occurrence ({offset})</option>;
        })}
      </select>
    </label>}
  </div>;
}

function PrivatePhoto({id,slot,account,completion=false}:{id:string;slot:number;account:string;completion?:boolean}){
  const element=useRef<HTMLImageElement>(null);const[failed,setFailed]=useState(false);
  useEffect(()=>{const controller=new AbortController();let url:string|undefined;const image=element.current;
    void fetch(`/api/v1/technician/jobs/${id}/${completion?'completion-photos':'photos'}/${slot}`,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{
      if(!response.ok||response.headers.get('X-Skycar-Account')!==account)throw new Error();
      const blob=await response.blob();if(controller.signal.aborted)return;url=URL.createObjectURL(blob);if(image)image.src=url;
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return()=>{controller.abort();if(image)image.removeAttribute('src');if(url)URL.revokeObjectURL(url);};
  },[id,slot,account,completion]);
  return <figure>{failed?<figcaption>Private photo unavailable. Refresh to retry.</figcaption>:<img ref={element} alt={`${completion?'Completion':'Request'} photo ${slot}`}/>}</figure>;
}

export function TechnicianInbox({id}:{id?:string}){
  const[inbox,setInbox]=useState<Inbox|null>(null);const[detail,setDetail]=useState<Detail|null>(null);const[account,setAccount]=useState('');
  const[loading,setLoading]=useState(true);const[error,setError]=useState('');const[status,setStatus]=useState(0);
  const[photoRevision,setPhotoRevision]=useState(0);const[verified,setVerified]=useState(false);const canAct=useRef(false);
  const epoch=useRef(0);const authority=useRef(0);const read=useRef<AbortController|null>(null);
  const attempt=useRef<Attempt|null>(null);const verifiedScope=useRef('');const locked=useRef(false);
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
      if(id){setInbox(null);setDetail(next);if(next.job.state!=='in_progress'){setFiles([]);setPreparing(false);}}else{setDetail(null);setInbox(next);}
      verifiedScope.current=scope;setPhotoRevision(value=>value+1);setAccount(result.account);setCheckedAt(Date.now());canAct.current=true;setVerified(true);
    }catch(caught){if(version!==epoch.current||controller.signal.aborted)return;setError(caught instanceof Error?caught.message:'Technician jobs could not be loaded.');if(caught instanceof JourneyApiError){setStatus(caught.status);if([401,403,404].includes(caught.status))clearPrivate();}else clearPrivate();}
    finally{if(version===epoch.current)setLoading(false);}
  },[id,clearPrivate]);
  const invalidate=useCallback(()=>{authority.current++;canAct.current=false;epoch.current++;read.current?.abort();},[]);
  useEffect(()=>{const refresh=()=>{void load();};const visible=()=>{if(document.visibilityState==='visible')refresh();};queueMicrotask(refresh);
    window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);document.addEventListener('visibilitychange',visible);
    return()=>{invalidate();window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',visible);};
  },[load,invalidate]);
  async function send(action?:'quote'|'decline'|'start'|'complete'|'upload',payload?:Record<string,unknown>){
    if(locked.current||!canAct.current||loading||preparing||!account||!id||detail?.job.id!==id)return;
    if(!attempt.current){
      if(!action||(['start','complete','upload'].includes(action)?(detail?.job.access!=='selected'||detail.job.state!==(action==='start'?'scheduled':'in_progress')):detail?.job.access!=='invited'))return;
      try{if(action==='upload'){if(!files.length)return;attempt.current={key:crypto.randomUUID(),account,id,action,files:[...files]};}else{const command=readTechnicianCommand({action,payload});attempt.current={key:crypto.randomUUID(),account,id,action,body:JSON.stringify(command)};}}
      catch{setError('Check the scope, AUD price and proposed times.');return;}
    }
    const original=attempt.current;if(original.account!==account||original.id!==id)return;
    locked.current=true;setBusy(true);setError('');setNotice('');
    // A focus read must not invalidate a same-scope save response.
    const version=authority.current;
    try{
      let body:BodyInit=original.body||'';const headers:Record<string,string>={'X-Skycar-Account':original.account};if(original.files){const form=new FormData();original.files.forEach(file=>form.append('photos',file));body=form;}else{headers['Content-Type']='application/json';headers['Idempotency-Key']=original.key;}
      const result=await api(`/api/v1/technician/jobs/${original.id}${original.files?'/completion-photos':''}`,{method:'POST',headers,body});
      if(version!==authority.current)return;
      if(result.account!==original.account)throw new JourneyApiError('Your technician account changed. Refresh before continuing.',403,false);
      if(original.files){if(!result.data||Object.keys(result.data).length!==1||result.data.stored!==original.files.length)throw new Error('Completion upload could not be verified.');}else readTechnicianCommandResult(result.data,original.id,original.action);attempt.current=null;setFiles([]);setUncertain(false);
      if(original.action==='decline'){epoch.current++;read.current?.abort();setLoading(false);canAct.current=false;setVerified(true);setDetail(null);setInbox(null);setNotice('You declined this request. It has been removed from your review inbox.');}
      else{setNotice(original.action==='upload'?'Completion photos are saved privately. Confirm completion when ready.':original.action==='complete'?'Work completion is recorded. The customer can view your completion photos.':original.action==='start'?'Work has started. The customer can see this saved progress.':'Your proposal is saved for the customer to review. The appointment is not confirmed.');await load();}
    }catch(caught){
      if(version!==authority.current)return;
      if(caught instanceof JourneyApiError&&[401,403,404].includes(caught.status)){clearPrivate(true);setStatus(caught.status);}
      else if(caught instanceof JourneyApiError&&!caught.retryable){attempt.current=null;setUncertain(false);}
      setError(caught instanceof Error?caught.message:'The action could not be confirmed. Retry the same action.');
    }finally{locked.current=false;setBusy(false);if(attempt.current)setUncertain(true);}
  }
  const profile=inbox?.profile||detail?.profile;const job=detail?.job;
  const visible=verified&&!loading&&(id?job?.id===id||(!job&&!!notice):!!inbox);
  const next=id?`/technician/jobs/${id}`:'/technician/jobs';
  return <main className="technician-shell">
    <nav className="technician-nav" aria-label="Technician navigation"><Link className="technician-wordmark" href="/technician/jobs">skycar<span>●</span></Link><Link href="/technician/jobs" aria-current={id ? undefined : 'page'}>My work</Link><Link href="/technician/availability">Availability</Link><Link href="/technician/payouts">Payouts</Link><Link href="/auth/sign-out">Sign out</Link></nav>
    <header><p className="technician-eyebrow">TECHNICIAN WORKSPACE</p><h1>{id?'Job review':'Your job inbox'}</h1><p>Review the work Skycar has shared with your account.</p></header>
    <div className="technician-toolbar"><span role="status">{loading?'Verifying your account and jobs…':visible?'Latest saved status':'Access not verified'}</span><button type="button" disabled={loading||busy} onClick={()=>void load()}>Refresh jobs</button></div>
    {error&&<section className="technician-error" role="alert"><h2>{status===403?'Technician access required':status===404?'Job unavailable':'Unable to load technician jobs'}</h2><p>{error}</p>{[401,403].includes(status)&&<Link href={`/auth/sign-in?next=${encodeURIComponent(next)}`}>Sign in as a technician</Link>}{status===404&&<Link href="/technician/jobs">Return to your inbox</Link>}</section>}
    <div key={`${account}:${profile?.expert_id}:${id||'inbox'}`} hidden={!visible} inert={!visible}>
    {notice&&<section className="technician-panel" role="status"><p>{notice}</p>{!detail&&<Link href="/technician/jobs">Return to your inbox</Link>}</section>}
    {uncertain&&<section className="technician-panel" role="status"><p>The previous action has not been confirmed. Its original details are kept for a safe retry.</p><button disabled={busy||loading||!account} onClick={()=>void send()}>Retry same action</button></section>}
    {profile&&<section className="technician-profile"><h2>{profile.business_name}</h2><p>{profile.description}</p><p>{profile.services.map(service=>service==='repair'?'Repair':'Cleaning').join(' · ')} · Service postcodes: {profile.postcodes.join(', ')}</p></section>}
    {inbox&&<section aria-label="Your technician jobs">{inbox.jobs.length===0?<div className="technician-panel"><h2>No jobs shared yet</h2><p>Jobs appear after Skycar operations invites your linked expert to review a request, or the customer selects your expert for a booking.</p></div>:<ul className="technician-jobs">{inbox.jobs.map(item=><li key={item.id}><Link href={`/technician/jobs/${item.id}`}><span className="technician-eyebrow">{item.service==='repair'?'REPAIR':'CLEANING'} · {item.access==='invited'?'INVITED TO REVIEW':'SELECTED EXPERT'}</span><h2>{item.vehicle}</h2><p>{item.description}</p><strong>{states[item.state].title}</strong><span>Service postcode {item.postcode}</span><span className="technician-open">Review job →</span></Link></li>)}</ul>}{inbox.has_more&&<p>Showing your latest 50 jobs. Ask operations about older work.</p>}</section>}
    {job&&<>
      <section className="technician-panel"><p className="technician-eyebrow">{job.access==='invited'?'INVITATION TO REVIEW — NO BOOKING':'YOUR SELECTED JOB'}</p><h2>{job.vehicle}</h2><h3>{states[job.state].title}</h3><p>{states[job.state].detail}</p><p className="technician-description">{job.description}</p><p>Service postcode {job.postcode}</p>{job.appointment&&<p><strong>{date(job.appointment.starts_at)}</strong><br/>Until {date(job.appointment.ends_at)} · Adelaide time<br/>{['scheduled','in_progress','completed'].includes(job.state)?'Confirmed appointment':'Appointment requires confirmation'}</p>}</section>
      {!!detail?.own_quotes?.length&&<section className="technician-panel"><h2>Your saved proposals</h2><p>Only your expert’s quotes are shown. A proposal does not reserve a slot.</p>{detail.own_quotes.map(quote=><article key={quote.id} className="technician-saved-quote"><strong>{money(quote.total_price_cents)}{feeIncluded?` customer total · you receive ${money(technicianShareCents(quote.total_price_cents,feeBps))}`:''} · {quote.status}</strong><p>{quote.scope_summary}</p><p>{date(quote.starts_at)} to {date(quote.ends_at)} · Adelaide time<br/>Valid until {date(quote.expires_at)}</p></article>)}</section>}
      {job.access==='invited'&&<section className="technician-panel"><h2>Propose your work and appointment</h2><p>Submit the complete AUD price and a time you can offer. Skycar operations confirms capacity after the customer selects a proposal.</p><form key={`${account}:${id}`} onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);
        const time=(name:string)=>quoteInstant(form.get(name),String(form.get(`${name}_occurrence`)??''));
        try{void send('quote',{scope_summary:form.get('scope_summary'),total_price_cents:feeIncluded?customerTotalCents(quotePriceCents(form.get('total_price')),feeBps):quotePriceCents(form.get('total_price')),expires_at:time('expires_at'),starts_at:time('starts_at'),ends_at:time('ends_at')});}catch(caught){setError(caught instanceof Error?caught.message:'Check your proposal.');}}}>
        <fieldset disabled={busy||uncertain||loading}><label>Work and inspection scope<textarea name="scope_summary" required minLength={10} maxLength={2000}/></label><QuotePriceField/><div className="technician-form-grid">
          <QuoteTimeField name="expires_at" label="Quote valid until"/>
          <QuoteTimeField name="starts_at" label="Proposed appointment start"/>
          <QuoteTimeField name="ends_at" label="Proposed appointment end"/>
        </div><p>Enter times in this device’s timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Saved appointments display in Adelaide time.</p><button type="submit">Send proposal to customer</button></fieldset>
      </form><form onSubmit={event=>{event.preventDefault();void send('decline',{});}}><fieldset disabled={busy||uncertain||loading}><label className="technician-check"><input type="checkbox" required/> I cannot take this request and want to withdraw my current proposal.</label><button type="submit">Decline request</button></fieldset></form></section>}
      {job.access==='selected'&&job.state==='scheduled'&&<section className="technician-panel"><h2>Start your confirmed work</h2><p>Start when you are ready to work at the confirmed appointment. The customer will see the saved progress.</p>{job.appointment&&Date.parse(job.appointment.starts_at)<=checkedAt?<form key={`${account}:${id}:start`} onSubmit={event=>{event.preventDefault();void send('start',{});}}><fieldset disabled={busy||uncertain||loading}><label className="technician-check"><input type="checkbox" required/> I am ready to start this confirmed job.</label><button type="submit">Start work</button></fieldset></form>:<p>Work can start at the appointment time. Refresh jobs when it is due.</p>}</section>}
      {job.access==='selected'&&['in_progress','completed'].includes(job.state)&&<section className="technician-panel">
        <h2>Completion evidence</h2>
        {!!detail?.completion_photos?.length&&<div className="technician-photos">{detail.completion_photos.map(slot=><PrivatePhoto key={`${account}:${id}:completion:${slot}:${photoRevision}`} account={account} id={job.id} slot={slot} completion/>)}</div>}
        {job.state==='in_progress'&&<>
          <p>Save one to three clear photos of your finished work. The saved set cannot be replaced; select the original files in the same order to retry an interrupted upload.</p>
          <DamagePhotos key={`${account}:${id}:completion`} purpose="completion" files={files} disabled={busy||uncertain} onChange={setFiles} onProcessing={setPreparing}/>
          <button disabled={!files.length||busy||uncertain||loading||preparing} onClick={()=>void send('upload')}>Save completion photos</button>
          <form key={`${account}:${id}:complete`} onSubmit={event=>{event.preventDefault();void send('complete',{});}}>
            <fieldset disabled={!detail?.completion_photos?.length||busy||uncertain||loading||preparing}>
              <label className="technician-check"><input type="checkbox" required/> I have finished the confirmed work and saved its completion photos.</label>
              <button type="submit">Complete work</button>
            </fieldset>
          </form>
        </>}
        {job.state==='completed'&&<p>The completed work and photos are saved on the customer’s journey.</p>}
      </section>}
      <section className="technician-panel"><h2>Private request photos</h2>{job.photos?.length?<div className="technician-photos">{job.photos.map(slot=><PrivatePhoto key={`${account}:${id}:${slot}:${photoRevision}`} account={account} id={job.id} slot={slot}/>)}</div>:<p>No request photos are saved.</p>}</section>
      <section className="technician-panel"><h2>Service contact</h2>{job.contact?<address>{job.contact.name}<br/>{job.contact.phone}<br/>{job.contact.address}<br/>{job.contact.suburb} {job.contact.postcode}</address>:<p>Contact and street address are shared with the selected technician after appointment confirmation.</p>}</section>
      <section className="technician-panel"><h2>Expected payout</h2><p>Unavailable. A technician payout has not been recorded for this job.</p></section>
      <p className="technician-note">An invitation and proposal do not reserve an appointment. Work updates and completion photos stay with this job.</p>
    </>}
    </div>
  </main>;
}
