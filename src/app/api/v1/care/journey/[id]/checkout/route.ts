// Care checkout (#54): start an embedded Stripe Checkout for a confirmed booking, or confirm a return.
import {journeyAccess} from '@/server/care/journey/repository';
import {appOrigin,journeyBoundary,journeyJson,JourneyError} from '@/server/care/journey/http';
import {careCheckout,confirmCheckoutReturn} from '@/server/care/journey/payments';
import {isTrustedWriteOrigin} from '@/server/http/request-origin.mjs';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function POST(request:Request,{params}:Context){return journeyBoundary(async()=>{
 if(!isTrustedWriteOrigin(request))throw new JourneyError('CSRF_FAILED');
 const access=await journeyAccess(request,(await params).id);
 return journeyJson(await careCheckout(access,appOrigin(request)),200,access.account);
});}
export async function GET(request:Request,{params}:Context){return journeyBoundary(async()=>{
 const access=await journeyAccess(request,(await params).id);
 return journeyJson(await confirmCheckoutReturn(access,new URL(request.url).searchParams.get('session')??''),200,access.account);
});}
