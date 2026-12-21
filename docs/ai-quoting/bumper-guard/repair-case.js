// Display and checkout adapter for the front-right repair example.
const repairPhotos = [
  ['repair-damage.webp', 'Original damage', 'Scuffs on the front right bumper and a small scratch on the guard near the wheel.'],
  ['repair-guard-before.webp', 'Before brush touch', 'The bumper has been repaired and painted. The scratched edge just above the join still needs attention.'],
  ['repair-finish-wide.webp', 'After · Normal view', 'The bumper was repainted. Only the edge of the guard was touched up by hand.'],
  ['repair-finish-detail.webp', 'After · Close-up', 'The scratch is less noticeable. You can still see a fine mark along the edge.']
];
const aud = cents => (cents < 0 ? '-' : '') + money(Math.abs(cents) / 100);
function repairGallery(index) {
  const viewer = document.createElement('dialog');
  viewer.className = 'repairViewer';
  viewer.setAttribute('aria-label', 'Repair photos');
  viewer.innerHTML = '<div class="row"><b></b><button type="button" class="link">Close</button></div><img><p></p><div class="row"><button>Previous</button><small></small><button>Next</button></div>';
  const [close, prev, nextPhoto] = viewer.querySelectorAll('button');
  function show(i) {
    index = (i + repairPhotos.length) % repairPhotos.length;
    const [src, title, text] = repairPhotos[index];
    viewer.querySelector('b').textContent = title;
    const img = viewer.querySelector('img');
    img.src = src; img.alt = text;
    viewer.querySelector('p').textContent = text;
    viewer.querySelector('small').textContent = (index + 1) + ' of ' + repairPhotos.length;
  }
  close.onclick = () => viewer.close();
  prev.onclick = () => show(index - 1);
  nextPhoto.onclick = () => show(index + 1);
  viewer.onkeydown = e => {
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  };
  viewer.onclose = () => viewer.remove();
  document.body.append(viewer);
  show(index);
  viewer.showModal();
}
function repairPreview(i, label) {
  const thumb = button('', () => repairGallery(i), 'repairThumb shot' + i);
  thumb.innerHTML = '<img alt=""><span></span>';
  thumb.querySelector('img').src = repairPhotos[i][0];
  thumb.querySelector('span').textContent = label;
  thumb.setAttribute('aria-label', 'Enlarge photo · ' + repairPhotos[i][1]);
  return thumb;
}
function repairTicket(choice) {
  const q = repairQuote(choice);
  return {model:'sedan',vehicle:'Subaru · Front right',registration:'Demo repair',repairCase:'guard-edge-v1',
    repairChoice:choice,id:Date.now(),when:'Timing to be selected',estimate:aud(q.total),
    prices:q.rows.map(([,method,cents])=>[method,cents / 100,false]),
    rows:q.rows.map(([name,method,cents])=>[name,method,aud(cents)])};
}
function showRepair(choice = 'bumper') {
  clearTimeout(timer);
  page(1,'Choose your repair','Front right · Subaru',start);
  next.querySelector('small').remove();
  const primary = box('repairPrimary');
  primary.append(repairPreview(0,'View damage'));
  primary.insertAdjacentHTML('beforeend','<div><h2>Bumper repair</h2><small>Repair &amp; paint</small><strong>'+aud(repairQuote('bumper').total)+'</strong></div>');
  const card = box('repairChoice');
  card.innerHTML = '<h2>Small scratch on the guard</h2><p>Would you like the edge fixed at the same visit?</p><div class="repairPair"></div><button class="link seeFinish">See the result from further back</button><div class="repairRadio" role="group" aria-label="Guard treatment"></div>';
  card.querySelector('.repairPair').append(repairPreview(1,'Before'),repairPreview(3,'After brush touch'));
  card.querySelector('.seeFinish').onclick = () => repairGallery(2);
  const group = card.querySelector('.repairRadio');
  const summary = box('repairSummary');
  summary.setAttribute('aria-live','polite');
  const submit = button('Request technician offers', () => {
    ticket = repairTicket(choice); keep(ticket); pending();
  },'cta');
  const choices = [
    ['bumper','Bumper only','Leave the guard as it is.'],
    ['brush','Add brush touch','Paint the small edge by hand. The mark can still show up close.'],
    ['paint','Repaint the guard','Prepare, mask and paint the whole guard for a uniform finish.']
  ];
  function selectChoice(id) {
    choice = id;
    const q = repairQuote(id);
    Array.from(group.children).forEach((control,i)=>control.setAttribute('aria-pressed',String(choices[i][0] === id)));
    summary.replaceChildren();
    function line(label,cents,cls='') {
      const d = document.createElement('div');
      d.className = 'row ' + cls;
      const name = document.createElement('span'), cost = document.createElement('b');
      name.textContent = label; cost.textContent = aud(cents);
      d.append(name, cost); summary.append(d);
    }
    for (const [name,method,cents] of q.rows) {
      if (cents < 0) line('Booked separately',q.subtotal,'separate');
      line(cents < 0 ? name : name.includes('bumper') ? 'Bumper repair & paint' : id==='brush'?'Guard brush touch':'Guard repaint',cents,cents < 0 ? 'discount' : '');
    }
    line('Booking total',q.total,'repairTotal');
    const note = document.createElement('small');
    note.textContent = id==='brush' ? 'Save '+aud(q.savingVsRepaint)+' compared with repainting both panels.' :
      id==='paint' ? 'You save '+aud(q.subtotal-q.total)+' by booking both panels together.' : 'The guard scratch will remain.';
    summary.append(note,submit);
  }
  choices.forEach(([id,label,description])=>{
    const q=repairQuote(id);
    const control=button('',()=>selectChoice(id));
    control.innerHTML='<span><b></b><small></small></span><strong></strong>';
    control.querySelector('b').textContent=label;
    control.querySelector('small').textContent=description;
    control.querySelector('strong').textContent=aud(q.total);
    const saving=id==='brush'?'Save '+aud(q.savingVsRepaint)+' vs repaint':id==='paint'?aud(q.subtotal-q.total)+' combined discount':'';
    if(saving)control.insertAdjacentHTML('beforeend','<em>'+saving+'</em>');
    group.append(control);
  });
  selectChoice(choice);
  next.insertAdjacentHTML('beforeend','<small class="repairNote">Example prices in AUD. Photos show the brush touch on this car. Results vary with the damage.</small>');
}
el('#realRepair').onclick=()=>showRepair();
