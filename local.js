window.localAdminDocument=document;
const $ = id => window.localAdminDocument?.getElementById(id) || document.getElementById(id);
let pointer = {x:innerWidth,y:innerHeight/2}, pressing=false, keys=new Set(), socket, active=false, ready=false, rendererReady=false, steeringAngle=0, phase='menu', connectionTimer, deathTimer;
const spectatorQuery=new URLSearchParams(location.search);
let spectatorTargetId=Number(spectatorQuery.get('spectate'))||0,spectatorName=spectatorQuery.get('spectateName')||'',spectatorHandshakeSent=false;
const spectatorAutoSwitch=spectatorQuery.get('autoSwitch')==='1';
const spectatorSwitchSeconds=Math.max(1,Math.min(3600,Number(spectatorQuery.get('switchSeconds'))||15));
let spectatorSwitchTimer=null,spectatorSecondsRemaining=0,spectatorSwitchPending=false;
window.localSpectatorMode=spectatorTargetId>0;
let adminRemoteAngle=null,adminRemoteBoost=false;
window.localAdminRemoteControl=(angle,boost)=>{adminRemoteAngle=Number.isFinite(angle)?angle:null;adminRemoteBoost=!!boost;};
function hideDeathScreen(){
  clearTimeout(deathTimer);
  const result=$('result');
  const deathAd=$('death-ad');
  if(result){
    result.hidden=true;
    result.classList.remove('death-fade');
  }
  if(deathAd) deathAd.hidden=true;
}
const status = text => {$('status').textContent=text;};
window.localServerResetUntil=0;
function drawServerResetBanner(context){
  const remaining=window.localServerResetUntil-performance.now(),canvas=context.canvas;
  if(!active||remaining<=0||canvas.width<1||canvas.height<1)return;
  const width=canvas.width,height=canvas.height,panelWidth=Math.min(width*.88,760),panelHeight=Math.min(height*.3,150),centerX=width/2,centerY=height/2;
  context.save();context.setTransform(1,0,0,1,0,0);
  context.fillStyle='rgba(0,0,0,.86)';context.fillRect(centerX-panelWidth/2,centerY-panelHeight/2,panelWidth,panelHeight);
  context.strokeStyle='#ffd24a';context.lineWidth=Math.max(2,Math.round(height/360));context.strokeRect(centerX-panelWidth/2,centerY-panelHeight/2,panelWidth,panelHeight);
  context.textAlign='center';context.textBaseline='middle';context.fillStyle='#ffffff';
  context.font=`bold ${Math.max(18,Math.round(Math.min(width/30,height/14)))}px Arial`;
  context.fillText('SERVER LIMIT REACHED',centerX,centerY-panelHeight*.19);
  context.fillStyle='#ffd24a';context.font=`bold ${Math.max(16,Math.round(Math.min(width/38,height/18)))}px Arial`;
  context.fillText('SERVER RESET IN 5 SECONDS',centerX,centerY+panelHeight*.2);
  context.restore();
}
const gameCanvas=$('game'),nativeDrawImage=CanvasRenderingContext2D.prototype.drawImage;
CanvasRenderingContext2D.prototype.drawImage=function(...args){
  const result=nativeDrawImage.apply(this,args);
  if(this.canvas===gameCanvas)drawServerResetBanner(this);
  return result;
};
// Keep the renderer on its original WebSocket transport; remember it for Leave.
const OriginalSocket = window.WebSocket;
window.WebSocket = class extends OriginalSocket {
  constructor(url) {
    super(url);socket=this;
    this.addEventListener('message',event=>{
      if(typeof event.data!=='string')return;
      event.stopImmediatePropagation();
      try{const message=JSON.parse(event.data);if(message.type==='motion')window.localMotion=message;if(message.type==='server-reset')window.localServerResetUntil=performance.now()+message.seconds*1000;if(message.type==='admin')dispatchEvent(new CustomEvent('wormate:admin',{detail:message}));if(message.type==='session')dispatchEvent(new CustomEvent('wormate:session',{detail:message}));if(message.type==='profile-reset')dispatchEvent(new CustomEvent('wormate:profile-reset',{detail:message}));if(message.type==='spectator-ended')dispatchEvent(new CustomEvent('wormate:spectator-ended',{detail:message}));}catch{}
    });
    this.addEventListener('close',()=>{if(this===socket&&(active||phase==='connecting')){if(spectatorTargetId)stopSpectator('NO ONLINE PLAYERS');else showMenu('Connection closed. You can play again.');}});
  }
  send(data){
    if(spectatorTargetId>0&&!spectatorHandshakeSent){
      const view=data instanceof ArrayBuffer?new DataView(data):ArrayBuffer.isView(data)?new DataView(data.buffer,data.byteOffset,data.byteLength):null;
      if(view&&view.byteLength>=7&&view.getUint8(0)===129&&view.getInt16(1)===2400&&view.getUint8(3)===0){
        spectatorHandshakeSent=true;
        return super.send(JSON.stringify({type:'spectate',targetId:spectatorTargetId}));
      }
    }
    return super.send(data);
  }
};
function showMenu(message='Local server ready · choose a skin and play') {
  window.wormateUI?.finish();
  window.localMotion=null;
  window.localServerResetUntil=0;
  active=false;phase='menu';pressing=false;keys.clear();clearTimeout(connectionTimer);hideDeathScreen();
  clearInterval(spectatorSwitchTimer);spectatorSwitchTimer=null;
  const spectatorCountdown=$('spectator-countdown');
  if(spectatorCountdown) spectatorCountdown.hidden=true;
  spectatorTargetId=0;spectatorHandshakeSent=false;window.localSpectatorMode=false;
  socket=null;game[8]();
  window.closeLocalAdmin?.();
  document.body.classList.remove('playing');
  document.body.classList.remove('spectating');
  $('game').style.display='none';$('menu').hidden=false;$('result').hidden=true;
  $('play').disabled=!ready;$('play').textContent=ready?'Play':'Loading original assets…';status(message.includes('ready')?'':message);
  window.dispatchEvent(new Event('resize'));
}
function leave() {showMenu();}
function stopSpectator(message='NO ONLINE PLAYERS'){
  active=false;phase='spectator-empty';window.localMotion=null;clearTimeout(connectionTimer);clearInterval(spectatorSwitchTimer);spectatorSwitchTimer=null;
  const spectatorCountdown=$('spectator-countdown');
  if(spectatorCountdown) spectatorCountdown.hidden=true;
  socket=null;game[8]();
  document.body.classList.remove('playing');document.body.classList.add('spectating');
  $('menu').hidden=true;$('result').hidden=true;$('death-ad').hidden=true;$('game').style.display='none';
  try{window.opener?.postMessage({type:'spectator-no-players',message},location.origin);}catch{}
}
function startSpectating(targetId,targetName='',switching=false){
  const switchConnection=switching&&spectatorTargetId>0&&phase==='playing';
  if(!ready||(!switchConnection&&phase!=='menu')||!Number.isInteger(targetId)||targetId<1)return;
  clearInterval(spectatorSwitchTimer);spectatorSwitchTimer=null;
  if(switchConnection){
    active=false;phase='connecting';window.localMotion=null;socket=null;game[8]();
  }else{
    phase='connecting';$('play').disabled=true;$('menu').hidden=true;$('game').style.display='block';
  }
  spectatorTargetId=targetId;spectatorName=targetName||'';spectatorHandshakeSent=false;window.localSpectatorMode=true;
  window.dispatchEvent(new Event('resize'));
  if(!game[5](spectatorName,'guest')){stopSpectator('NO ONLINE PLAYERS');return;}
  connectionTimer=setTimeout(()=>{if(phase==='connecting')stopSpectator('NO ONLINE PLAYERS');},10000);
}
async function switchToNextOnlinePlayer(){
  if(phase!=='playing'||!spectatorTargetId||spectatorSwitchPending)return;
  spectatorSwitchPending=true;
  try{
    const response=await fetch('/api/live-players',{cache:'no-store'});
    if(!response.ok)throw new Error('Admin access required.');
    const players=(await response.json()).players||[];
    if(!players.length){stopSpectator('NO ONLINE PLAYERS');return;}
    const candidates=players.filter(player=>player.id!==spectatorTargetId);
    if(!candidates.length)return;
    const next=candidates[Math.floor(Math.random()*candidates.length)];
    startSpectating(next.id,next.name,true);
  }catch{stopSpectator('NO ONLINE PLAYERS');}
  finally{spectatorSwitchPending=false;}
}
function scheduleSpectatorSwitch(){
  clearInterval(spectatorSwitchTimer);spectatorSwitchTimer=null;
  const countdown=$('spectator-countdown');
  if(!spectatorAutoSwitch||!spectatorTargetId){countdown.hidden=true;return;}
  spectatorSecondsRemaining=spectatorSwitchSeconds;
  countdown.hidden=false;
  const renderCountdown=()=>{countdown.textContent=`Next worm in ${spectatorSecondsRemaining} second${spectatorSecondsRemaining===1?'':'s'}`;};
  renderCountdown();
  spectatorSwitchTimer=setInterval(()=>{
    spectatorSecondsRemaining--;
    if(spectatorSecondsRemaining<=0){spectatorSecondsRemaining=spectatorSwitchSeconds;switchToNextOnlinePlayer();}
    renderCountdown();
  },1000);
}
addEventListener('wormate:spectator-ended',event=>{
  if(spectatorAutoSwitch)switchToNextOnlinePlayer();
  else stopSpectator(`${event.detail.name||'The selected player'} is no longer online.`);
});
function finishLoading(){
  if(!rendererReady||!window.wormateHalloweenSkinsReady||ready)return;
  const skinIds=window.WormateSkinCatalog.ids;
  let savedSkin=0;
  try{savedSkin=Number(localStorage.getItem('skin')||0)}catch{}
  const profileRequest=spectatorTargetId?Promise.resolve(null):fetch(`/api/profile?name=${encodeURIComponent($('nickname').value.trim())}`,{cache:'no-store'}).then(response=>response.ok?response.json():null);
  profileRequest.then(profile=>{
    const preferred=Number(profile?.selectedSkin);
    game[2](skinIds.includes(preferred)?preferred:skinIds.includes(savedSkin)?savedSkin:skinIds[0]);
    if(!spectatorTargetId)rememberSkin();
  }).catch(()=>{game[2](skinIds.includes(savedSkin)?savedSkin:skinIds[0]);}).finally(()=>{
    ready=true;$('play').disabled=false;$('play').textContent='Play';status('');
    if(spectatorTargetId)startSpectating(spectatorTargetId);
  });
}
window.addEventListener('wormate:halloween-skins-ready',finishLoading);
const game = _Game(
  callback => callback(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/game`),
  $('game'),$('background'),$('preview'),
  key => key==='index.game.leader.top10' ? 'Top 10' : key,
  [
    () => {rendererReady=true;finishLoading();},
    () => {active=true;phase='playing';clearTimeout(connectionTimer);hideDeathScreen();$('play').blur();document.body.classList.add('playing');$('menu').hidden=true;$('game').style.display='block';window.dispatchEvent(new Event('resize'));if(spectatorTargetId){document.body.classList.add('spectating');scheduleSpectatorSwitch();}else dispatchEvent(new Event('wormate:joined'));},
    (dead, result) => {
      if(dead){
        window.wormateUI?.finish(result);active=false;phase='dying';pressing=false;keys.clear();clearTimeout(connectionTimer);hideDeathScreen();window.closeLocalAdmin?.();
        $('score').textContent=result[0];
        deathTimer=setTimeout(()=>{
  if(phase!=='dying')return;
  phase='dead';

  const result=$('result');
  const deathAd=$('death-ad');

  if(result){
    result.classList.add('death-fade');
    result.hidden=false;
  }

  if(deathAd) deathAd.hidden=false;
},3000);
      }
      else showMenu('Could not connect. Check that the local server is running.');
    },
    callback => {
      const dx=pointer.x-innerWidth/2,dy=pointer.y-innerHeight/2;
      if(adminRemoteAngle!==null)steeringAngle=adminRemoteAngle;
      else if(active&&Math.hypot(dx,dy)>4)steeringAngle=Math.atan2(dy,dx);
      callback(steeringAngle,active&&!spectatorTargetId&&(adminRemoteBoost||pressing||keys.size>0));
    }
  ]
);
async function rememberSkin(){
  const skin=game[1](),playerName=$('nickname').value.trim();
  try{localStorage.setItem('skin',String(skin));}catch{}
  try{await fetch('/api/profile/skin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:playerName,skin})});}catch{}
}
$('previous').onclick=()=>{game[4]();rememberSkin();};$('next').onclick=()=>{game[3]();rememberSkin();};
try {$('nickname').value=localStorage.getItem('nickname')||'';}catch{}
$('play-form').onsubmit=async event=>{
  event.preventDefault();if(!ready||phase!=='menu')return;
  phase='connecting';$('play').disabled=true;$('play').textContent='Connecting…';hideDeathScreen();
  // A click on the menu must not steer the newly spawned worm back toward it.
  steeringAngle=0;pointer={x:innerWidth,y:innerHeight/2};
  try{localStorage.setItem('nickname',$('nickname').value);}catch{}
  await rememberSkin();
  // Canvas layout must exist when the native client calculates its viewport.
  $('game').style.display='block';window.dispatchEvent(new Event('resize'));
  status('Connecting to the local arena…');
  if(!game[5]($('nickname').value.trim(),'guest')){showMenu('Ready to play again.');return;}
  connectionTimer=setTimeout(()=>{if(phase==='connecting')showMenu('Connection timed out. Try again.');},10000);
};
$('again').onclick=()=>{$('result').hidden=true;leave();};
$('quality').onchange=()=>game[7]($('quality').checked?1:0);
addEventListener('mousemove',e=>{pointer={x:e.clientX,y:e.clientY};});
$('game').addEventListener('mousedown',()=>pressing=true);
addEventListener('mouseup',()=>pressing=false);
addEventListener('keydown',e=>{if(active&&['Space','ShiftLeft','ShiftRight'].includes(e.code)){e.preventDefault();keys.add(e.code);}});
addEventListener('keyup',e=>{if(active&&['Space','ShiftLeft','ShiftRight'].includes(e.code))e.preventDefault();keys.delete(e.code);});
addEventListener('blur',()=>{pressing=false;keys.clear();});
$('game').addEventListener('contextmenu',e=>e.preventDefault());
$('game').addEventListener('touchmove',e=>{e.preventDefault();pointer={x:e.touches[0].clientX,y:e.touches[0].clientY};pressing=e.touches.length>1;},{passive:false});
$('game').addEventListener('touchstart',e=>{pointer={x:e.touches[0].clientX,y:e.touches[0].clientY};pressing=e.touches.length>1;},{passive:true});
$('game').addEventListener('touchend',()=>pressing=false);
// A missing archive texture would otherwise leave the old loader waiting forever.
setTimeout(()=>{if(!ready)status('An original asset failed to load. Check the server terminal and reload.');},12000);
