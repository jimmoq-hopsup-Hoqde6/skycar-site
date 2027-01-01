import { isTrustedWriteOrigin } from '../../http/request-origin.mjs';
import { PERSONAL_DETAILS_MESSAGE } from '../../../domain/care/personal-details.mjs';
import { STAFF_STEP_MESSAGE } from '../../auth/two-step-http.mjs';
import { PhotoError } from './photo-service.mjs';
export class JourneyError extends Error { code: string; retryAfter?: number; constructor(code: string, retryAfter?: number) {super(code);this.code=code;this.retryAfter=retryAfter;} }
const errors: Record<string,[number,string]> = {
 UNAUTHENTICATED:[401,'Sign in, or open your guest request in the browser used to submit it.'],
 FORBIDDEN:[403,'An authorised Skycar operations account is required.'],
 TWO_STEP_REQUIRED:[403,STAFF_STEP_MESSAGE],
 NOT_FOUND:[404,'This request is unavailable in this browser or account.'],
 VALIDATION_FAILED:[400,'Check the details, price and appointment times.'],
 CSRF_FAILED:[403,'Submit this action from Skycar.'],
 INVALID_TRANSITION:[409,'This request has changed. Refresh its latest status.'],
 REVIEW_EXISTS:[409,'You’ve already published a review for this booking.'],
 INVALID_RATING:[400,'Choose 1 to 5 stars and keep your comment to 500 characters.'],
 IDEMPOTENCY_CONFLICT:[409,'This command key was used with different details.'],
 QUOTE_EXPIRED:[409,'That quote has expired. Refresh to see current options.'],
 SLOT_UNAVAILABLE:[409,'The technician already has work at that time. Choose another time.'],
 EXPERT_UNAVAILABLE:[409,'The expert’s service area, insurance or availability needs review.'],
 TIME_PASSED:[409,'Choose a later time, within the next 90 days.'],
 PHOTO_REQUIRED:[409,'This technician has no approved profile photo yet, so they can’t be sent jobs.'],
 MEMBERSHIP_REQUIRED:[409,'This technician’s trial is over and they haven’t joined, so they can’t be sent new jobs.'],
 TECHNICIAN_PAUSED:[409,'This technician is paused, so they can’t be sent jobs. Undo the pause on the Technicians page first.'],
 EXPERT_ACCOUNT_REQUIRED:[409,'This expert has no technician login yet. Link a technician account before booking with them.'],
 AVAILABILITY_REQUIRED:[409,'This expert has not published availability yet. Choose another quote or ask operations.'],
 AVAILABILITY_SLOT_UNAVAILABLE:[409,'That appointment is outside the expert’s published availability. Choose another time.'],
 ARRIVAL_PHOTOS_REQUIRED:[409,'Save your before photos before recording work as started.'],
 FIX_PHOTOS_REQUIRED:[409,'Save the before and after photos of this visit first, then finish the fix.'],
 EVIDENCE_REQUIRED:[409,'Upload completion evidence before marking the work complete.'],
 TECHNICIAN_PAID:[409,'The technician has already been paid. Reverse their transfer in Stripe before refunding the customer.'],
 // A definite answer, not an uncertain one: retrying would approve another refund, so it is not a 5xx.
 REFUND_FAILED:[409,'Stripe refused the refund. The payment is still held. Open the request again before refunding.'],
 PAYOUT_IN_FLIGHT:[409,'The technician’s payout is being sent. Retry the payout until it resolves before refunding.'],
 PAYMENT_REQUIRED:[409,'The customer has not paid yet. Work can start once their payment is held by Skycar.'],
 // docs/REFERRALS.md
 REFERRAL_CODE_UNKNOWN:[404,'We don’t know that code. Check it with your friend.'],
 REFERRAL_OWN_CODE:[409,'You can’t use your own code. Share it with a friend instead.'],
 REFERRAL_NOT_NEW:[409,'Friend codes are for a first Skycar job, and you’ve already booked with us.'],
 LINK_CONFLICT:[409,'This technician account or expert already has a different link.'],
 // 20261115100000: update_details re-checks the service area with the same codes as submit.
 OUT_OF_AREA:[422,'Skycar does not cover that postcode yet. Your service details were not changed.'],
 COVERAGE_UNAVAILABLE:[503,"We can't check your service area right now. Your service details were not changed. Please try again in a moment."],
 DETAILS_REQUIRED:[409,'A contact name, phone and service postcode are needed first. Save the service details, then try again.'],
 // docs/REPAIR_PHOTOS.md
 REPAIR_PHOTOS_INVALID:[400,'Choose what was repaired, one before and one after photo, and tick the check.'],
 REPAIR_PHOTOS_CHANGED:[409,'The customer took back their yes, or this repair was already decided. The list below is up to date.'],
 PAYLOAD_TOO_LARGE:[413,'Choose up to three smaller photos.'],
 RATE_LIMITED:[429,'Too many photo uploads. Wait a little, then retry the same photos.'],
 VOUCHER_NOT_FOUND:[404,'We don’t recognise that code. Check it and try again.'],
 VOUCHER_EXPIRED:[409,'This voucher has expired.'],
 VOUCHER_EMPTY:[409,'There’s nothing left on this voucher, or another booking is using it.'],
 // docs/INVOICES.md, itemised for an insurer
 SPLIT_TOTAL:[409,'Each part needs to add up to the price you quoted.'],
 SEND_LIMIT:[409,'You’ve sent this invoice as often as Skycar allows. Download the PDF and send it yourself.'],
 EMAIL_NOT_SENT:[409,'That email didn’t go. Check the address and try again, or download the PDF and send it yourself.'],
 // docs/PAYER_LINKS.md
 PAYER_NAME:[400,'Enter who is paying, up to 40 letters.'],
 PAYER_TOO_LATE:[409,'Your appointment is too soon to wait for someone else. Please pay it yourself, and ask them to pay you back.'],
 PAYER_LIMIT:[409,'You’ve made a lot of payment links today. Send the last one again, or pay it yourself.'],
 PAYER_LINK_UNKNOWN:[404,'This payment link isn’t complete. Open the whole link from the message you got.'],
 PAYER_LINK_CLOSED:[409,'This payment link no longer works. Nothing has been charged. Ask the person who sent it for a new one.'],
 // docs/TECHNICIAN_RULES.md
 REPORT_INVALID:[400,'Choose what happened. For “Something else”, tell us in a few words.'],
 REPORT_LIMIT:[409,'Skycar already has your reports from today and will read them.'],
 // docs/MESSAGES.md
 PERSONAL_DETAILS:[422,PERSONAL_DETAILS_MESSAGE],
 MESSAGE_LIMIT:[409,'You’ve sent a lot of messages. Wait a few minutes, then try again.'],
 UNAVAILABLE:[503,'We’re not sure that went through. Please try again.'],
};
// Same as submit (src/server/care/http.ts): an unavailable coverage list is a fail-closed answer, not an
// uncertain write, so the client must not keep the key for a blind retry.
const NOT_RETRYABLE=new Set(['COVERAGE_UNAVAILABLE']);
export function journeyJson(data:unknown,status=200,account?:string) {return Response.json({data},{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff',...(account ? {'X-Skycar-Account':account} : {})}});}
export async function journeyBoundary(action:()=>Promise<Response>) {
 try{return await action();}catch(error){
  const known=error instanceof JourneyError || error instanceof PhotoError;
  const code=known && error.code in errors ? error.code : 'UNAVAILABLE';
  const [status,message]=errors[code];
  const retryAfter:Record<string,string>=known && code==='RATE_LIMITED' && Number.isInteger(error.retryAfter) ? {'Retry-After':String(error.retryAfter)} : {};
  return Response.json({error:{code,message,retryable:(status>=500&&!NOT_RETRYABLE.has(code))||status===429}},{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff',...retryAfter}});
 }
}
export async function boundedBody(request:Request,limit=16384) {
 if(!isTrustedWriteOrigin(request)) throw new JourneyError('CSRF_FAILED');
 const reader=request.body?.getReader();if(!reader) throw new JourneyError('VALIDATION_FAILED');
 const chunks:Uint8Array[]=[];let size=0;
 try {while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new JourneyError('PAYLOAD_TOO_LARGE');}chunks.push(value);}}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
export async function commandBody(request:Request) {
 if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw new JourneyError('VALIDATION_FAILED');
 let value;try{value=JSON.parse((await boundedBody(request)).toString('utf8'));}catch(e){if(e instanceof JourneyError)throw e;throw new JourneyError('VALIDATION_FAILED');}
 if(!value || typeof value!=='object' || Array.isArray(value)) throw new JourneyError('VALIDATION_FAILED');
 return value as Record<string,unknown>;
}
export function identifier(value:unknown):string {if(typeof value!=='string'|| !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new JourneyError('VALIDATION_FAILED');return value.toLowerCase();}
export function appOrigin(request:Request){const configured=process.env.SKYCAR_APP_ORIGIN;if(configured)return configured.replace(/\/$/,'');if((process.env.SKYCAR_ENV??'demo')!=='demo')throw new JourneyError('UNAVAILABLE');return new URL(request.url).origin;}
