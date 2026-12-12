// Care job pricing (D-011). Skycar sells the service, so one GST-inclusive total is shown to the customer.
// The technician quotes their price before GST. Skycar adds a 15% service fee on that price, then GST
// (10%) is charged on the whole supply. All amounts are integer cents; each step rounds half up.
//
// Example: technician $200.00 -> fee $30.00 -> GST $23.00 -> customer total $253.00.

export const SERVICE_FEE_PERCENT=15;
export const GST_PERCENT=10;
// Keeps the customer total within the existing 100,000,000-cent quote limit.
export const MAX_TECHNICIAN_PRICE_CENTS=79000000;

const cents=value=>Number.isSafeInteger(value)&&value>=1&&value<=MAX_TECHNICIAN_PRICE_CENTS;
const percentOf=(amount,percent)=>Math.floor((amount*percent+50)/100);

// The single customer price and its tax-invoice breakdown, from the technician's pre-GST price.
export function careJobPrice(technicianPriceCents){
 if(!cents(technicianPriceCents))throw new Error('Unsupported technician price');
 const serviceFee=percentOf(technicianPriceCents,SERVICE_FEE_PERCENT);
 const subtotal=technicianPriceCents+serviceFee;
 const gst=percentOf(subtotal,GST_PERCENT);
 return {
  currency:'AUD',
  technician_price_cents:technicianPriceCents,
  service_fee_cents:serviceFee,
  subtotal_excluding_gst_cents:subtotal,
  gst_cents:gst,
  total_cents:subtotal+gst,
 };
}

// What Skycar transfers to the technician once both sides confirm the job: their full quoted price,
// plus GST on it when the technician is GST-registered (Skycar can normally claim that GST back).
export function careTechnicianPayout(technicianPriceCents,{gstRegistered}){
 if(!cents(technicianPriceCents)||typeof gstRegistered!=='boolean')throw new Error('Unsupported technician payout');
 const gst=gstRegistered?percentOf(technicianPriceCents,GST_PERCENT):0;
 return {currency:'AUD',technician_price_cents:technicianPriceCents,gst_cents:gst,total_cents:technicianPriceCents+gst};
}
