// Stripe webhook for technicians' connected accounts (#54, D-013). Only account.updated for that same
// account is used, to mark payout setup ready. Signed with STRIPE_CONNECT_WEBHOOK_SECRET from Stripe's
// separate "Connected accounts" endpoint; it can never mark a customer payment held.
import {markAccountFromStripe} from '@/server/care/payouts';
import {stripeWebhookSecret} from '@/server/payments/stripe-core.mjs';
import {handleStripeWebhook} from '@/server/payments/stripe-webhook.mjs';
import {getPublicEnvironment} from '@/server/env';
export const runtime='nodejs';
const reply=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 let secret:string|null;try{secret=stripeWebhookSecret(process.env.STRIPE_CONNECT_WEBHOOK_SECRET);}catch{secret=null;}
 const length=Number(request.headers.get('content-length')??'0');if(length>262144)return reply(413);
 const raw=await request.text();if(raw.length>262144)return reply(413);
 try{
  return reply(await handleStripeWebhook({raw,signature:request.headers.get('stripe-signature'),source:'connect',secret,expectLive:getPublicEnvironment()==='production',
   handlers:{accountUpdated:(account:unknown)=>markAccountFromStripe(account)}}));
 }catch{return reply(500);}
}
