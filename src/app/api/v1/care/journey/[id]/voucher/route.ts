// Put a gift voucher on a booking by its code, or take it off again, until the booking is paid.
import {normalizeCode} from '@/domain/vouchers/voucher.mjs';
import {journeyAccess} from '@/server/care/journey/repository';
import {commandBody,identifier,journeyBoundary,journeyJson,JourneyError} from '@/server/care/journey/http';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
const CODES=new Set(['VOUCHER_NOT_FOUND','VOUCHER_EXPIRED','INVALID_TRANSITION','NOT_FOUND']);
const change=(field:'code'|'credit_id')=>async(request:Request,{params}:Context)=>journeyBoundary(async()=>{
 const body=await commandBody(request);
 if(Object.keys(body).length!==1||typeof body[field]!=='string')throw new JourneyError('VALIDATION_FAILED');
 const access=await journeyAccess(request,(await params).id);
 if(access.admin)throw new JourneyError('FORBIDDEN');
 let saved;
 if(field==='code'){
  const code=normalizeCode(body.code);
  if(!code)throw new JourneyError('VOUCHER_NOT_FOUND');
  saved=await access.db.rpc('care_voucher_apply',{p_journey:access.id,p_code:code});
 }else saved=await access.db.rpc('care_voucher_remove',{p_journey:access.id,p_credit:identifier(body.credit_id)});
 if(saved.error){const code=saved.error.message;throw new JourneyError(CODES.has(code)?code:code==='VOUCHER_EMPTY'||code==='CREDIT_UNAVAILABLE'?'VOUCHER_EMPTY':'UNAVAILABLE');}
 return journeyJson({saved:true},200,access.account);
});
export const POST=change('code');
export const DELETE=change('credit_id');
