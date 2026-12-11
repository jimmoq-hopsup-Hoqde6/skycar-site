// Stripe webhook (#54). Marks a Care payment held when its Checkout Session is paid. Stripe signs every
// event with STRIPE_WEBHOOK_SECRET; unsigned, stale or tampered requests are rejected.
import {createSupabaseTrustedServerClient} from '@/server/supabase/server';
import {recordPaidCheckout,recordDashboardRefund} from '@/server/care/journey/payments';
import {markAccountFromStripe} from '@/server/care/payouts';
import {stripeWebhookSecret,verifyStripeEvent,paidCareCheckout,fullyRefundedCharge} from '@/server/payments/stripe-core.mjs';
export const runtime='nodejs';
const HANDLED=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded']);
const reply=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 let secret:string;try{secret=stripeWebhookSecret(process.env.STRIPE_WEBHOOK_SECRET);}catch{return reply(503);}
 const length=Number(request.headers.get('content-length')??'0');if(length>262144)return reply(413);
 const raw=await request.text();if(raw.length>262144)return reply(413);
 // Connected-account events (account.updated) come from a separate Stripe endpoint with its own secret.
 let connectSecret:string|null=null;try{connectSecret=process.env.STRIPE_CONNECT_WEBHOOK_SECRET?stripeWebhookSecret(process.env.STRIPE_CONNECT_WEBHOOK_SECRET):null;}catch{connectSecret=null;}
 const signature=request.headers.get('stripe-signature');
 const event=verifyStripeEvent(raw,signature,secret)??(connectSecret?verifyStripeEvent(raw,signature,connectSecret):null);
 if(!event)return reply(400);
 // D-013: a technician finished or changed Stripe payout setup (Connect webhook endpoint).
 if(event.type==='account.updated'){try{await markAccountFromStripe(event.data.object);}catch{return reply(500);}return reply(200);}
 // D-014: a full refund made directly in the Stripe dashboard.
 if(event.type==='charge.refunded'){const charge=fullyRefundedCharge(event.data.object);if(charge){try{await recordDashboardRefund(createSupabaseTrustedServerClient(),charge);}catch{return reply(500);}}return reply(200);}
 if(!HANDLED.has(event.type))return reply(200);
 const paid=paidCareCheckout(event.data.object);
 if(!paid)return reply(200);
 try{await recordPaidCheckout(createSupabaseTrustedServerClient(),paid);}catch{return reply(500);}
 return reply(200);
}
