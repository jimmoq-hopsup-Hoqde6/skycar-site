import {chooseQuoteTime,journeyAccess,journeySnapshot,journeyCommand} from '@/server/care/journey/repository';
import {journeyBoundary,journeyJson,commandBody,identifier,JourneyError} from '@/server/care/journey/http';
import {alertStaff,emailTechnicianNow,kickJourneyNotifications} from '@/server/notifications/run';
import {tellChosenTechnician} from '@/server/care/agree-time';
import {STAFF_ALERT_FOR_ACTION} from '@/server/notifications/staff-alerts.mjs';
import {kickJobDispatch} from '@/server/care/job-dispatch-run';
import {payFinishedJob} from '@/server/care/finish-job';
import {issueSignedOffInvoice} from '@/server/care/invoices';
import {planCookie} from '@/server/care/cleaning-plans';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){return journeyBoundary(async()=>{const access=await journeyAccess(request,(await params).id);const data=await journeySnapshot(access);
 const response=journeyJson(data,200,access.account);
 // Regular cleans: this phone must still open the booking when the next visit is due, weeks from now.
 const kept=data.cleaning?.plan||data.cleaning?.choice?.every_weeks?planCookie(access):null;if(kept)response.headers.append('Set-Cookie',kept);
 return response;});}
export async function POST(request:Request,{params}:Context){return journeyBoundary(async()=>{
 const access=await journeyAccess(request,(await params).id);const body=await commandBody(request);
 if(Object.keys(body).some(k=>!['action','payload'].includes(k))||!['update_details','select_quote','request_cancel','confirm_completion','report_completion_issue'].includes(String(body.action)))throw new JourneyError('VALIDATION_FAILED');
 // With one of the technician's times the booking is confirmed at once: nobody has to answer, and staff have nothing to do (D-047).
 if(body.action==='select_quote'&&body.payload&&typeof body.payload==='object'&&Object.hasOwn(body.payload,'starts_at')){
  const key=identifier(request.headers.get('idempotency-key'));
  const booked=await chooseQuoteTime(access,key,body.payload as Record<string,unknown>);
  kickJourneyNotifications();emailTechnicianNow(access.db,'time_agreed_technician',access.id,key);
  return journeyJson(booked,200,access.account);
 }
 const result=await journeyCommand(access,String(body.action),identifier(request.headers.get('idempotency-key')),body.payload);
 // A new postcode can need different technicians.
 if(body.action==='update_details')kickJobDispatch(access.id);else kickJourneyNotifications();
 const alert=(STAFF_ALERT_FOR_ACTION as Record<string,string>)[String(body.action)];const key=String(request.headers.get('idempotency-key'));
 // Without a time there is nothing for staff to confirm: the two agree on it themselves (D-034).
 if(alert&&!(body.action==='select_quote'&&await tellChosenTechnician(access.db,access.id,key)))alertStaff(alert,access.id,key);
 // D-013: the customer's confirmation is the second side; pay the technician automatically. A failure
 // leaves the payout pending for Skycar to retry and never affects the customer's saved confirmation.
 if(body.action==='confirm_completion'){
  await payFinishedJob(access.db,access.id);
  await issueSignedOffInvoice(access.db);
 }
 return journeyJson(result,200,access.account);
});}
