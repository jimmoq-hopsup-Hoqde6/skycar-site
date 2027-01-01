/** @typedef {{rating_average:number|null,rating_count:number,jobs_completed:number,next_available:string|null}} TechnicianProfile */
const count=value=>Number.isInteger(value)&&value>=0;
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value));

/** Profile details are optional. Anything unverifiable is left out, never shown as zero reviews or jobs.
 * @param {unknown} value @returns {TechnicianProfile|undefined} */
export function readTechnicianProfile(value){
 const p=/** @type {any} */(value);
 if(!p||typeof p!=='object'||!count(p.rating_count)||!count(p.jobs_completed)||
  !(p.next_available===null||day(p.next_available))||
  !(p.rating_count===0?p.rating_average===null:typeof p.rating_average==='number'&&p.rating_average>=1&&p.rating_average<=5))return undefined;
 return {rating_average:p.rating_average,rating_count:p.rating_count,jobs_completed:p.jobs_completed,next_available:p.next_available};
}

const dayFormat=new Intl.DateTimeFormat('en-AU',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
const adelaideDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Adelaide',year:'numeric',month:'2-digit',day:'2-digit'});
/** The wording shared by quote cards and the profile page. `first` is the first time offered with a price: the free day then matches it.
 * @param {TechnicianProfile} p @param {string} [first] */
export function describeTechnicianProfile(p,first){
 const next=first?adelaideDay.format(new Date(first)):p.next_available;
 return {
  rating:p.rating_average===null?null:p.rating_average.toFixed(1),
  reviews:p.rating_count===0?'No reviews yet':`${p.rating_count} verified ${p.rating_count===1?'review':'reviews'}`,
  jobs:p.jobs_completed===0?'New to Skycar':`${p.jobs_completed} ${p.jobs_completed===1?'job':'jobs'} completed`,
  next:next===null?'Ask Skycar':dayFormat.format(new Date(next)).replace(',',''),
 };
}
