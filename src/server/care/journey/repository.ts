import 'server-only';
import {emailNotificationsEnabled} from '@/server/notifications/run';
import {finishDeadline} from '@/server/care/finish-job';
import {payerLinkState} from '@/server/care/payer-links';
import {payerLinksOn} from '@/domain/care/payer-link.mjs';
import {readCancelTogether} from '@/server/care/cancel-together';
import {aftercareCover,readAftercare,warrantyOffered} from '@/domain/care/aftercare.mjs';
import { createHash } from 'node:crypto';
import { createSupabaseServerClient,createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled,requireSupabaseSecretConfig } from '@/server/env';
import { staffStepMissing } from '@/server/auth/staff-step';
import { verifyGuestCookie } from './access.mjs';
import { JourneyError,identifier } from './http';
import {referralsOn} from '@/server/referrals/settings.mjs';
import {bookingForecast} from '@/domain/weather/forecast';
import {pageForecast} from '@/server/weather/run';
import {cleaningPricesOn,cleaningSummary,refreshCleaning} from '@/server/care/cleaning';
import {repairGalleries,repairPhotosOn} from '@/server/care/repair-photos';
import {technicianDistances} from '@/server/technician/travel-repository';
import {openTimes,readNeededFor,settleRush,topTechnicians} from '@/server/care/needed';
import {technicianLevels} from '@/server/technician/levels-repository';
import {bookingInvoices,invoicesOn} from '@/server/care/invoices';
import {bookingPoints} from '@/server/goals/job-points';
import {careJobPrice} from '@/domain/care/pricing.mjs';
import {farAboveLimitCents} from '@/domain/quoting/job-estimate.mjs';
import {readSavedEstimate} from '@/server/quoting/job-estimates.mjs';
import {jobPhotosRequired} from '@/domain/care/job-photos.mjs';
import {fixVisits} from '@/server/care/fix-photos';
import {verifyCompletionEvidence} from '@/server/care/completion-evidence.mjs';
import {technicianPhotoFile} from '@/server/technician/photo-files.mjs';
import { PhotoError,reservePhotoSlot,releasePhotoSlot,recordedPhotoSet,savePhotoSet,healPhotoMarker } from './photo-service.mjs';

type Photo = {bytes:Buffer;mimeType:string;hash:string};
// The customer's own photos, the technician's photos on arrival (before) and of the finished work (after).
export type PhotoSet='request'|'arrival'|'completion';
import type { PhotoView } from "@/domain/quoting/repair-photos";
type ManifestEntry = {slot:number;mime_type:string;size_bytes:number;sha256:string;repair?:{area:number;panel:string;view:PhotoView;slot:number}};
export async function operationsAccess() {
 if(!featureEnabled('CARE'))throw new JourneyError('UNAVAILABLE');
 const session=await createSupabaseServerClient();
 const {data,error}=await session.auth.getUser();
 if(error || !data.user)throw new JourneyError('UNAUTHENTICATED');
 const roles=await session.from('user_roles').select('role').eq('user_id',data.user.id).eq('role','admin');
 if(roles.error || !roles.data?.length)throw new JourneyError('FORBIDDEN');
 if(await staffStepMissing(session))throw new JourneyError('TWO_STEP_REQUIRED');
 return {db:createSupabaseTrustedServerClient(),actor:data.user.id};
}
export async function journeyAccess(request:Request,idValue:string,adminOnly=false) {
 if(!featureEnabled('CARE'))throw new JourneyError('UNAVAILABLE');
 const id=identifier(idValue);
 const db=createSupabaseTrustedServerClient();
 const account=await db.from('care_requests').select('id,customer_id,vehicle_id,service,description,preferred_window,created_at').eq('id',id).maybeSingle();
 if(account.error)throw new JourneyError('UNAVAILABLE');
 let actor:string|null=null;let admin=false;let privilegedReviewer=false;
 const session=await createSupabaseServerClient();const auth=await session.auth.getUser();
 if(!auth.error && auth.data.user) {
   actor=auth.data.user.id;
   const roles=await session.from('user_roles').select('role').eq('user_id',actor);
   if(roles.error)throw new JourneyError('UNAVAILABLE');
   admin=roles.data.some(role=>role.role==='admin');
   if(admin && await staffStepMissing(session))throw new JourneyError('TWO_STEP_REQUIRED');
   privilegedReviewer=admin||roles.data.some(role=>role.role==='technician');
   if(account.data && !admin && (account.data.customer_id!==actor || !roles.data.some(role=>role.role==='customer')))throw new JourneyError('NOT_FOUND');
 }
 if(adminOnly && !admin)throw new JourneyError(actor ? 'FORBIDDEN' : 'UNAUTHENTICATED');
 if(account.data) {
   if(!actor)throw new JourneyError('UNAUTHENTICATED');
   const vehicle=await db.from('vehicles').select('make,model,year,owner_id').eq('id',account.data.vehicle_id).single();
   if(vehicle.error || vehicle.data.owner_id!==account.data.customer_id)throw new JourneyError('NOT_FOUND');
   return {db,id,actor,admin,privilegedReviewer,guestKey:null,owner:null,account:actor,kind:'account' as const,source:{service:account.data.service,description:account.data.description,vehicle:`${vehicle.data.make} ${vehicle.data.model} ${vehicle.data.year||''}`.trim(),created_at:account.data.created_at},initialDetails:{} as Record<string,string>};
 }
 const guest=await db.from('care_guest_requests').select('id,idempotency_key,payload,created_at').eq('id',id).maybeSingle();
 if(guest.error)throw new JourneyError('UNAVAILABLE');
 if(!guest.data)throw new JourneyError('NOT_FOUND');
 const thisBrowser=admin || verifyGuestCookie(request.headers.get('cookie'),requireSupabaseSecretConfig().secretKey,id,guest.data.idempotency_key);
 // Added to this customer's Garage (docs/GUEST_GARAGE.md): it then opens on any device they sign in on.
 let owner:string|null=null;
 if(actor && !privilegedReviewer){
  const added=await db.from('care_guest_owners').select('user_id').eq('request_id',id).eq('user_id',actor).eq('mine',true).maybeSingle();
  if(added.error && !thisBrowser)throw new JourneyError('UNAVAILABLE');
  owner=added.data?.user_id??null;
 }
 if(!thisBrowser && !owner)throw new JourneyError('NOT_FOUND');
 const p=guest.data.payload;
 return {db,id,actor:admin ? actor : null,admin,privilegedReviewer,guestKey:admin ? null : guest.data.idempotency_key,owner,account:admin ? actor! : `guest:${id}`,kind:'guest' as const,source:{service:p.service,description:p.description,vehicle:p.vehicle,created_at:guest.data.created_at},initialDetails:{name:p.name,phone:p.phone,suburb:p.suburb,postcode:p.postcode} as Record<string,string>};
}
export type JourneyAccess = Awaited<ReturnType<typeof journeyAccess>>;
type MediaAccess = Pick<JourneyAccess,'db'|'kind'|'id'>;
function photoPrefix(access:MediaAccess,set:PhotoSet='request') {return `${set!=='request' ? `care-${set}` : access.kind==='guest' ? 'guest-requests' : 'care-requests'}/${access.id}`;}
export async function photoManifest(access:MediaAccess,set:PhotoSet='request'):Promise<ManifestEntry[]> {
 const result=await access.db.storage.from('private-media').download(`${photoPrefix(access,set)}/manifest.json`);
 if(result.error){if(String(result.error.statusCode)==='404'||result.error.message==='Object not found')return [];throw new JourneyError('UNAVAILABLE');}
 if(result.data.size>(set==='request'?16384:4096))throw new JourneyError('UNAVAILABLE');
 let list;try{list=JSON.parse(await result.data.text());}catch{throw new JourneyError('UNAVAILABLE');}
 if(!Array.isArray(list)||list.length<1||list.length>(set==='request'?36:3)||list.some((v,i)=>!v||v.slot!==i+1||!['image/jpeg','image/png','image/webp'].includes(v.mime_type)||!Number.isInteger(v.size_bytes)||v.size_bytes<128||v.size_bytes>900000||typeof v.sha256!=='string'||!/^[0-9a-f]{64}$/.test(v.sha256)))throw new JourneyError('UNAVAILABLE');
 return list;
}
// The technician's photos that arrived completely. After an upload that stopped halfway they count as not saved, so the
// same photos can be sent again, or the job can go on without them where they are optional (D-019).
export async function savedJobPhotos(access:MediaAccess,set:'arrival'|'completion') {
 const list=await photoManifest(access,set);if(!list.length)return list;
 const files=await access.db.storage.from('private-media').list(photoPrefix(access,set));
 if(files.error)throw new JourneyError('UNAVAILABLE');
 const names=new Set(files.data.map(file=>file.name));
 return list.every(photo=>names.has(`photo-${photo.slot}`))?list:[];
}
export async function journeyPhoto(access:MediaAccess,slot:number,set:PhotoSet='request') {
 const manifest=await photoManifest(access,set);const meta=manifest.find(v=>v.slot===slot);if(!meta)throw new JourneyError('NOT_FOUND');
 const result=await access.db.storage.from('private-media').download(`${photoPrefix(access,set)}/photo-${slot}`);
 if(result.error || !result.data)throw new JourneyError('UNAVAILABLE');
 const bytes=Buffer.from(await result.data.arrayBuffer());
 if(bytes.length!==meta.size_bytes || createHash('sha256').update(bytes).digest('hex')!==meta.sha256)throw new JourneyError('UNAVAILABLE');
 return {bytes,mime:meta.mime_type};
}
export async function saveJourneyPhotos(access:JourneyAccess,photos:Photo[],set:PhotoSet='request') {
 if(set==='arrival'){
  const allowed=await access.db.rpc('care_arrival_photos',{p_actor:access.actor,p_id:access.id});
  if(allowed.error||allowed.data!==true)throw new JourneyError(allowed.error?.code==='P0001'?allowed.error.message:'UNAVAILABLE');
 }
 const journey=await access.db.from('care_journeys').select('state').eq('id',access.id).maybeSingle();
 if(journey.error)throw new JourneyError('UNAVAILABLE');
 if(set==='completion'){if(!access.admin)throw new JourneyError('FORBIDDEN');if(journey.data?.state!=='in_progress')throw new JourneyError('INVALID_TRANSITION');}
 const stateOpen=set!=='request' || !journey.data || ['review','quotes_ready'].includes(journey.data.state);
 return savePhotoSet({db:access.db,bucket:access.db.storage.from('private-media'),prefix:photoPrefix(access,set),photos,requestId:access.id,kind:access.kind,evidence:set!=='request',stateOpen});
}
export async function reserveJourneyPhotoSlot(access:JourneyAccess){return reservePhotoSlot(access.db,access);}
export async function releaseJourneyPhotoSlot(access:JourneyAccess,reservation:{subject:string;windowStart:string}){return releasePhotoSlot(access.db,reservation);}
export async function journeyRecordedPhotoSet(access:JourneyAccess){return recordedPhotoSet(access.db,access.id,access.kind);}
export async function healJourneyPhotoMarker(access:JourneyAccess){return healPhotoMarker(access.db,access.id,access.kind);}
export {PhotoError};
// #54: the customer's payment for this journey; 'not_requested' until checkout starts.
function paymentSummary(rows:unknown){const p=Array.isArray(rows)?rows[0]:null;
 const partial=p&&Number.isInteger(p.partial_refunded_cents)?{partial_refunded_cents:p.partial_refunded_cents as number}:{};
 if(p&&p.status==='refunded')return {status:'refunded' as const,amount_cents:p.amount_cents as number,refunded_at:(p.refunded_at??null) as string|null};
 // A refund in progress is neither paid nor payable (review of #197).
 if(p&&p.status==='refunding')return {status:'refunding' as const,amount_cents:(Number.isInteger(p.refund_requested_cents)?p.refund_requested_cents:p.amount_cents) as number,source:(p.refund_source==='stripe_dashboard'?'stripe_dashboard':'skycar') as 'skycar'|'stripe_dashboard'};
 return p&&(p.status==='awaiting_payment'||p.status==='held')?{status:p.status as 'awaiting_payment'|'held',amount_cents:p.amount_cents as number,held_at:(p.held_at??null) as string|null,...partial}:{status:'not_requested' as const};}
// D-013: technician payout, shown to Skycar operations only.
function payoutRow(rows:unknown,kept:unknown){const p=Array.isArray(rows)?rows[0]:null;return p&&(p.status==='pending'||p.status==='sending'||p.status==='transferred')?{status:p.status as 'pending'|'sending'|'transferred',amount_cents:p.amount_cents as number,gst_cents:p.gst_cents as number,attempts:p.attempts as number,transferred_at:(p.transferred_at??null) as string|null,reserve_cents:(kept as {amount_cents:number}|null)?.amount_cents??0}:{status:'none' as const};}
// The database accepts reports for as long as either promise could last; the warranty only counts once it is offered.
async function aftercareDates(db:JourneyAccess['db'],id:string){
 const {data,error}=await db.rpc('care_aftercare',{p_journey:id});
 const dates=error?null:readAftercare(data);
 return dates&&!warrantyOffered(process.env)?{...dates,warranty_until:null}:dates;
}
const BOOKED=['scheduled','in_progress','completed'];
type TechnicianCard={user_id:string;photo:string|null;expert_id:string;business_name:string;name:string|null;contractor:boolean;abn:string|null;insurer:string|null;insured_until:string;insured:boolean;verified:boolean};
async function bookedTechnicianCard(db:JourneyAccess['db'],id:string):Promise<TechnicianCard|null>{
 const {data,error}=await db.rpc('care_booked_technician_card',{p_journey:id});return error?null:data;
}
/** The technician's photo for their ID card on this booking. */
export async function bookedTechnicianPhoto(access:JourneyAccess){
 const card=await bookedTechnicianCard(access.db,access.id);if(!card?.photo)throw new JourneyError('NOT_FOUND');
 const file=await technicianPhotoFile(access.db,card.user_id,card.photo);if(!file)throw new JourneyError('UNAVAILABLE');
 return file;
}
// When to expect the next step, and how many technicians have the job (D-030). An extra: without it the page shows no time.
async function journeyWait(db:JourneyAccess['db'],id:string,kind:'quote'|'booking'){
 const [wait,asked]=await Promise.all([
  db.from('care_waits').select('asked_first,due_at,chased_at').eq('journey_id',id).eq('kind',kind).maybeSingle(),
  db.from('care_technician_invitations').select('expert_id',{count:'exact',head:true}).eq('journey_id',id).eq('active',true),
 ]);
 if(wait.error||!wait.data||asked.error)return null;
 return {kind,asked:asked.count??0,asked_first:wait.data.asked_first,due_at:wait.data.due_at,chased:!!wait.data.chased_at,emails:emailNotificationsEnabled()};
}
export async function journeySnapshot(access:JourneyAccess) {
 // Price-list quotes (D-027) move to the next free time when theirs has gone. Staff only look.
 const priceLists=cleaningPricesOn()&&access.source.service==='cleaning';
 if(priceLists&&!access.admin)await refreshCleaning(access);
 // The 24-hour extra is over when the 24 hours are (D-047). The schedule does the same, so a failure here is only late.
 if(!access.admin)await settleRush(access.db,access.id).catch(()=>console.error(JSON.stringify({event:'rush_not_settled',id:access.id})));
 const [cleaning,...results]=await Promise.all([
  priceLists?cleaningSummary(access):undefined,
  access.db.from('care_journeys').select('state,customer_details,selected_quote_id,starts_at,ends_at,completion_review_state,completion_issue_details,revision,updated_at').eq('id',access.id).maybeSingle(),
  access.db.from('care_reviewed_quotes').select('id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,rush_cents,rush_gst_cents,currency,status,expires_at,starts_at,ends_at,created_at').eq('journey_id',access.id).in('status',['issued','selected']).order('total_price_cents').limit(200),
  access.db.from('care_journey_events').select('id,type,occurred_at').eq('journey_id',access.id).order('id').limit(100),
  access.db.rpc('care_payment_summary',{p_journey:access.id}),
  access.admin?access.db.rpc('care_payout_summary',{p_journey:access.id}):Promise.resolve({data:null,error:null}),
  access.db.rpc('care_credit_summary',{p_journey:access.id}),
  access.admin?access.db.from('care_reserve_holds').select('amount_cents').eq('journey_id',access.id).not('payout_id','is',null).maybeSingle():Promise.resolve({data:null,error:null}),
 ]);
 if(results.slice(0,3).some(r=>r.error))throw new JourneyError('UNAVAILABLE');
 const j=results[0].data; const quotes=results[1].data || [];const now=Date.now();
 // A rating is optional. Never break the booking or imply the payout failed if ratings are unavailable.
 let technicianReview:'available'|'submitted'|'unavailable'|undefined;
 if(j?.state==='completed' && j.completion_review_state==='confirmed' && !access.privilegedReviewer){
  const rating=await access.db.rpc('care_rating_state',{p_journey:access.id});
  if(rating.error)technicianReview='unavailable';
  else if(rating.data?.submitted===true)technicianReview='submitted';
  else if(rating.data?.eligible===true)technicianReview='available';
 }
 // May the repair be shown on the technician's profile (D-049)? An extra: left out if it can't be read.
 const shareState=repairPhotosOn()&&j?.state==='completed'&&!access.admin?(await access.db.rpc('care_repair_share_state',{p_journey:access.id})).data:null;
 const repairShare=shareState&&(!access.privilegedReviewer||shareState.status!=='private')?shareState:null;
 // Someone else may be paying (docs/PAYER_LINKS.md). An extra: without it the customer can still pay.
 const payer=j&&[...BOOKED,'cancelled','cancellation_requested'].includes(j.state)?await payerLinkState(access):null;
 // When the guarantee and the warranty end (D-017). An extra: without an answer the page leaves them out.
 const aftercare=j?.state==='completed'&&!access.admin?await aftercareDates(access.db,access.id):null;
 const finishBy=j?.completion_review_state==='awaiting_review'&&paymentSummary(results[3].data).status==='held'?await finishDeadline(access.db,access.id):null;
 const cancelTogether=await readCancelTogether(access.db,access.id,j?.state,paymentSummary(results[3].data).status==='held');
 const visibleQuotes=quotes.filter(q=>q.status==='selected'||(q.status==='issued'&&Date.parse(q.expires_at)>now&&(!q.starts_at||Date.parse(q.starts_at)>now)));
 // #202: reviews, jobs done and next free day help compare quotes. They are extras: never block the quotes without them.
 let profiles:Record<string,unknown>={};
 if(j?.state==='quotes_ready'&&visibleQuotes.length){
  const result=await access.db.rpc('care_technician_profiles',{p_experts:[...new Set(visibleQuotes.map(q=>q.expert_id))]});
  if(!result.error&&result.data&&typeof result.data==='object')profiles=result.data;
 }
 const repairs=j?.state==='quotes_ready'?await repairGalleries(access.db,visibleQuotes.map(q=>q.expert_id),1):{};
 // Who is coming (D-032). The database only answers for a confirmed and paid booking: never while quotes are compared.
 const card=j&&BOOKED.includes(j.state)?await bookedTechnicianCard(access.db,access.id):null;
 const idCard=card&&{id:card.expert_id,photo:card.photo,business_name:card.business_name,name:card.name,contractor:card.contractor,abn:card.abn,insurer:card.insurer,insured_until:card.insured_until,insured:card.insured,verified:card.verified,profile:(await access.db.rpc('care_technician_profiles',{p_experts:[card.expert_id]})).data?.[card.expert_id]};
 // Roughly how far away each technician is. An extra: left out if unknown, and their postcode is never sent.
 const place=(j?.customer_details||access.initialDetails).postcode;
 const distance=j?.state==='quotes_ready'&&place?await technicianDistances(access.db,visibleQuotes.map(q=>q.expert_id),[place]):null;
 const nearby=(expert:string)=>{const km=distance?.(expert,place);return km===undefined?{}:{distance_km:Math.round(km)};};
 // Why a technician's price is outside the AI estimate. An extra too: never block the quotes without it.
 const reasons=new Map<string,string>();
 if(visibleQuotes.length){
  const result=await access.db.from('care_quote_estimate_decisions').select('quote_id,reason').eq('decision','changed').in('quote_id',visibleQuotes.map(q=>q.id));
  for(const row of result.data??[])if(row.reason)reasons.set(row.quote_id,row.reason);
 }
 // Say so when such a price is far above the estimate (D-021). Compared as customer totals, so the technician's own price stays private.
 const limit=reasons.size?farAboveLimitCents(await readSavedEstimate(access.db,access.id)):null;
 const farAbove=(q:{id:string;total_price_cents:number;rush_cents:number;rush_gst_cents:number})=>limit!==null&&limit>0&&reasons.has(q.id)&&q.total_price_cents-q.rush_cents-q.rush_gst_cents>careJobPrice(limit).total_cents;
 // The saved technician the customer asked first. Left out if it can't be read.
 let askedFirst:{name:string;until:string|null;waiting:boolean}|undefined;
 if(j&&['review','quotes_ready'].includes(j.state)){
  const dispatch=await access.db.from('care_job_dispatches').select('asked_first,asked_first_until,asked_first_ended').eq('request_id',access.id).maybeSingle();
  if(!dispatch.error&&dispatch.data?.asked_first){
   const expert=await access.db.from('care_experts').select('business_name').eq('id',dispatch.data.asked_first).maybeSingle();
   if(!expert.error&&expert.data)askedFirst={name:expert.data.business_name,until:dispatch.data.asked_first_until,waiting:!dispatch.data.asked_first_ended};
  }
 }
 // When they need it, the times offered with each price and who is a top technician (docs/RUSH_SERVICE.md). Extras.
 const choosing=j?.state==='quotes_ready'?visibleQuotes:[];
 const [needed,times,top,levels]=await Promise.all([readNeededFor(access.db,access.id),openTimes(access.db,choosing.map(q=>q.id)),topTechnicians(access.db,choosing.map(q=>q.expert_id)),technicianLevels(access.db,choosing.map(q=>q.expert_id))]);
 const wait=j&&['review','quotes_ready','booking_requested'].includes(j.state)?await journeyWait(access.db,access.id,j.state==='booking_requested'?'booking':'quote'):null;
 // Rain around each offered or booked time. Left out while forecasts are switched off.
 const details=j?.customer_details||access.initialDetails;
 // A free time the customer tapped is held for an hour until it is paid (D-056). Without this the page only leaves the deadline out.
 const heldUntil=j?.state==='scheduled'&&['not_requested','awaiting_payment'].includes(results[3].data?.status??'not_requested')?(await access.db.rpc('care_time_held_until',{p_journey:access.id})).data as string|null:null;
 const weather=(j?.state==='quotes_ready'&&visibleQuotes.length)||(j?.starts_at&&['booking_requested','scheduled'].includes(j.state))?await pageForecast(details.postcode):undefined;
 const invoices=j?.state==='completed'?await bookingInvoices(access.db,access.id):[];
 // The points this job gives on the reward bar. Null while that is off.
 const points=['scheduled','in_progress','completed'].includes(j?.state??'')?await bookingPoints(access,j?.state==='completed'):null;
 const photos=await photoManifest(access);const completion=access.admin||j?.state==='completed'?await savedJobPhotos(access,'completion'):[];
 const arrival=access.admin||['in_progress','completed'].includes(j?.state??'')?await savedJobPhotos(access,'arrival'):[];
 // An extra: the booking opens without the photos of return visits.
 const visits=j?.state==='completed'?await fixVisits(access.db,access.id,!access.admin).catch(()=>[]):[];
 return {id:access.id,kind:access.kind,request:access.source,state:j?.state||'review',details,revision:j?.revision||0,
  ...(technicianReview?{technician_review:technicianReview}:{}),...(repairShare?{repair_share:repairShare}:{}),...(askedFirst?{asked_first:askedFirst}:{}),...(wait?{wait}:{}),...(needed?{needed}:{}),
  ...(heldUntil?{held_until:heldUntil}:{}),
  ...(cleaning?{cleaning:{choice:cleaning.choice,booked:cleaning.booked,held_until:cleaning.held_until,...(cleaning.plans?{plans:true,plan:cleaning.plan}:{})}}:{}),
  quotes:visibleQuotes.map(({rush_cents,rush_gst_cents,...q})=>({...q,...(rush_cents?{extra_cents:rush_cents+rush_gst_cents}:{}),...(times.has(q.id)?{times:times.get(q.id)}:{}),...(top.has(q.expert_id)?{top:true}:{}),...((levels.get(q.expert_id)??1)>1?{level:levels.get(q.expert_id)}:{}),...(cleaning?.listed.includes(q.id)?{from_price_list:true}:{}),...(profiles[q.expert_id]?{technician:profiles[q.expert_id]}:{}),...(repairs[q.expert_id]?{repairs:repairs[q.expert_id]}:{}),...nearby(q.expert_id),...(reasons.has(q.id)?{price_reason:reasons.get(q.id)}:{}),...(farAbove({...q,rush_cents,rush_gst_cents})?{far_above_estimate:true}:{}),...(weather===undefined||!q.starts_at?{}:{weather:bookingForecast(weather,q.starts_at,q.ends_at)})})),
  selected_quote_id:j?.selected_quote_id||null,appointment:j?.starts_at ? {starts_at:j.starts_at,ends_at:j.ends_at}:null,
  ...(weather!==undefined&&j?.starts_at?{weather:bookingForecast(weather,j.starts_at,j.ends_at)}:{}),
  events:results[2].data||[],photos:photos.map(v=>v.slot),arrival_photos:arrival.map(v=>v.slot),completion_photos:completion.map(v=>v.slot),...(visits.length?{fix_visits:visits}:{}),
  completion_review:{state:j?.completion_review_state||null,...(j?.completion_review_state==='issue_reported'?{issue_details:j.completion_issue_details}: {})},
  ...(aftercare?{aftercare}:{}),...(finishBy?{finish_by:finishBy}:{}),...(idCard?{technician_card:idCard}:{}),...(cancelTogether?{cancel_together:cancelTogether}:{}),
  assessment:{mode:'expert_review'},payment:results[3].error?{status:'unavailable' as const}:paymentSummary(results[3].data),
  // An extra: without it the booking shows the full price, and the card is still charged the right amount.
  ...(!results[5].error&&results[5].data?{credit:results[5].data}:{}),...(access.admin?{staff_view:true}:{}),friend_codes:referralsOn(),...(points?{points}:{}),...(payerLinksOn(process.env)&&!access.admin?{payer_links:true}:{}),...(payer?{payer}:{}),gift_vouchers:featureEnabled('VOUCHERS'),...(invoices.length?{invoices}:{}),
  // The invoice comes with the sign-off (D-023).
  ...(invoicesOn()&&j?.completion_review_state==='awaiting_review'&&!invoices.length&&results[3].data?.status==='held'&&!results[3].data.partial_refunded_cents?{invoice_next:true}:{}),
  ...(access.admin?{payout:results[4].error||results[6].error?{status:'unavailable' as const}:payoutRow(results[4].data,results[6].data)}:{})};
}
/** The customer chose a technician together with one of their times, which confirms the booking (D-047). */
export async function chooseQuoteTime(access:JourneyAccess,key:string,payload:Record<string,unknown>) {
 const {starts_at,...choice}=payload;
 if(access.admin||typeof starts_at!=='string'||!Number.isFinite(Date.parse(starts_at)))throw new JourneyError('VALIDATION_FAILED');
 const {data,error}=await access.db.rpc('care_choose_quote_time',{p_id:access.id,p_actor:access.actor,p_guest_key:access.guestKey,p_key:key,p_payload:choice,p_starts:starts_at});
 if(error)throw new JourneyError(error.code==='P0001' ? error.message : 'UNAVAILABLE');
 return data;
}
export async function journeyCommand(access:JourneyAccess,action:string,key:string,payload:unknown) {
 if(['confirm_completion','report_completion_issue'].includes(action)){
  if(action==='report_completion_issue'&&!warrantyOffered(process.env)){
   const journey=await access.db.from('care_journeys').select('completion_review_state').eq('id',access.id).maybeSingle();
   if(journey.error)throw new JourneyError('UNAVAILABLE');
   if(journey.data?.completion_review_state==='confirmed'){
    const dates=await aftercareDates(access.db,access.id);
    if(!dates||aftercareCover(dates,Date.now())==='ended')throw new JourneyError('INVALID_TRANSITION');
   }
  }
  const {data,error}=await access.db.rpc('care_customer_completion_review_command',{p_actor:access.actor,p_guest_key:access.guestKey,p_key:key,p_action:action,p_id:access.id,p_payload:payload});
  if(error)throw new JourneyError(error.code==='P0001' ? error.message : 'UNAVAILABLE');
  return data;
 }
 // Check every declared completion image before the database completion transition.
 let commandPayload=payload;
 if(action==='complete'){
  const list=await savedJobPhotos(access,'completion');if(!list.length&&jobPhotosRequired(access.source.service))throw new JourneyError('EVIDENCE_REQUIRED');
  try{commandPayload={evidence:!list.length?[]:await verifyCompletionEvidence(list,(slot:number)=>journeyPhoto(access,slot,'completion'))};}catch(error){throw new JourneyError(error instanceof Error&&'code' in error?String(error.code):'UNAVAILABLE');}
 }
 if(action==='start'&&access.actor)await recordArrivalPhotos(access,access.actor,jobPhotosRequired(access.source.service));
 const {data,error}=await access.db.rpc('care_journey_command',{p_action:action,p_id:access.id,p_actor:access.actor,p_guest_key:access.guestKey,p_key:key,p_payload:commandPayload});
 if(error)throw new JourneyError(error.code==='P0001' ? error.message : 'UNAVAILABLE');
 return data;
}

// Checks every saved before photo and records them on the job. The database requires them before a repair can start.
export async function recordArrivalPhotos(access:MediaAccess,actor:string,required:boolean) {
 const list=await savedJobPhotos(access,'arrival');if(!list.length&&!required)return;if(!list.length)throw new JourneyError('ARRIVAL_PHOTOS_REQUIRED');
 const evidence=await verifyCompletionEvidence(list,(slot:number)=>journeyPhoto(access,slot,'arrival'));
 const {error}=await access.db.rpc('care_arrival_photos',{p_actor:actor,p_id:access.id,p_evidence:evidence});
 if(error)throw new JourneyError(error.code==='P0001'?error.message:'UNAVAILABLE');
}

// Customers see before photos once work has started, and after photos once it is finished.
export async function customerPhotoVisible(access:JourneyAccess,set:PhotoSet){
 if(access.admin||set==='request')return;
 const {data,error}=await access.db.from('care_journeys').select('state').eq('id',access.id).maybeSingle();
 if(error)throw new JourneyError('UNAVAILABLE');if(!(data?.state==='completed'||(set==='arrival'&&data?.state==='in_progress')))throw new JourneyError('NOT_FOUND');
}
