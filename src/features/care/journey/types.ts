import {readJobPoints,type JobPoints} from '@/domain/goals/pack.mjs';
import {carSize,cleaningPackage,PLAN_WEEKS,readCleaningPlan} from '@/domain/care/cleaning.mjs';
import { noteVersion } from '@/features/app-version';
import {readFixVisits} from '@/domain/care/job-photos.mjs';
import {readCancelView} from '@/domain/care/cancel-together.mjs';
import {readAftercare} from '@/domain/care/aftercare.mjs';
import {readPayer} from '@/domain/care/payer-link.mjs';
import {readCredit} from '@/domain/care/credit.mjs';
import {readBookingForecast,type BookingForecast} from '@/domain/weather/forecast';
import {readWait,type Wait} from '@/domain/care/wait.mjs';
import type {InvoiceSummary} from '@/domain/care/invoice.mjs';
import {readNeededView,type Needed} from '@/domain/care/needed.mjs';
import type {Slot} from '@/domain/care/agree-time.mjs';
import {readKm} from '@/domain/technician/travel.mjs';
import {readTechnicianProfile,type TechnicianProfile} from '@/domain/care/technician-profile.mjs';
import {readRepairGallery,readRepairShare,type RepairGallery} from '@/domain/care/repair-photos.mjs';
import {readTechnicianCard} from '@/domain/care/technician-card.mjs';
export type Quote={id:string;from_price_list?:boolean;weather?:BookingForecast|null;expert_id?:string;technician?:TechnicianProfile;repairs?:RepairGallery;distance_km?:number;price_reason?:string;far_above_estimate?:boolean;expert_name:string;expert_description:string;scope_summary:string;total_price_cents:number;currency:'AUD';status:string;expires_at:string;
 /** Null until the two agree on a time (D-034). Price lists and staff quotes come with one. */
 starts_at:string|null;ends_at:string|null;
 /** Free times that came with the price, the part of the price that is the 24-hour extra, and a top technician (D-047). */
 times?:Slot[];extra_cents?:number;top?:boolean;
 /** 2 is a Pro, 3 a Top technician. Only while levels are switched on (D-048). */
 level?:number};
// The saved technician the customer asked before anyone else. until is null if they couldn't take the job.
export type AskedFirst={name:string;until:string|null;waiting:boolean};
function readAskedFirst(value:unknown):AskedFirst|undefined{const a=value as AskedFirst|null|undefined;return a&&typeof a==='object'&&typeof a.name==='string'&&typeof a.waiting==='boolean'&&(a.until===null||(typeof a.until==='string'&&Number.isFinite(Date.parse(a.until))))?{name:a.name,until:a.until,waiting:a.waiting}:undefined;}
// Cleaning price lists (docs/CLEANING_PRICES.md). Absent while they are switched off and for repairs.
export type Cleaning={choice:{package:string;size:string;every_weeks:number|null}|null;booked:boolean;held_until:string|null;/** Regular cleaning (D-042). */plans:boolean;plan:ReturnType<typeof readCleaningPlan>};
function readCleaning(value:unknown):Cleaning|undefined{const c=value as Cleaning|null|undefined;if(!c||typeof c!=='object'||typeof c.booked!=='boolean')return undefined;
 return {choice:c.choice&&cleaningPackage(c.choice.package)&&carSize(c.choice.size)?{package:c.choice.package,size:c.choice.size,every_weeks:PLAN_WEEKS.find(weeks=>weeks===c.choice!.every_weeks)??null}:null,booked:c.booked,held_until:typeof c.held_until==='string'&&Number.isFinite(Date.parse(c.held_until))?c.held_until:null,plans:c.plans===true,plan:readCleaningPlan(c.plan)};}
export type Journey={id:string;/** What this job gives on the reward bar, while that is on. */points?:JobPoints|null;repair_share?:ReturnType<typeof readRepairShare>;technician_card?:ReturnType<typeof readTechnicianCard>;cleaning?:Cleaning;/** Until when an unpaid free time is held (D-056). */held_until?:string|null;business?:{business_name:string;kind:string}|null;asked_first?:AskedFirst;wait?:Wait;needed?:Needed;weather?:BookingForecast|null;technician_review?:'available'|'submitted'|'unavailable';kind:'guest'|'account';state:string;revision:number;request:{vehicle:string;service:string;description:string;created_at:string};details:Record<string,string>;quotes:Quote[];selected_quote_id:string|null;appointment:{starts_at:string;ends_at:string}|null;events:{id:number;type:string;occurred_at:string}[];photos:number[];arrival_photos:number[];completion_photos:number[];fix_visits:ReturnType<typeof readFixVisits>;completion_review:{state:null|'awaiting_review'|'confirmed'|'issue_reported';issue_details?:string};aftercare?:ReturnType<typeof readAftercare>;finish_by?:string;cancel_together:ReturnType<typeof readCancelView>;payment:JourneyPayment;credit?:ReturnType<typeof readCredit>;payer_links?:boolean;payer?:ReturnType<typeof readPayer>;friend_codes?:boolean;gift_vouchers?:boolean;staff_view?:boolean;invoice_next?:boolean;invoices?:InvoiceSummary[];payout?:JourneyPayout;technician_invitations?:{expert_id:string;active:boolean}[];job_dispatch?:'pending'|'first'|'sent'|'short'|'closed'|null};
export const states:Record<string,{title:string;detail:string;step:number}>={
 review:{title:'Your request is under review',detail:'Technicians can see your details and photos, and send you their price.',step:0},
 quotes_ready:{title:'Review your quotes',detail:'Compare the technicians and their prices, then book the one you like.',step:1},
 booking_requested:{title:'Your appointment is requested',detail:'Skycar checks your technician is free, then confirms the appointment here.',step:2},
 scheduled:{title:'Your appointment is confirmed',detail:'Your technician and time are below.',step:2},
 in_progress:{title:'Your technician is at work',detail:'Work has started. After photos will be added when the job is finished.',step:3},
 completed:{title:'Your service is complete',detail:'The photos and the record of the work are below.',step:4},
 cancellation_requested:{title:'Cancellation requested',detail:'Skycar will confirm your cancellation. Any appointment stays in place until then.',step:2},
 cancelled:{title:'Your request is cancelled',detail:'This service will not go ahead.',step:0},
};
// Cleaning and detailing jobs may have no photos from the technician (D-019), so nothing promises them.
export const stateDetail=(data:Pick<Journey,'state'|'request'|'arrival_photos'|'completion_photos'>)=>data.request.service==='cleaning'&&data.state==='in_progress'?'Work has started. This page tells you when it’s finished.':data.state==='completed'&&!data.arrival_photos.length&&!data.completion_photos.length?'The record of the work is below.':states[data.state].detail;
// A reported problem that is open, or was dealt with and is back with the customer. A refund ends it (#183).
export const problemReported=(data:Journey)=>data.state==='completed'&&!['refunding','refunded'].includes(data.payment.status)&&(data.completion_review.state==='issue_reported'||(data.completion_review.state==='awaiting_review'&&data.events.some(event=>event.type==='completion_issue_reported')));
// The job was finished at some point, by the customer or by itself (D-020), so the technician may already have been paid (D-017).
export const confirmedBefore=(data:Journey)=>data.events.some(event=>event.type==='completion_confirmed'||event.type==='completion_auto_confirmed');
export const events:Record<string,string>={details_updated:'Service details updated',quote_issued:'Quote received',quote_withdrawn:'Quote withdrawn',prices_ready:'Prices ready to book',booking_released:'Time let go because it wasn’t paid',booking_requested:'Appointment requested',booking_confirmed:'Appointment confirmed',work_started:'Work started',work_completed:'Work completed',completion_confirmed:'Work signed off by customer',completion_auto_confirmed:'Job finished by itself after the time to sign off',completion_issue_reported:'Problem reported',cancellation_requested:'Cancellation requested',booking_cancelled:'Request cancelled',fix_time_offered:'Technician offered a time to fix the work',fix_time_declined:'Another time requested for the fix',fix_booked:'Fix visit booked',fix_finished:'Technician finished the fix',support_opened:'Skycar support took over the problem',support_settled:'Skycar support finished with the problem',issue_withdrawn:'Problem report withdrawn',technician_on_the_way:'Technician on the way',technician_arrived:'Technician arrived',rain_expected:'Rain forecast for the appointment'};
// #54: payment for a confirmed booking. Absent (older servers) reads as not requested; unrecognised values read as 'unavailable' so the
// customer is never offered a second payment because of a response we could not verify.
export type JourneyPayment={status:'not_requested'}|{status:'unavailable'}|{status:'awaiting_payment'|'held';amount_cents:number;held_at:string|null;partial_refunded_cents?:number}|{status:'refunding';amount_cents:number;source?:'skycar'|'stripe_dashboard'}|{status:'refunded';amount_cents:number;refunded_at:string|null};
function readPayment(value:unknown):JourneyPayment{if(value===undefined)return {status:'not_requested'};const p=value as Record<string,unknown>|null;
 if(p&&typeof p==='object'&&(p.status==='not_requested'||p.status==='unavailable'))return {status:p.status};
 if(p&&typeof p==='object'&&(p.status==='awaiting_payment'||p.status==='held')&&Number.isInteger(p.amount_cents)&&(p.amount_cents as number)>=(p.status==='held'?0:1)&&(p.held_at===null||typeof p.held_at==='string'))return {status:p.status,amount_cents:p.amount_cents as number,held_at:p.held_at as string|null,...(Number.isInteger(p.partial_refunded_cents)?{partial_refunded_cents:p.partial_refunded_cents as number}:{})};
 if(p&&typeof p==='object'&&p.status==='refunding'&&Number.isInteger(p.amount_cents))return {status:'refunding',amount_cents:p.amount_cents as number,source:p.source==='stripe_dashboard'?'stripe_dashboard':'skycar'};
 if(p&&typeof p==='object'&&p.status==='refunded'&&Number.isInteger(p.amount_cents)&&(p.refunded_at===null||typeof p.refunded_at==='string'))return {status:'refunded',amount_cents:p.amount_cents as number,refunded_at:p.refunded_at as string|null};
 return {status:'unavailable'};}
// D-013: technician payout, present only in Skycar operations snapshots.
export type JourneyPayout={status:'none'}|{status:'unavailable'}|{status:'pending'|'sending'|'transferred';amount_cents:number;gst_cents:number;attempts:number;transferred_at:string|null;reserve_cents:number};
function readPayout(value:unknown):JourneyPayout|undefined{if(value===undefined)return undefined;const p=value as Record<string,unknown>|null;
 if(p&&typeof p==='object'&&(p.status==='none'||p.status==='unavailable'))return {status:p.status};
 if(p&&typeof p==='object'&&(p.status==='pending'||p.status==='sending'||p.status==='transferred')&&Number.isInteger(p.amount_cents)&&Number.isInteger(p.gst_cents)&&Number.isInteger(p.attempts)&&(p.transferred_at===null||typeof p.transferred_at==='string'))
  return {status:p.status,amount_cents:p.amount_cents as number,gst_cents:p.gst_cents as number,attempts:p.attempts as number,transferred_at:p.transferred_at as string|null,reserve_cents:Number.isInteger(p.reserve_cents)?p.reserve_cents as number:0};
 return {status:'unavailable'};}
export function readJourney(value:unknown,id:string):Journey {
 const d=value as Journey;const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v));
 const review=d?.completion_review;const validReview=review&&typeof review==='object'&&!Array.isArray(review)&&['state',...(Object.hasOwn(review,'issue_details')?['issue_details']:[])].every(k=>Object.hasOwn(review,k))&&Object.keys(review).every(k=>['state','issue_details'].includes(k))&&[null,'awaiting_review','confirmed','issue_reported'].includes(review.state)&&
  (review.state==='issue_reported'?typeof review.issue_details==='string'&&review.issue_details.length>=10&&review.issue_details.length<=2000:!Object.hasOwn(review,'issue_details'));
 if(!d||d.id!==id||!Object.hasOwn(states,d.state)||!['guest','account'].includes(d.kind)||!d.request||typeof d.request.vehicle!=='string'||typeof d.request.description!=='string'||!['repair','cleaning'].includes(d.request.service)||!d.details||typeof d.details!=='object'||Object.values(d.details).some(v=>typeof v!=='string')||!Array.isArray(d.quotes)||d.quotes.some(q=>!q||typeof q.id!=='string'||typeof q.expert_name!=='string'||typeof q.scope_summary!=='string'||!Number.isInteger(q.total_price_cents)||q.total_price_cents<1||q.currency!=='AUD'||!date(q.expires_at)||!(q.starts_at===null&&q.ends_at===null)&&(!date(q.starts_at)||!date(q.ends_at)))||!Array.isArray(d.events)||d.events.some(e=>!e||!Object.hasOwn(events,e.type)||!date(e.occurred_at))||![d.photos,d.arrival_photos??[],d.completion_photos].every((a,i)=>{const max=i===0?36:3;return Array.isArray(a)&&a.length<=max&&a.every(n=>Number.isInteger(n)&&n>=1&&n<=max);})||(d.appointment!==null&&(!d.appointment||!date(d.appointment.starts_at)||!date(d.appointment.ends_at)))||(d.finish_by!==undefined&&!date(d.finish_by))||!validReview||(d.state==='completed'&&review.state===null)||(d.state!=='completed'&&review.state!==null))throw new Error('We could not verify the latest service details.');
 const payout=readPayout((d as {payout?:unknown}).payout);
 return {...d,repair_share:readRepairShare((d as {repair_share?:unknown}).repair_share),technician_card:readTechnicianCard((d as {technician_card?:unknown}).technician_card),cleaning:readCleaning((d as {cleaning?:unknown}).cleaning),held_until:typeof d.held_until==='string'&&Number.isFinite(Date.parse(d.held_until))?d.held_until:null,asked_first:readAskedFirst(d.asked_first),wait:readWait(d.wait),needed:readNeededView(d.needed),arrival_photos:d.arrival_photos??[],fix_visits:readFixVisits((d as {fix_visits?:unknown}).fix_visits??[]),quotes:d.quotes.map(q=>({...q,technician:readTechnicianProfile(q.technician),repairs:readRepairGallery(q.repairs),distance_km:readKm(q.distance_km),top:q.top===true,extra_cents:Number.isInteger(q.extra_cents)?q.extra_cents:0,times:Array.isArray(q.times)?q.times.filter(item=>date(item?.starts_at)&&date(item.ends_at)):[],weather:readBookingForecast(q.weather)})),cancel_together:readCancelView((d as {cancel_together?:unknown}).cancel_together),aftercare:readAftercare((d as {aftercare?:unknown}).aftercare),weather:readBookingForecast(d.weather),payment:readPayment((d as {payment?:unknown}).payment),credit:readCredit((d as {credit?:unknown}).credit),payer_links:(d as {payer_links?:unknown}).payer_links===true,points:readJobPoints((d as {points?:unknown}).points),payer:readPayer((d as {payer?:unknown}).payer),friend_codes:(d as {friend_codes?:unknown}).friend_codes===true,gift_vouchers:(d as {gift_vouchers?:unknown}).gift_vouchers===true,staff_view:(d as {staff_view?:unknown}).staff_view===true,invoice_next:(d as {invoice_next?:unknown}).invoice_next===true,...(payout?{payout}:{})};
}
export const money=(cents:number)=>new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(cents/100);
export {clock,date,dateRange} from '@/domain/care/when.mjs';
/** "Marcel K." for "Marcel K. - Mobile Car Scratch Repair Adelaide", so a button stays short. */
export const shortName=(name:string)=>name.split(/\s+[-–—|·]\s+/)[0].trim()||name;
export class JourneyApiError extends Error {constructor(message:string,public status:number,public retryable:boolean){super(message);}}
export async function api(path:string,options:RequestInit={}) {
 let response:Response;
 try{response=await fetch(path,{...options,cache:'no-store',credentials:'same-origin',signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});}catch{throw new JourneyApiError(options.method&&options.method!=='GET'?'We’re not sure that went through. Please try again.':'We couldn’t reach Skycar. Your signal may be weak.',0,true);}
 noteVersion(response);
 let envelope;try{envelope=await response.json();}catch{throw new JourneyApiError('We’re not sure that went through. Please refresh, or try again.',response.status,true);}
 if(!response.ok)throw new JourneyApiError(envelope.error?.message||'The request could not be completed.',response.status,envelope.error?.retryable===true||(response.status>=500&&envelope.error?.code!=='COVERAGE_UNAVAILABLE'));
 return {data:envelope.data,account:response.headers.get('X-Skycar-Account')};
}
