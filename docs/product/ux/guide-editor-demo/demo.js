'use strict';
const $ = selector => document.querySelector(selector);
const app = $('#app');
const dialog = $('#form-dialog');
const form = $('#dialog-form');
const seed = () => ({
  title: 'Three days in Ubud', destination: 'Ubud, Bali',
  description: 'A slow first day in town, rice terraces on day two, and a temple visit before heading out.',
  slug: 'three-days-in-ubud', audience: 'owner', type: 'itinerary', trips: [],
  categories:['Nature','Culture'], tags:['Slow travel','Ubud'], bestMonths:['May','June','September'], locationMode:'single',
  destinations:[{label:'Ubud, Bali',detail:'Bali, Indonesia',id:'sample-ubud',lat:-8.5069,lng:115.2625}],
  advice: 'Plan the outdoor stops early. Carry a refillable bottle, a rain layer, and some small cash for stalls.',
  estimate: {amount:'3300000',currency:'IDR',basis:'Whole plan',tier:'Mid-range'},
  references: [
    {title:'Bali packing list',address:'Products · Maya’s Bali picks'},
    {title:'Ubud pottery workshop',address:'Experiences · Recommended by Maya'},
  ],
  days: [
    {title:'Walk into town', entries:[
      {id:'ridge',title:'Campuhan Ridge Walk',sampleImage:'bali-sample.jpg',kind:'place',time:'Morning',address:'Ubud · Walking trail',point:[31,48],coordinates:{lat:-8.5031,lng:115.2546}},
      {id:'palace',title:'Ubud Palace',kind:'place',time:'Afternoon',address:'Central Ubud · Landmark',point:[57,55],coordinates:{lat:-8.5068,lng:115.2626}},
      {id:'dinner-note',title:'Leave the evening open for dinner near the stay.',kind:'note',time:'Evening'},
    ], stays:[
      {id:'alaya',title:'Alaya Resort Ubud',address:'Pengosekan, Ubud',checkout:'Day 3',notes:'One booking for two nights. Ask about leaving your bags after checkout.'},
    ], legs:[
      {id:'town-walk',from:'Campuhan Ridge Walk',to:'Ubud Palace',mode:'Walk',minutes:'20',distance:'1.4'},
      {id:'hotel-walk',from:'Ubud Palace',to:'Alaya Resort Ubud',mode:'Walk',minutes:'22',distance:'1.6'},
    ], expenses:[
      {id:'stay-cost',title:'Alaya Resort Ubud · two nights',amount:'1800000',currency:'IDR',linkedLabel:'Stay · counted once on Day 1'},
      {id:'dinner-cost',title:'Dinner allowance',amount:'180000',currency:'IDR'},
    ], tips:[
      {id:'ridge-tip',title:'Morning walk',scope:'Campuhan Ridge Walk',notes:'Start early for shade on the first stretch.'},
    ]},
    {title:'Rice terraces and pottery', entries:[
      {id:'rice',title:'Tegalalang Rice Terrace',kind:'place',time:'Morning',address:'Tegalalang · Scenic stop',point:[68,24],coordinates:{lat:-8.4335,lng:115.2793}},
      {id:'pottery',title:'Ubud pottery workshop',sessionDate:'2027-05-15',sampleImage:'pottery-sample.svg',kind:'reference',time:'Afternoon',address:'Experiences · Recommended by Maya'},
    ], stays:[],legs:[
      {id:'rice-drive',from:'Alaya Resort Ubud',to:'Tegalalang Rice Terrace',mode:'Taxi',minutes:'35',distance:'12',notes:'Arrange pickup time the evening before.'},
    ], expenses:[
      {id:'rice-cost',title:'Rice terrace entrance allowance',amount:'50000',currency:'IDR',linkedLabel:'Itinerary stop'},
      {id:'driver-cost',title:'Driver allowance',amount:'280000',currency:'IDR'},
      {id:'pottery-cost',title:'Pottery workshop estimate',amount:'35',currency:'USD',linkedLabel:'Linked experience'},
    ], tips:[
      {id:'rain-tip',title:'Rain plan',notes:'Move the workshop earlier if the morning is wet.'},
    ]},
    {title:'Temple and checkout', entries:[
      {id:'temple',title:'Goa Gajah',kind:'place',time:'Morning',address:'Bedulu · Temple',point:[86,66],coordinates:{lat:-8.5233,lng:115.2877}},
      {id:'checkout',title:'Collect bags and leave for the airport.',kind:'note',time:'Afternoon'},
    ], stays:[],legs:[
      {id:'airport-transfer',from:'Alaya Resort Ubud',to:'Ngurah Rai International Airport',mode:'Car',minutes:'90',distance:'38'},
    ], expenses:[
      {id:'temple-cost',title:'Temple admission allowance',amount:'50000',currency:'IDR',linkedLabel:'Itinerary stop'},
      {id:'transfer-cost',title:'Airport transfer allowance',amount:'350000',currency:'IDR'},
    ], tips:[
      {id:'bags-tip',title:'Checkout',notes:'Keep your departure transfer and luggage pickup in the same afternoon block.'},
    ]},
  ],
});
const places = [
  {title:'Campuhan Ridge Walk', address:'Ubud · Walking trail', point:[31,48],coordinates:{lat:-8.5031,lng:115.2546}},
  {title:'Ubud Palace', address:'Ubud · Landmark', point:[57,55],coordinates:{lat:-8.5068,lng:115.2626}},
  {title:'Tegalalang Rice Terrace', address:'Tegalalang · Scenic spot', point:[68,24],coordinates:{lat:-8.4335,lng:115.2793}},
  {title:'Alaya Resort Ubud', address:'Ubud · Hotel', point:[75,78],coordinates:{lat:-8.5192,lng:115.2633}},
  {title:'Goa Gajah', address:'Bedulu · Temple', point:[86,66],coordinates:{lat:-8.5233,lng:115.2877}},
];
const planLists=[{title:'Bali packing list',address:'Products · My lists'},{title:'Ubud cafés',address:'Places · My lists'},{title:'Bali essentials',address:'Apps & Tools · My lists'}];
const library = [{title:'Ubud pottery workshop', address:'Experiences · Recommended by Maya'}, {title:'Bali surf lesson', address:'Experiences · Maya’s Bali picks'}, {title:'Bali packing list', address:'Products · My lists'}, places[1]];
const sample = new URLSearchParams(location.search).get('sample');
const fixture = new URLSearchParams(location.search).get('fixture');
const key = (sample===null ? 'ee-guide-editor-review-v1' : 'ee-guide-editor-filled-sample-v3-'+sample)+(fixture?'-'+fixture:'');
let guide;
try { guide = JSON.parse(localStorage.getItem(key)) || seed(); } catch { guide = seed(); }
const isClashSample=sample==='trip-clash-review'||sample==='summary-meeting-review';
const tripReviewSample=isClashSample||sample==='trip-review'||sample==='hyderabad-bali-review'||sample==='bali-budget-review'||sample==='bali-plan-review'||sample==='bali-day-order-review'||sample==='public-pages-review';
const reviewTripId=isClashSample?'bali-workshop-clash':'hyderabad-bali-complete';
if(tripReviewSample&&!guide.deleted&&!guide.removedReviewTrip&&!guide.trips.some(item=>item.id===reviewTripId)){
  const source=seed();
  const days=structuredClone(source.days);
  const pottery=days[1].entries.find(item=>item.id==='pottery');
  if(isClashSample){pottery.originalSessionDate=pottery.sessionDate;delete pottery.sessionDate;}
  else {
    pottery.sessionDate='2027-06-13';
    pottery.sessionId='sunday-1500';
    days[0].title='Hyderabad to Ubud';
    days[0].entries=[
      {id:'airport-meet',kind:'note',confirmedOnly:true,title:'Meet at Hyderabad airport',time:'05:30 · Hyderabad time'},
      {id:'airport-trip',kind:'note',title:'Fly to Bali and transfer to Ubud',time:'Travel day',guideNote:'The organizer coordinates the flight plan. Guests arrange their own tickets.'},
      {id:'ubud-arrival',kind:'place',title:'Alaya Resort Ubud',address:'Ubud · Hotel',point:[75,78],time:'Evening · Bali time',sampleImage:'bali-sample.jpg'},
      {id:'first-dinner',kind:'note',title:'Welcome dinner in Ubud',time:'Evening · Bali time'}
    ];
    days[0].legs=[
      {id:'flight-leg',from:'Hyderabad airport',to:'Bali airport',mode:'Flight',notes:'Guests book their own flights. The organizer shares the group flight details.'},
      {id:'arrival-leg',from:'Bali airport',to:'Alaya Resort Ubud',mode:'Car',notes:'Group transfer included.'}
    ];
    days[2].title='Temple, checkout and onward travel';
  }
  guide.trips.push({id:reviewTripId,sourceId:guide.previewId||'sample',sourceTitle:guide.title,
    title:isClashSample?'Bali workshop date clash':'Hyderabad to Bali with Maya',type:'itinerary',audience:sample==='public-pages-review'?'public':'owner',admission:sample==='public-pages-review'?'request':'view',
    description:isClashSample?'A separate review scenario with a workshop outside the Trip dates.':'Fly together from Hyderabad, then spend three days exploring Ubud with Maya.',
    destination:source.destination,destinations:source.destinations,locationMode:source.locationMode,days,
    start:'2027-06-12',end:'2027-06-14',time:isClashSample?'08:00':'05:30',zone:isClashSample?'Asia/Makassar':'Asia/Kolkata',
    departureOrigin:isClashSample?'':'Hyderabad, India',
    meetingPoint:isClashSample?'':'Hyderabad airport · international departures',
    meetingCoordinates:isClashSample?undefined:{lat:17.2403,lng:78.4294},
    meetingInstructions:isClashSample?'':'Meet by the international departures entrance. Maya will share exact airline and check-in details with confirmed guests.',
    meetingVisibility:'confirmed',
    included:'The Bali airport transfer, local group transport, welcome dinner and the group pottery workshop.',
    excluded:'Flights, accommodation and meals outside the stated plan. Guests book their own flights and rooms.',
    optional:'An evening walk near the hotel.',extraCosts:'Flights and hotel are paid directly. Allow around IDR 400,000 per person for meals and optional activities outside the included plan.',
    estimate:{amount:'2400000',currency:'IDR',basis:'Whole plan'},advice:source.advice,
    references:[{title:'Bali packing list',address:'Products · Maya’s Bali picks'}],guests:[],team:[{displayName:'Maya',name:'maya@example.com',role:'Co-host',state:'Accepted'}]});
  if(sample==='public-pages-review')guide.audience='public';
  try{localStorage.setItem(key,JSON.stringify(guide));}catch{}
}
if(tripReviewSample){
  const existingMeetup=guide.trips.find(item=>item.id==='hyderabad-bali-complete')?.days[0]?.entries.find(item=>item.id==='airport-meet');
  if(existingMeetup)existingMeetup.confirmedOnly=true;
}
let tab = 'Plan', section = 'Itinerary', dayIndex = 0, selected = '', shareStatus = '';
let entryMenu='', removedEntry;
let menu = '', status = 'Saved in this demo', trip = null, saveTimer;
const escapeText = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => crypto.randomUUID();
const blankDay = () => ({title:'',entries:[],stays:[],legs:[],expenses:[],tips:[]});
const activePlan=()=>trip||guide;
const day = () => activePlan().days[dayIndex];
const mapped = () => activePlan().days.flatMap((d, index) => d.entries.filter(e => e.point).map(e => ({...e, day:index})));
function flushSave() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(key, JSON.stringify(guide)); status = 'Saved in this demo'; }
  catch { status = 'Couldn’t save locally'; }
  if ($('#save-status')) $('#save-status').textContent = status;
}
function save() {
  status = 'Saving…';
  if ($('#save-status')) $('#save-status').textContent = status;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 220);
}
window.addEventListener('pagehide', () => { if (status === 'Saving…') flushSave(); });
const mutate = fn => {fn(); save(); render();};
const btn = (label, action, cls = '') => '<button type="button" class="'+cls+'" data-action="'+action+'">'+label+'</button>';
const toggles = (items, current, prefix, cls, label) => '<div class="'+cls+'" role="group" aria-label="'+label+'">'+items.map(item =>
  '<button type="button" aria-pressed="'+(item===current)+'" data-action="'+prefix+item+'">'+item+'</button>').join('')+'</div>';
const field = (label, name, value='', type='text', props='') =>
  '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+escapeText(value)+'" '+props+'></label>';
const textarea = (label,name,value='') => '<label>'+label+'<textarea name="'+name+'">'+escapeText(value)+'</textarea></label>';
const select = (label,name,choices,value='') => '<label>'+label+'<select name="'+name+'">'+choices.map(choice => {
  const [id,text] = Array.isArray(choice) ? choice : [choice,choice];
  return '<option value="'+escapeText(id)+'" '+(id===value?'selected':'')+'>'+escapeText(text)+'</option>';
}).join('')+'</select></label>';
const titleSlug = text => text.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') || 'my-guide';
const audiences = [['owner','Only me'],['invited','Invited people'],['link','Anyone with the link'],['public','Public']];
const dayLabel = index => activePlan().type==='theme'?'Ideas':'Day '+(index+1);
const row = (title, detail, actions='') => '<div class="entry"><div><strong>'+escapeText(title)+'</strong>'+(detail?'<small class="plain">'+escapeText(detail)+'</small>':'')+'</div><div class="row">'+actions+'</div></div>';
const empty = text => '<p class="empty">'+text+'</p>';
function render() {
  const params=new URLSearchParams(location.search);
  const viewer=params.get('view');
  if(sample==='public-pages-review'&&params.get('preview')==='guest'){renderReaderDashboard(params.get('tab'));return;}
  $('#new').hidden=Boolean(viewer);
  if(new URLSearchParams(location.search).has('trip')){$('#new').hidden=true;renderTripViewer();return;}
  if(viewer){renderViewer(viewer);return;}
  $('#new').disabled=Boolean(guide.archived||trip);
  $('#hub').hidden=Boolean(viewer);
  if(trip){renderTrip();bindMap();return;}
  if(tab==="Hub"){renderHub();return;}
  if(guide.archived||guide.deleted){
    app.innerHTML='<section class="panel stack"><h1>'+(guide.deleted?'Guide deleted':'Archived Guide')+'</h1>'+
      (guide.archived?'<p>'+escapeText(guide.title)+'</p><p class="muted">Sharing is paused while the Guide is archived.</p><div class="row">'+btn('Restore Guide','restore-guide','primary')+btn('Delete permanently','delete-guide')+'</div>':'<p class="muted">The Guide was removed from this demo.</p>')+
      (guide.trips.length?'<h2>Independent Trips</h2>'+guide.trips.map((t,i)=>row(t.title,t.start,btn('Open','open-trip/'+i))).join(''):'')+'</section>';
    return;
  }
  const count = mapped().length;
  app.innerHTML = '<div class="trail"><span class="muted">Guides &amp; Trips / Guide editor</span><output id="save-status" aria-live="polite">'+status+'</output></div>'+
    '<section class="hero guide-hero">'+guideCover(guide)+coverToolbar(guide,'Guide')+'<div class="guide-hero-content">'+
    '<h1>'+escapeText(guide.title)+'</h1><p class="muted">'+[guide.destination,guide.type==='theme'?'Theme guide':guide.days.length+' '+(guide.days.length===1?'day':'days'),count+' mapped '+(count===1?'stop':'stops')].filter(Boolean).map(escapeText).join(' · ')+'</p>'+
    (guide.description?'<p class="plain">'+escapeText(guide.description)+'</p>':'')+relatedPost(guide.sourceUrl)+'<div class="row">'+btn('Create Trip','trip')+'</div></div></section>'+
    toggles(['Plan','Map','Trips','Share','Manage'],tab,'tab/','tabs','Guide editor')+
    (removedEntry?'<div class="undo-bar" role="status">Entry removed '+btn('Undo','undo-entry')+'</div>':'')+(tab==='Share'?share():tab==='Manage'?manage():tab==='Map'?map():tab==='Trips'?guideTrips():plan());
  bindMap();
}
function entryActions(e,i){
 const id=e.id+'/'+i, open=entryMenu===id;
 return '<div class="entry-actions actions">'+btn('⋯','entry-menu/'+id,'quiet').replace('data-action=', 'aria-label="Actions for '+escapeText(e.title)+'" aria-expanded="'+open+'" data-action=')+
  (open?'<div class="popover">'+btn('Edit','edit/'+id)+(trip&&e.title==='Ubud pottery workshop'&&(e.sessionDate||e.originalSessionDate)?btn('Keep as an idea','trip-idea/'+id):'')+btn(trip?'Remove from Trip':'Remove from Guide','remove-entry/'+id)+'</div>':'')+'</div>';
}
function plan(){
  return toggles(['Itinerary','Stays','Transport','Budget','Tips'],section,'section/','segments','Plan sections')+
    '<div class="stack">'+
    (section==='Itinerary'&&activePlan().type==='itinerary'?'<div class="row spread"><h2>Itinerary</h2>'+btn('+ Add day','add-day','primary')+'</div>':'')+
    (section==='Itinerary'?'<div class="guide-timeline">'+activePlan().days.map(renderDay).join('')+'</div>'+relatedLists():sectionPanel())+'</div>';
}
function relatedLists(){
  const refs=activePlan().references||[];
  return '<section class="panel stack"><div class="row spread"><h2>Related lists</h2>'+btn('Add related list','reference')+'</div>'+
    (refs.length?refs.map((ref,i)=>row(ref.title,ref.address,btn('Remove link','remove-reference/'+i))).join(''):
      empty('Add lists that apply to the whole itinerary, such as a packing list.'))+'</section>';
}
function jumpToDay(){
  document.getElementById('day-card-'+dayIndex)?.scrollIntoView({block:'start'});
}
function renderDay(d,i){
  const heading = dayLabel(i);
  const open = menu === String(i);
  const more = btn('<span aria-hidden="true">✎</span>','menu/'+i,'quiet day-edit').replace('data-action=', 'aria-label="'+heading+' options" aria-expanded="'+open+'" data-action=');
  const menuItems = open&&activePlan().type==='itinerary' ? '<div class="popover">'+btn('Rename day','day-name/'+i)+(trip&&i===0?btn('Change Day 1 date','trip-departure/day-one'):'')+
    (i>0?btn('Move up','reorder-day/'+i+'/'+(i-1)):'')+(i<activePlan().days.length-1?btn('Move down','reorder-day/'+i+'/'+(i+1)):'')+
    (activePlan().days.length>1?btn('Move to day','choose-day/'+i)+btn('Swap with another day','choose-swap/'+i):'')+btn('Duplicate day','duplicate/'+i)+(activePlan().days.length>1?btn('Remove day','remove-day/'+i):'')+'</div>' : '';
  const label = activePlan().type==='theme'?'Add item':'Add to '+heading;
  const date=trip&&trip.start?formatTripDay(addLocalDays(trip.start,i)):'';
  return '<section id="day-card-'+i+'" class="panel timeline-day"><div class="row spread lead"><div><div class="row day-title">'+
    (activePlan().type==='itinerary'&&activePlan().days.length>1?'<button type="button" class="day-drag" data-drag-day="'+i+'" aria-label="Move '+heading+'" title="Drag to reorder or press Enter to choose a day">⠿</button>':'')+
    '<h2 tabindex="-1">'+heading+(date?' · '+escapeText(date):'')+(d.title?' · '+escapeText(d.title):'')+'</h2>'+
    (activePlan().type==='itinerary'?'<div class="actions">'+more+menuItems+'</div>':'')+'</div><small>'+d.entries.length+' '+(d.entries.length===1?'entry':'entries')+'</small></div>'+
    btn(label,'entry/'+i,'primary')+'</div>'+
    (d.entries.length?d.entries.map(e=>'<div class="timeline-entry '+(selected===e.id?'selected-stop':'')+'" id="stop-'+e.id+'" tabindex="-1"><div class="timeline-stop">'+
      (coverPreview(e.photo,'')||(!e.hideProviderPhoto&&e.sampleImage?'<img class="guide-cover" src="'+e.sampleImage+'" alt="" loading="lazy">':''))+
      row(e.title,[e.time,e.kind==='note'?'Note':e.address||'Place',e.guideNote].filter(Boolean).join(' · '),entryActions(e,i))+'</div>'+
      (trip?tripSessionCard(e,i):'')+'</div>').join(''):empty('Add a place, an experience, a recommendation, or a note.'))+'</section>';
}

const dayChoices = () => activePlan().days.map((_,i)=>[String(i),dayLabel(i)]);
const estimateAmount=e=>e?.amount!==undefined&&e.amount!==''?formatAmount(e.amount,e.currency)+' · '+(e.basis||'Whole plan'):'No estimate yet';
const formatAmount = (amount,currency) => new Intl.NumberFormat('en',{maximumFractionDigits:3}).format(Number(amount))+' '+currency;
function acrossDays(key, renderItem, emptyText){
  const entries = activePlan().days.map((d,i)=>({i,items:d[key]})).filter(d=>d.items.length);
  return entries.length ? entries.map(({i,items})=>'<section class="day-group"><h3>'+dayLabel(i)+'</h3>'+items.map(item=>renderItem(item,i)).join('')+'</section>').join('') : empty(emptyText);
}

function sectionPanel(){
  if(section==='Stays') return '<section class="panel"><div class="row spread lead"><div><h2>Stays</h2><small>See each stay once, from arrival through checkout.</small></div>'+btn('Add stay','stay','primary')+'</div>'+
    acrossDays('stays',(e,i)=>row(e.title,[e.address,e.checkout?'Check out '+e.checkout:'',e.notes].filter(Boolean).join(' · '),btn('Edit','edit-stay/'+e.id+'/'+i)),'Add a place to stay. You can search here directly.')+'</section>';
  if(section==='Transport') return '<section class="panel"><div class="row spread lead"><h2>Transport</h2>'+btn('Add leg','leg','primary')+'</div>'+
    acrossDays('legs',(e,i)=>row(e.from+' → '+e.to,[e.mode,e.minutes?e.minutes+' min':'',e.distance?e.distance+' km':'',e.notes].filter(Boolean).join(' · '),btn('Edit','edit-leg/'+e.id+'/'+i)),'Add how you get between places.')+'</section>';
  if(section==='Tips') return '<section class="panel"><div class="row spread lead"><h2>Tips</h2>'+btn('Add tip','tip','primary')+'</div><div class="fields">'+textarea('Advice for the whole Guide','advice',activePlan().advice)+'</div>'+
    acrossDays('tips',(e,i)=>row(e.title,[e.scope,e.notes].filter(Boolean).join(' · '),btn('Edit','edit-tip/'+e.id+'/'+i)),'Add a tip for a day or itinerary stop.')+'</section>';
  const totals = new Map();
  for(const e of activePlan().days.flatMap(d=>d.expenses)) {
    if (e.amount==='' || e.amount==null) continue;
    totals.set(e.currency,(totals.get(e.currency)||0)+Math.round(Number(e.amount)*1000));
  }
  const estimate=activePlan().estimate;
  return '<section class="panel stack"><div class="row spread"><div><h2>'+(trip?'Trip budget':'Budget')+'</h2><small>'+(trip?'Private organizer estimates':'Planning estimates for following this Guide')+'</small></div>'+btn('Add expense','expense','primary')+'</div>'+
    '<div class="estimate"><h3>'+(trip?'Organizer estimate':'Guide estimate')+'</h3>'+row(estimateAmount(estimate),estimate.tier,btn('Edit estimate','estimate'))+'</div>'+
    '<div><h3>Itemized expenses</h3><div class="row totals">'+([...totals].map(([code,n])=>'<span class="badge">'+formatAmount(n/1000,code)+'</span>').join('')||'<small>No expenses yet</small>')+'</div>'+
    '<small>Totals are shown by currency.</small>'+
    acrossDays('expenses',(e,i)=>row(e.title,[e.amount===''||e.amount==null?'Amount unknown':formatAmount(e.amount,e.currency),e.linkedLabel].filter(Boolean).join(' · '),btn('Edit','edit-expense/'+e.id+'/'+i)),'Add a known expense or record one with the amount unknown.')+'</div>'+(trip?'<div class="estimate"><h3>Estimated extra costs for guests</h3>'+
      row(trip.extraCosts?'Shown to guests':'No guest estimate yet',trip.extraCosts,btn('Edit guest estimate','trip-extra-costs'))+'</div>':'')+'</section>';
}
const mapViews=new WeakMap();
function mapView(){
  const record=activePlan();
  if(!mapViews.has(record))mapViews.set(record,{x:0,y:0,scale:1,day:'all',selected:''});
  return mapViews.get(record);
}
function visiblePoints(){
  const filter=mapView().day;
  return mapped().map((item,index)=>({item,index})).filter(({item})=>filter==='all'||String(item.day)===filter);
}
function fitMap(){
  const view=mapView(), points=visiblePoints().map(({item})=>item.point);
  if(!points.length){Object.assign(view,{x:0,y:0,scale:1});return;}
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const scale=Math.min(2.6,76/Math.max(1,right-left,bottom-top));
  Object.assign(view,{scale,x:(50-(left+right)/2)*scale,y:(50-(top+bottom)/2)*scale});
}
function showMapTransform(){
  const view=mapView();
  const stage=$('#guide-map-stage');
  if(stage)stage.style.transform='translate('+view.x+'%, '+view.y+'%) scale('+view.scale+')';
  const output=$('#map-zoom');
  if(output)output.textContent=Math.round(view.scale*100)+'%';
}
function moveMap(dx,dy){
  const view=mapView();view.x=Math.max(-145,Math.min(145,view.x+dx));view.y=Math.max(-145,Math.min(145,view.y+dy));showMapTransform();
}
function zoomMap(factor){
  const view=mapView(),next=Math.max(.7,Math.min(3.5,view.scale*factor));
  const ratio=next/view.scale;view.scale=next;
  view.x*=ratio;view.y*=ratio;showMapTransform();
}
function bindMap(){
  const viewport=$('#guide-map-viewport');if(!viewport)return;
  showMapTransform();
  let drag;
  viewport.addEventListener('pointerdown',event=>{
    if(event.target.closest('button')||event.button!==0)return;
    drag={x:event.clientX,y:event.clientY};
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointermove',event=>{
    if(!drag)return;
    moveMap((event.clientX-drag.x)/viewport.clientWidth*100,(event.clientY-drag.y)/viewport.clientHeight*100);
    drag={x:event.clientX,y:event.clientY};
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(event,()=>{drag=undefined;});
  viewport.addEventListener('keydown',event=>{
    if(event.target!==viewport)return;
    const pan={ArrowLeft:[9,0],ArrowRight:[-9,0],ArrowUp:[0,9],ArrowDown:[0,-9]}[event.key];
    if(pan){event.preventDefault();moveMap(...pan);}
    if(event.key==='+'||event.key==='-'){event.preventDefault();zoomMap(event.key==='+'?1.25:.8);}
  });
}
function map(){
  const view=mapView(), record=activePlan(), all=mapped(), groups=new Map(),points=visiblePoints();
  points.forEach(({item,index})=>{const key=item.point.join(',');const group=groups.get(key)||[];group.push({item,index});groups.set(key,group);});
  const chosen=groups.get(view.selected)||[];
  const route=record.locationMode==='multi'&&record.destinations?.length?'<ol class="route-preview">'+record.destinations.map(stop=>'<li>'+escapeText(stop.label)+'</li>').join('')+'</ol>':'';
  return '<section class="panel stack"><h2>'+(trip?'Trip map':'Guide map')+'</h2>'+route+
    (all.length?'<div class="guide-map"><div id="guide-map-viewport" tabindex="0" role="region" aria-label="Navigable itinerary map">'+
      '<div id="guide-map-stage" class="map-stage">'+[...groups].map(([key,group])=>{
        const {item,index}=group[0], many=group.length>1;
        return '<button class="marker '+(view.selected===key?'current':'')+'" style="left:'+item.point[0]+'%;top:'+item.point[1]+'%" data-action="map-stop/'+key+'" aria-label="'+escapeText(many?group.length+' visits at this location':item.title)+'">'+(many?group.length+'×':index+1)+'</button>';
      }).join('')+'</div></div><div class="map-overlay">'+select('Filter stops by day','mapDay',[['all','All days'],...dayChoices()],view.day)+
      '<div class="map-zoom-stack">'+btn('+','map-zoom-in').replace('data-action=', 'aria-label="Zoom in" data-action=')+
      btn('−','map-zoom-out').replace('data-action=', 'aria-label="Zoom out" data-action=')+
      btn('⌖','map-fit').replace('data-action=', 'aria-label="Fit stops" data-action=')+'</div></div>'+
      '<small class="map-credit">Illustrative map <output id="map-zoom" aria-label="Map zoom"></output></small>'+
      (chosen.length?'<div class="map-stop-card" aria-live="polite"><div class="row spread"><h3>Selected '+(chosen.length===1?'stop':'stops')+'</h3>'+btn('Close','map-clear','quiet')+'</div>'+
        chosen.map(({item,index})=>row(item.title,[dayLabel(item.day),item.time,item.address].filter(Boolean).join(' · '),btn('View in Plan','pin/'+index))).join('')+'</div>':'')+
      (!points.length?'<p class="map-empty">No mapped stops for this day.</p>':'')+'</div>':
      empty('Mapped places appear here after you add a stop.')+btn('Back to Plan','tab/Plan'))+'</section>';
}

const audienceName=()=>audiences.find(([value])=>value===guide.audience)?.[1]||'Only me';
function guideUrl(ownerPreview=false){
  const url=new URL(location.href);
  url.searchParams.set('guide',guide.previewId||'sample');
  url.searchParams.set('view',ownerPreview?'preview':guide.audience==='link'?'link':'public');
  if(!ownerPreview&&guide.audience==='link')url.searchParams.set('link',guide.linkId);
  return url.href;
}
function renderViewer(viewer){
  const params=new URLSearchParams(location.search), token=params.get('link');
  const access=params.get('guide')===(guide.previewId||'sample')&&!guide.deleted&&!guide.archived&&(viewer==='preview'||(viewer==='public'&&guide.audience==='public')||(viewer==='link'&&guide.audience==='link'&&guide.linkId&&token===guide.linkId));
  if(!access){app.innerHTML='<section class="panel"><h1>Guide unavailable</h1><p class="muted">Check the link or ask the author for access.</p></section>';return;}
  const action=viewer==='preview'?'':readerIconButton(readerHasSaved()?'Saved Guide':'Save Guide','reader-save',readerHasSaved()?'saved':'save')+readerIconButton('Create Trip from Guide','reader-copy','trip');
  renderPublicReader(guide,{kind:'Guide',actions:action,ownerPreview:viewer==='preview'});
}

function share(){
  const audience=guide.audience;
  const url=audience==='public'||(audience==='link'&&guide.linkId)?guideUrl():'';
  const qr=url&&window.guideQr?'<div class="share-qr">'+window.guideQr.svg(url)+btn('Download QR','download-qr')+'</div>':'';
  const invites=(guide.invitations||[]).map((invite,i)=>row(invite.email,invite.state==='revoked'?'Revoked':'Pending · demo only',
    invite.state==='revoked'?'':btn('Resend','resend-invite/'+i)+btn('Revoke','revoke-invite/'+i))).join('');
  return '<section class="panel stack"><div><h2>Share Guide</h2><small>Who can see this Guide?</small></div><div class="row">'+
    '<span class="badge">'+escapeText(audienceName())+'</span>'+btn(audience==='owner'?'Publish Guide':'Change visibility','visibility')+'</div>'+
    (audience==='owner'?empty('Only you can see this draft. Publish it to share with readers.'):audience==='invited'?
      '<div class="stack"><p>Only invited readers who accept can view this Guide.</p>'+btn('Invite by email','invite','primary')+(invites||empty('No invitations yet.'))+'<small>Invitations stay in this browser. The demo sends no email.</small></div>':
      (url?'<div class="fields">'+field('Guide URL','shareUrl',url,'url','readonly')+'<div class="row">'+btn('Copy link','copy-link','primary')+
      '<a href="'+escapeText(url)+'" target="_blank" rel="noopener">Open link</a></div></div>'+qr:empty('Create a viewer link to share this Guide.'))+
      (audience==='link'?'<div class="row">'+btn(url?'Rotate link':'Create link','issue-link')+(url?btn('Revoke link','revoke-link'):'')+'</div>':'')+
      '<small>Links and QR open this fixture in the browser where it was edited.</small>')+
    '<p id="share-note" role="status" class="muted">'+escapeText(shareStatus)+'</p></section>';
}
function needsMappedStop(audience){return guide.type==='itinerary'&&['public','link'].includes(audience);}
function requireDraftToRemove(){
  open('This is the last mapped stop','Review visibility','<p>Make this itinerary a draft before removing its last mapped stop.</p>',()=>{tab='Share';render();});
}
function visibility(choice){
  const draft=guide.audience==='owner';
  open(draft?'Publish Guide':'Guide visibility',draft?'Publish Guide':'Save visibility',
    select('Who can see this Guide?','audience',audiences,choice||(draft?'public':guide.audience))+
    '<p id="visibility-check" role="status" class="muted"></p><a href="'+escapeText(guideUrl(true))+'" target="_blank" rel="noopener">Preview Guide</a>',values=>{
      if(needsMappedStop(values.audience)&&!mapped().length)throw Error('Add at least one mapped stop before publishing this itinerary.');
      mutate(()=>{const previous=guide.audience;guide.audience=values.audience;
        if(previous==='link'&&guide.audience!=='link')guide.linkId='';
        if(previous!=='link'&&guide.audience==='link')guide.linkId=uid();
        shareStatus='Visibility saved.';tab='Share';
      });
    });
  const check=()=>{const value=form.elements.audience.value;
    $('#visibility-check').textContent=needsMappedStop(value)&&!mapped().length?
      'Add at least one mapped stop before publishing this itinerary.':visibilityImpact(guide.audience,value)+' Restricted connected items keep their existing access.';
    $('#submit').textContent=value==='owner'?'Make draft':draft?'Publish Guide':'Save visibility';
  };
  form.elements.audience.onchange=check;check();
}
function visibilityImpact(previous,next){
  if(previous===next)return 'The current audience will stay the same.';
  if(next==='owner')return 'The current share URL and QR will stop opening this page.';
  if(previous==='link')return 'The current viewer link and its QR will stop working.';
  if(next==='link')return 'Anyone with the new link or QR can open the page.';
  if(next==='invited')return 'Only people with accepted invitations can view this page.';
  return 'Anyone can open the public page.';
}
function shareMessage(text){shareStatus=text;if($('#share-note'))$('#share-note').textContent=text;}
function manage(){
  return '<section class="panel stack"><h2>Manage Guide</h2><div class="fields">'+field('Guide URL','slug',guide.slug,'text','pattern="[a-z0-9]+(-[a-z0-9]+)*"')+'</div>'+
    (guide.sourceUrl?'<div><h3>Related video or post</h3><a href="'+escapeText(relatedUrl(guide.sourceUrl))+'" target="_blank" rel="noopener noreferrer">Open related post</a></div>':'')+
    '<div class="guide-lifecycle stack"><h3>Guide lifecycle</h3><p class="muted">Archive pauses sharing and keeps the Guide available to restore. Trips copied from this Guide are independent.</p><div class="row">'+btn('Archive Guide','archive-guide')+btn('Delete permanently','delete-guide')+'</div></div></section>';
}
let onSubmit = () => {};
let nextDialog;
function openAfterSubmit(...args){nextDialog=args;}
function open(title, submit, fields, callback){
  $('#form-title').textContent=title;
  $('#form-fields').innerHTML='<div class="fields">'+fields+'</div>';
  $('#error').textContent='';
  $('#submit').textContent=submit;
  onSubmit=callback;
  if(!dialog.open)dialog.showModal();
  $('#form-fields').querySelector('input,textarea,select,button')?.focus();
}
form.addEventListener('submit', event=>{
  event.preventDefault();
  const values=Object.fromEntries(new FormData(form));
  try {
    onSubmit(values);
    if(nextDialog){const args=nextDialog;nextDialog=undefined;open(...args);}else dialog.close();
  }
  catch(error){ $('#error').textContent=error.message; }
});
dialog.addEventListener('click',event=>{if(event.target===dialog || event.target.closest('[data-close]'))dialog.close();});
const placeType=kind=>kind==='place'||kind==='manual';
function samplePhoto(item) {
  if (!item) return '';
  return item.sampleImage || (/Bali|Ubud|Tegalalang/i.test((item.label||item.title)+' '+(item.address||'')) ? 'bali-sample.jpg' : '');
}
function suggestionCards(items, label, attribute) {
  return '<section><small>'+label+'</small><div class="suggestion-cards">'+items.map((item,i)=>{
    const photo=samplePhoto(item);
    return '<button type="button" '+attribute+'="'+i+'">'+(photo?'<img src="'+photo+'" alt="">':'<span class="suggestion-placeholder" aria-hidden="true"></span>')+
      '<strong>'+escapeText(item.label||item.title)+'</strong><small>'+escapeText(item.detail||item.address)+'</small></button>';
  }).join('')+'</div></section>';
}
function placePicker(kind, entryDay=dayIndex, existing){
  const isStay=kind==='stay', isReference=kind==='reference';
  const choice=isReference?'reference':existing?.kind==='manual'?'manual':'place';
  let chosen=existing&&choice==='place'?existing:null;
  let pin=existing?.coordinates, photos=existing?.photos?.slice()??(existing?.photo?[existing.photo]:[]);
  let hiddenPhoto=Boolean(existing?.hideProviderPhoto), reading=false;
  let placeBeforeChange=chosen;
  const closeLabel=isStay?'Add stay':isReference?'Add related list':activePlan().type==='theme'?'Add item':'Add to '+dayLabel(entryDay);
  const types=isStay?[['place','Place'],['manual','Manual stay']]:isReference?[['reference','My lists']]:[['place','Place'],['experience','Experience'],['reference','My lists'],['manual','Manual place'],['note','Note']];
  open(existing?'Edit place':closeLabel,existing?'Done':closeLabel,
    (existing?'<input type="hidden" name="kind" value="'+choice+'">':select('Add','kind',types,choice))+
    locationInput('Search for a place','query','Search a place or paste coordinates','use-stop-location')+'<div id="results"></div><div id="chosen-place"></div>'+
    '<div id="entry-name" class="fields">'+field('Name','title',choice==='manual'?existing?.title:'','text','placeholder="e.g. Campuhan Ridge Walk"')+
    (!isReference?field('Address (optional)','address',choice==='manual'?existing?.address:'','text','placeholder="e.g. Ubud, Bali"'):'')+'<small id="pin-detail"></small></div>'+
    (!isReference?'<div id="place-photos" class="fields"><div id="stop-photo-preview"></div><label>Add your own photos<input type="file" name="stopPhoto" multiple accept="image/png,image/jpeg,image/webp"></label><small>The first uploaded photo appears on the timeline.</small></div>':'')+
    (isReference?'':isStay?select('Arrival day','day',dayChoices(),String(dayIndex))+select('Checkout day (optional)','checkout',[['','Unspecified'],...activePlan().days.map((_,i)=>dayLabel(i))])+textarea('Stay notes','notes'):
     select('Time (optional)','time',['','Morning','Afternoon','Evening','Night'],existing?.time)+textarea('Note for this stop (optional)','guideNote',existing?.guideNote).replace('<textarea ','<textarea placeholder="e.g. Go early for a quieter walk" ')),
    values=>{
      const type=values.kind;
      const title=(chosen?.title||values.title||'').trim();
      if(isReference&&!chosen)throw Error('Choose a related list.');
      if(isReference&&activePlan().references?.some(ref=>ref.title===title))throw Error('This list is already linked to the itinerary.');
      if(!title)throw Error(type==='note'?'Enter a note.':'Choose a result or add a place manually.');
      if(isStay&&values.checkout&&dayChoices().findIndex(([,label])=>label===values.checkout)<Number(values.day))throw Error('Checkout must be on or after arrival.');
      if(reading)throw Error('Wait for your photos to finish loading.');
      const coords=type==='manual'?pin:chosen?.coordinates;
      const image=['manual','place','experience','reference'].includes(type)?samplePhoto(chosen):'';
      const point=chosen?.point??(coords?[50,50]:undefined);
      if(existing?.point&&!point&&!trip&&needsMappedStop(guide.audience)&&mapped().length===1)throw Error('Make this itinerary a draft before removing its last mapped stop.');
      const item={id:existing?.id??uid(),title,time:values.time||'',kind:type,point,
        address:type==='manual'?values.address:chosen?.address,coordinates:coords,guideNote:values.guideNote||'',
        photos:placeType(type)?photos:[],photo:placeType(type)?photos[0]||'':'',sampleImage:image,hideProviderPhoto:hiddenPhoto};
      mutate(()=>{if(isReference)(activePlan().references??=[]).push(item);else if(isStay)activePlan().days[Number(values.day)].stays.push({...item,checkout:values.checkout,notes:values.notes});else if(existing)Object.assign(existing,item);else activePlan().days[entryDay].entries.push(item);});
    });
  const query=form.elements.query, kindField=form.elements.kind, results=$('#results');
  const updatePhotos=()=>{
    const preview=$('#stop-photo-preview');
    if(!preview)return;
    const image=samplePhoto(chosen);
    preview.innerHTML=(image?'<div class="photo-controls">'+(hiddenPhoto?'': '<img src="'+image+'" alt="">')+'<div><small>Sample place photo</small><button type="button" id="toggle-sample-photo">'+(hiddenPhoto?'Show photo':'Hide photo')+'</button></div></div>':'')+
      photos.map((photo,i)=>'<div class="photo-controls">'+coverPreview(photo,'Your photo '+(i+1))+'<div><small>'+(i===0?'Timeline photo':'Uploaded photo '+(i+1))+'</small>'+
      (i?'<button type="button" data-photo-first="'+i+'">Use on timeline</button>':'')+'<button type="button" data-photo-remove="'+i+'" aria-label="Remove photo '+(i+1)+'">Remove</button></div></div>').join('');
  };
  const useManual=(title='',coords)=>{
    if(kindField.type==='hidden'&&kindField.value!=='manual')kindField.value='manual';
    else if([...kindField.options??[]].some(option=>option.value==='manual'))kindField.value='manual';
    chosen=null;placeBeforeChange=null;pin=coords;form.elements.title.value=title;form.elements.address && (form.elements.address.value='');
    refresh();form.elements.title.focus();
  };
  function refresh(){
    const type=kindField.value, locationField=query.closest('.location-search');
    const manual=type==='manual', note=type==='note', place=['place','manual'].includes(type);
    const name=$('#entry-name');
    name.hidden=!manual&&!note;
    form.elements.title.closest('label').firstChild.textContent=note?'Note':'Name';
    form.elements.title.placeholder=note?'e.g. Leave time for lunch':'e.g. Campuhan Ridge Walk';
    if(form.elements.address)form.elements.address.closest('label').hidden=!manual;
    $('#pin-detail').textContent=manual&&pin?'Pinned at '+pin.lat+', '+pin.lng:'';
    locationField.hidden=Boolean(chosen)||note||manual;
    results.hidden=locationField.hidden;
    $('#use-stop-location').hidden=type!=='place';
    if(form.elements.guideNote)form.elements.guideNote.closest('label').hidden=note;
    if($('#place-photos'))$('#place-photos').hidden=!place||(!manual&&!chosen);
    const selection=$('#chosen-place');
    selection.hidden=!chosen&&!(manual&&existing)&&!placeBeforeChange;
    const selectedPhoto=hiddenPhoto?'':samplePhoto(chosen);
    selection.innerHTML=chosen?'<div class="place-selection">'+(selectedPhoto?'<img src="'+selectedPhoto+'" alt="">':'')+row(chosen.title,chosen.address,'<button type="button" id="change-place">Change</button>')+'</div>':
      manual&&existing?'<button type="button" id="change-place">Search for a different place</button>':placeBeforeChange?'<button type="button" id="keep-place">Keep original place</button>':'';
    if($('#change-place'))$('#change-place').onclick=()=>{query.value='';placeBeforeChange=chosen;chosen=null;kindField.value='place';refresh();query.focus();};
    if($('#keep-place'))$('#keep-place').onclick=()=>{chosen=placeBeforeChange;refresh();$('#change-place').focus();};
    updatePhotos();
    if(results.hidden)return;
    const value=query.value.trim(), point=type==='place'?pastedCoordinates(value):null;
    const list=(type==='experience'?library.filter(item=>item.address.startsWith('Experiences')):type==='reference'?(isReference?planLists:library):places)
      .filter(item=>(item.title+' '+item.address).toLowerCase().includes(value.toLowerCase()));
    if(point){
      results.innerHTML='<button type="button" class="list-choice" id="use-place-pin">Use this pin</button>';
      $('#use-place-pin').onclick=()=>useManual('',point);return;
    }
    results.innerHTML=(!value&&type==='place'?suggestionCards(list,'Suggested places · sample photos','data-pick'):
      list.map((item,i)=>'<button type="button" class="list-choice" data-pick="'+i+'">'+escapeText(item.title)+'<small>'+escapeText(item.address)+'</small></button>').join('')||'<p class="muted">No matching results.</p>')+
      (value&&type==='place'?'<button type="button" class="list-choice" id="manual-place-choice">Add “'+escapeText(value)+'” manually</button>':'');
    if($('#manual-place-choice'))$('#manual-place-choice').onclick=()=>useManual(value);
    results.querySelectorAll('[data-pick]').forEach(button=>button.onclick=()=>{chosen=list[Number(button.dataset.pick)];placeBeforeChange=null;hiddenPhoto=false;refresh();$('#change-place').focus();});
  }
  kindField.onchange=()=>{chosen=null;placeBeforeChange=null;pin=undefined;photos=[];hiddenPhoto=false;query.value='';form.elements.title.value='';refresh();};
  query.oninput=refresh;
  const locationButton=$('#use-stop-location');
  locationButton.onclick=()=>useLocationPoint((lat,lng)=>{if(dialog.open&&document.contains(locationButton))useManual('',{lat,lng});});
  if(form.elements.stopPhoto){
    const photoInput=form.elements.stopPhoto;
    $('#stop-photo-preview').onclick=event=>{
      const button=event.target.closest('button');if(!button)return;
      if(button.id==='toggle-sample-photo')hiddenPhoto=!hiddenPhoto;
      if(button.dataset.photoRemove!==undefined)photos.splice(Number(button.dataset.photoRemove),1);
      if(button.dataset.photoFirst!==undefined)photos.unshift(photos.splice(Number(button.dataset.photoFirst),1)[0]);
      if(button.id==='toggle-sample-photo')refresh();else updatePhotos();
    };
    photoInput.onchange=async event=>{
      const files=[...event.target.files];event.target.value='';
      if(!files.length||reading)return;
      if(photos.length+files.length>4||files.some(file=>!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>400000)){
        $('#error').textContent='Choose up to four PNG, JPEG, or WebP photos under 400 KB each.';return;
      }
      reading=true;
      try{
        const added=await Promise.all(files.map(file=>new Promise((resolve,reject)=>{
          const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(file);
        })));
        if(dialog.open&&document.contains(photoInput)){photos.push(...added);$('#error').textContent='';updatePhotos();}
      }catch{if(document.contains(photoInput))$('#error').textContent='Could not read your photos.';}
      finally{reading=false;}
    };
  }
  refresh();
}
function editors(kind, id, itemDay=dayIndex){
  let items, fields, item, label;
  const d=activePlan().days[itemDay];
  if(kind==='edit'){items=d.entries;label='entry';}
  if(kind==='stay'){items=d.stays;label='stay';}
  if(kind==='leg'){items=d.legs;label='transport leg';}
  if(kind==='expense'){items=d.expenses;label='expense';}
  if(kind==='tip'){items=d.tips;label='tip';}
  item=items.find(e=>e.id===id)||{};
  if(kind==='edit') fields=field('Name or note','title',item.title,'text','required')+
    select('Time','time',['','Morning','Afternoon','Evening','Night'],item.time);
  if(kind==='stay') fields=field('Stay name','title',item.title,'text','required')+select('Checkout day (optional)','checkout',[['','Unspecified'],...activePlan().days.map((_,i)=>dayLabel(i))],item.checkout)+textarea('Stay notes','notes',item.notes);
  if(kind==='leg') fields=field('From','from',item.from,'text','required')+field('To','to',item.to,'text','required')+
    select('Mode','mode',['Walk','Scooter','Car','Bus','Train','Boat','Flight','Other'],item.mode)+field('Minutes','minutes',item.minutes,'number','min="0"')+field('Distance in km','distance',item.distance,'number','min="0" step="any"')+textarea('Notes','notes',item.notes);
  if(kind==='expense') fields=field('Expense name','title',item.title,'text','required')+
    field('Amount','amount',item.amount,'number','min="0" step="any"')+select('Currency','currency',['IDR','USD','GBP','EUR','INR','KWD'],item.currency);
  if(kind==='tip') fields=field('Tip title','title',item.title,'text','required')+field('Applies to (optional)','scope',item.scope)+textarea('Advice','notes',item.notes);
  if(!id&&kind!=='edit')fields=select('Day','day',dayChoices(),String(dayIndex))+fields;
  open((id?'Edit ':'Add ')+label,id?'Done':'Add '+label,fields,values=>{
    if(kind==='stay'&&values.checkout&&dayChoices().findIndex(([,label])=>label===values.checkout)<itemDay)throw Error('Checkout must be on or after arrival.');
    if(kind==='leg'&&values.from.trim()===values.to.trim())throw Error('From and To must be different.');
    if(kind==='expense'&&values.amount.split('.')[1]?.length>(values.currency==='KWD'?3:2))throw Error('Check the decimal places for this currency.');
    mutate(()=>{if(id) Object.assign(item,values);else {const {day: targetDay,...entry}=values; const key={stay:'stays',leg:'legs',expense:'expenses',tip:'tips'}[kind]; activePlan().days[Number(targetDay)][key].push({id:uid(),...entry});}});
  });
}
function activate(action,trigger){
  const [cmd,arg,at]=action.split('/');
  if(handleReaderAction(cmd,arg,trigger))return;
  if(cmd!=='menu')dismissItineraryMenu('menu');
  if(cmd!=='entry-menu')dismissItineraryMenu('entry-menu');
  if(cmd==='entry-menu'){entryMenu=entryMenu===arg+'/'+at?'':arg+'/'+at;render();app.querySelector('[data-action="entry-menu/'+arg+'/'+at+'"]')?.focus();return;}
  if(cmd==='remove-entry'){
   const entries=activePlan().days[Number(at)].entries,index=entries.findIndex(e=>e.id===arg);
   if(index>=0&&!trip&&needsMappedStop(guide.audience)&&entries[index].point&&mapped().length===1){requireDraftToRemove();return;}
   if(index>=0)mutate(()=>{removedEntry={entries,index,item:entries.splice(index,1)[0]};});return;
  }
  if(cmd==='undo-entry'&&removedEntry){mutate(()=>{const {entries,index,item}=removedEntry;entries.splice(index,0,item);removedEntry=undefined;});return;}
  if(cmd==='tab'){if(trip)tripTab=arg;else tab=arg;render();return;}
  if(cmd==='section'){section=arg;render();return;}
  if(cmd==='day'){dayIndex=Number(arg);render();jumpToDay();return;}

  if(cmd==='entry'||cmd==='stay'){if(arg!==undefined)dayIndex=Number(arg);placePicker(cmd);return;}
  if(cmd==='menu'){dayIndex=Number(arg);menu=menu===arg?'':arg;render();app.querySelector('[data-action="menu/'+arg+'"]')?.focus();return;}
  if(cmd==='map-zoom-in'||cmd==='map-zoom-out'){zoomMap(cmd==='map-zoom-in'?1.25:.8);return;}
  if(cmd==='map-fit'){fitMap();showMapTransform();return;}
  if(cmd==='map-stop'||cmd==='map-clear'){mapView().selected=cmd==='map-stop'?arg:'';render();const heading=$('.map-stop-card h3')||$('#guide-map-viewport');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});heading.scrollIntoView({block:'nearest'});}return;}
  if(cmd==='pin'){const point=mapped()[Number(arg)];dayIndex=point.day;selected=point.id;if(trip)tripTab='Plan';else tab='Plan';section='Itinerary';render();
    const entry=document.getElementById('stop-'+point.id);entry?.scrollIntoView({block:'center'});entry?.focus({preventScroll:true});return;}
  if(cmd==='reorder-day'){reviewDayOrder(Number(arg),Number(at));return;}
  if(cmd==='choose-day'||cmd==='choose-swap'){chooseDayOrder(Number(arg),cmd==='choose-swap');return;}
  if(cmd==='add-day'){mutate(()=>{activePlan().days.push(blankDay());dayIndex=activePlan().days.length-1;});jumpToDay();document.querySelector('#day-card-'+dayIndex+' h2')?.focus();return;}
  if(['duplicate','remove-day','day-name'].includes(cmd))dayIndex=Number(arg);
  if(cmd==='duplicate'){mutate(()=>{const copy=structuredClone(day());copy.entries.forEach(e=>e.id=uid());activePlan().days.splice(++dayIndex,0,copy);});return;}
  if(cmd==='remove-day'&&!trip&&needsMappedStop(guide.audience)&&!mapped().some(item=>item.day!==dayIndex)){requireDraftToRemove();return;}
  if(cmd==='remove-day'){open('Remove '+dayLabel(dayIndex)+'?','Remove day','<p>This removes the day and its contents from this demo.</p>',()=>mutate(()=>{activePlan().days.splice(dayIndex,1);dayIndex=Math.max(0,dayIndex-1);}));return;}
  if(cmd==='day-name'){open('Rename '+dayLabel(dayIndex),'Done',field('Day name','title',day().title),v=>mutate(()=>day().title=v.title));return;}
  if(cmd==='trip'){createTrip(arg==='hub');return;}
  if(handleTripAction(cmd,arg,at))return;
  if(cmd==='estimate'){open(trip?'Organizer estimate':'Guide budget estimate','Done',field('Amount','amount',activePlan().estimate.amount,'number','min="0" step="any"')+
    select('Currency','currency',['IDR','USD','GBP','EUR','INR','KWD'],activePlan().estimate.currency)+select('Estimate basis','basis',['Whole plan','Per person'],activePlan().estimate.basis)+select('Budget tier','tier',['','Backpacker','Budget','Mid-range','Luxury','Ultra-luxury'],activePlan().estimate.tier)+
    (!trip?'<label class="budget-check"><input type="checkbox" name="share" '+(guide.estimate.share?'checked':'')+'>Show the estimate on the Guide page</label>':''),
    ({share,...values})=>{
      if(share&&!values.amount)throw Error('Set an estimate before showing it to readers.');
      mutate(()=>activePlan().estimate={...values,share:Boolean(share)});
    });return;}
  if(cmd==='reference'){placePicker('reference');return;}
  if(cmd==='remove-reference'){mutate(()=>activePlan().references.splice(Number(arg),1));return;}
  if(cmd==='edit'){editItineraryEntry(Number(at??dayIndex),arg);return;}
  if(cmd==='archive-guide'){open('Archive Guide?','Archive Guide','<p>Sharing will pause until you restore this Guide.</p>',()=>mutate(()=>guide.archived=true));return;}
  if(cmd==='restore-guide'){mutate(()=>{guide.archived=false;tab='Manage';});return;}
  if(cmd==='delete-guide'){
    open('Delete Guide permanently?','Delete permanently', '<p>This removes the Guide from this demo. Trips copied from it remain available.</p><p>Type <strong>'+escapeText(guide.title)+'</strong> to confirm.</p>'+field('Guide name','confirmation','','text','required autocomplete="off"'),values=>{
      if(values.confirmation!==guide.title)throw Error('Enter the Guide name exactly as shown.');
      mutate(()=>{guide={deleted:true,trips:guide.trips.map(t=>({...t,sourceTitle:guide.title}))};removedEntry=undefined;});
    });return;
  }
  if(cmd==='visibility'){visibility();return;}
  if(cmd==='copy-link'){navigator.clipboard.writeText(guideUrl()).then(()=>shareMessage('Link copied.'),()=>{
    app.querySelector('[name=shareUrl]')?.select();shareMessage('Copy the selected URL manually.');
  });return;}
  if(cmd==='download-qr'){const url=URL.createObjectURL(new Blob([window.guideQr.svg(guideUrl())],{type:'image/svg+xml'}));
    const link=document.createElement('a');link.href=url;link.download=guide.slug+'-qr.svg';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;}
  if(cmd==='issue-link'||cmd==='revoke-link'){const revoke=cmd==='revoke-link';
    open(revoke?'Revoke viewer link?':guide.linkId?'Rotate viewer link?':'Create viewer link?',revoke?'Revoke link':'Create link',
      '<p>'+(guide.linkId?'The previous link and its QR code will stop opening this Guide.':'Anyone with the new link can view this Guide.')+'</p>',
      ()=>mutate(()=>{guide.linkId=revoke?'':uid();shareStatus=revoke?'Viewer link revoked.':'New viewer link created.';}));return;}
  if(cmd==='invite'){open('Invite by email','Add invitation',field('Email address','email','','email','required placeholder="e.g. alex@example.com"')+
    '<small>This preview saves a sample invitation locally.</small>',values=>{
      const email=values.email.trim().toLowerCase(), invitations=guide.invitations||[];
      if(invitations.some(item=>item.email===email&&item.state==='pending'))throw Error('This email already has a pending invitation.');
      mutate(()=>{guide.invitations=[...invitations,{email,state:'pending'}];shareStatus='Sample invitation added.';});
    });return;}
  if(cmd==='resend-invite'){shareMessage('Resend preview. No email was sent.');return;}
  if(cmd==='revoke-invite'){mutate(()=>{guide.invitations[Number(arg)].state='revoked';shareStatus='Sample invitation revoked.';});return;}
  if(cmd==='cover'){editCover();return;}
  if(cmd==='details'){openGuideDetails(false);return;}
  if(['edit','leg','expense','tip'].includes(cmd)||cmd.startsWith('edit-'))editors(cmd==='edit'?cmd:cmd.replace('edit-',''),arg,at===undefined?dayIndex:Number(at));
}
app.addEventListener('click',event=>{
  const handle=event.target.closest('[data-drag-day]');
  if(handle){if(!suppressDragClick)chooseDayOrder(Number(handle.dataset.dragDay));return;}
  const button=event.target.closest('button[data-action]');
  if(button)activate(button.dataset.action,button);
});
function chooseDayOrder(from,swap=false){
  const choices=dayChoices().filter(([index])=>Number(index)!==from).map(([index,label])=>[
    index,label+(trip?.start?' · '+formatTripDay(addLocalDays(trip.start,Number(index))):'')
  ]);
  if(!choices.length)return;
  const action=swap?'Swap days':'Move day';
  open(action,'Review '+(swap?'swap':'move'),select(swap?'Swap with':'Move to','day',choices),values=>{
    reviewDayOrder(from,Number(values.day),swap,true);
  });
}
function reviewDayOrder(from,to,swap=false,afterSubmit=false){
  const record=activePlan();
  if(from===to||!record.days[from]||!record.days[to])return;
  const order=record.days.map((_,index)=>index);
  if(swap)[order[from],order[to]]=[order[to],order[from]];
  else order.splice(to,0,order.splice(from,1)[0]);
  const path=order.map((source,target)=>({source,target})).filter(({source,target})=>source!==target);
  const sessions=trip?path.flatMap(({source,target})=>record.days[source].entries.filter(item=>sessionConflict(trip,item,target)).map(item=>item.title)):[];
  const stayWarning=path.some(({source})=>record.days[source].stays.some(stay=>stay.checkout));
  const fields=path.map(({source,target})=>row(dayLabel(source)+' → '+dayLabel(target),
    [record.days[source].title,trip?.start?formatTripDay(addLocalDays(trip.start,target)):''].filter(Boolean).join(' · '))).join('')+
    (sessions.length?'<p class="empty">'+escapeText([...new Set(sessions)].join(', '))+' will need session review. The session dates stay the same.</p>':'')+
    (stayWarning?'<p class="empty">Review checkout days after moving stays. Existing checkout days stay in place.</p>':'')+
    '<p>The day’s stops, stays, transport, expenses and tips move together.</p>';
  const show=afterSubmit?openAfterSubmit:open;
  show(swap?'Review day swap':'Review day move',swap?'Swap days':'Move day',fields,()=>{
    mutate(()=>{
      const days=order.map(index=>record.days[index]);
      record.days=days;dayIndex=to;removedEntry=undefined;
      if(trip&&trip.admission!=='view'&&!canJoinTrip(trip))trip.admission='view';
    });
    jumpToDay();
    document.querySelector('#day-card-'+to+' [data-drag-day]')?.focus({preventScroll:true});
  });
}
let dayDrag,suppressDragClick=false;
app.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('[data-drag-day]');
  if(!handle||event.button!==0)return;
  dayDrag={handle,from:Number(handle.dataset.dragDay),y:event.clientY,pointer:event.pointerId};
  handle.setPointerCapture(event.pointerId);
});
app.addEventListener('pointermove',event=>{
  if(!dayDrag||dayDrag.pointer!==event.pointerId)return;
  if(!dayDrag.dragging&&Math.abs(event.clientY-dayDrag.y)<8)return;
  dayDrag.dragging=true;
  const card=document.elementFromPoint(event.clientX,event.clientY)?.closest('.timeline-day');
  if(dayDrag.card!==card){dayDrag.card?.removeAttribute('data-drop-day');dayDrag.card=card;card?.setAttribute('data-drop-day','true');}
  if(event.clientY<70)window.scrollBy(0,-18);
  if(event.clientY>window.innerHeight-70)window.scrollBy(0,18);
});
function finishDayDrag(event){
  if(!dayDrag||dayDrag.pointer!==event.pointerId)return;
  const drag=dayDrag;dayDrag=undefined;drag.card?.removeAttribute('data-drop-day');
  if(!drag.dragging)return;
  suppressDragClick=true;setTimeout(()=>{suppressDragClick=false;},0);
  if(event.type==='pointerup'&&drag.card)reviewDayOrder(drag.from,Number(drag.card.id.split('-').at(-1)));
}
app.addEventListener('pointerup',finishDayDrag);
app.addEventListener('pointercancel',finishDayDrag);
function itineraryMenuTrigger(kind){
  const id=kind==='menu'?menu:entryMenu;
  return id?app.querySelector('[data-action="'+kind+'/'+id+'"]'):null;
}
function dismissItineraryMenu(kind,restoreFocus=false){
  const trigger=itineraryMenuTrigger(kind);
  if(kind==='menu')menu='';else entryMenu='';
  trigger?.setAttribute('aria-expanded','false');
  trigger?.parentElement.querySelector('.popover')?.remove();
  if(restoreFocus)trigger?.focus();
}
function dismissOutside(target){
  for(const kind of ['menu','entry-menu']){
    const trigger=itineraryMenuTrigger(kind);
    if(trigger&&!trigger.parentElement.contains(target))dismissItineraryMenu(kind);
  }
}
document.addEventListener('pointerdown',event=>dismissOutside(event.target));
document.addEventListener('focusin',event=>dismissOutside(event.target));
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!dialog.open&&(entryMenu||menu)){
    event.preventDefault();
    dismissItineraryMenu(entryMenu?'entry-menu':'menu',true);
  }
});
app.addEventListener('input',event=>{if(event.target.name==='advice'){activePlan().advice=event.target.value;save();}});
app.addEventListener('change',event=>{
  const input=event.target;
  if(input.name==='headerAudience'){
    const choice=input.value, current=activePlan().audience;input.value=current;
    if(choice!==current){if(trip)tripVisibility(choice);else visibility(choice);}return;
  }
  if(input.name==='mapDay'){const view=mapView();view.day=input.value;view.selected='';fitMap();render();return;}
  if(input.name==='slug'){
    if(input.reportValidity()&&input.value){guide.slug=input.value;save();}
  }
});
const destinationSamples=[
 {id:'sample-ubud',label:'Ubud, Bali',detail:'Bali, Indonesia',lat:-8.5069,lng:115.2625},
 {id:'sample-sanur',label:'Sanur, Bali',detail:'Bali, Indonesia',lat:-8.6905,lng:115.2644},
 {id:'sample-sidemen',label:'Sidemen, Bali',detail:'Bali, Indonesia',lat:-8.4765,lng:115.4442},
 {id:'sample-kyoto',label:'Kyoto',detail:'Kyoto, Japan',lat:35.0116,lng:135.7681},
];
const monthNames='January February March April May June July August September October November December'.split(' ');
const categoryNames=['Nature','Culture','Food & drink','Adventure','Wellness','Family','History','Arts & crafts','Shopping','Nightlife'];
const toList=value=>Array.isArray(value)?value:String(value??'').split(',').map(part=>part.trim()).filter(Boolean);
function coverPreview(src,alt){
 return /^data:image\/(png|jpeg|webp);base64,/i.test(src??'')?'<img class="guide-cover" src="'+escapeText(src)+'" alt="'+escapeText(alt)+'">':'';
}
function guideCover(record){
  const custom=coverPreview(record.cover,record.coverAlt);
  const bali=/Bali/i.test(record.destination||'');
  return '<div class="guide-cover-panel">'+(custom||(bali?'<img class="guide-cover" src="bali-sample.jpg" alt="">':'<span class="cover-placeholder" aria-hidden="true"></span>'))+
    '</div>';
}
function coverToolbar(record,label){
  return '<div class="cover-toolbar">'+btn('<span aria-hidden="true">▧</span> <span>Cover</span>','cover').replace('data-action=', 'aria-label="Edit '+label+' cover" data-action=')+
    btn('Edit '+label+' details',label==='Trip'?'trip-details':'details')+
    select(label+' visibility','headerAudience',[['owner','Draft · Only me'],...audiences.slice(1)],record.audience)+'</div>';
}
function editCover(){
  const record=activePlan();
  let cover=record.cover??'', busy=false;
  open((trip?'Trip':'Guide')+' cover','Done','<p id="cover-image">'+coverPreview(cover,'')+'</p><label>Upload cover<input type="file" name="image" accept="image/png,image/jpeg,image/webp"></label><button type="button" id="remove-cover">Use default cover</button>',()=>{
    if(busy)throw Error('Wait for the image to finish loading.');
    mutate(()=>record.cover=cover);
  });
  $('#remove-cover').onclick=()=>{cover='';$('#cover-image').textContent='';};
  form.elements.image.onchange=event=>{
    const file=event.target.files[0];if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>900000){$('#error').textContent='Choose a PNG, JPEG, or WebP under 900 KB.';return;}
    busy=true;
    const reader=new FileReader();
    reader.onload=()=>{cover=String(reader.result);if(dialog.open&&form.elements.image===event.target)$('#cover-image').innerHTML=coverPreview(cover,'');busy=false;};
    reader.onerror=()=>{busy=false;$('#error').textContent='Could not read the cover.';};
    reader.readAsDataURL(file);
  };
}
function locationInput(label,name,placeholder,locateId){
 return '<div class="location-search">'+field(label,name,'','search','autocomplete="off" placeholder="'+placeholder+'"')+'<button type="button" id="'+locateId+'" title="Use my current location" aria-label="Use my current location">◎</button></div>';
}
function useLocationPoint(onPoint){
 if(!navigator.geolocation){$('#error').textContent='Location is unavailable. Paste coordinates instead.';return;}
 navigator.geolocation.getCurrentPosition(({coords})=>onPoint(coords.latitude,coords.longitude),()=>$('#error').textContent='Could not read your location. Paste coordinates instead.',{timeout:10000});
}
function pastedCoordinates(value){
 const parts=value.split(',').map(part=>part.trim());
 if(parts.length!==2)return null;
 try{return coordinatePair(parts[0],parts[1]);}catch{return null;}
}
function coordinatePair(lat,lng){
 if(!lat&&!lng)return null;
 if(!lat||!lng||!/^[-+]?\d+(?:\.\d+)?$/.test(lat)||!/^[-+]?\d+(?:\.\d+)?$/.test(lng)||Math.abs(Number(lat))>90||Math.abs(Number(lng))>180)throw Error('Enter both valid coordinates or leave both blank.');
 return {lat:Number(lat),lng:Number(lng)};
}
function relatedPostField(url){
  return field('Related reel or post (optional)','sourceUrl',url,'url','placeholder="https://www.instagram.com/reel/…"');
}
function relatedPost(url){
  return url?'<a class="related-post" href="'+escapeText(relatedUrl(url))+'" target="_blank" rel="noopener noreferrer">'+(/tiktok\.com|\/reels?\//i.test(url)?'Watch reel':'View related post')+'</a>':'';
}
function relatedUrl(value){
 if(!value?.trim())return '';
 let url;
 try{url=new URL(value);}catch{throw Error('Enter a full HTTPS link for the related post.');}
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Enter a public HTTPS link for the related post.');
 return url.href;
}
function openGuideDetails(creating){
 const prior=creating?{}:guide;
 let stops=(prior.destinations??(prior.destination?[{label:prior.destination,detail:'Manual destination'}]:[])).slice();
 let tags=toList(prior.tags);
 const categories=new Set(toList(prior.categories)), months=new Set(toList(prior.bestMonths));
 const picker=(label,name,custom=false)=>'<div class="chip-picker" data-picker="'+name+'">'+field(label,name+'Search','','search','autocomplete="off" placeholder="'+(custom?'Search or add tags':'Search '+label.toLowerCase())+'"')+'<div class="row chips" data-chips></div><div class="picker-results" data-options hidden></div></div>';
 const destination='<div id="destination-control">'+select('Destination type','locationMode',[['single','Single destination'],['multi','Multi-destination'],['none','No destination']],prior.locationMode??'single')+
  '<div id="destination-fields" class="fields">'+locationInput('Search destinations','destinationQuery','Search a destination or paste coordinates','use-destination-location')+'<div id="destination-results"></div><div id="selected-destinations"></div>'+
  '<div id="destination-pin-fields" class="fields" hidden>'+field('Name this pin','manualDestination','','text','placeholder="e.g. Central Ubud"')+'<button type="button" id="confirm-destination-pin">Use named pin</button></div></div></div>';
 let pendingPin;
 open(creating?'New Guide':'Guide details',creating?'Create draft':'Done',field('Guide name','title',prior.title,'text','required placeholder="e.g. Three days in Ubud"')+
  (creating?select('Guide type','type',[['itinerary','Itinerary'],['theme','Theme']],'itinerary'):textarea('Description','description',prior.description).replace('<textarea ','<textarea placeholder="What does this Guide help people explore?" '))+destination+
  (creating?'<div id="guide-length">'+field('Days','days','3','number','min="1" max="60" required')+'</div>':picker('Categories','categories')+picker('Best months to visit','months')+picker('Tags','tags',true)+relatedPostField(prior.sourceUrl)), 
  values=>{
   const type=creating?values.type:guide.type, mode=values.locationMode;
   const destinations=mode==='none'?[]:mode==='single'?stops.slice(0,1):stops;
   if(type==='itinerary'&&!destinations.length)throw Error('Select a destination or add one manually.');
   if(mode==='multi'&&destinations.length<2)throw Error('Add at least two destinations to your route.');
   const details={title:values.title.trim(),type,locationMode:mode,destinations,destination:destinations.map(stop=>stop.label).join(' → '),
    description:values.description??'',categories:[...categories],tags,sourceUrl:relatedUrl(values.sourceUrl),bestMonths:monthNames.filter(month=>months.has(month))};
   if(!details.title)throw Error('Enter a Guide name.');
   mutate(()=>{
    if(creating){guide={...details,previewId:uid(),slug:titleSlug(details.title),audience:'owner',trips:guide.trips||[],references:[],advice:'',estimate:{},
     days:Array.from({length:type==='theme'?1:Number(values.days)},blankDay)};tab='Plan';section='Itinerary';dayIndex=0;trip=null;selected='';shareStatus='';removedEntry=undefined;}
    else Object.assign(guide,details);
   });
  });
 const mode=form.elements.locationMode;
 const chooseDestination=stop=>{
  stops=mode.value==='multi'?[...stops,stop]:[stop];form.elements.destinationQuery.value='';pendingPin=undefined;
  $('#destination-pin-fields').hidden=true;form.elements.manualDestination.value='';$('#error').textContent='';refreshStops();form.elements.destinationQuery.focus();
 };
 const refreshStops=()=>{
  $('#destination-fields').hidden=mode.value==='none';
  $('#selected-destinations').innerHTML=stops.map((stop,i)=>'<div class="entry route-stop" data-route="'+i+'"><div><strong>'+escapeText(stop.label)+'</strong><small>'+escapeText(stop.detail)+'</small></div><div class="row">'+
    (mode.value==='multi'?'<button type="button" class="route-handle" data-handle="'+i+'" aria-label="Reorder '+escapeText(stop.label)+' with arrow keys" title="Drag to reorder">⠿</button>':'')+
    '<button type="button" data-remove="'+i+'" title="Remove destination" aria-label="Remove '+escapeText(stop.label)+'">🗑</button></div></div>').join('');
  const value=form.elements.destinationQuery.value.trim(), query=value.toLowerCase();
  const results=$('#destination-results'), point=pastedCoordinates(value);
  if(point){results.innerHTML='<button type="button" class="list-choice" id="use-destination-pin">Use this pin</button>';
   $('#use-destination-pin').onclick=()=>{pendingPin=point;$('#destination-pin-fields').hidden=false;form.elements.manualDestination.focus();};return;}
  const hits=destinationSamples.filter(stop=>(stop.label+' '+stop.detail).toLowerCase().includes(query)&&!stops.some(existing=>existing.id===stop.id));
  results.innerHTML=(!query&&hits.length?suggestionCards(hits,'Suggested destinations · sample photos','data-destination'):
    hits.map((stop,i)=>'<button type="button" class="list-choice" data-destination="'+i+'">'+escapeText(stop.label)+'<small>'+escapeText(stop.detail)+'</small></button>').join(''))+
    (value?'<button type="button" class="list-choice" id="destination-manual-choice">Add “'+escapeText(value)+'” manually</button>':'');
  if($('#destination-manual-choice'))$('#destination-manual-choice').onclick=()=>chooseDestination({id:uid(),label:value,detail:'Manual destination'});
  results.querySelectorAll('[data-destination]').forEach(button=>button.onclick=()=>chooseDestination(hits[Number(button.dataset.destination)]));
 };
 const refreshType=()=>{
  if(!creating)return;
  const themed=form.elements.type.value==='theme';
  $('#guide-length').hidden=themed;form.elements.days.disabled=themed;
  mode.options[2].disabled=!themed;
  if(!themed&&mode.value==='none')mode.value='single';
  refreshStops();
 };
 const metadata={categories:{available:categoryNames,selected:categories},months:{available:monthNames,selected:months},
  tags:{available:['Slow travel','Food','Nature','Family','Weekend'],selected:new Set(tags),custom:true}};
 function refreshPicker(root,show){
  const {available,selected,custom}=metadata[root.dataset.picker], input=root.querySelector('input'), q=input.value.trim();
  root.querySelector('[data-chips]').innerHTML=[...selected].map(label=>'<button type="button" class="badge" data-chip="'+escapeText(label)+'" aria-label="Remove '+escapeText(label)+'">'+escapeText(label)+' ×</button>').join('');
  const choices=available.filter(label=>!selected.has(label)&&label.toLowerCase().includes(q.toLowerCase()));
  if(custom&&q&&![...choices,...selected].some(label=>label.toLowerCase()===q.toLowerCase()))choices.push(q);
  const options=root.querySelector('[data-options]');
  options.hidden=!show||!choices.length;
  options.innerHTML=choices.map(label=>'<button type="button" class="list-choice" data-option="'+escapeText(label)+'">'+escapeText(label)+'</button>').join('');
 }
 function changePicker(root,add,label){
  const {selected}=metadata[root.dataset.picker]; if(add)selected.add(label);else selected.delete(label);
  tags=[...metadata.tags.selected];root.querySelector('input').value='';refreshPicker(root,false);root.querySelector('input').focus();
 }
 function moveStop(from,to){
  if(from===to||to<0||to>=stops.length)return;
  const [stop]=stops.splice(from,1);stops.splice(to,0,stop);refreshStops();
  $('#selected-destinations').querySelector('[data-handle="'+to+'"]')?.focus({preventScroll:true});
 }
 const routeList=$('#selected-destinations');
 routeList.onkeydown=event=>{
  const index=event.target.dataset.handle;if(index===undefined||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();moveStop(Number(index),Number(index)+(event.key==='ArrowDown'?1:-1));
 };
 routeList.onpointerdown=event=>{
  const handle=event.target.closest('[data-handle]');if(!handle||event.button!==0)return;
  const origin=Number(handle.dataset.handle);let held=event.pointerType==='mouse';
  const timer=setTimeout(()=>{held=true;handle.dataset.held='true';},280);
  handle.setPointerCapture(event.pointerId);
  handle.onpointerup=up=>{
   clearTimeout(timer);delete handle.dataset.held;handle.onpointerup=null;handle.onpointercancel=null;
   const row=document.elementFromPoint(up.clientX,up.clientY)?.closest('[data-route]');
   if(held&&row)moveStop(origin,Number(row.dataset.route));
  };
  handle.onpointercancel=()=>{clearTimeout(timer);delete handle.dataset.held;};
 };
 routeList.onclick=event=>{const index=event.target.closest('[data-remove]')?.dataset.remove;if(index!==undefined){stops.splice(Number(index),1);refreshStops();form.elements.destinationQuery.focus();}};
 $('#confirm-destination-pin').onclick=()=>{const name=form.elements.manualDestination.value.trim();
  if(!name){$('#error').textContent='Enter a destination name.';return;}
  chooseDestination({id:uid(),label:name,detail:'Pinned destination',...pendingPin});
 };
 mode.onchange=()=>{if(mode.value==='single')stops=stops.slice(0,1);refreshStops();};
 form.elements.destinationQuery.oninput=()=>{pendingPin=undefined;$('#destination-pin-fields').hidden=true;refreshStops();};
 if(creating)form.elements.type.onchange=refreshType;
 else form.querySelectorAll('[data-picker]').forEach(root=>{
  const input=root.querySelector('input');refreshPicker(root,false);
  input.onfocus=()=>refreshPicker(root,true);
  input.oninput=()=>refreshPicker(root,true);
  input.onkeydown=event=>{if(event.key==='Escape'){event.stopPropagation();refreshPicker(root,false);}
   if(event.key==='ArrowDown'){event.preventDefault();root.querySelector('[data-option]')?.focus();}
   if(event.key==='Enter'){const first=root.querySelector('[data-option]');if(first&&!root.querySelector('[data-options]').hidden){event.preventDefault();changePicker(root,true,first.dataset.option);}}};
  root.onfocusout=event=>{if(!root.contains(event.relatedTarget))refreshPicker(root,false);};
  root.onclick=event=>{const d=event.target.closest('button')?.dataset;if(d?.option)changePicker(root,true,d.option);if(d?.chip)changePicker(root,false,d.chip);};
 });
 $('#use-destination-location').onclick=()=>useLocationPoint((lat,lng)=>{
  if(!dialog.open||!$('#destination-control'))return;
  form.elements.destinationQuery.value=lat+', '+lng;refreshStops();$('#use-destination-pin')?.click();
 });

 refreshType();refreshStops();
}
function editItineraryEntry(index,id){
 const item=activePlan().days[index]?.entries.find(entry=>entry.id===id);if(!item)return;
 if(item.kind==='place'||item.kind==='manual'){placePicker('entry',index,item);return;}
 const isNote=item.kind==='note';
 open(isNote?'Edit note':'Edit linked item','Done',
  (isNote?textarea('Note','title',item.title):'<p><strong>'+escapeText(item.title)+'</strong><small>'+escapeText(item.address??'Linked from My lists')+'</small></p>')+
  (!isNote?textarea(trip?'Note in this Trip':'Note in this Guide','guideNote',item.guideNote):'')+(activePlan().type==='itinerary'?select('Time (optional)','time',['','Morning','Afternoon','Evening','Night'],item.time):''),
  values=>mutate(()=>{if(isNote)item.title=values.title.trim()||item.title;item.time=values.time??'';if(!isNote)item.guideNote=values.guideNote;}));
}
$('#hub').onclick=()=>{trip=null;tab='Hub';render();};
$('#new').onclick=()=>{removedEntry=undefined;openGuideDetails(true);};
if(tripReviewSample&&sample!=='summary-meeting-review'&&sample!=='public-pages-review'&&!new URLSearchParams(location.search).has('view')&&!new URLSearchParams(location.search).has('trip')){
  trip=guide.trips.find(item=>item.id===reviewTripId)||null;
}
render();
if(sample==='public-pages-review'&&new URLSearchParams(location.search).has('from-guide')&&!guide.deleted&&!guide.archived)createTrip(false);
