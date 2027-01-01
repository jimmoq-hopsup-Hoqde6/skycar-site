// Technician payout setup (#54, D-013): status, and the Stripe onboarding link.
import {ApiFault,API_ROUTE_TEMPLATES,apiResult,withApiBoundary} from '@/server/http/api-boundary.mjs';
import {isTrustedWriteOrigin} from '@/server/http/request-origin.mjs';
import {sessionAccess} from '@/server/technician/repository';
import {technicianPayoutStatus,startTechnicianPayoutSetup,PayoutError} from '@/server/care/payouts';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const errors:Record<string,[number,string]>={
 VALIDATION_FAILED:[400,'Choose whether you are registered for GST.'],
 CSRF_FAILED:[403,'Start payout setup from Skycar.'],
 FORBIDDEN:[403,'An active, linked technician account is required.'],
 LINK_CONFLICT:[409,'Your payout account is already set up differently. Contact Skycar.'],
};
function fault(error:unknown):never{
 if(error instanceof ApiFault)throw error;
 const code=error instanceof PayoutError&&error.code in errors?error.code:null;
 if(code){const [status,message]=errors[code];throw new ApiFault(code,status,message);}
 throw new ApiFault('PAYOUTS_UNAVAILABLE',503,'Payout setup could not be checked. Please try again.');
}
function appOrigin(request:Request){const configured=process.env.SKYCAR_APP_ORIGIN;if(configured)return configured.replace(/\/$/,'');if((process.env.SKYCAR_ENV??'demo')!=='demo')throw new PayoutError('UNAVAILABLE');return new URL(request.url).origin;}
async function boundary(request:Request,action:()=>Promise<unknown>){const response=await withApiBoundary(request,API_ROUTE_TEMPLATES.technicianPayouts,action);response.headers.set('Vary','Cookie');return response;}
export async function GET(request:Request){return boundary(request,async()=>{
 const {actor}=await sessionAccess();
 try{return apiResult(await technicianPayoutStatus(actor));}catch(error){fault(error);}
});}
export async function POST(request:Request){return boundary(request,async()=>{
 if(!isTrustedWriteOrigin(request))fault(new PayoutError('CSRF_FAILED'));
 const {actor,email}=await sessionAccess();
 let body:unknown;try{body=await request.json();}catch{fault(new PayoutError('VALIDATION_FAILED'));}
 const gst=(body as {gst_registered?:unknown}|null)?.gst_registered;
 if(typeof gst!=='boolean'||Object.keys(body as object).some(k=>k!=='gst_registered'))fault(new PayoutError('VALIDATION_FAILED'));
 try{return apiResult(await startTechnicianPayoutSetup(actor,email,gst as boolean,appOrigin(request)));}catch(error){fault(error);}
});}
