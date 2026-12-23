import {journeyAccess,journeySnapshot,journeyCommand} from '@/server/care/journey/repository';
import {journeyBoundary,journeyJson,commandBody,identifier,JourneyError} from '@/server/care/journey/http';
import {alertStaff,kickJourneyNotifications} from '@/server/notifications/run';
import {STAFF_ALERT_FOR_ACTION} from '@/server/notifications/staff-alerts.mjs';
import {kickJobDispatch} from '@/server/care/job-dispatch-run';
import {releaseCarePayout} from '@/server/care/payouts';
import {releaseExtraWorkPayouts} from '@/server/care/extra-work-payments';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){return journeyBoundary(async()=>{const access=await journeyAccess(request,(await params).id);return journeyJson(await journeySnapshot(access),200,access.account);});}
export async function POST(request:Request,{params}:Context){return journeyBoundary(async()=>{
 const access=await journeyAccess(request,(await params).id);const body=await commandBody(request);
 if(Object.keys(body).some(k=>!['action','payload'].includes(k))||!['update_details','select_quote','request_cancel','confirm_completion','report_completion_issue'].includes(String(body.action)))throw new JourneyError('VALIDATION_FAILED');
 const result=await journeyCommand(access,String(body.action),identifier(request.headers.get('idempotency-key')),body.payload);
 // A new postcode can need different technicians.
 if(body.action==='update_details')kickJobDispatch(access.id);else kickJourneyNotifications();
 const alert=(STAFF_ALERT_FOR_ACTION as Record<string,string>)[String(body.action)];if(alert)alertStaff(alert,access.id,String(request.headers.get('idempotency-key')));
 // D-013: the customer's confirmation is the second side; pay the technician automatically. A failure
 // leaves the payout pending for Skycar to retry and never affects the customer's saved confirmation.
 if(body.action==='confirm_completion'){try{await releaseCarePayout(access.db,access.id);await releaseExtraWorkPayouts(access.db,access.id);}catch{console.error(JSON.stringify({event:'care_payout_pending',journey_id:access.id}));}}
 return journeyJson(result,200,access.account);
});}
