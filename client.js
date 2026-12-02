import {setup,validateAction,applyAction,isGameOver} from './logic.js';
import {copy} from './i18n.js';
const $=id=>document.getElementById(id);
const qa=new URLSearchParams(location.search).get('qa')==='1',query=qa?'?qa=1':'';
const storage={get(k,d){try{return JSON.parse(localStorage.getItem((qa?"qa:":"")+k))??d}catch{return d}},set(k,v){try{localStorage.setItem((qa?"qa:":"")+k,JSON.stringify(v))}catch{}}};
const prefs=storage.get('wallis-hop-prefs',{lang:navigator.language.startsWith('fr')?'fr':navigator.language.startsWith('de')?'de':'en',sound:true,music:true,motion:matchMedia('(prefers-reduced-motion: reduce)').matches,contrast:false});
if(!copy[prefs.lang])prefs.lang='de';
let best=storage.get('wallis-hop-best-v2',{score:0,hops:0});
const profile=storage.get('wallis-hop-player-v2',{id:crypto.randomUUID(),intro:false,name:''});storage.set('wallis-hop-player-v2',profile);if(prefs.music===undefined)prefs.music=true;
let screen='cover',state=setup(['solo']),player='solo',practice=false,paused=false,holding=false,held=0,pointer=null,flight=null,scroll=0,ready=false,socket=null,room='',pending=null,timeout=null,retry=0,wasBest=false;
let gameTime=0,feedbackUntil=0,stageUntil=0,world=-1,overlayType='',lastFrame=0,meanMs=16,frames=0;
const canvas=$('canvas'),ctx=canvas.getContext('2d');
let W=420,H=460;
const sheep=new Image();sheep.src='./assets/sheep-v2.webp';
const platforms=[new Image(),new Image()],cowArt=new Image();platforms[0].src='./assets/platform-grass.webp';platforms[1].src='./assets/platform-ice.webp';cowArt.src='./assets/cow-v2.webp';
const particles=Array.from({length:40},()=>({x:0,y:0,vx:0,vy:0,life:0}));
const links=['https://www.valais.ch/de','https://www.valais.ch/de','https://www.valais.ch/de'];
let audio=null,musicTimer=null,musicStep=0;
const melody=[67,71,74,71,69,72,76,72,67,71,74,79,76,74,71,69,64,67,71,67,65,69,72,69,62,67,71,74,72,69,67,0];
function tr(k){return copy[prefs.lang][k]??k}
function tone(freq,dur=.12,volume=.04,delay=0,type='sine',isMusic=false){
 if(!(isMusic?prefs.music:prefs.sound)||!audio)return;
 const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+delay;
 o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(volume,t+.01);g.gain.exponentialRampToValueAtTime(.0001,t+dur);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+dur+.02);
}
function unlockAudio(){if(!prefs.sound&&!prefs.music)return;try{if(!audio)audio=new (window.AudioContext||window.webkitAudioContext)();audio.resume();if(!musicTimer)musicTimer=setInterval(music,250)}catch{}}
function music(){if(!audio||!prefs.music||document.hidden||paused)return;const n=melody[musicStep%melody.length];if(n)tone(440*Math.pow(2,(n-69)/12),.2,.014,0,'triangle',true);if(musicStep%4===0)tone(130.81,.28,.016,0,'sine',true);if(musicStep%8===4)tone(164.81,.22,.009,0,'sine',true);musicStep++}
function sfx(kind){if(kind==='jump'){tone(280,.14,.04);tone(420,.13,.03,.07)}else if(kind==='perfect'){[523,659,784].forEach((n,i)=>tone(n,.18,.04,i*.07))}else if(kind==='miss'){tone(180,.3,.045,0,'triangle');tone(130,.32,.035,.14,'triangle')}else if(kind==='boost'){[392,523,659,784,1047].forEach((n,i)=>tone(n,.2,.035,i*.07))}else tone(420,.12,.035)}
function haptic(ms=14){if(!prefs.motion)navigator.vibrate?.(ms)}
function applyPrefs(){
 document.documentElement.lang=prefs.lang;document.body.classList.toggle('reduce-motion',prefs.motion);document.body.classList.toggle('high-contrast',prefs.contrast);
 document.querySelectorAll('[data-t]').forEach(e=>e.textContent=tr(e.dataset.t));
 $('quickSettings').ariaLabel=tr('settings');$('close').ariaLabel=tr('menu');$('pause').ariaLabel=tr('paused');
 storage.set('wallis-hop-prefs',prefs);$('menu-progress').textContent=Math.min(3,1+Math.floor(best.hops/6))+' / 3 '+tr('worlds');updateHUD();
}
function show(name){screen=name;for(const n of ['cover','menu','game'])$(n).classList.toggle('hidden',n!==name);if(name==='menu'){$('menu-best').textContent=best.score.toLocaleString(prefs.lang);$('menu-progress').textContent=Math.min(3,1+Math.floor(best.hops/6))+' / 3 '+tr('worlds')}resize()}
function cancelCharge(){holding=false;held=0;pointer=null;$('power').style.width='0%';$('needle').style.left='0%';$('jumpLabel').textContent=tr('jump')}
function hideDialog(){ $('overlay').classList.add('hidden');overlayType=''; }
function openDialog(type,title,body){cancelCharge();overlayType=type;$('dialogTitle').textContent=title;$('dialogBody').replaceChildren();$('dialogBody').innerHTML=body;$('overlay').classList.remove('hidden');$('close').classList.toggle('hidden',type==='result'||type==='connecting');$('close').focus()}
const btn=(id,key,cls='primary')=>'<button id="'+id+'" class="'+cls+'">'+tr(key)+'</button>';
function goMenu(){
 hideDialog();cancelCharge();paused=false;flight=null;pending=null;ready=false;
 const old=socket;socket=null;old?.close();clearTimeout(timeout);show('menu');
}
function settings(){
 if(screen==='game'){paused=true;cancelCharge()}
 openDialog('settings',tr('settings'),'<div class="setting-row"><span>'+tr('sound')+'</span><button id="soundToggle" class="toggle '+(prefs.sound?'on':'')+'" role="switch" aria-checked="'+prefs.sound+'" aria-label="'+tr('sound')+'"></button></div><div class="setting-row"><span>'+tr('motion')+'</span><button id="motionToggle" class="toggle '+(prefs.motion?'on':'')+'" role="switch" aria-checked="'+prefs.motion+'" aria-label="'+tr('motion')+'"></button></div><div class="setting-row"><span>'+tr('contrast')+'</span><button id="contrastToggle" class="toggle '+(prefs.contrast?'on':'')+'" role="switch" aria-checked="'+prefs.contrast+'" aria-label="'+tr('contrast')+'"></button></div><label class="setting-row"><span>'+tr('language')+'</span><select id="language"><option value="de">Deutsch</option><option value="fr">Français</option><option value="en">English</option></select></label>');
 $('dialogBody').insertAdjacentHTML('afterbegin','<div class="setting-row"><span>'+tr('music')+'</span><button id="musicToggle" class="toggle '+(prefs.music?'on':'')+'" role="switch" aria-checked="'+prefs.music+'" aria-label="'+tr('music')+'"></button></div>');$('musicToggle').onclick=()=>{prefs.music=!prefs.music;applyPrefs();unlockAudio();settings()};$('dialogBody').insertAdjacentHTML('beforeend',btn('settingsTraining','training','secondary'));$('settingsTraining').onclick=()=>start(true);
 $('language').value=prefs.lang;
 for(const [id,key] of [['soundToggle','sound'],['motionToggle','motion'],['contrastToggle','contrast']])$(id).onclick=()=>{prefs[key]=!prefs[key];applyPrefs();if(prefs.sound)unlockAudio();settings()};
 $('language').onchange=e=>{prefs.lang=e.target.value;applyPrefs();settings()};
}
function recordDialog(){
 openDialog('records',tr('records'),'<p>'+tr('best')+': '+best.score.toLocaleString(prefs.lang)+'</p><p class="board-note">'+tr('rankRule')+'</p><div id="board-list" role="status"></div>'+btn('board-retry','retry','secondary'));
 $('board-retry').onclick=loadBoard;loadBoard();
}
async function loadBoard(){const box=$('board-list');if(!box)return;box.textContent=tr('connect');$('board-retry').classList.add('hidden');try{const r=await fetch('/api/leaderboard'+query,{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(tr('boardError'));box.replaceChildren();if(!d.records.length)box.textContent=tr('emptyBoard');d.records.forEach((row,i)=>{const div=document.createElement('div');div.className='stat-row';const label=document.createElement('span'),points=document.createElement('b');label.textContent=(i+1)+'. '+row.name+' · '+new Date(row.date).toLocaleDateString(prefs.lang);points.textContent=row.score.toLocaleString(prefs.lang);div.append(label,points);box.append(div)});}catch(e){box.textContent=tr('boardError');$('board-retry').classList.remove('hidden')}}
function worldDialog(){
 let body='';
 for(let i=0;i<3;i++)body+='<div class="world-card" style="background-image:linear-gradient(90deg,#173a37e6,#173a3766),url(./assets/world'+i+'-v2.webp)"><b>'+tr('worldNames')[i]+'</b><small>'+tr('worldSub')[i]+' · '+tr('worldUnlock')[i]+'</small></div>';
 openDialog('worlds',tr('worlds'),body);
}
function trainingDialog(){openDialog('training',tr('trainingTitle'),'<p>'+tr('trainingText')+'</p>'+btn('beginTraining','startTraining'));$('beginTraining').onclick=()=>start(true)}
function pauseDialog(){if(screen!=='game')return;paused=true;cancelCharge();openDialog('pause',tr('paused'),btn('resume','resume')+btn('pauseSettings','settings','secondary')+btn('restart','again','secondary')+btn('pauseMenu','menu','secondary'));$('resume').onclick=()=>{hideDialog();paused=false};$('pauseMenu').onclick=goMenu;$('restart').onclick=()=>start(practice);$('pauseSettings').onclick=settings}
function connect(){
 const localRoom=room,ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/'+encodeURIComponent(room));socket=ws;
 ws.onopen=()=>{if(socket===ws)ws.send(JSON.stringify({type:'join',playerId:player}))};
 ws.onmessage=e=>{
 if(socket!==ws||room!==localRoom||e.data==='__pong')return;
 let msg;try{msg=JSON.parse(e.data)}catch{return}
 if(msg.type==='state'&&msg.view){
  clearTimeout(timeout);retry=0;ready=!!msg.view.canPlay;
  if(!flight){state=msg.view;updateHUD()}else pending=msg.view;
  if(overlayType==='connecting'){hideDialog();paused=false}
  if(isGameOver(msg.view).over&&!flight&&screen==='game')showResult();
 }else if(msg.type==='error'){ready=false;connectionError()}
 };
 ws.onclose=()=>{
  if(socket!==ws||screen!=='game'||practice)return;
  ready=false;cancelCharge();retry++;
  if(retry<5)timeout=setTimeout(connect,Math.min(8000,500*2**retry));else connectionError();
 };
 ws.onerror=()=>{};
 timeout=setTimeout(()=>{if(!ready&&socket===ws)connectionError()},10000);
}
function connectionError(){
 if(screen!=='game'||practice)return;paused=true;openDialog('connecting',tr('reconnect'),'<p>'+tr('unavailable')+'</p>'+btn('retry','retry')+btn('offlinePractice','training','secondary')+btn('offlineMenu','menu','secondary'));
 $('retry').onclick=()=>start(false);$('offlinePractice').onclick=()=>start(true);$('offlineMenu').onclick=goMenu;
}
function start(isPractice=false){
 const old=socket;socket=null;old?.close();clearTimeout(timeout);hideDialog();practice=isPractice;paused=false;feedbackUntil=0;state=setup(['solo']);player='solo';flight=null;pending=null;scroll=0;ready=practice;world=-1;held=0;holding=false;retry=0;
 room='solo-v2-'+crypto.randomUUID();player=profile.id;state=setup([player]);
 $('training-skip').classList.toggle('hidden',!practice);show('game');updateHUD();unlockAudio();for(const p of particles)p.life=0;
 if(!practice)connect();
}
function updateHUD(){
 const w=state.target.world;
 $('score').textContent=state.score.toLocaleString(prefs.lang);$('worldLabel').textContent=practice?tr('trainingMark'):tr('worldNames')[w];
 $('lives').textContent=practice?tr('trainingMark'):state.lives+' / 3';
 $('worldProgress').style.width=((state.hops%6)/6*100)+'%';
 $('controlLabel').textContent=state.boost?tr('ready'):tr('hold');
 $('combo').textContent=tr('combo')+' '+state.combo+'/5';
 $('jumpLabel').textContent=holding?tr('charging'):tr('jump');
 $('controlHelp').textContent=tr('help');
 $('hint').textContent=!ready&&!practice?tr('connect'):practice||state.hops<3?tr('tutorial'):state.target.cow?tr('cow'):tr('hint');
 $('jump').disabled=!ready||isGameOver(state).over;
 const guide=practice||state.hops<3;
 $('sweet').style.display=guide?'block':'none';
 $('sweet').style.left=((state.target.gap-20-80)/240*100)+'%';$('sweet').style.width=(40/240*100)+'%';
 if(w!==world){world=w;$('worldBackground').style.backgroundImage='url(./assets/world'+w+'-v2.webp)';$('stageTitle').textContent=tr('worldNames')[w];stageUntil=gameTime+2}
}
function feedback(key){$('feedback').textContent=tr(key);feedbackUntil=gameTime+1.2}
function charge(){if(screen!=='game'||paused||holding||flight||scroll>1||!ready||overlayType)return;holding=true;held=0;unlockAudio();$('jumpLabel').textContent=tr('charging');haptic(7)}
function release(){
 if(!holding)return;const chargeValue=Math.min(1,held/1.25);holding=false;pointer=null;
 const action={type:'jump',charge:chargeValue,revision:state.revision};
 if(!validateAction(state,player,action).ok){cancelCharge();return}
 const predicted=applyAction(state,player,action);
 flight={elapsed:0,old:state,predicted,distance:predicted.last.distance,hit:predicted.last.hit,done:false};
 pending=practice?predicted:null;
 if(!practice){if(socket?.readyState!==WebSocket.OPEN){flight=null;cancelCharge();ready=false;updateHUD();return}socket.send(JSON.stringify({type:'action',action}))}
 sfx(state.boost?'boost':'jump');haptic();
 $('jumpLabel').textContent=tr('jump');
}
function spawn(x,y){if(prefs.motion)return;let i=0;for(const p of particles){if(p.life<=0&&i<16){p.x=x;p.y=y;p.vx=(i%7-3)*25;p.vy=-35-(i%5)*24;p.life=.7+(i%3)*.1;i++}}}
function settle(){
 if(!flight||!pending)return;
 const old=flight.old;state=pending;pending=null;
 const result=state.last;
 if(practice&&state.lives<3)state={...state,lives:3};
 if(result.hit){scroll=flight.distance;spawn(65+scroll,H*.73);feedback(result.earned?'heart':result.boosted?'boost':result.perfect?'perfect':'land');sfx(result.boosted?'boost':result.perfect?'perfect':'land');haptic(result.perfect?23:10)}
 else {feedback('miss');sfx('miss');haptic(40)}
 flight=null;held=0;updateHUD();
 if(isGameOver(state).over&&!practice)showResult();
 else if(practice&&state.hops>=3){profile.intro=true;storage.set('wallis-hop-player-v2',profile);paused=true;openDialog('trained',tr('trainingDone'),'<p>'+tr('trainingDoneText')+'</p>'+btn('realPlay','play')+btn('trainedMenu','menu','secondary'));$('realPlay').onclick=()=>start(false);$('trainedMenu').onclick=goMenu}
 if(old.target.world!==state.target.world)sfx('boost');
}
function showResult(){
 if(overlayType==='result')return;
 paused=true;wasBest=state.score>best.score;
 if(wasBest||state.hops>best.hops){best={score:Math.max(best.score,state.score),hops:Math.max(best.hops,state.hops)};storage.set('wallis-hop-best-v2',best)}
 openDialog('result',tr(state.hops>=36?'summit':'over'),'<div class="training-badge">'+tr(wasBest?'newBest':'result')+'</div><div class="big-score">'+state.score.toLocaleString(prefs.lang)+'</div><div class="stat-row"><span>'+tr('hops')+'</span><b>'+state.hops+'</b></div><div class="stat-row"><span>'+tr('best')+'</span><b>'+best.score+'</b></div>'+btn('again','again')+btn('share','share','secondary')+btn('resultMenu','menu','secondary')+'<p style="text-align:center"><a href="https://www.valais.ch/'+prefs.lang+'" target="_blank" rel="noopener">'+tr('discover')+'</a></p><div id="shareStatus" class="share-status"></div>');
 $('dialogBody').querySelector('#again').insertAdjacentHTML('beforebegin','<form id="score-form"><label for="score-name">'+tr('displayName')+'</label><input id="score-name" minlength="2" maxlength="20" autocomplete="nickname" required><button class="secondary" type="submit">'+tr('saveScore')+'</button><p id="save-status" role="status"></p></form>');$('score-name').value=profile.name;$('score-form').onsubmit=saveScore;
 $('again').onclick=()=>start(false);$('resultMenu').onclick=goMenu;$('share').onclick=share;
}
async function share(){const url=location.origin,text=tr('shareText').replace('{score}',state.score);try{if(navigator.share)await navigator.share({title:'WALLIS HOP!',text,url});else{await navigator.clipboard.writeText(text+' '+url);$('shareStatus').textContent=tr('copied')}}catch(e){if(e.name!=='AbortError')$('shareStatus').textContent=tr('shareFailed')}}
function resize(){const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;const d=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(r.width*d);canvas.height=Math.round(r.height*d);H=r.height/r.width*W;ctx.setTransform(canvas.width/W,0,0,canvas.width/W,0,0)}
function platform(x,width,y,index,cow=false){
 const icy=state.target.world===2,art=platforms[icy?1:0],size=width+9;
 ctx.fillStyle='#12362e35';ctx.beginPath();ctx.ellipse(x,y+size*.48,size*.4,6,0,0,Math.PI*2);ctx.fill();
 if(art.complete&&art.naturalWidth)ctx.drawImage(art,x-size/2,y-size*.355,size,size);
 if(index>0){ctx.fillStyle='#ffdda1';ctx.beginPath();ctx.arc(x,y-18,3,0,Math.PI*2);ctx.fill()}
 if(cow&&cowArt.complete&&cowArt.naturalWidth)ctx.drawImage(cowArt,x+width/2-34,y-42,46,46);
}
function drawSheep(x,y,squash=0,rotate=0,rocket=false){
 ctx.save();ctx.translate(x,y);ctx.rotate(rotate);ctx.scale(1+squash,.99-squash);
 if(rocket){ctx.fillStyle='#ffb740';ctx.beginPath();ctx.moveTo(-40,-20);ctx.lineTo(-75,-12);ctx.lineTo(-43,-2);ctx.fill();ctx.fillStyle='#fff0a6';ctx.beginPath();ctx.moveTo(-40,-18);ctx.lineTo(-60,-12);ctx.lineTo(-40,-6);ctx.fill()}
 if(sheep.complete&&sheep.naturalWidth)ctx.drawImage(sheep,-54,-102,108,108);
 ctx.restore();
}
function draw(){
 ctx.clearRect(0,0,W,H);if(screen!=='game')return;
 const y=H*.73,off=scroll;
 platform(65+off,100,y,0);
 platform(65+off+state.target.gap,state.target.width,y,1,state.target.cow);
 if(holding){
  const dist=state.boost?state.target.gap:80+Math.min(1,held/1.25)*240;
  ctx.fillStyle='#fff6cc';for(let i=1;i<13;i++){const q=i/12;ctx.globalAlpha=.15+q*.5;ctx.beginPath();ctx.arc(65+dist*q,y-28-Math.sin(Math.PI*q)*100,2.4,0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1;
  ctx.strokeStyle='#fff2b0';ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(65+dist,y-5,10,4,0,0,Math.PI*2);ctx.stroke();
 }
 let sx=65+off,sy=y,rotation=0,squash=0;
 if(flight){
  const t=Math.min(1,flight.elapsed/.68);sx=65+flight.distance*t;sy=y-Math.sin(Math.PI*t)*125;
  if(!flight.hit&&flight.elapsed>.68)sy+=Math.pow((flight.elapsed-.68)/.45,2)*(H+90-y);
  rotation=prefs.motion?0:Math.sin(Math.PI*t)*.15;
 }else if(holding)squash=Math.min(.13,held*.11);
 else if(!prefs.motion)sy+=Math.sin(gameTime*3)*1.5;
 drawSheep(sx,sy,squash,rotation,flight?.old.boost||state.boost);
 ctx.fillStyle='#ffdf8c';for(const p of particles){if(p.life>0){ctx.globalAlpha=Math.min(1,p.life*2);ctx.fillRect(p.x,p.y,5,5)}}ctx.globalAlpha=1;
 if(!ready&&!practice){ctx.fillStyle='#173d3dc9';ctx.fillRect(0,0,W,H);ctx.fillStyle='#fff';ctx.font='bold 14px system-ui';ctx.textAlign='center';ctx.fillText(tr('connect'),W/2,H*.5)}
}
function loop(now){
 const realDt=lastFrame?(now-lastFrame)/1000:1/60;lastFrame=now;meanMs=meanMs*.97+realDt*1000*.03;frames++;
 const dt=Math.min(.05,realDt);
 if(screen==='game'&&!paused){
  gameTime+=dt;if(holding){held=Math.min(1.25,held+dt);const p=held/1.25*100;$('power').style.width=p+'%';$('needle').style.left='calc('+p+'% - 2px)'}
  if(flight){flight.elapsed+=dt;if(flight.elapsed>=(flight.hit?.7:1.12)&&pending)settle();else if(flight.elapsed>8)connectionError()}
  if(scroll>0){scroll*=Math.exp(-dt*13);if(scroll<.4)scroll=0}
  for(const p of particles){if(p.life>0){p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=210*dt}}
 }
 $('feedback').style.opacity=gameTime<feedbackUntil?'1':'0';$('stageTitle').style.opacity=gameTime<stageUntil?'1':'0';
 draw();
 if(debugMode&&frames%30===0)$('debug').textContent='FPS '+Math.round(1000/meanMs)+' · '+meanMs.toFixed(1)+'ms\nstate '+state.revision+' · hops '+state.hops+'\n'+(ready?'ready':'connecting');
 requestAnimationFrame(loop);
}
$('enter').onclick=()=>{unlockAudio();sfx('land');show('menu')};
$('play').onclick=()=>start(!profile.intro);$('training').onclick=trainingDialog;$('settings').onclick=settings;$('quickSettings').onclick=settings;$('records').onclick=recordDialog;$('worlds').onclick=worldDialog;$('pause').onclick=pauseDialog;
$('close').onclick=()=>{hideDialog();if(screen==='game')paused=false};
$('jump').addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();if(pointer!==null)return;pointer=e.pointerId;$('jump').setPointerCapture(e.pointerId);charge()});
$('jump').addEventListener('pointerup',e=>{e.preventDefault();if(pointer===e.pointerId)release()});
$('jump').addEventListener('pointercancel',cancelCharge);$('jump').addEventListener('lostpointercapture',()=>{if(holding)cancelCharge()});
document.addEventListener('contextmenu',e=>{if(screen==='game')e.preventDefault()});
document.addEventListener('keydown',e=>{
 if(e.code==='Escape'){e.preventDefault();if(overlayType){if(overlayType!=='result'&&overlayType!=='connecting')$('close').click()}else if(screen==='game')pauseDialog()}
 if(e.code==='Space'&&screen==='game'&&!overlayType){e.preventDefault();if(!e.repeat)charge()}
 if(e.code==='Tab'&&overlayType){const els=[...$('overlay').querySelectorAll('button:not(.hidden),select,a')];const first=els[0],last=els.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}
});
document.addEventListener('keyup',e=>{if(e.code==='Space'&&screen==='game'){e.preventDefault();release()}});
window.addEventListener('blur',()=>{if(screen==='game'&&!overlayType)pauseDialog()});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&screen==='game'&&!overlayType)pauseDialog()});
window.addEventListener('resize',resize);
setInterval(()=>{if(socket?.readyState===WebSocket.OPEN)socket.send('__ping')},30000);
const debugMode=new URLSearchParams(location.search).has('debug');if(debugMode)$('debug').style.display='block';window.__wallis={get state(){return state},get ready(){return ready},get phase(){return {screen,paused,holding,flight:!!flight,scroll}},get metrics(){return {fps:1000/meanMs,frameMs:meanMs}}}
applyPrefs();show('cover');requestAnimationFrame(loop);

$('training-skip').onclick=()=>{profile.intro=true;storage.set('wallis-hop-player-v2',profile);start(false)};
async function saveScore(e){e.preventDefault();const b=e.target.querySelector('button'),status=$('save-status');b.disabled=true;status.textContent=tr('saving');profile.name=$('score-name').value.trim();storage.set('wallis-hop-player-v2',profile);try{const r=await fetch('/api/submit/'+room+query,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({playerId:player,name:profile.name})}),d=await r.json();if(!r.ok)throw Error(d.error||tr('saveError'));status.textContent=tr('saved');b.textContent=tr('saved');}catch(e){status.textContent=tr('saveError');b.disabled=false;b.textContent=tr('retrySave')}}
