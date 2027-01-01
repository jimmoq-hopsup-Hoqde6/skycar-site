import 'server-only';
import { workStartPaymentHeld } from '@/server/care/journey/payments';
import { technicianStartGate } from '@/domain/care/payment-rules.mjs';
import {createSupabaseServerClient,createSupabaseTrustedServerClient} from '@/server/supabase/server';
import {featureEnabled} from '@/server/env';
import {technicianFault,requireTechnicianAccount} from './http.mjs';
import {customerAnswer} from '@/domain/care/finish-job.mjs';
import {finishDeadline} from '@/server/care/finish-job';
import {technicianContact} from '@/domain/care/messages.mjs';
import {jobMarks} from './job-marks';
import {unreadMessages} from '@/server/care/messages';
import {readCancelTogether} from '@/server/care/cancel-together';
import {storeCarePhotos} from '@/server/care/guest-photos.mjs';
import {jobPhotosRequired} from '@/domain/care/job-photos.mjs';
import {fixPhoto,fixSet,saveFixPhotos} from '@/server/care/fix-photos';
import {verifyCompletionEvidence} from '@/server/care/completion-evidence.mjs';
import { groupsFromManifest } from "@/domain/quoting/repair-photos";
import {photoManifest,savedJobPhotos,journeyPhoto,recordArrivalPhotos,type PhotoSet} from '@/server/care/journey/repository';
import {missingReason} from '@/domain/quoting/job-estimate.mjs';
import {readSavedEstimate,saveEstimateDecision,saveOnsitePrice} from '@/server/quoting/job-estimates.mjs';
import {readSavedPhotoChecks} from '@/server/quoting/photo-checks';
import {bookingForecast,rainOutlook} from '@/domain/weather/forecast';
import {pageForecast,savedForecasts} from '@/server/weather/run';
import {ownDistances} from './travel-repository';
import {quickRequests} from './quick-quotes';
import {jobPlans,topProgress} from '@/server/care/needed';
import {readTechnicianJob,readTechnicianProfile} from '@/domain/technician/inbox.mjs';

export async function sessionAccess() {
  if(!featureEnabled('CARE'))throw technicianFault('UNAVAILABLE');
  const session=await createSupabaseServerClient();const auth=await session.auth.getUser();
  if(auth.error||!auth.data.user)throw technicianFault('UNAUTHENTICATED');
  const actor=auth.data.user.id;
  const roles=await session.from('user_roles').select('role').eq('user_id',actor).eq('role','technician');
  if(roles.error)throw technicianFault('UNAVAILABLE');
  if(!roles.data?.length)throw technicianFault('FORBIDDEN');
  const db=createSupabaseTrustedServerClient();
  return {db,actor,email:auth.data.user.email};
}
async function access(id?:string,expectedAccount?:string) {
  const {db,actor}=await sessionAccess();if(expectedAccount!==undefined)requireTechnicianAccount(actor,expectedAccount);
  const result=await db.rpc('care_technician_read',{p_actor:actor,p_id:id??null});
  if(result.error)throw technicianFault(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  return {db,actor,data:result.data};
}
async function detailAccess(id:string,expectedAccount?:string) {
  const result=await access(id,expectedAccount);
  try{readTechnicianProfile(result.data.profile);readTechnicianJob(result.data.job,{id,detail:true,withPhotos:false});}catch{throw technicianFault('UNAVAILABLE');}
  return {...result,media:{db:result.db,id,kind:result.data.job.kind as 'account'|'guest'}};
}
export async function technicianJobAccess(id:string){
  const result=await detailAccess(id);return {db:result.db,account:result.actor,selected:result.data.job.access==='selected',expert:result.data.profile.expert_id as string,service:result.data.job.service as string};
}
type ListedJob={id:string;state:string;access:string;postcode:string;appointment:{starts_at:string;ends_at:string}|null};
/** Confirmed jobs in the list that have rain likely, from forecasts already saved. */
async function rainJobs(jobs:ListedJob[]) {
  const booked=jobs.filter(job=>job.state==='scheduled'&&job.appointment);if(!booked.length)return [];
  const forecasts=await savedForecasts(booked.map(job=>job.postcode));
  return booked.filter(job=>{const forecast=bookingForecast(forecasts.get(job.postcode),job.appointment!.starts_at,job.appointment!.ends_at);return forecast?.status==='ready'&&forecast.rain==='likely';}).map(job=>job.id);
}
export async function readTechnician(id?:string) {
  if(!id){const result=await access();const jobs:ListedJob[]=result.data.jobs,expert=result.data.profile.expert_id;
   const [requests,top,rain_jobs,new_messages,distance,marks]=await Promise.all([quickRequests(result.db,{...result.data.profile,actor:result.actor},result.data.jobs),topProgress(result.db,expert),rainJobs(jobs),unreadMessages(result.db,'technician',jobs.map(job=>job.id),result.actor),ownDistances(result.db,expert,jobs.map(job=>job.postcode)),jobMarks(result.db,jobs)]);
   const distances=Object.fromEntries(jobs.flatMap(job=>{const km=distance(job.postcode);return km===undefined?[]:[[job.id,km]];}));
   return {account:result.actor,data:{...result.data,...(requests?{requests}:{}),...(top?{top}:{}),rain_jobs,new_messages,distances,marks}};}
  const result=await detailAccess(id);let photos;
  try{photos=await photoManifest(result.media);}catch{throw technicianFault('UNAVAILABLE');}
  const quotes=await result.db.from('care_reviewed_quotes').select('id,scope_summary,technician_price_cents,total_price_cents,currency,status,expires_at,starts_at,ends_at').eq('journey_id',id).eq('expert_id',result.data.profile.expert_id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(20);
  if(quotes.error)throw technicianFault('UNAVAILABLE');
  // A returning customer asked this technician before anyone else. An extra: the job opens without it.
  const first=result.data.job.access==='invited'?await result.db.from('care_job_dispatches').select('asked_first_until').eq('request_id',id).eq('status','first').eq('asked_first',result.data.profile.expert_id).maybeSingle():null;
  const estimate=await readSavedEstimate(result.db,id);
  const sent=quotes.data.find(quote=>quote.status==='issued'&&Date.parse(quote.expires_at)>Date.now());
  const plan=result.data.job.access==='invited'?(await jobPlans(result.db,result.actor,result.data.profile.insurance_valid_until,[{id,service:result.data.job.service,estimate,quote:sent?.id}])).get(id):undefined;
  const photo_checks=await readSavedPhotoChecks(result.db,id,photos.map(p=>p.slot));
  let completion=result.data.job.access==='selected'&&['in_progress','completed'].includes(result.data.job.state)?await savedJobPhotos(result.media,'completion'):[];
  if(completion.length){try{await verifyCompletionEvidence(completion,(slot:number)=>journeyPhoto(result.media,slot,'completion'));}catch{if(result.data.job.state==='in_progress')completion=[];else throw technicianFault('UNAVAILABLE');}}
  let arrival=result.data.job.access==='selected'&&['scheduled','in_progress','completed'].includes(result.data.job.state)?await savedJobPhotos(result.media,'arrival'):[];
  // Until work starts, an interrupted upload reads as not saved, so the technician can send the same photos again.
  if(arrival.length&&result.data.job.state==='scheduled'){try{await verifyCompletionEvidence(arrival,(slot:number)=>journeyPhoto(result.media,slot,'arrival'));}catch{arrival=[];}}
  const {job}=result.data;
  const forecast=['booking_requested','scheduled'].includes(job.state)?await pageForecast(job.postcode):undefined;
  const weather=forecast===undefined?{}:job.appointment?{weather:bookingForecast(forecast,job.appointment.starts_at,job.appointment.ends_at)}:{rain_outlook:rainOutlook(forecast)};
  // An extra: the job opens without the customer's answer.
  const review=job.access==='selected'&&job.state==='completed'?await result.db.from('care_journeys').select('completion_review_state').eq('id',id).maybeSingle():null;
  const customer_answer=customerAnswer(review?.data?.completion_review_state,review?.data?.completion_review_state==='awaiting_review'?await finishDeadline(result.db,id):null);
  // The address is needed again for a return visit, so only a signed-off job without an open problem hides it (D-063).
  const open=review?.data?.completion_review_state==='confirmed'?await result.db.from('care_work_problems').select('status').eq('journey_id',id).neq('status','closed').limit(1):null;
  const finished=!!open&&!open.data?.length;
  const distance=(await ownDistances(result.db,result.data.profile.expert_id,[job.postcode]))(job.postcode);
  const cancel_together=job.access==='selected'&&['scheduled','in_progress'].includes(job.state)?await readCancelTogether(result.db,id,job.state,await workStartPaymentHeld(result.db,id)==='held'):null;
  return {account:result.actor,data:{...result.data,arrival_photos:arrival.map(p=>p.slot),...weather,completion_photos:completion.map(p=>p.slot),job:{...result.data.job,contact:technicianContact(result.data.job.contact,featureEnabled('CHAT'),finished),photos:photos.map(p=>p.slot)},photo_groups:groupsFromManifest(photos),own_quotes:quotes.data,estimate,photo_checks,asked_first_until:first?.data?.asked_first_until??null,customer_answer,cancel_together,distance_km:distance??null,...(plan?{plan}:{})}};
}
export async function readTechnicianPhoto(id:string,slot:number) {
  const result=await detailAccess(id);
  try{const photo=await journeyPhoto(result.media,slot);return {...photo,account:result.actor};}
  catch(error){throw technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
}

function requireCompletionJob(job:{access:string;state:string},upload=false){
 if(job.access!=='selected')throw technicianFault('NOT_FOUND');
 if(!(upload?job.state==='in_progress':['in_progress','completed'].includes(job.state)))throw technicianFault('INVALID_TRANSITION');
}
type UploadedPhotos={bytes:Buffer;mimeType:string;hash:string}[];
async function storeJobPhotos(db:Awaited<ReturnType<typeof sessionAccess>>['db'],set:PhotoSet,id:string,photos:UploadedPhotos,permission:{data:unknown;error:{code?:string;message:string}|null}){
 if(permission.error)throw technicianFault(permission.error.code==='P0001'?permission.error.message:'UNAVAILABLE');if(permission.data!==true)throw technicianFault('UNAVAILABLE');
 try{await storeCarePhotos(db.storage.from('private-media'),`care-${set}/${id}`,photos);}
 catch(error){throw technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
}
export async function uploadTechnicianArrival(id:string,photos:UploadedPhotos,expectedAccount:string){
 const result=await detailAccess(id,expectedAccount);
 await storeJobPhotos(result.db,'arrival',id,photos,await result.db.rpc('care_arrival_photos',{p_actor:result.actor,p_id:id}));
 return {account:result.actor,stored:photos.length};
}
export async function uploadTechnicianCompletion(id:string,photos:UploadedPhotos,expectedAccount:string){
 const result=await detailAccess(id,expectedAccount);requireCompletionJob(result.data.job,true);
 await storeJobPhotos(result.db,'completion',id,photos,await result.db.rpc('care_technician_completion_upload_access',{p_actor:result.actor,p_id:id}));
 return {account:result.actor,stored:photos.length};
}
export async function readTechnicianArrivalPhoto(id:string,slot:number){
 const result=await detailAccess(id);if(result.data.job.access!=='selected')throw technicianFault('NOT_FOUND');
 try{const photo=await journeyPhoto(result.media,slot,'arrival');return {...photo,account:result.actor};}
 catch(error){throw technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
}
export async function readTechnicianCompletionPhoto(id:string,slot:number){
 const result=await detailAccess(id);requireCompletionJob(result.data.job);
 try{const photo=await journeyPhoto(result.media,slot,'completion');return {...photo,account:result.actor};}
 catch(error){throw technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
}
// Photos of a return visit (D-019). The set and the visit come from the address, so each route makes its own handler.
const fixFault=(error:unknown)=>technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');
export const uploadTechnicianFix=(set:string)=>async(id:string,photos:UploadedPhotos,expectedAccount:string)=>{
 const result=await detailAccess(id,expectedAccount);if(result.data.job.access!=='selected')throw technicianFault('NOT_FOUND');
 try{await saveFixPhotos(result.db,result.actor,id,fixSet(set),photos);return {account:result.actor,stored:photos.length};}catch(error){throw fixFault(error);}
};
export const readTechnicianFixPhoto=(set:string,round:string)=>async(id:string,slot:number)=>{
 const result=await detailAccess(id);if(result.data.job.access!=='selected')throw technicianFault('NOT_FOUND');
 try{return {...await fixPhoto(result.db,id,fixSet(set),round,String(slot)),account:result.actor};}catch(error){throw fixFault(error);}
};
export async function technicianCommand(id:string,key:string,body:{action:string;payload:Record<string,unknown>},expectedAccount:string) {
  const {db,actor}=await sessionAccess();requireTechnicianAccount(actor,expectedAccount);
  let payload=body.payload;
  const onsite=body.action==='complete'?payload.onsite as {price_cents:number;reason_code:string;reason:string}|undefined:undefined;
  if(body.action==='complete'){
   const detail=await db.rpc('care_technician_read',{p_actor:actor,p_id:id});
   if(detail.error)throw technicianFault(detail.error.code==='P0001'?detail.error.message:'UNAVAILABLE');
   try{readTechnicianProfile(detail.data.profile);readTechnicianJob(detail.data.job,{id,detail:true,withPhotos:false});}catch{throw technicianFault('UNAVAILABLE');}
   requireCompletionJob(detail.data.job);
   const media={db,id,kind:detail.data.job.kind as 'account'|'guest'};
   try{const saved=await savedJobPhotos(media,'completion');payload={evidence:saved.length||jobPhotosRequired(detail.data.job.service)?await verifyCompletionEvidence(saved,(slot:number)=>journeyPhoto(media,slot,'completion')):[]};}
   catch(error){throw technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
  }
  if(body.action==='start'){
   // Assignment first, then payment (#194 review): unassigned technicians must not learn payment status.
   // The database command keeps its own assignment and timing checks.
   const job=await detailAccess(id,expectedAccount);
   const blocked=await technicianStartGate({
    readAccess:async()=>job.data.job.access,
    readPayment:()=>workStartPaymentHeld(db,id),
   });
   if(blocked)throw technicianFault(blocked);
   try{await recordArrivalPhotos(job.media,actor,jobPhotosRequired(job.data.job.service));}
   catch(error){throw technicianFault(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
  }
  let answer:{estimate:Awaited<ReturnType<typeof readSavedEstimate>>;priceCents:number;reason:string|undefined;reasonCode:unknown}|null=null;
  let times:unknown;
  if(body.action==='quote'){
   const {estimate_reason,estimate_reason_code:reasonCode,times:offered,...quote}=payload;payload=quote;times=offered;
   // Access first: only a technician who can open this job may learn anything about its estimate.
   const {data}=await detailAccess(id,expectedAccount);
   const estimate=await readSavedEstimate(db,id);
   const priceCents=Number(quote.total_price_cents),reason=typeof estimate_reason==='string'?estimate_reason.trim():undefined;
   const missing=missingReason(estimate,priceCents,reason);if(missing)throw technicianFault(missing);
   answer={estimate,priceCents,reason,reasonCode};
  }
  const result=times?await db.rpc('care_technician_quote_with_times',{p_actor:actor,p_key:key,p_id:id,p_payload:payload,p_times:times})
   :await db.rpc(['start','complete'].includes(body.action)?'care_technician_work_command':'care_technician_job_command',{p_actor:actor,p_key:key,p_action:body.action,p_id:id,p_payload:payload});
  if(result.error)throw technicianFault(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  // The quote is saved. Retrying the same action replays it and only fills in a missing answer.
  if(answer&&!await saveEstimateDecision({db,quoteId:result.data.quote_id,...answer}))throw technicianFault('UNAVAILABLE');
  if(onsite&&!await saveOnsitePrice({db,journeyId:id,onsite}))throw technicianFault('UNAVAILABLE');
  return {account:actor,data:result.data};
}
