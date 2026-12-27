import {operationsAccess,journeyAccess,journeyCommand,journeySnapshot} from '@/server/care/journey/repository';
import {journeyBoundary,journeyJson,commandBody,identifier,JourneyError} from '@/server/care/journey/http';
import {emailNotificationsEnabled,kickJourneyNotifications} from '@/server/notifications/run';
import {businessForRequest} from '@/server/business/account-repository';
import {kickJobDispatch} from '@/server/care/job-dispatch-run';
import {releaseCarePayout} from '@/server/care/payouts';
import {refundAllExtraWork,releaseExtraWorkPayouts} from '@/server/care/extra-work-payments';
import {checkCareRefund,refundCarePayment} from '@/server/care/journey/payments';
import {readRefundCommand} from '@/server/care/refund-flow.mjs';
import {workStartPaymentHeld} from '@/server/care/journey/payments';
export const runtime='nodejs';
export async function GET(request:Request){return journeyBoundary(async()=>{
 const {db,actor}=await operationsAccess();const id=new URL(request.url).searchParams.get('id');
 if(id){
  const key=identifier(id);const access=await journeyAccess(request,key,true);
  const invitations=await db.from('care_technician_invitations').select('expert_id,active').eq('journey_id',key);
  if(invitations.error)throw new JourneyError('UNAVAILABLE');
  // Absent for requests made before automatic sending, and until its migration is applied.
  const dispatch=await db.from('care_job_dispatches').select('status').eq('request_id',key).maybeSingle();
  return journeyJson({...await journeySnapshot(access),technician_invitations:invitations.data,job_dispatch:dispatch.data?.status??null,business:await businessForRequest(db,key)},200,actor);
 }
 const [accounts,guests,experts]=await Promise.all([
  db.from('care_requests').select('id,service,description,created_at').order('created_at',{ascending:false}).limit(50),
  db.from('care_guest_requests').select('id,payload,created_at').order('created_at',{ascending:false}).limit(50),
  db.from('care_experts').select('id,business_name,description,services,postcodes,insurance_valid_until,active').order('business_name').limit(200),
 ]);
 if([accounts,guests,experts].some(r=>r.error))throw new JourneyError('UNAVAILABLE');
 const ids=[...(accounts.data||[]),...(guests.data||[])].map(r=>r.id);
 const journeys=ids.length?await db.from('care_journeys').select('id,state,completion_review_state').in('id',ids):{data:[],error:null};
 if(journeys.error)throw new JourneyError('UNAVAILABLE');
 const states=new Map(journeys.data?.map(j=>[j.id,j.state]));
 const waiting=new Set(journeys.data?.filter(j=>j.state==='completed'&&j.completion_review_state==='awaiting_review').map(j=>j.id));
 // Absent until its migration is applied; the queue still opens without it.
 const problems=ids.length?await db.from('care_work_problems').select('journey_id,status').neq('status','closed').in('journey_id',ids):{data:[]};
 const open=new Map((problems.data??[]).map(row=>[row.journey_id,row.status==='support'?'support':'fixing']));
 const queue=[...(accounts.data||[]).map(r=>({...r,kind:'account',state:states.get(r.id)||'review'})),...(guests.data||[]).map(r=>({id:r.id,service:r.payload.service,description:r.payload.description,created_at:r.created_at,kind:'guest',state:states.get(r.id)||'review'}))].map(item=>({...item,problem:open.get(item.id)??null,waiting_for_customer:waiting.has(item.id)})).sort((a,b)=>b.created_at.localeCompare(a.created_at));
 const links=await db.from('care_technician_accounts').select('expert_id').eq('active',true);
 if(links.error)throw new JourneyError('UNAVAILABLE');
 // Read apart from the list above, so the page still opens before the job types update is applied.
 const jobTypes=await db.from('care_experts').select('id,job_types,base_postcode,travel_km').limit(200);
 const types=new Map((jobTypes.data??[]).map(row=>[row.id,row]));
 const linked=new Set(links.data.map(link=>link.expert_id));
 return journeyJson({queue,experts:experts.data?.map(expert=>({...expert,technician_account_linked:linked.has(expert.id),job_types:types.get(expert.id)?.job_types??null,travel:types.get(expert.id)?.base_postcode?{from:types.get(expert.id)!.base_postcode,km:types.get(expert.id)!.travel_km}:null})),integrations:{assessment:process.env.QUOTING_SERVICE_URL?'AI estimates connected; a technician confirms every price':'AI estimates not connected; technicians price every job',payments:process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_')?'Real card payments: customers pay after confirmation and Skycar holds the money':'Practice payments only: no real money moves',notifications:emailNotificationsEnabled()?'Email updates on':'Email updates off'}},200,actor);
});}
export async function POST(request:Request){return journeyBoundary(async()=>{
 const {db,actor}=await operationsAccess();const body=await commandBody(request);const action=String(body.action);
 if(Object.keys(body).some(k=>!['action','id','payload'].includes(k))||!['create_expert','publish_quote','confirm','start','complete','cancel','bind_technician','invite_technician','revoke_technician_invitation','release_payout','refund_payment','check_refund'].includes(action))throw new JourneyError('VALIDATION_FAILED');
 const key=identifier(request.headers.get('idempotency-key'));
 if(['bind_technician','invite_technician','revoke_technician_invitation'].includes(action)){
  if(action==='bind_technician'&&Object.hasOwn(body,'id'))throw new JourneyError('VALIDATION_FAILED');
  const result=await db.rpc('care_technician_admin_command',{p_actor:actor,p_key:key,p_action:action,p_id:action==='bind_technician'?null:identifier(body.id),p_payload:body.payload});
  if(result.error)throw new JourneyError(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  if(action==='invite_technician')kickJourneyNotifications();
  if(action==='revoke_technician_invitation')kickJobDispatch(identifier(body.id));
  return journeyJson(result.data,200,actor);
 }
 if(action==='create_expert'){
  const result=await db.rpc('care_journey_command',{p_action:action,p_id:null,p_actor:actor,p_guest_key:null,p_key:key,p_payload:body.payload});
  if(result.error)throw new JourneyError(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  return journeyJson(result.data,201,actor);
 }
 const access=await journeyAccess(request,identifier(body.id),true);
 if(action==='refund_payment'||action==='check_refund'){const command=readRefundCommand(action,body.payload);if(!command)throw new JourneyError('VALIDATION_FAILED');
  const outcome=command.kind==='check'?await checkCareRefund(access.db,access.id,actor):await refundCarePayment(access.db,access.id,actor,command.reason);
  // The whole job is refunded, so extra work the customer paid for goes back too (D-018).
  if(outcome.status!=='held')await refundAllExtraWork(access.db,access.id,actor,command.kind==='check'?null:command.reason);
  // A refunded booking can't go ahead, so free the technician's time and tell the customer. Work already started stays as recorded.
  if(outcome.status==='refunded'){
   try{await journeyCommand(access,'cancel',key,{});kickJourneyNotifications();}
   catch(error){if(!(error instanceof JourneyError&&error.code==='INVALID_TRANSITION'))console.error(JSON.stringify({event:'refunded_booking_not_cancelled',journey_id:access.id}));}
  }
  return journeyJson(outcome,200,actor);}
 if(action==='release_payout'){if(Object.hasOwn(body,'payload')&&JSON.stringify(body.payload)!=='{}')throw new JourneyError('VALIDATION_FAILED');let outcome;try{outcome=await releaseCarePayout(access.db,access.id);await releaseExtraWorkPayouts(access.db,access.id);}catch{throw new JourneyError('UNAVAILABLE');}return journeyJson({payout:outcome},200,actor);}
 if(action==='start'){const paid=await workStartPaymentHeld(access.db,access.id);if(paid!=='held')throw new JourneyError(paid==='not_paid'?'PAYMENT_REQUIRED':'UNAVAILABLE');}
 const result=await journeyCommand(access,action,key,body.payload);kickJourneyNotifications();
 return journeyJson(result,200,actor);
});}
