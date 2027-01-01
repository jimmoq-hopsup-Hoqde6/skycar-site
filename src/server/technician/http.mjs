import {readGuestPhotos} from '../care/guest-photos.mjs';
import {isTrustedWriteOrigin} from '../http/request-origin.mjs';
import {readTechnicianCommand,readTechnicianCommandResult} from '../../domain/technician/commands.mjs';
import {ApiFault,API_ROUTE_TEMPLATES,apiResult,withApiBoundary} from '../http/api-boundary.mjs';
import {readTechnicianInbox,readTechnicianDetail} from '../../domain/technician/inbox.mjs';
export function technicianFault(code) {
  const errors={ESTIMATE_REASON_REQUIRED:[400,'Your price is outside the AI estimate. Add a short reason.'],ESTIMATE_REASON_TOO_SHORT:[400,'Your price is far above the AI estimate. Explain why in a full sentence.'],ARRIVAL_PHOTOS_REQUIRED:[409,'Save your before photos first, then start work.'],FIX_PHOTOS_REQUIRED:[409,'Save the before photos of this visit first.'],EVIDENCE_REQUIRED:[409,'Save completion photos before completing this work.'],PAYMENT_REQUIRED:[409,'The customer has not paid yet. You can start once Skycar shows their payment as held.'],UNAUTHENTICATED:[401,'Sign in with your invited technician account.'],FORBIDDEN:[403,'An active, linked technician account is required.'],NOT_FOUND:[404,'This job is unavailable to your technician account.'],VALIDATION_FAILED:[400,'Check the job, scope, price and appointment times.'],CSRF_FAILED:[403,'Submit this action from Skycar.'],PAYLOAD_TOO_LARGE:[413,'The command is too large.'],INVALID_TRANSITION:[409,'This job has changed. Refresh before continuing.'],IDEMPOTENCY_CONFLICT:[409,'This key was already used with different details.'],EXPERT_UNAVAILABLE:[409,'Your service area, insurance or invitation needs review.'],EXPERT_ACCOUNT_REQUIRED:[409,'This expert has no active technician login linked. Ask operations to link your account.'],AVAILABILITY_REQUIRED:[409,'Publish your availability before quoting a time.'],AVAILABILITY_SLOT_UNAVAILABLE:[409,'That time is outside your open hours, or you blocked it. Choose another time or change your availability.']};
  const [status,message]=errors[code]||[503,'Technician access could not be verified. Please try again.'];
  return new ApiFault(Object.hasOwn(errors,code)?code:'TECHNICIAN_UNAVAILABLE',status,message);
}
export function requireTechnicianAccount(actual,expected){if(actual!==expected)throw technicianFault('FORBIDDEN');}
function identifier(value){if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw technicianFault('VALIDATION_FAILED');return value.toLowerCase();}
function query(request){if(new URL(request.url).search)throw technicianFault('VALIDATION_FAILED');}
// 'arrival' photos are taken before work starts, 'completion' photos after it finishes, 'fix' photos on a return visit. 'request' photos are the customer's.
const photoRoutes={request:'technicianJobPhoto',arrival:'technicianArrivalPhoto',completion:'technicianCompletionPhoto',fix:'technicianFixPhoto'};
export function createTechnicianHandlers(dependencies,options={}) {
  const boundary=async(request,route,action)=>{const response=await withApiBoundary(request,route,action,options);response.headers.set('Vary','Cookie');return response;};
  const read=(request,id)=>boundary(request,id?API_ROUTE_TEMPLATES.technicianJob:API_ROUTE_TEMPLATES.technicianJobs,async()=>{
    query(request);const key=id===undefined?undefined:identifier(id);const result=await dependencies.read(key);
    try{identifier(result.account);}catch{throw technicianFault('UNAVAILABLE');}
    let data;try{data=key?readTechnicianDetail(result.data,key):readTechnicianInbox(result.data);}catch{throw technicianFault('UNAVAILABLE');}
    return apiResult(data,{headers:{Vary:'Cookie','X-Skycar-Account':result.account}});
  });
  return {
    list:request=>read(request),
    detail:(request,id)=>read(request,id),
    command:(request,id)=>boundary(request,API_ROUTE_TEMPLATES.technicianJob,async()=>{
      query(request);const key=identifier(id);const commandKey=identifier(request.headers.get('idempotency-key'));const expectedAccount=identifier(request.headers.get('x-skycar-account'));
      if(!isTrustedWriteOrigin(request,options.origin))throw technicianFault('CSRF_FAILED');
      if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw technicianFault('VALIDATION_FAILED');
      const reader=request.body?.getReader();if(!reader)throw technicianFault('VALIDATION_FAILED');
      const chunks=[];let size=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();throw technicianFault('PAYLOAD_TOO_LARGE');}chunks.push(value);}}finally{reader.releaseLock();}
      let body;try{const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}body=readTechnicianCommand(JSON.parse(new TextDecoder().decode(bytes)));}catch{throw technicianFault('VALIDATION_FAILED');}
      const result=await dependencies.command(key,commandKey,body,expectedAccount);
      try{identifier(result.account);}catch{throw technicianFault('UNAVAILABLE');}
      requireTechnicianAccount(result.account,expectedAccount);
      let data;try{data=readTechnicianCommandResult(result.data,key,body.action);}catch{throw technicianFault('UNAVAILABLE');}
      return apiResult(data,{headers:{Vary:'Cookie','X-Skycar-Account':result.account}});
    }),
    upload:(request,id,set)=>boundary(request,API_ROUTE_TEMPLATES[`${photoRoutes[set]}s`],async()=>{
      query(request);const key=identifier(id),expected=identifier(request.headers.get('x-skycar-account'));
      if(!isTrustedWriteOrigin(request,options.origin))throw technicianFault('CSRF_FAILED');
      if(request.headers.get('content-type')?.split(';')[0].trim()!=='multipart/form-data')throw technicianFault('VALIDATION_FAILED');
      const reader=request.body?.getReader();if(!reader)throw technicianFault('VALIDATION_FAILED');const chunks=[];let size=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2800000){await reader.cancel();throw technicianFault('PAYLOAD_TOO_LARGE');}chunks.push(value);}}finally{reader.releaseLock();}
      let photos;try{const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
        const form=await new Response(bytes,{headers:{'Content-Type':request.headers.get('content-type')}}).formData();
        if([...form.keys()].some(k=>k!=='photos'))throw new Error();photos=await readGuestPhotos(form.getAll('photos'));if(!photos.length)throw new Error();
      }catch{throw technicianFault('VALIDATION_FAILED');}
      const result=await dependencies.upload(key,photos,expected);
      try{identifier(result.account);}catch{throw technicianFault('UNAVAILABLE');}
      requireTechnicianAccount(result.account,expected);
      if(result.stored!==photos.length)throw technicianFault('UNAVAILABLE');
      return apiResult({stored:result.stored},{status:201,headers:{Vary:'Cookie','X-Skycar-Account':result.account}});
    }),
    async photo(request,id,slot,set='request'){
      // Binary replies still recheck the session/link/job before reading private storage.
      try{
        query(request);const key=identifier(id);if(!(set==='request' ? /^(?:[1-9]|[12][0-9]|3[0-6])$/ : /^[1-3]$/).test(slot))throw technicianFault('VALIDATION_FAILED');
        const result=await dependencies.photo(key,Number(slot));try{identifier(result.account);}catch{throw technicianFault('UNAVAILABLE');}
        if(!['image/jpeg','image/png','image/webp'].includes(result.mime)||!result.bytes||result.bytes.byteLength<128||result.bytes.byteLength>900000)throw technicianFault('UNAVAILABLE');
        return new Response(result.bytes,{headers:{'Content-Type':result.mime,'Cache-Control':'private, no-store',Vary:'Cookie','X-Content-Type-Options':'nosniff','X-Skycar-Account':result.account}});
      }catch(error){return boundary(request,API_ROUTE_TEMPLATES[photoRoutes[set]],()=>{throw error;});}
    },
  };
}
