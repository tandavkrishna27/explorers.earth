'use strict';
let readerPanel='journey',readerDay='all',readerMessage='',readerMapItems=[],readerStops=[];
const readerKey=()=>key+'-guest';
function readerState(){
  try{return JSON.parse(localStorage.getItem(readerKey()))||{};}catch{return {};}
}
function updateReader(patch){
  const state={...readerState(),...patch};
  localStorage.setItem(readerKey(),JSON.stringify(state));
}
const readerHasSaved=()=>readerState().savedId===(guide.previewId||'sample');
function readerSignIn(action,callback){
  if(readerState().signedIn){callback();return;}
  open('Continue with Google','Continue as sample guest','<p>Sign in to '+escapeText(action)+
    '. The demo returns you to this page.</p><small>Sample sign-in. No Google account is used.</small>',()=>{
    updateReader({signedIn:true});callback();
  });
}
function readerHref(view, tripId=reviewTripId){
  const url=new URL(location.href);
  for(const param of ['guide','view','trip','link','preview','tab','from-guide'])url.searchParams.delete(param);
  if(view==='guide'){url.searchParams.set('guide',guide.previewId||'sample');url.searchParams.set('view','public');}
  if(view==='trip')url.searchParams.set('trip',tripId);
  if(view==='saved'||view==='timeline'){url.searchParams.set('preview','guest');url.searchParams.set('tab',view);}
  return url.href;
}
const readerLink=(view,tripId)=>escapeText(readerHref(view,tripId));
function readerNav(kind){
  if(sample!=='public-pages-review')return kind==='Guide'?'<a href="'+readerLink('editor')+'">Back to editor</a>':'';
  return '<nav class="reader-links" aria-label="Demo pages">'+[
    ['guide','Public Guide'],['trip','Public Trip'],['saved','Saved'],['timeline','Timeline'],['editor','Organizer demo']
  ].map(([page,label])=>'<a href="'+readerLink(page)+'">'+label+'</a>').join('')+'</nav>';
}
function readerBudgetVisible(record,kind){
  return kind==='Guide'&&record.estimate?.share===true&&record.estimate.amount!==undefined&&record.estimate.amount!=='';
}
function readerIcon(name){
  const paths={save:'M6 4h12v16l-6-4-6 4z',saved:'M6 4h12v16l-6-4-6 4z',trip:'M5 7h14v13H5z M9 7V4h6v3 M12 10v7 M8.5 13.5h7',journey:'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z M9 4v14 M15 6v14',details:'M12 11v6 M12 7h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',transport:'M5 7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10H5z M5 12h14 M7 17v2 M17 17v2 M8 15h.01 M16 15h.01',stay:'M4 18V5 M4 15h16v3 M4 10h5v5 M9 9h7a4 4 0 0 1 4 4v2',share:'M12 15V3 M8 7l4-4 4 4 M6 11H5v9h14v-9h-1',tips:'M9 17h6 M10 20h4 M9 15c0-2-3-2-3-6a6 6 0 0 1 12 0c0 4-3 4-3 6'};
  return '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="'+(name==='saved'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
function readerIconButton(label,action,icon){
  return '<button class="reader-icon" aria-label="'+label+'" title="'+label+'" data-action="'+action+'">'+readerIcon(icon)+'</button>';
}
function readerPhoto(item){
  const photos={ridge:'ridge',rice:'terraces',pottery:'pottery',temple:'temple',gajah:'temple'};
  const scene=sample==='public-pages-review'&&photos[item.id];
  if(item.photo)return coverPreview(item.photo,'');
  if(item.hideProviderPhoto)return '';
  const src=scene?'reader-'+scene+'.jpg':item.sampleImage;
  return src?'<img class="reader-photo" src="'+escapeText(src)+'" alt="" loading="lazy">':'';
}
function readerStory(item,isTrip){
  const timing=[item.time,isTrip&&item.sessionDate?formatTripDay(item.sessionDate):'',item.address,item.guideNote].filter(Boolean).join(' · ');
  const image=readerPhoto(item);
  if(!readerStopKind(item))return '<div class="reader-compact">'+row(item.title,timing)+'</div>';
  const index=readerStops.push(item)-1;
  return '<button type="button" class="reader-story reader-stop-card'+(image?'':' reader-compact')+'" data-action="reader-stop/'+index+'" aria-label="'+escapeText('Open '+item.title)+'">'+
    (image?'<span class="reader-story-image">'+image+'</span>':'')+'<span class="reader-story-caption"><strong>'+escapeText(item.title)+'</strong>'+
    (timing?'<small>'+escapeText(timing)+'</small>':'')+'</span></button>';
}
const readerStopKind=item=>['place','manual'].includes(item.kind)?'Place':
  item.kind==='reference'&&/^Experiences\b/i.test(item.address||'')?'Experience':'';
function readerInfo(title,content,trigger=document.activeElement){
  const modal=document.createElement('dialog');
  modal.className='reader-info';
  modal.setAttribute('aria-label',title);
  modal.innerHTML='<div class="reader-info-content"><div class="row spread"><h2>'+escapeText(title)+'</h2><button type="button" data-info-close autofocus>Close</button></div>'+content+'</div>';
  modal.querySelector('[data-info-close]').addEventListener('click',()=>modal.close());
  modal.addEventListener('close',()=>{modal.remove();trigger?.focus({preventScroll:true});},{once:true});
  app.append(modal);
  modal.showModal();
  return modal;
}
function viewReaderStop(item,trigger){
  if(!item)return;
  const kind=readerStopKind(item);
  if(!kind)return;
  const image=readerPhoto(item);
  const when=[item.time,item.sessionDate&&formatTripDay(item.sessionDate)].filter(Boolean).join(' · ');
  const coords=item.coordinates;
  const directions=kind==='Place'&&coords&&Number.isFinite(coords.lat)&&Number.isFinite(coords.lng)?
    '<a href="https://www.google.com/maps/search/?api=1&amp;query='+encodeURIComponent(coords.lat+','+coords.lng)+'" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>':'';
  readerInfo(item.title,'<small>'+kind+'</small>'+image+
    (item.address?'<p>'+escapeText(item.address)+'</p>':'')+(when?'<p>'+escapeText(when)+'</p>':'')+
    (item.guideNote?'<p class="plain">'+escapeText(item.guideNote)+'</p>':'')+directions,trigger);
}
function shareReaderPage(trigger){
  const url=location.href;
  const modal=readerInfo('Share this page','<label>Page link<input type="url" readonly value="'+escapeText(url)+'"></label><button type="button" data-copy-page>Copy link</button><p role="status"></p>',trigger);
  modal.querySelector('[data-copy-page]').addEventListener('click',async()=>{
    const status=modal.querySelector('[role=status]');
    try{await navigator.clipboard.writeText(url);status.textContent='Link copied.';}
    catch{modal.querySelector('input').select();status.textContent='Select and copy the page link.';}
  });
}
function readerGuestStatus(state){return state==='Requested'?'Request sent':state;}
const readerSections={journey:'Journey',details:'Details',transport:'Transport',stay:'Stay',tips:'Tips'};
const practicalEntries={transport:'legs',stay:'stays',tips:'tips'};
function readerLegSummary(leg){
  return [leg.mode,leg.distance?leg.distance+' km':'',leg.minutes?leg.minutes+' min':''].filter(Boolean).join(' · ');
}
function readerPracticalRow(panel,item,undated){
  if(panel==='transport')return row(item.from+' → '+item.to,[readerLegSummary(item),item.notes].filter(Boolean).join(' · '));
  if(panel==='stay')return row(item.title,[item.address,!undated&&item.checkout?'Check out '+item.checkout:'',item.notes].filter(Boolean).join(' · '));
  return row(item.title,item.notes);
}
function readerThemeHeading(title,fallback){
  return title?.trim().replace(/^Day \d+(?::\s*|\s+|$)/i,'').trim()||fallback;
}
function readerDayDetails(day,index,label,safeEntries,isTrip,undated){
  const entries=safeEntries(day);
  const stories=entries.map((item,position)=>{
    const previous=entries[position-1];
    const leg=previous&&(day.legs||[]).find(leg=>leg.from===previous.title&&leg.to===item.title);
    const hint=leg&&readerLegSummary(leg);
    return (hint?'<div class="reader-leg">'+readerIcon('transport')+'<span>'+escapeText(hint)+'</span></div>':'')+readerStory(item,isTrip);
  }).join('');
  const title=undated?readerThemeHeading(day.title,'Items'):(day.title||'Day '+(index+1));
  return '<section class="reader-day" data-reader-day="'+index+'"><div class="reader-day-header">'+
    (label?'<small>'+escapeText(label)+'</small>':'')+'<h2>'+escapeText(title)+
    '</h2></div><div class="reader-stories">'+(stories||empty(undated?'No items yet.':'Nothing planned for this day yet.'))+'</div></section>';
}
function renderPublicReader(record,options){
  $('#hub').hidden=true;
  $('#new').hidden=true;
  const {kind,actions='',participation='',departure='',intro='',notice='',meetingVisible=false,ownerPreview=false}=options;
  document.title=record.title+' · Explorers.earth';
  readerStops=[];
  const isTrip=kind==='Trip', allDays=record.days.map((day,index)=>({day,index}));
  const undated=!isTrip&&record.type==='theme';
  if(undated)readerDay='all';
  const safeEntries=day=>day.entries.filter(item=>!isTrip||!item.confirmedOnly||meetingVisible);
  const shortDay=index=>isTrip&&record.start?formatTripDay(addLocalDays(record.start,index)):'Day '+(index+1);
  const dayTitle=index=>undated?'':isTrip&&record.start?'Day '+(index+1)+' · '+shortDay(index):shortDay(index);
  readerMapItems=allDays.flatMap(({day,index})=>safeEntries(day).filter(item=>item.point).map(item=>({item,index,label:dayTitle(index)})));
  const budget=readerBudgetVisible(record,kind)?'<section class="panel reader-overview"><h2>Guide estimate</h2><p>'+escapeText(estimateAmount(record.estimate))+'</p></section>':'';
  const details=departure+intro+notice+budget;
  const tabs=Object.keys(readerSections).filter(panel=>panel==='journey'||(panel==='details'?details:
    (panel==='tips'&&record.advice)||allDays.some(({day})=>day[practicalEntries[panel]]?.length)));
  if(!tabs.includes(readerPanel))readerPanel='journey';
  const panels='<div class="reader-main-nav" role="group" aria-label="Page sections">'+tabs.map(panel=>
    '<button type="button" data-action="reader-panel/'+panel+'" aria-label="'+readerSections[panel]+'" aria-pressed="'+(panel===readerPanel)+'">'+
    readerIcon(panel)+'<span>'+readerSections[panel]+'</span></button>').join('')+'</div>';
  const navigation=!undated&&allDays.length?'<div class="reader-day-nav" role="group" aria-label="Itinerary days">'+
    [['all','Overview'],...allDays.map(({index})=>[String(index),shortDay(index)])].map(([value,label])=>
      '<button type="button" aria-pressed="'+(value===readerDay)+'" data-action="reader-day/'+value+'">'+escapeText(label)+'</button>').join('')+'</div>':'';
  const journey='<section data-reader-day="all" class="reader-overview"><h2>Overview</h2>'+
    (record.description?'<p class="plain">'+escapeText(record.description)+'</p>':'')+(isTrip?relatedPost(record.sourceUrl):'')+'</section>'+
    allDays.map(({day,index})=>readerDayDetails(day,index,dayTitle(index),safeEntries,isTrip,undated)).join('');
  const views=tabs.map(panel=>{
    if(panel==='details')return '<div class="reader-content" data-reader-panel="details">'+details+'</div>';
    const generalTips=panel==='tips'&&record.advice?'<section data-reader-day="all" class="panel reader-overview"><h2>Before you go</h2><p class="plain">'+escapeText(record.advice)+'</p></section>':'';
    const content=panel==='journey'?journey:generalTips+allDays.flatMap(({day,index})=>{
      const items=day[practicalEntries[panel]]||[];
      const title=undated?readerThemeHeading(day.title,readerSections[panel]):dayTitle(index);
      return items.length?['<section class="panel" data-reader-day="'+index+'"><h2>'+escapeText(title)+'</h2>'+items.map(item=>readerPracticalRow(panel,item,undated)).join('')+'</section>']:[];
    }).join('');
    return '<div class="reader-content" data-reader-panel="'+panel+'">'+content+
      '<p class="empty" data-reader-empty hidden>No '+readerSections[panel].toLowerCase()+' information'+(undated?'':' for this day')+'.</p></div>';
  }).join('');
  const destinations=(record.destinations||[]).map(stop=>stop.label).filter(Boolean);
  const destinationText=record.locationMode==='multi'&&destinations.length?destinations.join(', '):record.destination;
  const duration=!undated&&allDays.length?allDays.length+' '+(allDays.length===1?'day':'days'):'';
  const summary=[destinationText,duration].filter(Boolean).join(' · ');
  const hosts=isTrip?tripHostNames(record):['Maya'];
  const sharing=ownerPreview?'':readerIconButton('Share '+kind,'reader-share','share');
  app.innerHTML='<div class="reader-shell">'+readerNav(kind)+'<section class="hero guide-hero reader-cover">'+guideCover(record)+
    '<div class="reader-cover-hosts">'+readerHostStack(hosts)+'</div>'+
    '<div class="reader-cover-actions">'+actions+sharing+participation+'</div>'+
    '<div class="guide-hero-content">'+(ownerPreview?'<small>Private preview</small>':'')+
    (isTrip?'<p class="reader-date">'+escapeText(readerTripDates(record))+'</p>':'')+
    '<h1>'+escapeText(record.title)+'</h1>'+(summary?'<p>'+escapeText(summary)+'</p>':'')+'</div></section>'+
    (readerMessage?'<p class="reader-message" role="status">'+escapeText(readerMessage)+'</p>':'')+
    (readerMapItems.length?readerMap():'')+panels+navigation+'<div id="reader-views">'+views+'</div></div>';
  updateReaderView();
  $('#reader-map-dialog')?.addEventListener('close',()=>{
    const map=$('.reader-map');
    if(map)$('#reader-map-home').append(map);
    $('.reader-map-toggle')?.focus({preventScroll:true});
  });
}
function readerHostStack(names){
  const shown=names.slice(0,3);
  const extra=names.length-shown.length;
  return '<button type="button" class="host-avatars" aria-label="'+escapeText('Hosts: '+names.join(', '))+'" aria-haspopup="dialog" data-action="reader-hosts">'+
    shown.map(name=>'<span aria-hidden="true">'+escapeText(name.trim().slice(0,1).toUpperCase())+'</span>').join('')+
    (extra?'<span aria-hidden="true">+'+extra+'</span>':'')+'</button>';
}
function readerTripDates(trip){
  if(!trip.start)return 'Dates to be decided';
  const first=formatTripDay(trip.start);
  return (trip.end&&trip.end!==trip.start?first+' to '+formatTripDay(trip.end):first)+', '+trip.start.slice(0,4);
}
function readerMap(){
  return '<section class="reader-map-section" id="reader-map-home"><div class="map reader-map" aria-label="Illustrative itinerary map">'+
    readerMapItems.map(({item},index)=>'<button type="button" class="marker" style="left:'+item.point[0]+'%;top:'+item.point[1]+'%" data-action="reader-pin/'+index+'" aria-label="'+escapeText(item.title)+'">'+(index+1)+'</button>').join('')+
    '<button class="reader-map-toggle" aria-haspopup="dialog" data-action="reader-map-open">Expand map</button><div class="reader-map-selection" hidden></div></div></section>'+
    '<dialog id="reader-map-dialog" aria-labelledby="reader-map-title"><div class="reader-map-bar"><h2 id="reader-map-title">Itinerary map</h2>'+btn('Close map','reader-map-close')+'</div><div id="reader-map-full"></div></dialog>';
}
function updateReaderView(){
  for(const view of document.querySelectorAll('[data-reader-panel]')){
    view.hidden=view.dataset.readerPanel!==readerPanel;
    if(view.hidden||readerPanel==='details')continue;
    view.classList.toggle('reader-single-day',readerDay!=='all');
    let count=0;
    for(const section of view.querySelectorAll('[data-reader-day]')){
      section.hidden=readerDay!=='all'&&section.dataset.readerDay!==readerDay;
      if(!section.hidden)count++;
    }
    view.querySelector('[data-reader-empty]').hidden=count>0;
  }
  const nav=$('.reader-day-nav');
  if(nav){
    nav.hidden=readerPanel==='details';
    for(const button of nav.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.action==='reader-day/'+readerDay));
    markReaderDayInView();
  }
  document.querySelectorAll('.reader-main-nav button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.action==='reader-panel/'+readerPanel)));
}
function markReaderDayInView(){
  const strip=$('.reader-day-nav');
  if(!strip)return;
  let current;
  if(readerPanel==='journey'&&readerDay==='all'){
    const sections=document.querySelectorAll('[data-reader-panel="journey"] .reader-day');
    for(const section of sections){
      if(section.getBoundingClientRect().top>Math.max(strip.getBoundingClientRect().bottom,0)+90)break;
      current=section.dataset.readerDay;
    }
  }
  strip.querySelectorAll('button').forEach(button=>button.classList.toggle('reader-in-view',button.dataset.action==='reader-day/'+current));
}
window.addEventListener('scroll',markReaderDayInView,{passive:true});
function showReaderDay(day,fromMap=false){
  readerDay=day;
  if(fromMap)readerPanel='journey';
  updateReaderView();
  const strip=$('.reader-day-nav');
  const selected=strip?.querySelector('[aria-pressed=true]');
  if(selected){
    const stripBounds=strip.getBoundingClientRect();
    const selectedBounds=selected.getBoundingClientRect();
    strip.scrollLeft+=selectedBounds.left-stripBounds.left-(stripBounds.width-selectedBounds.width)/2;
  }
  if(fromMap){strip?.scrollIntoView({block:'start'});selected?.focus({preventScroll:true});}
}
function renderReaderDashboard(tab='saved'){
  $('#hub').hidden=true;$('#new').hidden=true;
  const timeline=tab==='timeline';
  const records=(guide.trips||[]).flatMap(t=>t.guests.filter(g=>g.name==='Demo guest').map(g=>({t,g})));
  app.innerHTML='<div class="reader-shell">'+readerNav('Dashboard')+'<section class="panel stack"><h1>'+(timeline?'Timeline':'Saved')+'</h1>'+
    (timeline?(records.length?records.map(({t,g})=>row(t.title,tripStatus(t)==='Canceled'||t.endedEarly?tripStatus(t):readerGuestStatus(g.state)+
      ' · '+tripDates(t),'<a href="'+readerLink('trip',t.id)+'">View Trip</a>')).join(''):empty('Trips you join or request will appear here.')):
    (readerHasSaved()?row(guide.title,'Saved Guide','<a href="'+readerLink('guide')+'">Open Guide</a>'):empty('Guides you save will appear here.')))+'</section></div>';
}
function handleReaderAction(cmd,arg,trigger=document.activeElement){
  if(cmd==='reader-hosts'){
    const label=trigger?.getAttribute('aria-label')||'';
    const names=label.startsWith('Hosts: ')?label.slice(7):'';
    readerInfo('Hosts','<p>'+escapeText(names)+'</p>',trigger);
    return true;
  }
  if(cmd==='reader-share'){shareReaderPage(trigger);return true;}
  if(cmd==='reader-stop'){viewReaderStop(readerStops[Number(arg)],trigger);return true;}
  if(cmd==='reader-map-stop'){viewReaderStop(readerMapItems[Number(arg)]?.item,trigger);return true;}
  if(cmd==='reader-panel'){readerPanel=arg;updateReaderView();return true;}
  if(cmd==='reader-day'){showReaderDay(arg);return true;}
  if(cmd==='reader-map-day'){
    const modal=$('#reader-map-dialog');
    if(modal.open){modal.addEventListener('close',()=>showReaderDay(arg,true),{once:true});modal.close();}
    else showReaderDay(arg,true);
    return true;
  }
  if(cmd==='reader-map-open'){
    const modal=$('#reader-map-dialog');
    modal.showModal();
    $('#reader-map-full').append($('.reader-map'));
    modal.querySelector('button').focus();
    return true;
  }
  if(cmd==='reader-map-close'){$('#reader-map-dialog').close();return true;}
  if(cmd==='reader-pin'){
    const current=readerMapItems[Number(arg)];
    if(!current)return true;
    $('.reader-map .current')?.classList.remove('current');
    document.querySelector('[data-action="reader-pin/'+Number(arg)+'"]').classList.add('current');
    const selection=$('.reader-map-selection');
    selection.hidden=false;
    selection.innerHTML=row(current.item.title,current.label,(readerStopKind(current.item)?btn('View details','reader-map-stop/'+Number(arg)):'')+
      (current.label?btn('View day','reader-map-day/'+current.index):''));
    return true;
  }
  if(cmd==='reader-save'){
    if(readerHasSaved()){location.assign(readerHref('saved'));return true;}
    readerSignIn('save this Guide',()=>{updateReader({savedId:guide.previewId||'sample'});readerMessage='Guide saved. Find it in Saved.';render();});return true;
  }
  if(cmd==='reader-copy'){
    readerSignIn('create a Trip from this Guide',()=>{
      const url=new URL(readerHref('editor'));
      url.searchParams.set('from-guide','1');
      location.assign(url.href);
    });return true;
  }
  return false;
}
