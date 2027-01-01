import {readOwnTechnicianQuotes} from './commands.mjs';
import {readCancelView} from '../care/cancel-together.mjs';
import {readCustomerAnswer} from '../care/finish-job.mjs';
import {readJobEstimate} from '../quoting/job-estimate.mjs';
import {readJobPhotoChecks} from '../quoting/photo-scan.ts';
import {readQuickRequests} from './quick-quote.mjs';
import {readPhotoGroups} from '../quoting/repair-photos.ts';
import {readMarks} from './job-board.mjs';
import {readKm} from './travel.mjs';
import {readPlan,readTopProgress} from '../care/needed.mjs';
export const technicianStates = Object.freeze(['review','quotes_ready','booking_requested','scheduled','in_progress','completed','cancellation_requested']);
const uuid = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const object = value => value!==null && typeof value==='object' && !Array.isArray(value);
const exact = (value,keys) => object(value) && Object.keys(value).every(key=>keys.includes(key)) && keys.every(key=>Object.hasOwn(value,key));
const text = (value,max) => typeof value==='string' && value.length>0 && value.length<=max;
const date = value => typeof value==='string' && Number.isFinite(Date.parse(value));
export function readTechnicianProfile(value) {
  if(!exact(value,['expert_id','business_name','description','services','postcodes','insurance_valid_until']) || !uuid(value.expert_id) || !text(value.business_name,120) || !text(value.description,1000) ||
    !Array.isArray(value.services) || value.services.length<1 || value.services.length>2 || new Set(value.services).size!==value.services.length || value.services.some(v=>!['repair','cleaning'].includes(v)) ||
    !Array.isArray(value.postcodes) || value.postcodes.length<1 || value.postcodes.length>100 || value.postcodes.some(v=>typeof v!=='string'||!/^\d{4}$/.test(v)) || !date(value.insurance_valid_until)) throw new Error('Unsupported technician profile');
  return value;
}
/** @param {unknown} value @param {{id?:string,detail?:boolean,withPhotos?:boolean}} options */
export function readTechnicianJob(value,{id,detail=false,withPhotos=detail}={}) {
  const keys=['id','kind','vehicle','service','description','postcode','state','access','created_at','appointment','contact',...(withPhotos?['photos']:[])];
  if(!exact(value,keys) || !uuid(value.id) || (id!==undefined&&value.id!==id) || !['account','guest'].includes(value.kind) || !text(value.vehicle,250) ||
    !['repair','cleaning'].includes(value.service) || !text(value.description,4000) || typeof value.postcode!=='string' || !/^\d{4}$/.test(value.postcode) ||
    !technicianStates.includes(value.state) || !['invited','selected'].includes(value.access) || !date(value.created_at) ||
    (value.access==='invited' && (!['review','quotes_ready'].includes(value.state)||value.appointment!==null)) ||
    (value.access==='selected' && ['review','quotes_ready'].includes(value.state)) ||
    (value.appointment!==null && (!exact(value.appointment,['starts_at','ends_at'])||!date(value.appointment.starts_at)||!date(value.appointment.ends_at)||Date.parse(value.appointment.ends_at)<=Date.parse(value.appointment.starts_at))) ||
    (value.contact!==null && (!detail||value.access!=='selected'||!['scheduled','in_progress','completed'].includes(value.state)||!object(value.contact)||Object.entries(value.contact).some(([k,v])=>!['name','phone','address','suburb','postcode'].includes(k)||typeof v!=='string'||v.length>250))) ||
    (withPhotos && (!Array.isArray(value.photos)||value.photos.length>36||new Set(value.photos).size!==value.photos.length||value.photos.some(n=>!Number.isInteger(n)||n<1||n>36)))) throw new Error('Unsupported technician job');
  return value;
}
export function readTechnicianInbox(value) {
  if(!exact(value,['profile','jobs','has_more',...['requests','rain_jobs','new_messages','distances','marks','top'].filter(key=>Object.hasOwn(value??{},key))]) || ['rain_jobs','new_messages'].some(key=>Object.hasOwn(value,key)&&(!Array.isArray(value[key])||!value[key].every(uuid))) || (Object.hasOwn(value,'distances')&&(!object(value.distances)||!Object.entries(value.distances).every(([id,km])=>uuid(id)&&readKm(km)!==undefined))) || !Array.isArray(value.jobs) || value.jobs.length>50 || typeof value.has_more!=='boolean') throw new Error('Unsupported technician inbox');
  readTechnicianProfile(value.profile);value.jobs.forEach(job=>readTechnicianJob(job));
  if(new Set(value.jobs.map(job=>job.id)).size!==value.jobs.length)throw new Error('Duplicate technician job');
  if(Object.hasOwn(value,'marks'))readMarks(value.marks,value.jobs.filter(job=>job.access==='selected').map(job=>job.id));
  if(Object.hasOwn(value,'top'))readTopProgress(value.top);
  if(Object.hasOwn(value,'requests'))readQuickRequests(value.requests,value.jobs.filter(job=>job.access==='invited').map(job=>job.id));
  return value;
}
export function readTechnicianDetail(value,id) {
  if(!exact(value,['profile','job',...(Object.hasOwn(value??{},'own_quotes')?['own_quotes']:[]),...(Object.hasOwn(value??{},'arrival_photos')?['arrival_photos']:[]),...(Object.hasOwn(value??{},'completion_photos')?['completion_photos']:[]),...(Object.hasOwn(value??{},'estimate')?['estimate']:[]),...(Object.hasOwn(value??{},'photo_checks')?['photo_checks']:[]),...['photo_groups','weather','rain_outlook','asked_first_until','customer_answer','cancel_together','distance_km','plan'].filter(key=>Object.hasOwn(value??{},key))]))throw new Error('Unsupported technician detail');
  readTechnicianProfile(value.profile);readTechnicianJob(value.job,{id,detail:true});if(Object.hasOwn(value,'plan')){readPlan(value.plan);if(value.job.access!=='invited')throw new Error('Unsupported times');}if(Object.hasOwn(value,'photo_groups') && !(Array.isArray(value.photo_groups) && value.photo_groups.length===0)) readPhotoGroups(value.photo_groups,value.job.photos.length);if(Object.hasOwn(value,'arrival_photos')){const slots=value.arrival_photos;if(!Array.isArray(slots)||slots.length>3||slots.some((n,i)=>n!==i+1)||(slots.length&&!(value.job.access==='selected'&&['scheduled','in_progress','completed'].includes(value.job.state))))throw new Error('Unsupported before photos');}if(Object.hasOwn(value,'completion_photos')){const slots=value.completion_photos;if(!Array.isArray(slots)||slots.length>3||slots.some((n,i)=>n!==i+1)||(slots.length&&!(value.job.access==='selected'&&['in_progress','completed'].includes(value.job.state))))throw new Error('Unsupported completion photos');}if((value.asked_first_until??null)!==null&&(!date(value.asked_first_until)||value.job.access!=='invited'))throw new Error('Unsupported asked-first time');if((value.distance_km??null)!==null&&readKm(value.distance_km)===undefined)throw new Error('Unsupported distance');if((value.customer_answer??null)!==null){readCustomerAnswer(value.customer_answer);if(value.job.access!=='selected'||value.job.state!=='completed')throw new Error('Unsupported customer answer');}if(readCancelView(value.cancel_together)&&value.job.access!=='selected')throw new Error('Unsupported cancel view');if(Object.hasOwn(value,'own_quotes'))readOwnTechnicianQuotes(value.own_quotes);if(Object.hasOwn(value,'estimate')&&value.estimate!==null)readJobEstimate(value.estimate);if(Object.hasOwn(value,'photo_checks'))readJobPhotoChecks(value.photo_checks,value.job.photos);return value;
}
