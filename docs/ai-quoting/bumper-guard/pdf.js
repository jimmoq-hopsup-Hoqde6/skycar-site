function downloadBill(job){
 const clean=s=>s.replace(/–/g,' - ').replace(/·/g,'/').replace(/[^ -~]/g,'').replace(/[()\\]/g,'\\$&');
 const pages=[];let y,stream;
 function line(txt,x,yy,size=12,bold=false){
  stream+='BT /F'+(bold?2:1)+' '+size+' Tf '+x+' '+yy+' Td ('+clean(txt)+') Tj ET\n';
 }
 function startSheet(){
  stream='0.03 0.12 0.2 rg 0 728 595 114 re f 1 1 1 rg\n';
  line('S K Y C A R',42,788,23,true);line('DEMO BILL',428,790,16,true);
  line('Car Care',42,759);stream+='0.03 0.12 0.2 rg\n';
  line(job.vehicle,42,682,19,true);line(job.when,42,655);line('Glenelg, SA   /   Demo repair by '+job.tech+'',42,633);
  line('REPAIR',42,582,10,true);line('AMOUNT (AUD)',456,582,10,true);
  line('Demonstration only. No payment was taken. This is not a tax invoice.',42,36,10);
  y=551;
 }
 startSheet();
 for(const [name,method,cost] of job.rows){
  if(job.repairCase && cost.startsWith('-')){
   line('Booked separately',42,y);line(aud(repairQuote(job.repairChoice).subtotal),460,y);y-=29
  }
  if(y<175){pages.push(stream);startSheet()}
  const parts=name.split(/ \+ /);let row='';
  for(const part of parts){if(row.length+part.length>57){line(row,42,y,12,true);row='';y-=16}row+=(row?' + ':'')+part}
  line(row,42,y,12,true);line(cost,460,y,12,true);line(method,42,y-19);y-=56
 }
 if(job.repairCase){
  const q=repairQuote(job.repairChoice);
  line(q.choice==='brush'?'Saving vs combined repaint   '+aud(q.savingVsRepaint):q.choice==='paint'?'Combined booking saving   '+aud(q.subtotal-q.total):'Guard excluded',42,y);y-=26;
 }
 line('Original estimate',42,y);line(job.estimate,413,y);line('Demo paid total',42,y-36,17,true);line(job.final,450,y-36,16,true);pages.push(stream);
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids ['+pages.map((_,i)=>(5+i*2)+' 0 R').join(' ')+'] /Count '+pages.length+' >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
 pages.forEach((s,i)=>objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(6+i*2)+' 0 R >>','<< /Length '+s.length+' >>\nstream\n'+s+'endstream'));
 let pdf='%PDF-1.4\n',xref='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
 objects.forEach((v,i)=>{xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+v+'\nendobj\n'});
 pdf+=xref+'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF';
 const a=document.createElement('a');a.download='Skycar-demo-bill.pdf';a.href=URL.createObjectURL(new Blob([pdf],{type:'application/pdf'}));document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
