// Technician prices the AI learns from (#204): a reason type when quoting, and the on-site price when finishing. Mock API.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const port=3219,origin=`http://127.0.0.1:${port}`,id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',account='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',quoteId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','-p',String(port)],{stdio:'ignore'});let browser;
try{
  let ready=false;for(let i=0;i<150&&!ready;i++){try{ready=(await fetch(origin)).ok;}catch{}if(!ready)await new Promise(r=>setTimeout(r,100));}assert.ok(ready);
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const at=hours=>new Date(Date.now()+hours*3600000).toISOString();
  let state='review',failOnce=false;const sent=[],headers={'X-Skycar-Account':account};
  const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
  await page.route(/\/api\/v1\/technician\/jobs(?:\/.*)?$/,async route=>{
    const request=route.request();
    if(/photos\/1$/.test(request.url()))return route.fulfill({body:photo,contentType:'image/png',headers});
    const selected=state!=='review';
    if(request.method()==='GET')return route.fulfill({headers,json:{data:{
      profile:{expert_id:account,business_name:'Sample Technician',description:'Synthetic repair specialist.',services:['repair'],postcodes:['5000'],insurance_valid_until:'2030-12-31'},
      job:{id,kind:'guest',vehicle:'Toyota Corolla 2020',service:'repair',description:'Dent in the front guard',postcode:'5000',state,access:selected?'selected':'invited',created_at:at(-24),appointment:selected?{starts_at:at(-1),ends_at:at(1)}:null,contact:null,photos:[]},
      own_quotes:[...sent].filter(item=>item.body.action==='quote').map(item=>({id:quoteId,scope_summary:item.body.payload.scope_summary,technician_price_cents:item.body.payload.total_price_cents,total_price_cents:101200,currency:'AUD',status:'issued',expires_at:at(168),starts_at:null,ends_at:null})),completion_photos:selected?[1]:[],
      estimate:{status:'estimated',source:'service',low_cents:54500,high_cents:63600,lines:[{label:'Left front guard',low_cents:54500,high_cents:63600,note:null}]},
    }}});
    const body=request.postDataJSON();sent.push({key:request.headers()['idempotency-key'],body});
    if(failOnce){failOnce=false;return route.fulfill({status:503,json:{error:{message:'Please retry.',retryable:true}}});}
    if(body.action==='complete')state='completed';
    return route.fulfill({headers,json:{data:{id,action:body.action,state:body.action==='quote'?'quotes_ready':'completed',quote_id:body.action==='quote'?quoteId:null,replayed:false}}});
  });
  const fits=async()=>{for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}await page.setViewportSize({width:390,height:844});};
  await mkdir('.garage-qa',{recursive:true});

  await page.goto(`${origin}/technician/jobs/${id}`);
  const reason=page.getByLabel('Main reason for a different price'),words=page.getByLabel('In your own words');
  const price=page.getByLabel('Your price before GST, in dollars'),explain=page.getByRole('textbox',{name:/tell the customer why|Tell the customer why/});
  await page.getByRole('button',{name:'Approve $591'}).waitFor();await page.getByRole('button',{name:'Change price'}).click();
  const box=page.locator('section').filter({has:price}),send=box.getByRole('button',{name:/^Send/});
  assert.equal(await price.inputValue(),'591');assert.equal(await box.getByRole('radio').count(),0,'a price inside the range needs no reason');
  await box.getByRole('button',{name:'$50 more'}).click();assert.equal(await price.inputValue(),'641');
  await send.click();await box.getByRole('alert').getByText('Choose why your price is different.').waitFor();assert.equal(sent.length,0,'a reason is required');
  await box.getByRole('radio',{name:'Worse than selected'}).check();assert.equal(await explain.count(),0,'a listed reason says enough');
  await price.fill('800');await explain.waitFor();await explain.fill('Deeper dent');await send.click();assert.equal(sent.length,0,'a price far above the estimate needs a fuller reason');
  await explain.fill('The dent is deeper than it looks');await fits();
  await box.screenshot({path:'.garage-qa/technician-price-reason.png'});
  await send.click();await page.getByText('$800 sent for the Toyota Corolla 2020.',{exact:false}).waitFor();
  assert.deepEqual(sent[0].body.payload,{scope_summary:'Repair: Left front guard.',total_price_cents:80000,estimate_reason:'The dent is deeper than it looks',estimate_reason_code:'more_damage'});

  state='in_progress';sent.length=0;await page.reload();
  await page.getByLabel('I have finished the confirmed work and saved its completion photos.').check();
  assert.equal(await page.getByLabel('What the job was worth, before GST (AUD)').count(),0,'optional and closed by default');
  await page.getByLabel('This job was worth a different price than I quoted.').check();
  await page.getByLabel('What the job was worth, before GST (AUD)').fill('950.50');await reason.selectOption('more_panels');await words.fill('The door edge needed paint too');
  await fits();await page.locator('section').filter({has:reason}).screenshot({path:'.garage-qa/technician-onsite-price.png'});
  failOnce=true;await page.getByRole('button',{name:'Complete work',exact:true}).click();
  await page.getByRole('button',{name:'Retry same action'}).click();await page.getByText('Work completion is recorded.').waitFor();
  assert.deepEqual(sent[0],sent[1],'a retry sends the same details');
  assert.deepEqual(sent[0].body,{action:'complete',payload:{onsite:{price_cents:95050,reason_code:'more_panels',reason:'The door edge needed paint too'}}});
  assert.deepEqual(errors,[]);
  console.log('PASS: reason type required outside the estimate, on-site price optional and kept through a retry, phone to desktop widths (mock API).');
}finally{await browser?.close();server.kill('SIGTERM');}
