'use strict';
const crew=[
 {name:'Alex Morgan',level:'Qualified technician',rating:'4.8',reviews:97,count:186,inc:0},
 {name:'Jamie Chen',level:'Senior technician',rating:'4.9',reviews:246,count:514,inc:40},
 {name:'Taylor Reed',level:'Master technician',rating:'5.0',reviews:388,count:936,inc:80}
];
let signedIn=false,ticket=null,guest=[],historyList=[],persistent=true,expiryTimer;
const ttl=7*24*3600*1000,storageKey='skycar.guard-reference.v1';
const dialog=document.createElement('dialog');
dialog.setAttribute('aria-label','My Garage');
document.body.append(dialog);
function showPanel(title,text){
 dialog.replaceChildren();dialog.innerHTML='<h2></h2><p></p>';
 dialog.firstChild.textContent=title;dialog.querySelector('p').textContent=text;
 if(!dialog.open)dialog.showModal();
 dialog.scrollTop=0
}
const expired=(j,now)=>!!j.completed&&now>=j.completed+ttl;
function storeGarage(){
 try{localStorage.setItem(storageKey,JSON.stringify({guest,historyList}))}catch{persistent=false}
 clearTimeout(expiryTimer);
 const intervals=guest.filter(j=>j.completed).map(j=>j.completed+ttl-Date.now());
 if(intervals.length)expiryTimer=setTimeout(expire,Math.max(1,Math.min(...intervals)+20))
}
function expire(){
 const old=guest.length,now=Date.now();
 guest=guest.filter(j=>!expired(j,now));
 if(old!==guest.length){
  if(ticket&&expired(ticket,now)&&!historyList.some(j=>j.id===ticket.id)){el('#reset').click()}
  if(dialog.open)dialog.close();
 }
 storeGarage()
}
function restore(){
 try{const data=JSON.parse(localStorage.getItem(storageKey)||'{}');guest=data.guest||[];historyList=data.historyList||[]}catch{persistent=false}
 expire()
}
restore();window.addEventListener('pageshow',restore);
window.addEventListener('storage',e=>{if(e.key===storageKey)restore()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)expire()});
const dateLabel=timestamp=>new Date(timestamp).toLocaleString('en-AU',{timeZone:'Australia/Adelaide',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});
const profile=()=>({model,vehicle:fronts.get(model)?.sample?vehicleNames[model]:modelNames[model],registration:fronts.get(model)?.sample?'Sample registration expiry · 18 Sep 2027':''});
const message=j=>!persistent?'Storage unavailable. Demo details last only while this page is open.':historyList.some(a=>a.id===j.id)?'Saved to your demo profile on this browser.':j.completed?'Guest history expires '+dateLabel(j.completed+ttl)+' Adelaide time, seven days after completion.':'Your guest record stays here until seven days after the repair is completed.';
function keep(j){
 const saved=signedIn||historyList.some(a=>a.id===j.id);
 guest=guest.filter(a=>a.id!==j.id);historyList=historyList.filter(a=>a.id!==j.id);
 (saved?historyList:guest).unshift(j);storeGarage()
}
function access(){
 showPanel('Keep my repair history','Create a demo profile to keep your vehicles, repairs and bills on this browser. No real login details are collected.');
 const enter=()=>{signedIn=true;historyList=[...guest,...historyList];guest=[];storeGarage();if(el('#retention')&&ticket)el('#retention').textContent=message(ticket);previewGarage()};
 dialog.append(button('Create demo profile',enter,'cta'),button('Sign in to demo profile',enter,'add'),button('Continue as guest',()=>dialog.close(),'link'))
}
function vehicleCard(j){
 const card=document.createElement('div');card.className='previewCar';
 card.innerHTML='<div class="garagePic"><img alt=""><span></span></div><div class="garageText"><h2></h2><small></small></div>';
 const own=fronts.get(j.model);
 card.querySelector('img').src=j.repairCase?'repair-damage.webp':own&&!own.sample&&(!j.id||j.id===ticket?.id)?own.url:(j.model==='suv'?'':j.model+'-')+'side.webp';
 card.querySelector('span').textContent=signedIn?'Demo profile':'Guest preview';
 card.querySelector('h2').textContent=j.vehicle;card.querySelector('small').textContent=j.registration||'Vehicle details · Demo';
 if(j.repairCase)card.querySelector('img').alt='Front right bumper damage before repair';
 dialog.append(card)
}
function previewGarage(){
 expire();
 const jobs=signedIn?historyList:guest;
 showPanel('My Garage',signedIn?'Your demo profile · Saved on this browser':'Your vehicle and repairs in one place. You can book as a guest.');
 vehicleCard(jobs[0]||(!fronts.has(model)?{model,vehicle:vehicleNames[model],registration:'Sample registration expiry · 18 Sep 2027'}:profile()));
 if(!jobs.length){
 const agenda=document.createElement('div');agenda.className='agenda';
 agenda.innerHTML='<section><b>Upcoming repair</b><small>Example · Bumper corner</small></section><section><b>'+fmt(days[0],{weekday:'short',day:'numeric',month:'short'})+'</b><small>10:30 am</small></section>';dialog.append(agenda);
 }else for(const job of jobs){
  const b=document.createElement('div');b.className='history';
  const title=document.createElement('b');title.textContent=job.completed?'Repair completed':job.awaiting?'Waiting for time confirmation':job.tech?'Booking confirmed':'Request pending';b.append(title);
  for(const text of [job.vehicle,job.when,job.tech?job.tech+' · '+job.final+(job.completed?' paid':' held'):'Waiting for a technician',...job.rows.map(r=>r[0]+' · '+r[1]+' · '+r[2]),message(job)]){
   const p=document.createElement('small');p.textContent=text;b.append(p)
  }
  if(job.completed)b.append(button('Download PDF',()=>downloadBill(job),'link'));
  else if(job.awaiting)b.append(button('Check technician reply',()=>{dialog.close();awaitTime(job)},'link'));
  else if(job.tech)b.append(button('Preview job completion',()=>{dialog.close();complete(job)},'link'));
  else b.append(button('Compare offers',()=>{dialog.close();ticket=job;offers()},'link'));
  dialog.append(b)
 }
 if(!signedIn)dialog.append(button(jobs.length?'Keep my repair history':'Preview profile sign-in',access,'add'));
 dialog.append(button('Back to booking',()=>dialog.close(),'cta'));
 if(signedIn)dialog.append(button('Sign out',()=>{signedIn=false;dialog.close();el('#reset').click()},'link'))
}
el('#mygarage').onclick=previewGarage;
dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
el('#reset').addEventListener('click',()=>{ticket=null});
function requestOffers(){
 const list=lines();
 ticket={...profile(),id:Date.now(),when:'Timing to be selected',estimate:total(),prices:list,rows:selectedRecords().map((r,i)=>[nameOf(r),list[i][0],priceOf(list[i])])};
 keep(ticket);pending()
}
function ticketPage(n,title,sub){
 page(n,title,sub);next.querySelector('small').textContent=ticket.vehicle+' · Request SC-'+String(ticket.id).slice(-5);
}
function pending(){
 ticketPage(2,'Request received','Skycar is connecting you with local technicians. They’ll review your photos and send individual offers.');
 const b=box();b.innerHTML='<div class="pulse"></div><h2>Pending technician offers</h2><p>Nothing is booked or charged yet. You choose who does the work and confirm their price.</p><small>Simulated request · No technicians contacted</small>';
 const c=button('Show sample offers',offers,'cta');b.append(c);
 timer=setTimeout(()=>{b.querySelector('h2').textContent='3 offers received';b.querySelector('.pulse').classList.add('done');c.textContent='Compare 3 offers';if(!dialog.open)offers()},2100)
}
function offerAmount(person){
 const [lo,hi]=band(ticket.prices);
 return lo+(lo===hi?0:person.inc)
}
function offers(){
 clearTimeout(timer);ticketPage(2,'Choose your technician','Three demo offers for the same repairs. Your estimate was '+ticket.estimate+'.');
 if(ticket.repairCase)next.append(button('Change repair option',()=>showRepair(ticket.repairChoice),'link'));
 const h=box('request');h.textContent='Glenelg, SA · Choose a time after selecting a technician.';
 for(const p of crew){
 const b=box('person');
 b.innerHTML='<div class="row"><span class="avatar">'+p.name.split(' ').map(v=>v[0]).join('')+'</span><div><h2>'+p.name+'</h2><small>'+p.level+'</small></div><strong>'+money(offerAmount(p))+'</strong></div><div class="stats"><b>★ '+p.rating+'</b> · '+p.reviews+' reviews · '+p.count+' jobs completed</div>';
 b.append(button('Choose '+p.name.split(' ')[0],()=>times(p),'add'))
 }
}
function allocation(person){
 if(ticket.repairCase)return ticket.rows.map(row=>row.slice());
 const list=ticket.prices;let remaining=offerAmount(person)-band(list)[0],left=list.filter(l=>l[2]).length;
 return ticket.rows.map(([k,method],i)=>{const inc=list[i][2]?Math.floor(remaining/left--):0;remaining-=inc;return [k,method,money(list[i][1]+inc)]})
}
function details(job,rows,tech,price,label){
 const b=box();const title=document.createElement('h2');title.textContent=tech;b.append(title);
 const when=document.createElement('small');when.textContent=job.when+' · Glenelg, SA';b.append(when);
 for(const [name,method,cost] of rows){
  if(job.repairCase&&cost.startsWith('-')) {
    const sub=document.createElement('div');sub.className='row divider';
    sub.textContent='Booked separately';
    const value=document.createElement('b');value.textContent=aud(repairQuote(job.repairChoice).subtotal);sub.append(value);b.append(sub)
  }
  const line=document.createElement('div');line.className='row divider';line.innerHTML='<div><b></b><small></small></div><b></b>';
  line.querySelector('b').textContent=name;line.querySelector('small').textContent=method;line.lastChild.textContent=cost;b.append(line)
 }
 const sum=document.createElement('div');sum.className='row divider';sum.innerHTML='<b></b><strong class="amount"></strong>';sum.firstChild.textContent=label;sum.lastChild.textContent=price;b.append(sum);
 if(job.repairCase) {
  const q=repairQuote(job.repairChoice);
  const note=document.createElement('small');
  note.textContent=q.choice==='brush'?'You save '+aud(q.savingVsRepaint)+' vs the combined repaint. The guard mark may still show up close.':q.choice==='paint'?'You save '+aud(q.subtotal-q.total)+' by booking both panels together.':'The guard is excluded.';
  b.append(note)
 }
 return b
}
function times(person){
 ticketPage(3,'When suits you?',person.name+' will confirm the date and time. All times are local to Adelaide.');
 const card=box('schedule');
 const price=document.createElement('div');price.className='row techPrice';
 price.innerHTML='<b>'+person.name+'</b><strong>'+money(offerAmount(person))+'</strong>';card.append(price);
 const choices=[
 ['Within 24 hours','Request a quick turnaround, subject to availability.'],
 ['I’m flexible','Let the technician suggest their next available time.'],
 ['Choose a date and time','Pick your preferred appointment.']
 ];
 let mode=ticket.preference??-1;
 const grid=document.createElement('div');grid.className='scheduleModes';
 const calendar=document.createElement('div');calendar.className='calendar';
 calendar.innerHTML='<label for="serviceDate">Preferred date</label><input type="date" id="serviceDate"><b>Preferred time</b><div class="times"></div>';
 const date=calendar.querySelector('input');
 const tomorrow=new Date(Date.UTC(today.year,today.month-1,today.day+1));
 date.min=tomorrow.toISOString().slice(0,10);date.value=ticket.date||date.min;
 let slot=ticket.slot||'';
 const proceed=button('Review booking',()=>{
   if(mode<0||mode===2&&(!date.value||!date.validity.valid||!slot))return;
   ticket.preference=mode;ticket.date=date.value;ticket.slot=slot;
   ticket.when=mode===2?fmt(new Date(date.value+'T00:00:00Z'),{weekday:'long',day:'numeric',month:'long',year:'numeric'})+' · '+slot:choices[mode][0];
   review(person)
 },'cta');
 function refresh(){
   [...grid.children].forEach((b,i)=>b.setAttribute('aria-pressed',i===mode));
   calendar.hidden=mode!==2;
   calendar.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.textContent===slot));
   proceed.disabled=mode<0||mode===2&&(!date.value||!date.validity.valid||!slot)
 }
 choices.forEach(([label,sub],i)=>{
   const b=button('',()=>{mode=i;refresh()});b.setAttribute('aria-label',label);
   b.innerHTML='<b>'+label+'</b><small>'+sub+'</small>';grid.append(b)
 });
 date.oninput=date.onchange=()=>{slot='';refresh()};
 for(const value of ['8:30 am','10:30 am','1:00 pm','3:00 pm'])calendar.querySelector('.times').append(button(value,()=>{slot=value;refresh()}));
 card.append(grid,calendar,proceed);next.append(button('Back to offers',offers,'link'));refresh()
}
function awaitTime(job){
 clearTimeout(timer);ticket=job;
 ticketPage(4,'Waiting for confirmation',job.tech+' will confirm the appointment. Your request is in My Garage.');
 const b=details(job,job.rows,job.tech,job.final,'Payment held · Demo');
 const note=document.createElement('small');note.textContent='Requested timing only. Your appointment is still pending.';b.append(note);
 const done=()=>{
  clearTimeout(timer);
  if(ticket!==job||!job.awaiting)return;
  job.awaiting=false;
  if(job.preference!==2){
    const proposed=job.preference===0?Date.now()+4*3600000:Date.now()+48*3600000;
    const hr=Number(new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Adelaide',hour:'numeric',hourCycle:'h23'}).format(proposed));
    const adjust=hr<8?9-hr:hr>=17?33-hr:0;
    const selected=proposed+adjust*3600000;
    job.when=dateLabel(selected-selected%1800000);
  }
  keep(job);booked();if(dialog.open)previewGarage()
 };
 b.append(button('View in My Garage',previewGarage,'add'),button('Show technician reply',done,'cta'));
 timer=setTimeout(done,3400);
}

function review(p){
 ticketPage(4,'Review booking','Your technician will confirm the time. Accepting this offer places a demo payment hold. No money will move.');
 const rows=allocation(p),final=money(offerAmount(p));
 const b=details(ticket,rows,p.name,final,'Agreed total');
 b.append(button('Confirm demo booking',()=>{
  Object.assign(ticket,{rows,tech:p.name,final,awaiting:true});keep(ticket);awaitTime(ticket)
 },'cta'));next.append(button('Change timing',()=>times(p),'link'))
}
function booked(){
 ticketPage(4,'Booking confirmed','Your technician confirmed the appointment. It’s in My Garage. The demo payment is held until both sides confirm completion and no issue is open.');
 next.insertAdjacentHTML('afterbegin','<div class="success">✓</div>');
 const b=details(ticket,ticket.rows,ticket.tech,ticket.final,'Payment held · Demo');
 b.append(button('View in My Garage',previewGarage,'cta'),button('Preview job completion',()=>complete(ticket),'add'));
}
function complete(job){
 clearTimeout(timer);ticket=job;
 ticketPage(4,'Check the repair','In this example, the technician has marked the job complete. Confirm you’re happy with the repair to release the demo payment.');
 const b=details(job,job.rows,job.tech,job.final,'Payment held · Demo');
 b.append(button('Confirm work complete',()=>{if(!job.completed)job.completed=Date.now();keep(job);bill(job)},'cta'),button('Report an issue',()=>{showPanel('Payment stays on hold','This preview pauses the handover. No report is sent. Close to go back to the repair check.');dialog.append(button('Close',()=>dialog.close(),'cta'))},'link'))
}
function bill(job){
 ticketPage(4,'Repair complete','Demo payment released. Your bill is available in My Garage. No real payment was taken.');
 const b=details(job,job.rows,job.tech,job.final,'Demo paid total');
 const note=document.createElement('small');note.id='retention';note.textContent=message(job);b.append(note);
 b.append(button('Save to My Garage',()=>signedIn?previewGarage():access(),'cta'),button('Download PDF',()=>downloadBill(job),'add'));
 next.append(button('Start another repair',()=>el('#reset').click(),'link'))
}
