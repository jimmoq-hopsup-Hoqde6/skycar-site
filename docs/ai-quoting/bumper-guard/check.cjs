const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {repairQuote}=require('./repair-pricing.js');
const images=['repair-damage.webp','repair-guard-before.webp','repair-finish-wide.webp','repair-finish-detail.webp'];
const read=name=>fs.readFileSync(__dirname+'/'+name,'utf8');
const root = {addEventListener(){},setAttribute(){},append(){},click(){},remove(){}};
const engine={repairQuote,Blob,document:{body:root,addEventListener(){},createElement(){return {...root}}},window:root,
  el:()=>root,localStorage:{getItem(){return null},setItem(){}},clearTimeout(){},setTimeout(){},
  URL:{createObjectURL(bytes){engine.file=bytes;return 'test'}},money:n=>'A$'+n.toLocaleString('en-AU')};
vm.createContext(engine);
for(const name of ['pricing.js','repair-case.js','pdf.js','account.js']) vm.runInContext(read(name),engine);
(async()=>{
 assert.throws(()=>repairQuote('unknown'),RangeError);
 for(const [choice,total,subtotal,saving] of [['bumper',45000,45000,0],['paint',75000,80000,0],['brush',50000,50000,25000]]){
  const q=repairQuote(choice);
  assert.equal(q.total,total);
  assert.equal(q.subtotal,subtotal);
  assert.equal(q.savingVsRepaint,saving);
  assert.equal(q.rows.reduce((s,r)=>s+r[2],0),total);
  assert.equal(q.rows.filter(r=>r[2]<0).length,choice==='paint'?1:0);
  const ticket=engine.repairTicket(choice);
  engine.example=ticket;vm.runInContext('ticket=example',engine);
  assert.equal(ticket.estimate,'A$'+total/100);
  for (const name of ['Alex','Jamie','Taylor']) {
    const person=vm.runInContext('crew.find(p=>p.name.startsWith("'+name+'"))',engine);
    const offer=engine.offerAmount(person);
    assert.equal(offer,total/100);
    const rows=engine.allocation(person);
    assert.deepEqual(rows,ticket.rows);
    const job={...ticket,rows,final:engine.money(offer),tech:person.name,when:'22 Dec 2026'};
    engine.downloadBill(job);
    const bytes=Buffer.from(await engine.file.arrayBuffer());
    const text=bytes.toString();
    assert.ok(text.includes('(Demo paid total)')&&text.includes('('+job.final+')'));
    assert.equal(text.includes('(-A$50)'),choice==='paint');
    assert.equal(text.includes('A$250'),choice==='brush');
    if(process.argv[2]&&name==='Alex')fs.writeFileSync(process.argv[2]+'/'+choice+'.pdf',bytes);
  }
  console.log(choice,ticket.estimate,'All three offers, bill and allocation passed');
 }
 assert.deepEqual([...vm.runInContext('repairPhotos.map(p=>p[0])',engine)],images);
})().catch(e=>{console.error(e); process.exitCode=1});
