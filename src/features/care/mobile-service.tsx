// "We come to you" and what the technician needs there. `brief` is for the booking step, where the customer already knows we come. Without a service it lists the needs of every service.
import { AppIcon } from '@/components/app-icon';
import { ALL_SITE_NEEDS, siteNeeds } from '@/domain/care/site-needs.mjs';
import './mobile-service.css';

export function MobileService({ service, booked = false, brief = false }: { service?: string; booked?: boolean; brief?: boolean }) {
  return <section className="mobile-service" aria-label="Where we work">
    {brief ? <p>Please make sure there is:</p> : <><h2>{booked ? 'Before your technician arrives' : 'We come to you'}</h2>
    <p>{booked ? 'Please have these ready where the work will be done:' : 'At home, at work or somewhere else that suits you. All we need there is:'}</p></>}
    <ul>{(service ? siteNeeds(service) : ALL_SITE_NEEDS).map(need => <li key={need}><AppIcon name="check"/>{need}</li>)}</ul>
  </section>;
}
