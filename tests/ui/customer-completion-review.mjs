// Mocked browser/API acceptance. PostgreSQL acceptance separately proves authority and concurrency.
import {verifyTechnicianRating} from './technician-rating.mjs';
import {verifyTechnicianProfiles} from './technician-profiles.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='http://127.0.0.1:3203',id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','-p','3203'],{stdio:'ignore'});let browser;
try{
 let ready=false;for(let i=0;i<150;i++){try{if((await fetch(origin)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready,'server started');
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);const errors=[];
 page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error'&&!/^Failed to load resource: (net::ERR_FAILED|the server responded with a status of (403|404))/.test(message.text()))errors.push(message.text());});
 const now=new Date().toISOString(),accountA=`guest:${id}`,accountB='guest:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const day=86400000;let aftercare={guarantee_until:new Date(Date.now()+5*day).toISOString(),warranty_until:null},confirmedOnce=false,finishedItself=false;
 let reviewState='awaiting_review',issueDetails,activeAccount=accountA,failConfirm=true,postDenial=0;const commands=[],stored=new Map();
 let finishBy;const snapshot=()=>({id,...(finishBy&&reviewState==='awaiting_review'?{finish_by:finishBy}:{}),...(reviewState==='confirmed'?{}:{payment:{status:'held',amount_cents:25300,held_at:now}}),technician_review:reviewState==='confirmed'?'available':undefined,kind:'guest',state:'completed',revision:reviewState==='awaiting_review'?3:4,request:{vehicle:'Toyota Corolla 2020',service:'repair',description:'Private repair work',created_at:now},details:{name:'Private Owner',phone:'0400000000',suburb:'Adelaide',postcode:'5000',address:'1 Test Street'},quotes:[],selected_quote_id:null,appointment:null,events:[{id:1,type:'work_completed',occurred_at:now},...(confirmedOnce?[{id:3,type:'completion_confirmed',occurred_at:now}]:[]),...(reviewState==='confirmed'?[{id:2,type:finishedItself?'completion_auto_confirmed':'completion_confirmed',occurred_at:now}]:reviewState==='issue_reported'?[{id:2,type:'completion_issue_reported',occurred_at:now}]:[])],photos:[],completion_photos:[1],aftercare,completion_review:{state:reviewState,...(reviewState==='issue_reported'?{issue_details:issueDetails}:{})}});
 const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 await page.route(/\/api\/v1\/care\/journey\/[^/]+(?:\/photos\/1\?kind=completion)?$/,async route=>{
  const request=route.request();if(/photos\/1\?kind=completion$/.test(request.url()))return route.fulfill({body:pixel,contentType:'image/png',headers:{'X-Skycar-Account':activeAccount}});
  if(request.method()==='GET')return route.fulfill({json:{data:snapshot()},headers:{'X-Skycar-Account':activeAccount}});
  const body=request.postDataJSON(),key=request.headers()['idempotency-key'];commands.push({key,body});assert.ok(key);
  if(postDenial)return route.fulfill({status:postDenial,json:{error:{message:'Customer access denied',retryable:false}}});
  const prior=stored.get(key);if(prior)return route.fulfill({json:{data:{...prior,replayed:true}},headers:{'X-Skycar-Account':activeAccount}});
  if(body.action==='confirm_completion'){assert.deepEqual(body.payload,{});reviewState='confirmed';}
  else{assert.equal(body.action,'report_completion_issue');assert.deepEqual(Object.keys(body.payload),['details']);issueDetails=body.payload.details.trim();assert.ok(issueDetails.length>=10);reviewState='issue_reported';}
  const result={id,state:'completed',revision:4,review_state:reviewState,replayed:false};stored.set(key,result);
  if(body.action==='confirm_completion'&&failConfirm){failConfirm=false;return route.abort('failed');}
  return route.fulfill({json:{data:result},headers:{'X-Skycar-Account':activeAccount}});
 });
 await page.route(/\/api\/v1\/care\/journey\/[^/]+\/extra-work$/,route=>route.fulfill({json:{data:{enabled:false,items:[]}},headers:{'X-Skycar-Account':activeAccount}}));
 // The reported problem (#183): the technician offers a fix visit, the customer accepts it, then checks the car again.
 let problem={open:null,last:null,visits:[]},loseProblemReply=true;const problemCommands=[];
 await page.route(/\/api\/v1\/care\/journey\/[^/]+\/problem$/,async route=>{
  const request=route.request();
  if(request.method()==='POST'){
   const body=request.postDataJSON();problemCommands.push({key:request.headers()['idempotency-key'],body});
   if(body.action==='accept_time')problem={open:{...problem.open,status:'booked'},last:null,visits:[]};
   if(loseProblemReply){loseProblemReply=false;return route.abort('failed');}
   return route.fulfill({json:{data:{status:problem.open?.status}},headers:{'X-Skycar-Account':activeAccount}});
  }
  return route.fulfill({json:{data:problem},headers:{'X-Skycar-Account':activeAccount}});
 });
 const main=page.locator('main'),finish=page.getByRole('region',{name:'Sign off the work'}),shot=async name=>{if(process.env.SKYCAR_SHOTS)await page.screenshot({path:`${process.env.SKYCAR_SHOTS}/${name}.png`,fullPage:true});};
 await page.goto(`${origin}/care/journey/${id}`);await finish.getByText(/Skycar then pays your technician/).waitFor();
 // Signing off is the big choice, on screen without scrolling far; rescheduling is smaller, below it, but always visible (D-020).
 assert.equal(await main.getByText(/finishes by itself/).count(),0,'nothing is promised while automatic finishing is off');
 finishBy=new Date(Date.now()+3*3600000).toISOString();await page.reload();await finish.getByText(/If you don’t sign off or report a problem by .*, the job finishes by itself and your technician is paid/).waitFor();
 const choice=finish.getByText('Not happy with the work? Reschedule technician'),big=await finish.getByRole('button',{name:'Sign off the repair'}).boundingBox(),small=await choice.boundingBox();
 assert.ok(big.height>=60&&small.height>=44&&small.y>big.y+big.height);assert.equal(await finish.getByLabel('What isn’t right?').isVisible(),false);await shot('customer-finish');
 for(const width of [320,1440,390]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
 assert.equal(await page.getByRole('link',{name:'Review your technician'}).count(),0);
 await page.getByRole('button',{name:'Sign off the repair'}).click();await page.getByRole('button',{name:'Check again'}).waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'Check again'}).waitFor();await page.getByRole('button',{name:'Check again'}).click();await page.getByRole('heading',{name:'Your job is finished'}).waitFor();
 // Focus revalidation may briefly replace the outcome with its loading state.
 // Wait for the required visible notice, retaining the payment safety assertion.
 assert.equal(commands.length,2);assert.deepEqual(commands[0],commands[1],'ambiguous confirmation retries the exact key and body');await page.locator('main').getByText(/handles the technician’s payout automatically/).waitFor();
 assert.equal(await page.getByRole('link',{name:'Review your technician'}).getAttribute('href'),'/care/journey/'+id+'/review');
 reviewState='awaiting_review';issueDetails=undefined;stored.clear();await page.reload();const issue=page.getByLabel('What isn’t right?'),tell=async text=>{await finish.waitFor();if(!await issue.isVisible())await choice.click();await issue.fill(text);};await choice.click();await issue.waitFor();await shot('customer-reschedule');await tell('Private paint finish concern that needs review');
 activeAccount=accountB;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await finish.waitFor();assert.equal(await issue.inputValue(),'','a replacement account cannot inherit a private issue draft');
 activeAccount=accountA;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await tell('Private concern removed after denied write');postDenial=403;await page.getByRole('button',{name:'Reschedule technician'}).click();await page.getByRole('alert').filter({hasText:'Customer access denied'}).waitFor();assert.equal(await page.getByText('Private concern removed after denied write',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Check again'}).count(),0);
 postDenial=0;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await finish.waitFor();await tell('  Paint edge needs a closer manual inspection.  ');await page.getByRole('button',{name:'Reschedule technician'}).click();await page.getByRole('heading',{name:'You reported a problem'}).waitFor();await page.getByText('Paint edge needs a closer manual inspection.',{exact:true}).waitFor();await page.locator('main').getByText(/Your payment stays held by Skycar/).waitFor();
 const visit={starts_at:new Date(Date.now()+86400000).toISOString(),ends_at:new Date(Date.now()+93600000).toISOString()};
 problem={open:{round:1,status:'time_offered',details:'Paint edge needs a closer manual inspection.',...visit},last:null,visits:[]};await page.reload();
 await page.getByRole('heading',{name:'Your technician can come back to fix it'}).waitFor();
 if(process.env.SKYCAR_SHOTS)await page.screenshot({path:`${process.env.SKYCAR_SHOTS}/fix-offered.png`,fullPage:true});
 await page.getByRole('button',{name:'Accept this time'}).click();await page.getByRole('button',{name:'Try again'}).click();await page.getByRole('heading',{name:'Your fix visit is booked'}).waitFor();
 assert.equal(problemCommands.length,2);assert.deepEqual(problemCommands[0],problemCommands[1],'an unconfirmed acceptance repeats the exact key and body');assert.deepEqual(problemCommands[0].body,{action:'accept_time',payload:{starts_at:visit.starts_at}});
 assert.equal(await page.getByRole('button',{name:'Sign off the repair'}).count(),0,'an open problem can never be confirmed for payout');
 for(const width of [320,390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
 assert.equal(await page.getByRole('link',{name:'Review your technician'}).count(),0);
 // Satisfaction guarantee and repair warranty (D-017): work that was confirmed can still be reported while either lasts.
 await page.setViewportSize({width:390,height:844});
 const promise=page.getByRole('region',{name:'After the job'}),ask=promise.getByRole('button',{name:'Ask for it to be put right'});
 reviewState='confirmed';confirmedOnce=true;issueDetails=undefined;problem={open:null,last:null,visits:[]};stored.clear();await page.reload();
 await promise.getByRole('heading',{name:'7-day satisfaction guarantee'}).waitFor();assert.equal(await promise.getByText(/warranty/i).count(),0,'the warranty stays hidden');
 await promise.getByText('Full wording and your legal rights').click();await promise.getByText(/Our services come with guarantees that cannot be excluded/).waitFor();await shot('guarantee');
 aftercare={guarantee_until:new Date(Date.now()-day).toISOString(),warranty_until:null};await page.reload();await promise.getByText(/your rights under Australian Consumer Law haven’t/).waitFor();assert.equal(await ask.count(),0);
 aftercare={...aftercare,warranty_until:new Date(Date.now()+600*day).toISOString()};await page.reload();await promise.getByRole('heading',{name:'2-year repair warranty'}).waitFor();await shot('warranty');
 await promise.getByLabel('What isn’t right?').fill('The paint is lifting on the guard.');await ask.click();await page.getByRole('heading',{name:'You reported a problem'}).waitFor();
 assert.equal(commands.at(-1).body.action,'report_completion_issue');
 assert.equal(await page.getByText(/payment stays held/).count(),0,'a technician who may be paid is never described as unpaid');assert.equal(await promise.count(),0);
 // A job that finished by itself says so.
 reviewState='confirmed';finishedItself=true;await page.reload();await page.getByText(/didn’t hear from you on the day/).waitFor();
 await page.goto(`${origin}/guarantee`);await page.getByRole('heading',{name:'7-day satisfaction guarantee'}).waitFor();assert.equal(await page.getByText(/warranty/i).count(),0);
 await verifyTechnicianRating(page,origin,id);
 await verifyTechnicianProfiles(page,origin);
 assert.deepEqual(errors,[]);console.log('PASS: customer confirms completed evidence with exact retry, or reports a private issue; account changes and denied writes clear private drafts; automatic payout wording and responsive UI.');
}finally{await browser?.close();server.kill('SIGTERM');}
