// AUD demo rules. Owner ranges take precedence over historical scope examples.
// No customer data or photo-based severity assumptions are used.
const uplift={hatch:0,sedan:25,suv:50,ute:50};
function repairOptions(r,vehicle){
 const delta=uplift[vehicle];
 const k=r.key,parts=[...r.parts],scratch=r.type==='Scratch';
 if(r.type==='Not sure'||r.type==='Crack or split')return [];
 if(r.type==='Dent'){
   if(parts.length!==1||/bumper|whole|rim|handle|mirror|flare/.test(parts[0]))return [];
   return [['Paintless dent repair',220+delta,true]]
 }
 if(k==='roof'||k==='bonnet')return [];
 const prices=parts.map(p=>{
   if(p.endsWith('-whole'))return 650+delta;
   if(p.endsWith('-bumper'))return 420+delta;
   if(p.endsWith('-door'))return 550+delta;
   if(p.endsWith('-quarter'))return vehicle==='ute'?710:650+delta;
   if(p.endsWith('-guard'))return 450+delta;
   if(p==='boot')return 650+delta;
   if(p.endsWith('-pillar'))return 550+delta;
   if(p.endsWith('-mirror'))return 120;
   if(p.endsWith('-handle'))return 80;
   if(p.endsWith('-flare'))return 150;
   if(p.endsWith('-arch'))return 350+delta;
   if(p.endsWith('-rim'))return 180;
   return 420+delta;
 });
 let base=Math.max(...prices)+(parts.length-1)*55;
 if(!scratch){
  if(/bumper|whole|rim/.test(k))return [];
  base+=100;
 }
 let opts=[['Repair & paint',base,true]];
 if(scratch&&parts.length===1&&!/rim|whole|handle/.test(parts[0]))opts.push(['Brush touch',80,false]);
 return opts;
}
function band(lines){
 const low=lines.reduce((n,l)=>n+l[1],0);
 return [low,low+(lines.some(l=>l[2])?80:0)]
}
