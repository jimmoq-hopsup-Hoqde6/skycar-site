import {operationsAccess,journeyAccess,journeyCommand,journeySnapshot} from '@/server/care/journey/repository';
import {journeyBoundary,journeyJson,commandBody,identifier,JourneyError} from '@/server/care/journey/http';
import {kickJourneyNotifications} from '@/server/notifications/run';
import {kickJobDispatch} from '@/server/care/job-dispatch-run';
import {releaseCarePayout} from '@/server/care/payouts';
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
  return journeyJson({...await journeySnapshot(access),technician_invitations:invitations.data,job_dispatch:dispatch.data?.status??null},200,actor);
 }
 const [accounts,guests,experts]=await Promise.all([
  db.from('care_requests').select('id,service,description,created_at').order('created_at',{ascending:false}).limit(50),
  db.from('care_guest_requests').select('id,payload,created_at').order('created_at',{ascending:false}).limit(50),
  db.from('care_experts').select('id,business_name,description,services,postcodes,insurance_valid_until,active').order('business_name').limit(200),
 ]);
 if([accounts,guests,experts].some(r=>r.error))throw new JourneyError('UNAVAILABLE');
 const ids=[...(accounts.data||[]),...(guests.data||[])].map(r=>r.id);
 const journeys=ids.length?await db.from('care_journeys').select('id,state').in('id',ids):{data:[],error:null};
 if(journeys.error)throw new JourneyError('UNAVAILABLE');
 const states=new Map(journeys.data?.map(j=>[j.id,j.state]));
 const queue=[...(accounts.data||[]).map(r=>({...r,kind:'account',state:states.get(r.id)||'review'})),...(guests.data||[]).map(r=>({id:r.id,service:r.payload.service,description:r.payload.description,created_at:r.created_at,kind:'guest',state:states.get(r.id)||'review'}))].sort((a,b)=>b.created_at.localeCompare(a.created_at));
 const links=await db.from('care_technician_accounts').select('expert_id').eq('active',true);
 if(links.error)throw new JourneyError('UNAVAILABLE');
 // Read apart from the list above, so the page still opens before the membership update is applied.
 const memberships=await db.from('care_experts').select('id,exclusive_member,job_types').limit(200);
 const members=new Map((memberships.data??[]).map(row=>[row.id,row]));
 const linked=new Set(links.data.map(link=>link.expert_id));
 return journeyJson({queue,experts:experts.data?.map(expert=>({...expert,technician_account_linked:linked.has(expert.id),exclusive_member:members.get(expert.id)?.exclusive_member===true,job_types:members.get(expert.id)?.job_types??null})),integrations:{assessment:'Manual expert review — Ravin API not connected',payments:'Stripe checkout (test mode) — customers pay after confirmation; Skycar holds the money',notifications:'In-app updates only'}},200,actor);
});}
export async function POST(request:Request){return journeyBoundary(async()=>{
 const {db,actor}=await operationsAccess();const body=await commandBody(request);const action=String(body.action);
 if(Object.keys(body).some(k=>!['action','id','payload'].includes(k))||!['create_expert','publish_quote','confirm','start','complete','cancel','bind_technician','invite_technician','revoke_technician_invitation','set_exclusive_member','release_payout','refund_payment','check_refund'].includes(action))throw new JourneyError('VALIDATION_FAILED');
 const key=identifier(request.headers.get('idempotency-key'));
 if(['bind_technician','invite_technician','revoke_technician_invitation'].includes(action)){
  if(action==='bind_technician'&&Object.hasOwn(body,'id'))throw new JourneyError('VALIDATION_FAILED');
  const result=await db.rpc('care_technician_admin_command',{p_actor:actor,p_key:key,p_action:action,p_id:action==='bind_technician'?null:identifier(body.id),p_payload:body.payload});
  if(result.error)throw new JourneyError(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  if(action==='invite_technician')kickJourneyNotifications();
  if(action==='revoke_technician_invitation')kickJobDispatch(identifier(body.id));
  return journeyJson(result.data,200,actor);
 }
 if(action==='set_exclusive_member'){
  const p=body.payload as {expert_id?:unknown;member?:unknown}|null;
  if(Object.hasOwn(body,'id')||!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['expert_id','member'].includes(k))||typeof p.member!=='boolean')throw new JourneyError('VALIDATION_FAILED');
  const result=await db.rpc('care_set_exclusive_member',{p_actor:actor,p_expert:identifier(p.expert_id),p_member:p.member});
  if(result.error)throw new JourneyError(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  return journeyJson(result.data,200,actor);
 }
 if(action==='create_expert'){
  const result=await db.rpc('care_journey_command',{p_action:action,p_id:null,p_actor:actor,p_guest_key:null,p_key:key,p_payload:body.payload});
  if(result.error)throw new JourneyError(result.error.code==='P0001'?result.error.message:'UNAVAILABLE');
  return journeyJson(result.data,201,actor);
 }
 const access=await journeyAccess(request,identifier(body.id),true);
 if(action==='refund_payment'||action==='check_refund'){const command=readRefundCommand(action,body.payload);if(!command)throw new JourneyError('VALIDATION_FAILED');return journeyJson(command.kind==='check'?await checkCareRefund(access.db,access.id,actor):await refundCarePayment(access.db,access.id,actor,command.reason),200,actor);}
 if(action==='release_payout'){if(Object.hasOwn(body,'payload')&&JSON.stringify(body.payload)!=='{}')throw new JourneyError('VALIDATION_FAILED');let outcome;try{outcome=await releaseCarePayout(access.db,access.id);}catch{throw new JourneyError('UNAVAILABLE');}return journeyJson({payout:outcome},200,actor);}
 if(action==='start'){const paid=await workStartPaymentHeld(access.db,access.id);if(paid!=='held')throw new JourneyError(paid==='not_paid'?'PAYMENT_REQUIRED':'UNAVAILABLE');}
 const result=await journeyCommand(access,action,key,body.payload);kickJourneyNotifications();
 return journeyJson(result,200,actor);
});}
