import { readSupportContact, telHref } from "@/domain/care/support-contact";
import { GUARANTEE_DAYS, WARRANTY_YEARS, warrantyOffered } from "@/domain/care/aftercare.mjs";
import { readBusiness } from "@/domain/legal/business.mjs";

/** The full wording, shown on /guarantee and with each finished job, as a written warranty must come with the service. */
export function AftercareTerms({ repair = true }: { repair?: boolean }) {
  const business = readBusiness(process.env), contact = readSupportContact(process.env), warranty = repair && warrantyOffered(process.env);
  return <>
    <h2>{GUARANTEE_DAYS}-day satisfaction guarantee</h2>
    <p>This covers every Skycar service. If you’re not happy with the work in your quote, tell us within {GUARANTEE_DAYS} days of the job being finished. Your technician comes back to put it right at no extra cost. After a fix, you have another {GUARANTEE_DAYS} days to check it.</p>
    {warranty && <>
      <h2>{WARRANTY_YEARS}-year workmanship warranty on repairs</h2>
      <p>This covers scratch and dent repairs. If a fault in the repair work shows up within {WARRANTY_YEARS} years of the job being finished, such as paint that peels, bubbles or lifts, we repair it at no cost to you. If your technician is no longer available, we send another one.</p>
    </>}
    <h2>What isn’t part of {warranty ? "these promises" : "this promise"}</h2>
    <p>New damage that happens after the job, such as stone chips, and work that wasn’t in your quote.</p>
    {warranty && <p>The {WARRANTY_YEARS}-year warranty also doesn’t cover rust or a poor repair that was already under the paint, normal wear, or damage from not following the care instructions your technician gave you. Your rights under Australian Consumer Law still apply.</p>}
    <h2>How to claim</h2>
    <p>Open your booking and tell us what isn’t right, or contact us using the details below. Your technician offers a time to come back. If that doesn’t fix it, Skycar support steps in. Claiming is free, and we come to you.</p>
    <h2>Your rights under Australian Consumer Law</h2>
    <p>{warranty ? "These promises are" : "This promise is"} in addition to your other rights under the law. Those rights don’t end when {warranty ? "a promise" : "this promise"} does.</p>
    {/* Required word for word in a warranty on services: Competition and Consumer Regulations 2010, reg 90. Don't edit. */}
    <p>Our services come with guarantees that cannot be excluded under the Australian Consumer Law. For major failures with the service, you are entitled:</p>
    <ul><li>to cancel your service contract with us; and</li><li>to a refund for the unused portion, or to compensation for its reduced value.</li></ul>
    <p>You are also entitled to be compensated for any other reasonably foreseeable loss or damage. If the failure does not amount to a major failure, you are entitled to have problems with the service rectified in a reasonable time and, if this is not done, to cancel your contract and obtain a refund for the unused portion of the contract.</p>
    <h2>Who gives {warranty ? "these promises" : "this promise"}</h2>
    <p>{business.legalName ?? "Skycar"}{business.address && <>, {business.address}</>}{contact.phone && <> · <a href={telHref(contact.phone)}>{contact.phone}</a></>}{contact.email && <> · <a href={`mailto:${contact.email}`}>{contact.email}</a></>}</p>
  </>;
}
