import {MAX_TECHNICIAN_PRICE_CENTS} from '../care/pricing.mjs';
import {readOfferedTimes} from '../care/needed.mjs';
import {isPriceReason,isReasonText} from '../quoting/job-estimate.mjs';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k))&&keys.every(k=>Object.hasOwn(value,k));
const instant=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:[.]\d{1,6})?(?:[Zz]|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
export function readTechnicianCommand(value){
  if(!exact(value,['action','payload'])||!['quote','decline','start','complete'].includes(value.action))throw new Error('Unsupported technician command');
  const p=value.payload;
  // The job turned out to be worth a different price (#204). Saved for the quoting AI only.
  if(value.action==='complete'&&p&&Object.hasOwn(p,'onsite')){
    const o=p.onsite;if(!exact(p,['onsite'])||!exact(o,['price_cents','reason_code','reason'])||!Number.isInteger(o.price_cents)||o.price_cents<1||o.price_cents>MAX_TECHNICIAN_PRICE_CENTS||!isPriceReason(o.reason_code)||!isReasonText(o.reason))throw new Error('Unsupported on-site price');
    return value;
  }
  if(['decline','start','complete'].includes(value.action)){if(!exact(p,[]))throw new Error('Unsupported command payload');return value;}
  // Why the price differs from the AI estimate (#203). The server decides whether it is needed.
  if(p&&Object.hasOwn(p,'estimate_reason')&&!isReasonText(p.estimate_reason))throw new Error('Unsupported estimate reason');
  if(p&&Object.hasOwn(p,'estimate_reason_code')&&(!isPriceReason(p.estimate_reason_code)||!Object.hasOwn(p,'estimate_reason')))throw new Error('Unsupported estimate reason');
  // A price can come with times from the technician's calendar (D-047). Without them, the two agree once the customer has chosen (D-034).
  if(p&&Object.hasOwn(p,'times'))readOfferedTimes(p.times);
  if(!exact(p,['scope_summary','total_price_cents',...['estimate_reason','estimate_reason_code','times'].filter(k=>Object.hasOwn(p??{},k))])||typeof p.scope_summary!=='string'||p.scope_summary.trim().length<10||p.scope_summary.trim().length>2000||
    !Number.isInteger(p.total_price_cents)||p.total_price_cents<1||p.total_price_cents>MAX_TECHNICIAN_PRICE_CENTS)throw new Error('Unsupported quote');
  return value;
}
export function readTechnicianCommandResult(value,id,action){
  if(!exact(value,['id','action','state','quote_id','replayed'])||value.id!==id||!uuid(value.id)||value.action!==action||typeof value.replayed!=='boolean')throw new Error('Unsupported technician command result');
  const valid=action==='complete'?value.state==='completed'&&value.quote_id===null:action==='start'?value.state==='in_progress'&&value.quote_id===null:
    action==='quote'?value.state==='quotes_ready'&&uuid(value.quote_id):
    action==='decline'&&['review','quotes_ready'].includes(value.state)&&value.quote_id===null;
  if(!valid)throw new Error('Unsupported technician command result');
  return value;
}
// technician_price_cents (D-011) is the technician's own price before GST; null on quotes issued before it.
const ownQuoteKeys=['id','scope_summary','total_price_cents','currency','status','expires_at','starts_at','ends_at'];
const ownQuoteShape=q=>q!==null&&typeof q==='object'&&!Array.isArray(q)&&ownQuoteKeys.every(k=>Object.hasOwn(q,k))&&Object.keys(q).every(k=>ownQuoteKeys.includes(k)||k==='technician_price_cents')&&
  (!Object.hasOwn(q,'technician_price_cents')||q.technician_price_cents===null||(Number.isInteger(q.technician_price_cents)&&q.technician_price_cents>=1&&q.technician_price_cents<=MAX_TECHNICIAN_PRICE_CENTS&&q.technician_price_cents<q.total_price_cents));
export function readOwnTechnicianQuotes(value){
  if(!Array.isArray(value)||value.length>20||new Set(value.map(q=>q?.id)).size!==value.length||value.some(q=>!ownQuoteShape(q)||
    !uuid(q.id)||typeof q.scope_summary!=='string'||q.scope_summary.trim().length<10||q.scope_summary.length>2000||!Number.isInteger(q.total_price_cents)||q.total_price_cents<1||q.total_price_cents>100000000||q.currency!=='AUD'||
    !['issued','selected','superseded','withdrawn'].includes(q.status)||!instant(q.expires_at)||!(q.starts_at===null&&q.ends_at===null)&&(![q.starts_at,q.ends_at].every(instant)||Date.parse(q.expires_at)>Date.parse(q.starts_at)||Date.parse(q.ends_at)<=Date.parse(q.starts_at))))throw new Error('Unsupported own quotes');
  return value;
}
export function quotePriceCents(value){const text=String(value).trim();if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(text))throw new Error('Enter an AUD price with up to two decimal places.');const cents=Math.round(Number(text)*100);if(cents<1||cents>MAX_TECHNICIAN_PRICE_CENTS)throw new Error('Enter a price between $0.01 and $790,000.');return cents;}
// A device-local wall time can have zero, one or two matching instants.
export function quoteTimeOptions(value) {
  if (typeof value !== 'string') return [];
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) return [];
  const wallTime = `${match[1]}:${match[2] ?? '00'}.${(match[3] ?? '').padEnd(3, '0')}Z`;
  const wall = Date.parse(wallTime);
  if (!Number.isFinite(wall) || new Date(wall).toISOString() !== wallTime) return [];

  // Sample both sides of any local clock change, then round-trip each offset.
  // The shift can be less than an hour, including on Lord Howe Island.
  const day = 86_400_000;
  const offsets = new Set([new Date(wall - day).getTimezoneOffset(), new Date(wall + day).getTimezoneOffset()]);
  const options = [];
  for (const offset of offsets) {
    const candidate = new Date(wall + offset * 60_000);
    if (candidate.getTimezoneOffset() === offset) options.push(candidate.toISOString());
  }
  return options.sort();
}

export function quoteInstant(value, occurrence = '') {
  if (instant(value)) return new Date(value).toISOString();
  const options = quoteTimeOptions(value);
  if (options.length === 1) return options[0];
  if (!options.length) throw new Error('Enter a valid local date and time outside the skipped interval.');
  if (options.includes(occurrence)) return occurrence;
  throw new Error('Choose the first or second occurrence of the repeated time.');
}
