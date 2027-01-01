// Quoting in one tap (D-034). A technician only approves the price, or changes it and says why.
// They can offer free times with it (D-047). Otherwise the day and time come after the customer has chosen (src/domain/care/agree-time.mjs).
import {MIN_REASON,PRICE_REASONS,isFarAbove,readJobEstimate} from '../quoting/job-estimate.mjs';
import {MAX_TECHNICIAN_PRICE_CENTS} from '../care/pricing.mjs';
import {readPlan} from '../care/needed.mjs';

/** What the customer reads as the work included. */
export function workSummary(description,estimate){
  const text=estimate?.lines.length?`Repair: ${estimate.lines.map(line=>line.label).join(', ')}.`:`Work as requested: ${description}`;
  return text.length>2000?`${text.slice(0,1999).trimEnd()}…`:text;
}

/** The technician's own words are only needed when the listed reason doesn't explain the price. */
export const needsWords=(code,estimate,cents)=>code==='other'||isFarAbove(estimate,cents);
/** @returns {{estimate_reason?:string,estimate_reason_code?:string}} What the customer reads, and what the quoting AI learns from. */
export function priceReason(code,words){
  if(!code)return {};
  const own=words.trim();
  return {estimate_reason:own.length>=MIN_REASON?own:PRICE_REASONS[code],estimate_reason_code:code};
}

/**
 * One request as its card needs it. A changed price keeps the work written on the technician's current quote.
 * @param {{id:string,description:string}} job @param {any} estimate
 * @param {{scope_summary:string,technician_price_cents?:number|null,expires_at:string}|null|undefined} quote
 * @param {import('../care/needed.mjs').Plan|null} [plan]
 */
export const quickRequest=(job,estimate,quote,plan=null)=>({id:job.id,estimate,scope:quote?.scope_summary??workSummary(job.description,estimate),
  quote:quote?{price_cents:quote.technician_price_cents??null,expires_at:quote.expires_at}:null,...(plan?{plan}:{})});

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const price=value=>value===null||(Number.isInteger(value)&&value>0&&value<=MAX_TECHNICIAN_PRICE_CENTS);
/** The jobs in the list that wait for a price or for the customer. @param {any} value @param {string[]} ids */
export function readQuickRequests(value,ids){
  if(!Array.isArray(value)||new Set(value.map(item=>item?.id)).size!==value.length)throw new Error('Unsupported quote requests');
  for(const item of value){
    if(!exact(item,['id','estimate','quote','scope',...(Object.hasOwn(item??{},'plan')?['plan']:[])])||!uuid(item.id)||!ids.includes(item.id)||typeof item.scope!=='string'||item.scope.trim().length<10||item.scope.length>2000)throw new Error('Unsupported quote request');
    if(Object.hasOwn(item,'plan'))readPlan(item.plan);
    if(item.estimate!==null)readJobEstimate(item.estimate);
    if(item.quote!==null&&(!exact(item.quote,['price_cents','expires_at'])||!price(item.quote.price_cents)||typeof item.quote.expires_at!=='string'||!Number.isFinite(Date.parse(item.quote.expires_at))))throw new Error('Unsupported sent quote');
  }
  return value;
}
