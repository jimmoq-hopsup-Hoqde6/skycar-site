// Minimal host for the same quote, appointment and bill modules used in the private demo.
'use strict';
const el = s => document.querySelector(s);
const next = el('#next'), model = 'sedan', fronts = new Map();
const modelNames = {sedan:'Sedan'}, vehicleNames = {sedan:'Subaru'};
const today = Object.fromEntries(new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Adelaide',day:'numeric',month:'numeric',year:'numeric'}).formatToParts(new Date()).map(t=>[t.type,+t.value]));
const days = [new Date(Date.UTC(today.year,today.month-1,today.day+1))];
const fmt = (d,settings) => d.toLocaleDateString('en-AU',{...settings,timeZone:'UTC'});
let timer;
const money = n => 'A$'+n.toLocaleString('en-AU');
function button(label,fn,cls=''){
  const b=document.createElement('button');
  b.textContent=label; b.className=cls; b.onclick=fn;
  return b;
}
function box(cls=''){
  const node=document.createElement('div');
  node.className='box '+cls; next.append(node); return node;
}
function progress(n){
  el('#trail').innerHTML=['Photos','Estimate','Offers','Time','Booking'].map((t,i)=>'<span class="'+(i<=n?'on':'')+'">'+t+'</span>').join('');
}
function start(){
  clearTimeout(timer);
  next.hidden=true; el('#pick').hidden=false; progress(0); window.scrollTo(0,0);
}
function page(n,title,sub,back){
  el('#pick').hidden=true; next.hidden=false; progress(n);
  next.innerHTML='<h1></h1><small></small><p></p>';
  next.querySelector('h1').textContent=title; next.querySelector('p').textContent=sub;
  if(back)next.prepend(button('Back',back,'link'));
  window.scrollTo(0,0);
}
document.addEventListener('error',e=>{if(e.target instanceof HTMLImageElement)e.target.hidden=true},true);
el('#reset').onclick=start;
start();
