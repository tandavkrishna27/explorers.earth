'use strict';

let tripTab='Trip', tripBack='Trips';
const tripZones=new Set(['UTC','Asia/Makassar','Asia/Kolkata',...(Intl.supportedValuesOf?.('timeZone')||[])]);
function zoneField(zone){
  const choices=[...new Set([...tripZones,zone].filter(Boolean))].sort();
  const label=value=>value.replaceAll('_',' ').replaceAll('/',' / ');
  return field('Find a time zone','zoneSearch','','search','placeholder="Search by city, e.g. London" autocomplete="off"')+
    select('Trip time zone','zone',[['','Choose a time zone'],...choices.map(value=>[value,label(value)])],zone);
}
function bindZoneField(){
  const search=form.elements.zoneSearch, choice=form.elements.zone;
  const choices=[...choice.options].slice(1).map(option=>({value:option.value,label:option.textContent}));
  search.oninput=()=>{
    const selected=choice.value, term=search.value.trim().toLowerCase().replaceAll('_',' ');
    const visible=choices.filter(option=>option.label.toLowerCase().includes(term)||option.value===selected);
    choice.replaceChildren(new Option(visible.length?'Choose a time zone':'No matching time zones',''),
      ...visible.map(option=>new Option(option.label,option.value)));
    choice.value=selected;
    if(term&&visible.length===1)choice.value=visible[0].value;
  };
}
const admissions=[['view','View only'],['request','Request to join'],['open','Join']];
const sampleSessions=[
  {id:'may-1500',date:'2027-05-15',time:'15:00',organizer:'Ubud Clay Studio'},
  {id:'sunday-1500',date:'2027-06-13',time:'15:00',organizer:'Ubud Clay Studio'},
  {id:'monday-1000',date:'2027-06-14',time:'10:00',organizer:'Ubud Clay Studio'},
  {id:'july-1000',date:'2027-07-11',time:'10:00',organizer:'Ubud Clay Studio'}
];
const formatTripDay=date=>new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'));
const tripStatus=t=>t.endedEarly?'Ended early':t.cancelled?'Canceled':t.archived?'Archived':t.audience==='owner'||!t.audience?'Draft':audiences.find(([id])=>id===t.audience)?.[1];
const tripDates=t=>t.start?[t.start,t.end&&t.end!==t.start?t.end:''].filter(Boolean).join(' to '):'Dates to be decided';
const tripAdmission=t=>admissions.find(([id])=>id===t.admission)?.[1]||'View only';
const tripDateRange=t=>Boolean(t.start&&t.end&&t.zone);
const canJoinTrip=t=>tripDateRange(t)&&Boolean(t.time)&&!hasTripConflicts(t)&&!hasDayCountMismatch(t);
const hasDayCountMismatch=t=>Boolean(t.start&&t.end&&addLocalDays(t.start,t.days.length-1)!==t.end);
function hasTripConflicts(t){
  return t.days.some((day,index)=>day.entries.some(item=>sessionConflict(t,item,index)));
}
function sessionConflict(t,item,day){
  return Boolean(item.originalSessionDate||(item.sessionDate&&(!sessionFits(t,item.sessionDate)||item.sessionDate!==addLocalDays(t.start,day))));
}
function sessionFits(t,date){return tripDateRange(t)&&date>=t.start&&date<=t.end;}
function tripFields(t,creating=false){
  return (creating?field('Trip name','title',t.title,'text','required placeholder="e.g. Bali with friends"'):'')+'<div class="form-columns">'+field('Start date','start',t.start,'date')+field('End date','end',t.end,'date')+'</div>'+
    '<div class="form-columns">'+field('Departure time (optional)','time',t.time,'time')+
    zoneField(t.zone)+'</div>'+field('Group departure point (optional)','departureOrigin',t.departureOrigin,'text','placeholder="e.g. Hyderabad, India"');
}
function addLocalDays(date,days){
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
function tripDetails(values,dayCount=1){
  const {start,end,time}=values;
  let zone=values.zone.trim();
  if(zone){
    if(!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(zone))throw Error('Choose a named time zone.');
    try{zone=new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone;}
    catch{throw Error('Choose a valid time zone.');}
  }
  const title=values.title.trim();
  if(!title)throw Error('Enter a Trip name.');
  if(end&&!start)throw Error('Add a start date before the end date.');
  if(start&&end&&end<start)throw Error('The end date must be on or after the start date.');
  if(time&&(!start||!zone))throw Error('Choose a start date and time zone for the departure time.');
  return {title,start,end:end||(start?addLocalDays(start,Math.max(0,dayCount-1)):''),time,zone,departureOrigin:values.departureOrigin?.trim()||''};
}
function tripRows(items){
  return items.length?'<div class="trip-card-list">'+items.map(t=>row(t.title,tripDates(t)+' · '+tripStatus(t),btn('Open','open-trip/'+(t.id||guide.trips.indexOf(t))))).join('')+'</div>':empty('No Trips here yet.');
}
function renderHub(){
  const canOpen=!guide.archived&&!guide.deleted;
  app.innerHTML='<section class="hero"><h1>Guides &amp; Trips</h1><div class="row">'+btn('Create Trip','trip/hub','primary')+'</div></section>'+
    '<div class="stack viewer-plan">'+(canOpen?'<section class="panel"><h2>Guides</h2>'+row(guide.title,guide.audience==='owner'?'Draft':audienceName(),btn('Open Guide','open-guide'))+'</section>':'')+
    '<section class="panel"><h2>Trips</h2>'+tripRows(guide.trips||[])+'</section></div>';
}
function guideTrips(){
  const linked=(guide.trips||[]).filter(t=>t.sourceId===(guide.previewId||'sample')||!t.id);
  return '<section class="panel stack"><div class="row spread"><h2>Trips from this Guide</h2>'+btn('Create Trip','trip','primary')+'</div>'+tripRows(linked)+'</section>';
}
function createTrip(fromHub){
  const hasGuide=!guide.archived&&!guide.deleted;
  const guideType=hasGuide?'<p class="muted">'+escapeText(guide.title)+' · '+guide.days.length+' day'+(guide.days.length===1?'':'s')+'</p>':'';
  const choice=fromHub?select('Start with','source',[...(hasGuide?[['own','My Guide']]:[]),['saved','Saved public Guide'],['blank','Blank itinerary']],hasGuide?'own':'blank')+
    '<div id="trip-source-description"></div>':guideType+'<p class="muted">This makes an independent copy of your Guide.</p>';
  open('Create Trip','Create private draft',choice+tripFields({title:hasGuide?guide.title:'',zone:'Asia/Makassar'},true)+
    '<small>Dates can be added later.</small>',values=>{
      const mode=values.source||'own';
      const source=mode==='own'?guide:mode==='saved'?seed():null;
      const days=source?structuredClone(source.days):[blankDay()];
      const details=tripDetails(values,days.length);
      days.forEach(day=>day.entries.forEach(item=>{
        item.id=uid();
        if(item.sessionDate&&!sessionFits(details,item.sessionDate)){
          item.originalSessionDate=item.sessionDate;delete item.sessionDate;
        }
      }));
      mutate(()=>{
        trip={...details,id:uid(),type:'itinerary',audience:'owner',admission:'view',days,guests:[],team:[],
          sourceId:mode==='own'?guide.previewId||'sample':'',sourceTitle:mode==='saved'?'Maya’s Bali Guide':source?.title||'',
          destination:source?.destination||'',destinations:source?.destinations||[],locationMode:source?.locationMode,
          cover:source?.cover||'',description:source?.description||'',references:structuredClone((source?.references||[]).filter(item=>/list|picks/i.test(item.title))),estimate:structuredClone(source?.estimate||{}),advice:source?.advice||''};
        guide.trips.push(trip);
        tripBack=fromHub?'Hub':'Trips';resetTripView();
      });
    });
  bindZoneField();
  if(fromHub){
    const source=form.elements.source;
    source.onchange=()=>{
      form.elements.title.value=source.value==='own'?guide.title:source.value==='saved'?'Bali with Maya’s Guide':'';
      $('#trip-source-description').textContent=source.value==='own'?guide.title:
        source.value==='saved'?'Maya’s Bali Guide · sample public Guide':'Start with one empty day.';
    };
    source.onchange();
  }
}
function resetTripView(){
  tripTab='Trip';section='Itinerary';dayIndex=0;selected='';removedEntry=undefined;shareStatus='';
}
function renderTrip(){
  const locked=trip.archived||trip.cancelled;
  $('#new').hidden=true;
  const sections=locked?['Trip','Manage','Guests']:['Trip','Plan','Map','Share','Manage','Guests'];
  const content={Trip:tripOverview,Plan:plan,Map:map,Share:tripShare,Manage:tripManage,Guests:tripGuests};
  app.innerHTML='<div class="trail">'+btn(tripBack==='Hub'?'‹ Back to Guides &amp; Trips':'‹ Back to Guide','back')+
    '<output id="save-status" aria-live="polite">'+status+'</output></div>'+
    '<section class="hero guide-hero trip-hero">'+guideCover(trip)+(!locked?coverToolbar(trip,'Trip'):'')+
    '<div class="guide-hero-content">'+(locked?'<span class="badge">'+escapeText(tripStatus(trip))+'</span>':'')+
    '<h1>'+escapeText(trip.title)+'</h1><p class="muted">'+escapeText([trip.destination,tripDates(trip)].filter(Boolean).join(' · '))+'</p>'+
    tripHosts(trip)+'</div></section>'+
    toggles(sections,tripTab,'tab/','tabs','Trip workspace')+
    (removedEntry?'<div class="undo-bar" role="status">Entry removed '+btn('Undo','undo-entry')+'</div>':'')+
    content[sections.includes(tripTab)?tripTab:'Trip']();
}
function tripHostNames(t){
  return ['Organizer',...t.team.filter(person=>person.role==='Co-host'&&person.state==='Accepted').map(person=>person.displayName||'Co-host')];
}
const tripHosts=t=>readerHostStack(tripHostNames(t));
function tripSection(title,action,content){
  return '<section class="panel stack"><div class="row spread"><h2>'+title+'</h2>'+
    (!trip.archived&&!trip.cancelled?btn('Edit '+title.toLowerCase(),action,'quiet'):'')+'</div>'+content+'</section>';
}
const tripExpectations=[['included','What’s included'],['excluded','What’s excluded'],['optional','Optional activities'],['extraCosts','Estimated extra costs']];
function expectationRows(t){
  return tripExpectations.filter(([key])=>t[key]).map(([key,label])=>row(label,t[key])).join('');
}
function tripOverview(){
  const locked=trip.archived||trip.cancelled;
  const depart=row('Dates',tripDates(trip))+row('Departure time and zone',[trip.time,trip.zone].filter(Boolean).join(' · ')||'To be decided')+
    (trip.departureOrigin?row('Group departure point',trip.departureOrigin):'')+
    (hasDayCountMismatch(trip)?'<p class="empty">The date range and itinerary length differ. Review them before opening participation.</p>':'');
  const meeting=row('Meeting point',trip.meetingPoint||'To be announced',meetingMapLink(trip))+
    (trip.meetingPoint?row('Who sees it',trip.meetingVisibility==='public'?'Trip viewers':'Confirmed guests'): '')+
    (trip.meetingInstructions?row('Arrival instructions',trip.meetingInstructions):'');
  const confirmed=trip.guests.filter(g=>g.state==='Confirmed').length;
  const pending=trip.guests.filter(g=>g.state==='Requested').length;
  return '<div class="stack">'+tripSection('Trip summary','trip-details',
    row('Trip area',trip.destination||'To be decided')+
    row('Description',trip.description||'Add a short description of this Trip.')+relatedPost(trip.sourceUrl))+
    (!locked&&hasTripConflicts(trip)?tripDateNotice(trip):'')+
    '<div class="trip-overview-grid">'+tripSection('Departure','trip-departure',depart)+tripSection('Meeting details','trip-meeting',meeting)+
    tripSection('What to expect','trip-expectations',expectationRows(trip)||row('Trip expectations','Add what’s included, what guests arrange, and optional activities.'))+
    tripSection('Participation','trip-participation',row('How guests take part',tripAdmission(trip))+
      row('Guest limit',trip.capacity?String(trip.capacity):'No limit set')+row('Guests',confirmed+' confirmed · '+pending+' pending'))+'</div></div>';
}
function tripDateNotice(t){
  const pending=t.days.flatMap((day,index)=>day.entries.filter(item=>sessionConflict(t,item,index)))[0];
  if(!pending)return '';
  const date=pending.originalSessionDate||pending.sessionDate;
  const message=tripDateRange(t)?'The '+formatTripDay(date)+' session '+(sessionFits(t,date)?'no longer matches its itinerary day.':'is outside this Trip’s dates.'):'Set Trip dates before choosing a session.';
  return '<section class="panel stack"><p><strong>'+escapeText(pending.title)+'</strong> · '+escapeText(message)+'</p>'+
    '<div class="row">'+btn('Review in Plan','tab/Plan','quiet')+'</div></section>';
}
function meetingMapLink(t){
  if(!t.meetingCoordinates)return '';
  const {lat,lng}=t.meetingCoordinates;
  return '<a href="https://www.google.com/maps/search/?api=1&amp;query='+encodeURIComponent(lat+','+lng)+'" target="_blank" rel="noopener noreferrer">Open map</a>';
}

function tripSessionCard(item,day){
  if(item.title!=='Ubud pottery workshop')return '';
  const conflict=sessionConflict(trip,item,day);
  const session=sampleSessions.find(candidate=>candidate.id===item.sessionId||(!item.sessionId&&candidate.date===item.sessionDate));
  return '<div class="session-card row '+(conflict?'session-conflict':'')+'"><small>'+
    escapeText(conflict?(tripDateRange(trip)?'The '+formatTripDay(item.originalSessionDate||item.sessionDate)+' session '+(sessionFits(trip,item.originalSessionDate||item.sessionDate)?'no longer matches this day.':'is outside this Trip’s dates.'):'Choose Trip dates before setting a workshop session.'):
      session?formatTripDay(session.date)+' · '+session.time+' Bali time · '+session.organizer:'Unscheduled idea')+'</small>'+
    btn(item.sessionDate&&!conflict?'Change session':'Choose a session','trip-session/'+item.id+'/'+day,'quiet')+'</div>';
}
function sessionPicker(item,sourceDay){
  const compatible=sampleSessions.filter(option=>sessionFits(trip,option.date));
  const currentDate=trip.start?addLocalDays(trip.start,sourceDay):'';
  const keepIdea=()=>{delete item.sessionDate;delete item.originalSessionDate;delete item.sessionId;};
  if(!compatible.length){
    const actions=btn('Remove from Trip','remove-entry/'+item.id+'/'+sourceDay);
    open('Choose a session','Keep as an idea','<p>No sample sessions fit this Trip’s dates.</p><div class="row">'+actions+'</div>',()=>mutate(keepIdea));
    $('#form-fields').querySelector('[data-action]').onclick=()=>{
      dialog.close();activate('remove-entry/'+item.id+'/'+sourceDay);
    };
    return;
  }
  compatible.sort((a,b)=>Number(b.date===currentDate)-Number(a.date===currentDate)||a.date.localeCompare(b.date));
  const choices=compatible.map(option=>'<label class="session-option"><input type="radio" name="sessionId" value="'+option.id+'" required '+
    (option.id===item.sessionId?'checked':'')+'><span><strong>'+escapeText(formatTripDay(option.date)+' · '+option.time+' Bali time')+
    '</strong><small>'+escapeText(option.organizer+(option.date===currentDate?' · Same itinerary day':''))+'</small></span></label>').join('');
  open('Choose a session','Use session',choices+'<p id="session-move" role="status"></p>',values=>{
    const session=compatible.find(option=>option.id===values.sessionId);
    if(!session)throw Error('Choose a session.');
    let targetDay=0;
    while(targetDay<trip.days.length&&addLocalDays(trip.start,targetDay)!==session.date)targetDay++;
    if(targetDay>=trip.days.length)throw Error('Add this date to the itinerary before choosing the session.');
    mutate(()=>{
      if(sourceDay!==targetDay){
        const entries=trip.days[sourceDay].entries;
        trip.days[targetDay].entries.push(entries.splice(entries.indexOf(item),1)[0]);
      }
      item.sessionId=session.id;item.sessionDate=session.date;delete item.originalSessionDate;
      selected=item.id;dayIndex=targetDay;
    });
    document.getElementById('stop-'+item.id)?.scrollIntoView({block:'center'});
  });
  for(const input of form.querySelectorAll('input[name="sessionId"]')){
    input.onchange=()=>{
      const session=compatible.find(option=>option.id===input.value);
      $('#session-move').textContent=session.date===currentDate?'This keeps the workshop on its current day.':
        'This moves the workshop to '+formatTripDay(session.date)+'.';
      $('#submit').textContent=session.date===currentDate?'Use session':'Move workshop and use session';
    };
  }
}
function tripUrl(t){
  const url=new URL(location.href);
  for(const key of ['view','trip','link','guide'])url.searchParams.delete(key);
  url.searchParams.set('trip',t.id);
  if(t.audience==='link')url.searchParams.set('link',t.linkId);
  return url.href;
}
function tripShare(){
  const t=trip, url=t.audience==='public'||(t.audience==='link'&&t.linkId)?tripUrl(t):'';
  return '<section class="panel stack"><h2>Share Trip</h2>'+row('Who can see this Trip?',tripStatus(t),btn(t.audience==='owner'?'Publish Trip':'Change visibility','trip-visibility'))+
    (url?'<div class="fields">'+field('Trip URL','tripUrl',url,'url','readonly')+
     '<div class="row">'+btn('Copy link','trip-copy','primary')+'<a target="_blank" rel="noopener" href="'+escapeText(url)+'">Open guest view</a></div></div>'+
     (window.guideQr?'<div class="share-qr">'+window.guideQr.svg(url).replace('Guide link QR code','Trip link QR code')+btn('Download QR','trip-qr')+'</div>':''):'')+
    (t.audience==='link'?'<div class="row">'+btn(t.linkId?'Rotate link':'Create link','trip-link')+(t.linkId?btn('Revoke link','trip-revoke-link'):'')+'</div>':'')+
    (t.audience==='invited'?'<p>Use Guests to invite specific people.</p>'+btn('Open Guests','tab/Guests'):'')+
    (t.audience==='owner'?empty('Only you can see this draft. Publish when you’re ready to share.'):'<small>Preview links and QR use this browser’s demo data.</small>')+
    '<p id="share-note" role="status">'+escapeText(shareStatus)+'</p></section>';
}
function tripManage(){
  const controls=[];
  if(trip.archived)controls.push(btn('Restore Trip','trip-restore'));
  else {
    if(!trip.cancelled)controls.push(btn(tripUnderway(trip)?'End Trip early':'Cancel Trip','trip-cancel'));
    controls.push(btn('Archive Trip','trip-archive'));
  }
  if(tripDeletable(trip))controls.push(btn('Delete Trip','trip-delete'));
  const lifecycle=(trip.cancelled?empty(trip.endedEarly?'This Trip ended early.':'This Trip is canceled.'):'')+
    '<div class="row">'+controls.join('')+'</div>'+(!tripDeletable(trip)?'<small>Trips with confirmed participation, check-ins or bookings can be archived with their history.</small>':'');
  return '<div class="stack"><section class="panel stack"><h2>Manage Trip</h2>'+lifecycle+'</section>'+
    (!trip.archived&&!trip.cancelled?'<section class="panel stack"><div class="row spread"><h2>Team</h2>'+btn('Invite teammate','trip-team')+'</div>'+row('You','Organizer')+
    trip.team.map((g,i)=>row(g.name,g.role+' · '+g.state,g.state==='Invited'?btn('Preview acceptance','trip-team-accept/'+i)+btn('Revoke','trip-team-remove/'+i):g.state==='Accepted'?btn('Remove','trip-team-remove/'+i):'')).join('')+'</section>':'')+'</div>';
}
function tripDeletable(t){
  const history=t.hadConfirmedGuests||t.guests.some(g=>g.state==='Confirmed'||g.checkedIn||g.wasConfirmed)||t.bookingCount>0;
  return !history;
}
function tripUnderway(t){
  if(t.guests.some(guest=>guest.checkedIn))return true;
  if(!t.start||!t.time||!t.zone)return false;
  const format=new Intl.DateTimeFormat('en-CA',{timeZone:t.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const p=Object.fromEntries(format.formatToParts().map(part=>[part.type,part.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute>=t.start+'T'+t.time;
}
function tripGuests(){
  const guests=trip.guests;
  return '<section class="panel stack"><div class="row spread"><h2>Guests</h2>'+(!trip.cancelled&&!trip.archived?btn('Invite guest','trip-invite'):'')+'</div>'+
    '<small>Sample participation records stay in this browser.</small>'+
    (guests.length?guests.map((g,i)=>row(g.name,g.state+(g.checkedIn?' · Checked in':''),trip.cancelled||trip.archived?'':g.state==='Requested'?(tripFull(trip)?'':btn('Approve','trip-approve/'+i))+btn('Decline','trip-decline/'+i):
       g.state==='Invited'||g.state==='Confirmed'?btn('Remove','trip-remove/'+i)+(g.state==='Confirmed'&&!g.checkedIn?btn('Check in','trip-check-in/'+i):''):'')).join(''):empty('No guests or requests yet.'))+'</section>';
}
function tripFull(t){
  return Boolean(t.capacity&&t.guests.filter(g=>g.state==='Confirmed').length>=t.capacity);
}
function renderTripViewer(){
  $('#hub').hidden=true;
  const params=new URLSearchParams(location.search);
  const t=(guide.trips||[]).find(t=>t.id===params.get('trip'));
  const existing=t?.guests.find(g=>g.name==='Demo guest');
  if(t?.cancelled&&existing?.state==='Confirmed'){
    app.innerHTML='<section class="panel stack"><h1>'+escapeText(t.title)+'</h1><p role="status">'+(t.endedEarly?'This Trip ended early.':'This Trip was canceled.')+'</p><p>'+escapeText(t.changeNote||'')+'</p></section>';return;
  }
  const accessible=t&&!t.archived&&!t.cancelled&&(t.audience==='public'||(t.audience==='link'&&t.linkId&&t.linkId===params.get('link')));
  if(!accessible){app.innerHTML='<section class="panel"><h1>Trip unavailable</h1></section>';return;}
  const button=existing?.state==='Requested'||existing?.state==='Confirmed'?btn('Withdraw','guest-withdraw'):
    t.admission!=='view'&&canJoinTrip(t)&&!tripFull(t)?btn(tripAdmission(t),'guest-join','primary'):'';
  const meetingVisible=t.meetingVisibility==='public'||existing?.state==='Confirmed';
  const expectations=expectationRows({...t,extraCosts:''});
  const departure='<section class="panel reader-overview"><h2>Departure and meeting</h2>'+
    row('Departure',[t.departureOrigin,readerTripDates(t),t.time,t.zone].filter(Boolean).join(' · '))+
    row('Meeting point',meetingVisible&&t.meetingPoint?t.meetingPoint:t.meetingPoint?'Shared with confirmed guests':'To be announced',meetingVisible?meetingMapLink(t):'')+
    (meetingVisible&&t.meetingInstructions?row('Arrival instructions',t.meetingInstructions):'')+'</section>';
  const participation='<div class="reader-cover-join">'+(existing?'<span class="badge">'+escapeText(readerGuestStatus(existing.state))+'</span>':'')+
    (tripFull(t)&&t.admission!=='view'&&existing?.state!=='Confirmed'?'<span class="badge">Trip full</span>':'')+
    (t.admission==='view'?'<span class="badge">View only</span>':'')+button+'</div>';
  renderPublicReader(t,{kind:'Trip',meetingVisible,participation,departure,
    intro:expectations?'<section class="panel reader-overview"><h2>What to expect</h2>'+expectations+'</section>':'',
    notice:existing?.state==='Confirmed'&&t.scheduleChanged?'<p class="empty" role="status">The organizer updated the departure. Review the dates and time above.</p>':''});
  app.querySelector('[data-action^=guest-]')?.addEventListener('click',event=>{
    event.stopPropagation();
    const next=event.currentTarget.dataset.action==='guest-withdraw'?'Withdrawn':t.admission==='request'?'Requested':'Confirmed';
    const apply=()=>{
      if(next==='Confirmed'||existing?.state==='Confirmed')t.hadConfirmedGuests=true;
      if(existing)existing.state=next;else t.guests.push({name:'Demo guest',state:next});
      flushSave();render();
    };
    if(sample==='public-pages-review'&&event.currentTarget.dataset.action==='guest-join')readerSignIn(t.admission==='request'?'request to join':'join this Trip',apply);
    else apply();
  });
}
function tripVisibility(choice){
  const draft=trip.audience==='owner';
  open(draft?'Publish Trip':'Trip visibility',draft?'Publish Trip':'Save visibility',
    select('Who can see this Trip?','audience',audiences,choice||(draft?'public':trip.audience))+
    '<p id="trip-visibility-impact" role="status"></p><p>Participation: '+escapeText(tripAdmission(trip))+'</p>'+
    '<small>Change joining from the Participation card.</small>',values=>{
      if(values.audience!=='owner'&&trip.admission!=='view'&&!canJoinTrip(trip))throw Error('Set departure details and resolve itinerary date conflicts before opening participation.');
      mutate(()=>{const previous=trip.audience;trip.audience=values.audience;
        if(previous!==trip.audience)trip.linkId=trip.audience==='link'?uid():'';
        tripTab='Share';shareStatus='Visibility saved.';
      });
    });
  const check=()=>{
    const audience=form.elements.audience.value;
    $('#trip-visibility-impact').textContent=visibilityImpact(trip.audience,audience);
    $('#submit').textContent=audience==='owner'?'Make draft':draft?'Publish Trip':'Save visibility';
  };
  form.elements.audience.onchange=check;check();
}
function reviewDeparture(changes){
  const next={...trip,...changes};
  if(!['start','end','time','zone'].some(key=>trip[key]!==next[key])){
    mutate(()=>Object.assign(trip,changes));return;
  }
  const conflicts=hasTripConflicts(next);
  const pauses=trip.admission!=='view'&&!canJoinTrip(next);
  const preview=trip.start===next.start?'':trip.days.map((_,index)=>row('Day '+(index+1),
    (trip.start?formatTripDay(addLocalDays(trip.start,index)):'No date')+' → '+(next.start?formatTripDay(addLocalDays(next.start,index)):'No date'))).join('');
  const confirmed=trip.guests.filter(guest=>guest.state==='Confirmed').length;
  openAfterSubmit('Review departure change','Apply departure change',row('Current departure',tripDates(trip))+row('New departure',tripDates(next))+preview+
    '<p>Confirmed guests keep their places ('+confirmed+').'+(conflicts?' Fixed sessions keep their original dates. Review any conflicts in Plan.':'')+
    (pauses?' Joining will pause until the new departure and itinerary are ready.':'')+'</p>',()=>mutate(()=>{
      Object.assign(trip,changes,{scheduleChanged:true});if(pauses)trip.admission='view';
    }));
}
function handleTripAction(cmd,arg,at){
  if(cmd==='open-guide'){tab='Plan';render();return true;}
  if(cmd==='open-trip'){
    trip=guide.trips.find(t=>t.id===arg)||guide.trips[Number(arg)];
    if(!trip)return true;
    Object.assign(trip,{id:trip.id||uid(),type:'itinerary',audience:trip.audience||'owner',admission:trip.admission||'view',
      guests:trip.guests||[],team:trip.team||[],estimate:trip.estimate||{},advice:trip.advice||'',sourceTitle:trip.sourceTitle??guide.title,sourceId:trip.sourceId??(guide.previewId||'sample')});
    tripBack=tab==='Hub'?'Hub':'Trips';resetTripView();save();render();return true;
  }
  if(!trip)return false;
  if(cmd==='back'){trip=null;tab=guide.archived||guide.deleted?'Hub':tripBack;resetTripView();render();return true;}
  if(cmd==='trip-details'){
    open('Edit Trip details','Save details',field('Trip name','title',trip.title,'text','required')+textarea('Trip description','description',trip.description)+field('Trip area (optional)','destination',trip.destination,'text','placeholder="e.g. Ubud, Bali" aria-describedby="trip-area-help"')+'<small id="trip-area-help">A short label for where the trip takes place. Your itinerary and meeting point are set separately.</small>'+relatedPostField(trip.sourceUrl),values=>{
      if(!values.title.trim())throw Error('Enter a Trip name.');
      mutate(()=>Object.assign(trip,{title:values.title.trim(),description:values.description.trim(),destination:values.destination.trim(),sourceUrl:relatedUrl(values.sourceUrl)}));
    });return true;
  }
  if(cmd==='trip-departure'){
    if(arg==='day-one'){
      open('Change Day 1 date','Review date change',field('Day 1 date','start',trip.start,'date','required')+
        '<small>The remaining itinerary dates follow Day 1.</small>',values=>{
          const next={start:values.start,end:addLocalDays(values.start,trip.days.length-1)};
          reviewDeparture(next);
        });
      return true;
    }
    open('Edit departure','Save departure',tripFields(trip),values=>{
      reviewDeparture(tripDetails({...values,title:trip.title},trip.days.length));
    });
    const start=form.elements.start,end=form.elements.end;
    let previous=start.value;
    start.onchange=()=>{
      if(!start.value){end.value='';previous='';return;}
      if(!end.value)end.value=addLocalDays(start.value,trip.days.length-1);
      else if(previous)end.value=addLocalDays(end.value,Math.round((Date.parse(start.value)-Date.parse(previous))/86400000));
      previous=start.value;
    };
    bindZoneField();
    return true;
  }
  if(cmd==='trip-visibility'){tripVisibility();return true;}
  if(cmd==='trip-meeting'){
    editTripMeeting();
    return true;
  }
  if(cmd==='trip-extra-costs'){
    open('Estimated extra costs','Save guest estimate',textarea('Estimated extra costs for guests', 'extraCosts',trip.extraCosts)+
      '<small>Describe costs guests pay separately. This appears in What to expect.</small>',values=>mutate(()=>trip.extraCosts=values.extraCosts.trim()));return true;
  }
  if(cmd==='trip-expectations'){
    open('Edit what to expect','Save what to expect',tripExpectations.map(([key,label])=>textarea(label,key,trip[key])).join(''),
      values=>mutate(()=>Object.assign(trip,values)));return true;
  }
  if(cmd==='trip-participation'){
    open('Edit participation','Save participation',select('Participation','admission',admissions,trip.admission)+
      field('Guest limit (optional)','capacity',trip.capacity,'number','min="1" max="10000" step="1"'),values=>{
      const capacity=values.capacity?Number(values.capacity):null;
      if(values.admission!=='view'&&!canJoinTrip(trip))throw Error('Set the dates, departure time and zone, then check the itinerary length and dated Experiences.');
      if(capacity&&capacity<trip.guests.filter(guest=>guest.state==='Confirmed').length)throw Error('The limit must cover the guests already confirmed.');
      mutate(()=>Object.assign(trip,{capacity,admission:values.admission}));
    });return true;
  }
  if(cmd==='trip-session'||cmd==='trip-idea'){
    const item=trip.days[Number(at)].entries.find(e=>e.id===arg);
    if(cmd==='trip-idea')mutate(()=>{delete item.sessionDate;delete item.originalSessionDate;delete item.sessionId;});
    else sessionPicker(item,Number(at));
    return true;
  }
  if(cmd==='trip-copy'){navigator.clipboard.writeText(tripUrl(trip)).then(()=>shareMessage('Link copied.'),()=>{
    app.querySelector('[name=tripUrl]')?.select();shareMessage('Copy the selected URL manually.');});return true;}
  if(cmd==='trip-qr'){
    const url=URL.createObjectURL(new Blob([window.guideQr.svg(tripUrl(trip))],{type:'image/svg+xml'}));
    const a=document.createElement('a');a.href=url;a.download='trip-qr.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return true;
  }
  if(cmd==='trip-link'||cmd==='trip-revoke-link'){
    const revoke=cmd==='trip-revoke-link';
    open(revoke?'Revoke Trip link?':'Create a new Trip link?',revoke?'Revoke link':'Create link',
      '<p>Any previous viewer link and QR will stop working.</p>',()=>mutate(()=>{trip.linkId=revoke?'':uid();}));return true;
  }
  if(cmd==='trip-invite'||cmd==='trip-team'){
    const team=cmd==='trip-team';
    if(!team&&!canJoinTrip(trip)){open('Set departure details','Edit details','<p>Add a departure date, start time and zone, and resolve dated stops before inviting participants.</p>',()=>{tripTab='Trip';render();});return true;}
    open(team?'Invite teammate':'Invite guest','Add sample invitation',field('Email address','email','','email','required')+
      (team?select('Team role','role',['Co-host','Editor']):''),values=>{
      const list=team?trip.team:trip.guests;
      const name=values.email.trim().toLowerCase();
      if(list.some(person=>person.name===name&&person.state==='Invited'))throw Error('This address already has an invitation.');
      mutate(()=>list.push({name,role:values.role,state:'Invited'}));
    });return true;
  }
  if(cmd==='trip-approve'&&tripFull(trip)){open('Trip is full','Done','<p>Increase the guest limit or free a spot before approving another guest.</p>',()=>{});return true;}
  if(cmd==='trip-check-in'){mutate(()=>trip.guests[Number(arg)].checkedIn=true);return true;}
  const guestActions={'trip-approve':'Confirmed','trip-decline':'Declined','trip-remove':'Removed'};
  if(guestActions[cmd]){mutate(()=>{
    const guest=trip.guests[Number(arg)];
    if(guest.state==='Confirmed'||guestActions[cmd]==='Confirmed')trip.hadConfirmedGuests=true;
    guest.state=guestActions[cmd];
  });return true;}
  if(cmd==='trip-team-accept'){
    const person=trip.team[Number(arg)];
    if(person.role!=='Co-host'){mutate(()=>person.state='Accepted');return true;}
    open('Preview co-host acceptance','Accept sample invitation',field('Public host name','displayName','','text','required placeholder="e.g. Maya"'),values=>{
      if(!values.displayName.trim())throw Error('Enter a public host name.');
      mutate(()=>Object.assign(person,{displayName:values.displayName.trim(),state:'Accepted'}));
    });return true;
  }
  if(cmd==='trip-team-remove'){mutate(()=>trip.team[Number(arg)].state='Revoked');return true;}
  if(cmd==='trip-restore'){mutate(()=>{trip.archived=false;trip.audience='owner';trip.admission='view';trip.linkId='';tripTab='Trip';});return true;}
  if(cmd==='trip-delete'){
    if(!tripDeletable(trip))return true;
    open('Delete Trip permanently?','Delete Trip','<p>Type <strong>'+escapeText(trip.title)+'</strong> to remove this Trip and close its links.</p>'+
      field('Trip name','confirmation','','text','required autocomplete="off"'),values=>{
        if(values.confirmation!==trip.title)throw Error('Enter the Trip name exactly as shown.');
        if(!tripDeletable(trip))throw Error('This Trip has guest or booking history. Archive it instead.');
        mutate(()=>{if(trip.id===reviewTripId)guide.removedReviewTrip=true;guide.trips=guide.trips.filter(item=>item.id!==trip.id);trip=null;tab=tripBack;resetTripView();});
      });return true;
  }
  if(cmd==='trip-archive'&&!trip.cancelled&&!tripDeletable(trip)){
    open('Close this Trip before archiving','Done','<p>Cancel this Trip or end it early first, so its guest record has an outcome.</p>',()=>{});return true;
  }
  if(cmd==='trip-cancel'||cmd==='trip-archive'){
    const cancel=cmd==='trip-cancel';
    const early=cancel&&tripUnderway(trip), action=early?'End Trip early':cancel?'Cancel Trip':'Archive Trip';
    const fields=cancel?'<p>Joining will close and the roster stays available. Affected guest records: '+trip.guests.filter(g=>['Confirmed','Requested','Invited'].includes(g.state)).length+'.</p>'+textarea('Message to guests (optional)','changeNote'):'<p>Guest access and joining will close in this demo.</p>';
    open(action+'?',action,fields,values=>mutate(()=>{
      if(cancel)Object.assign(trip,{cancelled:true,endedEarly:early,admission:'view',changeNote:values.changeNote.trim()});else trip.archived=true;
      tripTab='Trip';
    }));return true;
  }
  return false;
}

window.addEventListener('storage',event=>{
  if(event.key!==key||!event.newValue)return;
  const id=trip?.id;
  const previous=trip||guide;
  guide=JSON.parse(event.newValue);
  trip=id?guide.trips.find(t=>t.id===id)||null:null;
  if(mapViews.has(previous))mapViews.set(trip||guide,mapViews.get(previous));
  if(!dialog.open)render();
});

function editTripMeeting(){
  let coordinates=trip.meetingCoordinates;
  const fields=field('Search for a place or paste coordinates','meetingSearch','','search','placeholder="e.g. Ubud Palace or -8.50, 115.26" autocomplete="off"')+
    '<div id="meeting-suggestions"></div>'+field('Meeting point name','meetingPoint',trip.meetingPoint,'text','placeholder="Leave blank to announce later"')+
    '<div id="meeting-pin"></div>'+textarea('Arrival instructions','meetingInstructions',trip.meetingInstructions)+
    select('Who sees these details?','meetingVisibility',[['confirmed','Confirmed guests'],['public','Trip viewers']],trip.meetingVisibility||'confirmed');
  open('Edit meeting details','Save meeting details',fields,({meetingPoint,meetingInstructions,meetingVisibility})=>{
    if(form.elements.meetingSearch.value.trim())throw Error('Select a place or pin, or clear the search.');
    if(coordinates&&!meetingPoint.trim())throw Error('Name the meeting point or clear the pin.');
    mutate(()=>Object.assign(trip,{meetingPoint:meetingPoint.trim(),meetingInstructions:meetingInstructions.trim(),meetingVisibility,meetingCoordinates:coordinates}));
  });
  const search=form.elements.meetingSearch, name=form.elements.meetingPoint;
  function pin(){
    const root=$('#meeting-pin');
    root.innerHTML=coordinates?'<div class="row"><small>Selected map pin</small>'+meetingMapLink({meetingCoordinates:coordinates})+
      '<button type="button" id="clear-meeting-pin">Clear pin</button></div>':'';
    const clear=$('#clear-meeting-pin');
    if(clear)clear.onclick=()=>{coordinates=undefined;pin();search.focus();};
  }
  search.oninput=()=>{
    const query=search.value.trim();
    const point=pastedCoordinates(query);
    const matches=query&&!point?places.filter(place=>(place.title+' '+place.address).toLowerCase().includes(query.toLowerCase())):[];
    const suggestions=$('#meeting-suggestions');
    suggestions.innerHTML=point?'<button class="list-choice" type="button" data-meeting-pin>Use this pin</button>':
      matches.map((place,i)=>'<button class="list-choice" type="button" data-meeting-place="'+i+'">'+escapeText(place.title)+'</button>').join('')+
      (query&&!matches.length?'<button class="list-choice" type="button" data-meeting-manual>Use “'+escapeText(query)+'” without a pin</button>':'');
    suggestions.querySelectorAll('button').forEach(button=>button.onclick=()=>{
      const place=matches[Number(button.dataset.meetingPlace)];
      coordinates=point||place?.coordinates;
      name.value=place?.title||(point?'':query);
      search.value='';suggestions.textContent='';pin();name.focus();
    });
  };
  pin();
}
