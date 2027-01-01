import {describeTechnicianProfile,type TechnicianProfile} from '@/domain/care/technician-profile.mjs';
import {aboutKm} from '@/domain/technician/travel.mjs';
import './technician-profile.css';

export function TechnicianProfileFacts({profile,km,first}:{profile:TechnicianProfile;km?:number;first?:string}){
 const facts=describeTechnicianProfile(profile,first);
 return <dl className="technician-facts">
  <div><dt>Rating</dt><dd>{facts.rating&&<strong><span aria-hidden="true">★ </span>{facts.rating}<span className="sr-only"> out of 5</span></strong>}<span>{facts.reviews}</span></dd></div>
  <div><dt>Experience</dt><dd><span>{facts.jobs}</span></dd></div>
  <div><dt>Next free day</dt><dd><span>{facts.next}</span></dd></div>
  {km!==undefined&&<div><dt>Distance</dt><dd><span>{aboutKm(km)} away</span></dd></div>}
 </dl>;
}
