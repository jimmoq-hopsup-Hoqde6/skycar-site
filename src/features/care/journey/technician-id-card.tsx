"use client";
/* eslint-disable @next/next/no-img-element -- A private photo is never sent to the image optimizer. */
import { useState } from 'react';
import { SkycarLogo } from '@/components/skycar-logo';
import { cardDay, formatAbn, registrationNumber, type TechnicianCard } from '@/domain/care/technician-card.mjs';
import { describeTechnicianProfile } from '@/domain/care/technician-profile.mjs';
import './technician-id-card.css';

function Photo({ journey, card, className }: { journey: string; card: TechnicianCard; className: string }) {
  const [failed, setFailed] = useState(false);
  return card.photo && !failed
    ? <img className={className} src={`/api/v1/care/journey/${journey}/technician-photo?v=${card.photo}`} alt={`Photo of ${card.name ?? card.business_name}`} onError={() => setFailed(true)}/>
    : <span className={className} role="img" aria-label="No photo available"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="12" cy="9" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/></svg></span>;
}

/** Shows the customer who is coming, once their booking is confirmed and paid. It opens like a licence. */
export function TechnicianIdCard({ journey, card }: { journey: string; card: TechnicianCard }) {
  const name = card.name ?? card.business_name;
  const facts = card.profile && describeTechnicianProfile(card.profile);
  const title = card.verified ? 'Verified Skycar ID card' : 'Skycar ID card';
  return <section className="journey-panel id-card-panel" aria-label="Your technician">
    <details><summary>
      <Photo journey={journey} card={card} className="id-card-face"/>
      <span><span className="eyebrow">YOUR TECHNICIAN</span><strong>{name}</strong>
        {facts && <span className="id-card-facts">{facts.rating && <>★ {facts.rating} · </>}{facts.reviews} · {facts.jobs}</span>}
        <span className="id-card-open">{title}</span></span>
    </summary>
    <article className="id-card" aria-label={title}>
      <header><SkycarLogo/><span>ID CARD</span></header>
      <div className="id-card-body">
        <Photo journey={journey} card={card} className="id-card-photo"/>
        <div><h3>{name}</h3>{card.name && !card.contractor && <p>{card.business_name}</p>}
        </div>
      </div>
      {card.verified && <p className="id-card-verified"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.6 2 3.2-.2 1 3.1 2.7 1.8-1.1 3 1.1 3.1-2.7 1.8-1 3.1-3.2-.2L12 22l-2.6-2.5-3.2.2-1-3.1-2.7-1.8 1.1-3.1-1.1-3 2.7-1.8 1-3.1 3.2.2z"/><path d="M8 12l3 3 5-6" fill="none" stroke="#0b0d0f" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>Verified technician</p>}
      <dl>
        <div><dt>Skycar registration</dt><dd>{registrationNumber(card.id)}</dd></div>
        {card.abn && <div><dt>ABN</dt><dd>{formatAbn(card.abn)}</dd></div>}
        <div><dt>Public liability insurance</dt><dd>{card.insured ? <>{card.insurer && <>{card.insurer}<br/></>}Current until {cardDay(card.insured_until)}</> : 'Not current'}</dd></div>
        {facts && <div><dt>On Skycar</dt><dd>{facts.rating && <>★ {facts.rating}, </>}{facts.reviews}<br/>{facts.jobs}</dd></div>}
      </dl>
    </article>
    {card.verified && <p className="care-help">Skycar staff checked this technician’s photo, ABN and insurance.</p>}
    <p className="care-help">If someone else arrives, don’t hand over your keys. Contact Skycar first.</p>
    </details>
  </section>;
}
