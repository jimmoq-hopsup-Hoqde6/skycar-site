// Stripe webhook for Skycar's own account (#54). Marks a Care payment held when its Checkout Session is
// paid, starts a gift voucher that has been paid for, and records refund changes, including refunds made in the Stripe dashboard (D-014). Signed with STRIPE_WEBHOOK_SECRET;
// connected-account events go to /api/v1/stripe/connect-webhook.
import {createSupabaseTrustedServerClient} from '@/server/supabase/server';
import {recordPaidCheckout,recordStripeRefunds} from '@/server/care/journey/payments';
import {recordPaidVoucher,recordVoucherRefunds} from '@/server/vouchers/vouchers';
import {recordPayLater} from '@/server/care/pay-later';
import {stripeWebhookSecret} from '@/server/payments/stripe-core.mjs';
import {handleStripeWebhook} from '@/server/payments/stripe-webhook.mjs';
import {getPublicEnvironment} from '@/server/env';
export const runtime='nodejs';
const reply=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 let secret:string|null;try{secret=stripeWebhookSecret(process.env.STRIPE_WEBHOOK_SECRET);}catch{secret=null;}
 const length=Number(request.headers.get('content-length')??'0');if(length>262144)return reply(413);
 const raw=await request.text();if(raw.length>262144)return reply(413);
 try{
  return reply(await handleStripeWebhook({raw,signature:request.headers.get('stripe-signature'),source:'platform',secret,expectLive:getPublicEnvironment()==='production',
   handlers:{
    checkoutPaid:async(paid:Parameters<typeof recordPaidCheckout>[1])=>{const db=createSupabaseTrustedServerClient();if(await recordPaidCheckout(db,paid)==='held')await recordPayLater(db,paid);},
    voucherPaid:recordPaidVoucher,
    refundActivity:async(paymentIntent:string)=>{if(await recordStripeRefunds(createSupabaseTrustedServerClient(),paymentIntent)==='unknown')await recordVoucherRefunds(paymentIntent);},
   }}));
 }catch{return reply(500);}
}
