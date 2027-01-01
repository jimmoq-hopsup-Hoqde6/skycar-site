// Two isolated sessions with mocked transport; actual permission/state tests are SQL.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='http://127.0.0.1:3201',id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',accountA='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',accountB='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','-p','3201'],{stdio:'ignore'});let browser;
try{
 let ready=false;for(let i=0;i<150;i++){try{if((await fetch(origin)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(ready);
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const tech=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Australia/Adelaide'}),customer=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Australia/Brisbane'});
 const errors=[];for(const page of [tech,customer]){page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));}
 let account=accountA,state='review',invited=true,quotes=[],failAfterSave=false,denial=0,changedWrite=false,sequence=0,arrival=null;const commands=[],arrivalUploads=[],stored=new Map();
 const profile=()=>({expert_id:account,business_name:account===accountA?'Synthetic Quote Expert':'Other Scoped Expert',description:'Synthetic mobile repair specialist.',services:['repair'],postcodes:['5000'],insurance_valid_until:'2030-12-31'});
 const now=new Date().toISOString(),start=new Date(Date.now()+86400000).toISOString(),end=new Date(Date.now()+90000000).toISOString(),expiry=new Date(Date.now()+3600000).toISOString();
 let appointmentStart=start,trip=null;
 const job=()=>({id,kind:'guest',vehicle:'Toyota Corolla 2020',service:'repair',description:'Private bumper scratch',postcode:'5000',state,access:['review','quotes_ready'].includes(state)?'invited':'selected',created_at:now,appointment:['review','quotes_ready','booking_requested'].includes(state)?null:{starts_at:appointmentStart,ends_at:end},contact:state==='scheduled'?{name:'Private Owner',phone:'0400000000',address:'1 Test Street'}:null,photos:[]});
 await tech.route(/\/api\/v1\/technician\/jobs(?:\/.*)?$/,async route=>{
  const req=route.request();
  if(/\/trip$/.test(req.url())){
   if(req.method()==='POST'){assert.deepEqual(req.postDataJSON(),{action:'arrive',payload:{}});const at=new Date().toISOString();trip={status:'arrived',set_off_at:at,expected_at:null,arrived_at:at};}
   return route.fulfill({json:{data:req.method()==='POST'?{status:'arrived'}:{state,trip,paid:true,other:null}},headers:{'X-Skycar-Account':account}});
  }
  if(req.method()==='GET'){
   if(!invited)return route.fulfill({status:404,json:{error:{message:'Job unavailable',retryable:false}}});
   if(/arrival-photos\/1$/.test(req.url()))return route.fulfill({body:arrival,contentType:'image/jpeg',headers:{'X-Skycar-Account':account}});
   return route.fulfill({json:{data:{profile:profile(),job:job(),arrival_photos:account===accountA&&arrival&&['scheduled','in_progress'].includes(state)?[1]:[],own_quotes:account===accountA?quotes.map(({expert_name,expert_description,...q})=>{void expert_name;void expert_description;return {...q,technician_price_cents:q.total_price_cents,total_price_cents:62618};}):[]}},headers:{'X-Skycar-Account':account}});
  }
  if(/arrival-photos$/.test(req.url())){
   const form=await new Response(req.postDataBuffer(),{headers:{'Content-Type':req.headers()['content-type']}}).formData();assert.deepEqual([...form.keys()],['photos']);assert.equal(req.headers()['x-skycar-account'],accountA);assert.equal(state,'scheduled');
   arrivalUploads.push(Buffer.from(await form.get('photos').arrayBuffer()).toString('base64'));if(arrivalUploads.length===1)return route.abort('failed');
   arrival=Buffer.from(arrivalUploads[1],'base64');return route.fulfill({status:201,json:{data:{stored:1}},headers:{'X-Skycar-Account':account}});
  }
  const body=req.postDataJSON(),key=req.headers()['idempotency-key'];assert.equal(req.headers()['x-skycar-account'],accountA);commands.push({key,body});assert.ok(key);
  if(denial)return route.fulfill({status:denial,json:{error:{message:'Technician access denied',retryable:false}}});
  if(changedWrite)return route.fulfill({json:{data:{id,action:body.action,state:'quotes_ready',quote_id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',replayed:false}},headers:{'X-Skycar-Account':accountB}});
  let result=stored.get(key);
  if(result){assert.deepEqual(result.body,body);return route.fulfill({json:{data:{...result.data,replayed:true}},headers:{'X-Skycar-Account':account}});}
  if(body.action==='quote'){
   assert.deepEqual(Object.keys(body).sort(),['action','payload']);assert.equal(body.payload.total_price_cents,49500);assert.equal(body.payload.expert_id,undefined);
   quotes=quotes.map(q=>q.status==='issued'?{...q,status:'superseded'}:q);const quoteId=`dddddddd-dddd-4ddd-8ddd-${String(++sequence).padStart(12,'0')}`;
   quotes.unshift({id:quoteId,...body.payload,expires_at:expiry,starts_at:null,ends_at:null,currency:'AUD',status:'issued',expert_name:'Synthetic Quote Expert',expert_description:'Synthetic mobile repair specialist.'});state='quotes_ready';result={body,data:{id,action:'quote',state,quote_id:quoteId,replayed:false}};
  }else if(body.action==='start'){assert.ok(arrival,'before photos come first');assert.deepEqual(body.payload,{});state='in_progress';result={body,data:{id,action:'start',state,quote_id:null,replayed:false}};}else{assert.equal(body.action,'decline');assert.deepEqual(body.payload,{});quotes=quotes.map(q=>q.status==='issued'?{...q,status:'withdrawn'}:q);state='review';invited=false;result={body,data:{id,action:'decline',state,quote_id:null,replayed:false}};}
  stored.set(key,result);if(failAfterSave){failAfterSave=false;return route.abort('failed');}
  return route.fulfill({json:{data:result.data},headers:{'X-Skycar-Account':account}});
 });
 await customer.route(/\/photos\/1\?kind=arrival$/,route=>route.fulfill({body:arrival,contentType:'image/jpeg',headers:{'X-Skycar-Account':'guest:'+id}}));
 await customer.route(/\/api\/v1\/care\/journey\/[^/]+$/,async route=>{
  if(route.request().method()==='POST'){const body=route.request().postDataJSON();assert.equal(body.action,'select_quote');assert.equal(body.payload.quote_id,quotes.find(q=>q.status==='issued').id);state='booking_requested';quotes=quotes.map(q=>({...q,status:q.id===body.payload.quote_id?'selected':q.status==='issued'?'withdrawn':q.status}));return route.fulfill({json:{data:{id,state,replayed:false}},headers:{'X-Skycar-Account':'guest:'+id}});}
  return route.fulfill({json:{data:{id,kind:'guest',state,revision:1,request:{vehicle:'Toyota Corolla 2020',service:'repair',description:'Private bumper scratch',created_at:now},details:{name:'Private Owner',phone:'0400000000',suburb:'Adelaide',postcode:'5000',...(!['review','quotes_ready'].includes(state)?{address:'1 Test Street'}:{})},quotes,selected_quote_id:quotes.find(q=>q.status==='selected')?.id||null,appointment:['review','quotes_ready','booking_requested'].includes(state)?null:{starts_at:appointmentStart,ends_at:end},events:!invited?[{id:1,type:'quote_withdrawn',occurred_at:now}]:[],photos:[],arrival_photos:state==='in_progress'&&arrival?[1]:[],completion_photos:[],completion_review:{state:state==='completed'?'awaiting_review':null}}},headers:{'X-Skycar-Account':'guest:'+id}});
 });
 async function price(){await tech.getByRole('button',{name:'Set your price'}).click();await tech.getByLabel('Your price before GST, in dollars').fill('495');}
 async function lost(button,again){failAfterSave=true;await button.click();await again.waitFor();}
 await tech.goto(`${origin}/technician/jobs/${id}`);await tech.getByRole('heading',{name:'Send your price'}).waitFor();await price();await lost(tech.getByRole('button',{name:'Send $495'}),tech.getByRole('button',{name:'Try now'}));
 assert.equal(await tech.getByRole('button',{name:'Send $495'}).count(),0);await tech.getByRole('button',{name:'Try now'}).click();await tech.getByRole('heading',{name:'Your price',exact:true}).waitFor();assert.equal(commands.length,2);assert.deepEqual(commands[0],commands[1]);assert.equal(quotes.length,1);
 assert.deepEqual(commands[0].body.payload,{scope_summary:'Work as requested: Private bumper scratch',total_price_cents:49500},'a price needs no day or time');
 await customer.goto(`${origin}/care/journey/${id}`);await customer.getByRole('heading',{name: /^(Book|Choose) your technician$/}).waitFor();assert.equal(await customer.getByText('$495.00 total',{exact:true}).count(),1);await customer.getByRole('button',{name: /^Book /}).click();await customer.getByLabel('Service street address').fill('1 Test Street');await customer.getByRole('button',{name:'Continue to day and time'}).click();await customer.getByRole('heading',{name:/^(Agree on|Pick) a day and time$/}).first().waitFor();
 await tech.getByRole('button',{name:'Refresh jobs'}).click();await tech.getByRole('heading',{name:'The customer picked you'}).waitFor();assert.equal(await tech.getByRole('button',{name:'Set your price'}).count(),0);assert.equal(await tech.locator('address').count(),0);
 state='scheduled';await tech.getByRole('button',{name:'Refresh jobs'}).click();await tech.getByText('1 Test Street',{exact:false}).waitFor();
 assert.equal(await tech.getByRole('button',{name:'Start work',exact:true}).count(),0,'future appointment cannot be started');
 appointmentStart=new Date(Date.now()-60000).toISOString();await tech.getByRole('button',{name:'Refresh jobs'}).click();await tech.getByRole('button',{name:'I’m already here'}).waitFor();
 assert.equal(await tech.getByRole('button',{name:'Start work',exact:true}).count()+await tech.getByLabel('Add before photos').count(),0,'the tap opens photos and start');
 await tech.getByRole('button',{name:'I’m already here'}).click();await tech.getByText('Save your before photos first.').waitFor();
 assert.equal(await tech.getByRole('button',{name:'Start work',exact:true}).isDisabled(),true,'work cannot start without before photos');assert.equal(await tech.getByRole('button',{name:'Save before photos'}).isDisabled(),true);
 const photo=Buffer.from(await tech.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=64;c.getContext('2d').fillRect(0,0,64,64);return c.toDataURL('image/png').split(',')[1];}),'base64');
 await tech.getByLabel('Add before photos').setInputFiles({name:'arrival.png',mimeType:'image/png',buffer:photo});await tech.getByRole('button',{name:'Remove photo 1'}).waitFor();
 for(const width of [320,390,1440]){await tech.setViewportSize({width,height:900});assert.equal(await tech.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}await tech.setViewportSize({width:390,height:844});
 // A lost reply keeps the same photos for the retry, and a refresh in between doesn't lose them.
 await tech.getByRole('button',{name:'Save before photos'}).click();await tech.getByRole('button',{name:'Try again'}).waitFor();await tech.evaluate(()=>window.dispatchEvent(new Event('focus')));await tech.getByRole('button',{name:'Try again'}).waitFor();await tech.getByRole('button',{name:'Try again'}).click();
 await tech.getByText('Before photos are saved. The customer sees them once work starts.').waitFor();assert.equal(arrivalUploads.length,2);assert.equal(arrivalUploads[0],arrivalUploads[1]);await tech.waitForFunction(()=>document.querySelector('img[alt="Before photo 1"]')?.naturalWidth>0);assert.equal(await tech.getByLabel('Add before photos').count(),0,'saved photos cannot be replaced');
 await tech.getByLabel('I’m here and ready to start.').check();
 const beforeStart=commands.length;failAfterSave=true;await tech.getByRole('button',{name:'Start work',exact:true}).click();await tech.getByRole('button',{name:'Try again'}).waitFor();
 await tech.evaluate(()=>window.dispatchEvent(new Event('focus')));await tech.getByRole('button',{name:'Try again'}).waitFor();await tech.getByRole('button',{name:'Try again'}).click();await tech.getByText('Work has started. The customer can see this saved progress.').waitFor();
 assert.equal(commands.length,beforeStart+2);assert.deepEqual(commands[beforeStart],commands[beforeStart+1]);assert.equal(await tech.getByRole('button',{name:'Start work',exact:true}).count(),0);
 await customer.getByRole('button',{name:'Refresh',exact:true}).click();await customer.getByRole('heading',{name:'Your technician is at work'}).waitFor();await customer.getByRole('heading',{name:'Before photos',exact:true}).waitFor();await customer.getByAltText('Before photo 1').waitFor();
 state='quotes_ready';quotes=quotes.map(q=>({...q,status:'issued'}));await tech.getByRole('button',{name:'Refresh jobs'}).click();await tech.getByRole('button',{name:'Withdraw'}).click();await tech.getByRole('button',{name:'Yes, decline'}).click();await tech.getByText('You declined the Toyota Corolla 2020.').waitFor();assert.equal(await tech.getByRole('button',{name:'Change price'}).count(),0);
 await customer.getByRole('button',{name:'Refresh',exact:true}).click();await customer.getByRole('region',{name:'Quote status'}).waitFor();await customer.getByText('Quote withdrawn',{exact:true}).waitFor();assert.equal(await customer.getByRole('button',{name: /^Book /}).count(),0);
 for(const width of [320,390,1440]){await customer.setViewportSize({width,height:900});assert.equal(await customer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
 // Denied or changed-account POST clears all private details, drafts and pending actions.
 for(const problem of [401,403,404,'changed']){
  invited=true;state='review';quotes=[];account=accountA;denial=0;changedWrite=false;await tech.reload();await price();if(problem==='changed')changedWrite=true;else denial=problem;
  const before=commands.length;await tech.getByRole('button',{name:'Send $495'}).click();await (problem===404?tech.getByText('request is no longer open',{exact:false}):tech.getByRole('alert').filter({hasText:/Technician access denied|Your technician account changed/})).waitFor();assert.equal(await tech.getByText('Private bumper scratch',{exact:true}).count(),0);assert.equal(await tech.getByRole('button',{name:'Set your price'}).count(),0);assert.equal(await tech.getByRole('button',{name:'Try now'}).count(),0);assert.equal(commands.length,before+1);
 }
 denial=0;changedWrite=false;account=accountA;await tech.reload();await price();account=accountB;await tech.evaluate(()=>window.dispatchEvent(new Event('focus')));await tech.getByRole('heading',{name:'Other Scoped Expert'}).waitFor();assert.equal(await tech.getByLabel('Your price before GST, in dollars').count(),0,'account switch drops private draft');
 for(const width of [320,390,1440]){await tech.setViewportSize({width,height:900});assert.equal(await tech.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}

 await tech.setViewportSize({width:390,height:844});await mkdir('.garage-qa',{recursive:true});await tech.screenshot({path:'.garage-qa/technician-quote-mobile.png',fullPage:true});assert.deepEqual(errors,[]);
 console.log('PASS: technician quote/exact retry → same customer proposal/selection → shared job state and exact start retry, decline withdrawal, account-switch clearing and responsive forms (mock API).');
}finally{await browser?.close();server.kill('SIGTERM');}
