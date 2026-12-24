'use strict';
const $=id=>document.getElementById(id);
const status=(id,msg)=>$(id).textContent=msg;
const uid=()=>crypto.randomUUID();
// 브라우저 기본 알림창 대신 쓰는 흰 바탕 확인창. 확인=true, 취소/Esc=false.
function ask(message,ok='확인',cancel='취소'){return new Promise(resolve=>{const d=document.createElement('dialog');d.className='ask';const p=document.createElement('p');p.textContent=message;const row=document.createElement('div');row.className='askrow';const done=v=>{d.close();d.remove();resolve(v)};for(const [t,cls,v] of [[cancel,'askcancel',false],[ok,'askok',true]]){if(!t)continue;const b=document.createElement('button');b.type='button';b.textContent=t;b.className=cls;b.onclick=()=>done(v);row.append(b)}d.addEventListener('cancel',e=>{e.preventDefault();done(false)});d.append(p,row);document.body.append(d);d.showModal();row.lastChild.focus()})}
const notice=message=>ask(message,'확인',null);
const dateCode=d=>[String(d.getFullYear()).slice(-2),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('');
const fmt=(s,full=false)=>{s=Math.max(0,Math.floor(Number(s)||0));return (full||s>=3600?String(Math.floor(s/3600)).padStart(2,'0')+':':'')+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
let db, current=null, folder=null, rec, stream, ctx, analyser, raf, timer, startAt=0, elapsed=0, chunks=[], audioUrl='', geminiModel='', saving=false, audioBusy=false;
const openDb=()=>new Promise((resolve,reject)=>{const r=indexedDB.open('dadam-note-web',2);r.onblocked=()=>reject(new Error('다른 탭의 다담노트를 닫고 새로고침하세요.'));r.onupgradeneeded=e=>{const d=r.result,tx=r.transaction;if(e.oldVersion<1){d.createObjectStore('projects',{keyPath:'id'});d.createObjectStore('settings')}d.createObjectStore('audio');d.createObjectStore('chunks',{autoIncrement:true}).createIndex('pid','pid');tx.objectStore('projects').openCursor().onsuccess=ev=>{const c=ev.target.result;if(!c)return;const p=c.value;if(p.blob){tx.objectStore('audio').put(p.blob,p.id);p.size=p.blob.size;delete p.blob;c.update(p)}c.continue()}};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
function store(name,method,...args){return new Promise((resolve,reject)=>{const tx=db.transaction(name,['put','delete'].includes(method)?'readwrite':'readonly');const request=tx.objectStore(name)[method](...args);tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})}
function show(view){for(const id of ['home','review','tv','radio','youtube','webinar','download','admin','settings']){$(id).hidden=id!==view;$('nav-'+id).classList.toggle('active',id===view)}if(view==='review')renderReview();const lc=$('liveCard');const ms=$(view)?.classList.contains('media')&&rec&&rec.state!=='inactive'&&recP?.mediaKind===view?$(view):null;if(ms)ms.querySelector('.liveSlot').append(lc);else if(lc.parentElement.classList.contains('liveSlot')&&!(rec&&rec.state!=='inactive'))$('home').querySelector('.recbar').after(lc);else if(view==='home'&&lc.parentElement.classList.contains('liveSlot'))$('home').querySelector('.recbar').after(lc)}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>show(b.dataset.view));
function newProject(blob,name,duration=0){const d=new Date();return {id:uid(),title:$('title').value.trim()||name.replace(/\.[^.]+$/,''),created:d.toISOString(),date:dateCode(d),name,blob,size:blob.size,duration,relativePath:'',speakers:[{id:'s1',name:'질의자1',role:'question'},{id:'s2',name:'답변자1',role:'answer'}],segments:[],notes:''}}
function fileExtension(type){return type.includes('mp4')?'m4a':type.includes('ogg')?'ogg':type.includes('wav')?'wav':'webm'}
// 음성 원본은 audio 저장소에 따로 두고, 편집 저장 때는 스크립트만 다시 쓴다.
async function save(p=current){if(!p||!db)return;const {blob,...rest}=p;await store('projects','put',rest)}
async function history(){ // 한 줄 목록: 종류 · 제목 · 날짜/길이/크기 · 열기/수정/삭제
 let projects=await store('projects','getAll');projects.sort((a,b)=>b.created.localeCompare(a.created));const node=$('history');node.replaceChildren();
 node.classList.toggle('hempty',!projects.length);
 if(!projects.length){node.textContent='아직 저장된 회의가 없습니다.';return}
 const busy=()=>audioBusy||saving||(rec&&rec.state!=='inactive');
 const KIND={radio:['라디오','k-radio'],youtube:['유튜브','k-yt'],webinar:['웹세미나','k-web']};
 for(const p of projects){
  const row=document.createElement('div');row.className='hrow';
  const [kl,kc]=KIND[p.mediaKind]||(p.name&&!/_회의_\d+\.wav$/.test(p.name)?['파일','k-file']:['녹음','k-rec']);
  const tag=make('span',kl,'htag '+kc), name=make('span',p.title,'htitle');name.title=p.title;
  const d=new Date(p.created), pad=n=>String(n).padStart(2,'0'), meta=make('span',undefined,'hmeta'); // 칸마다 너비를 고정해 세로로 줄을 맞춘다
  for(const [t,c] of [[pad(d.getMonth()+1)+'.'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes()),'hc-date'],[p.duration?fmt(p.duration):'—','hc-dur'],[p.noAudio?'스크립트만':((p.size||0)/1048576).toFixed(1)+'MB','hc-size'],[p.segments?.length?'발언 '+p.segments.length:'—','hc-seg']])meta.append(make('span',t,c));
  const open=make('button','열기','hbtn');open.onclick=async()=>{if(busy())return notice('현재 작업 완료 후 열어주세요.');p.blob=await store('audio','get',p.id)||await linkedBlob(p)||new Blob([]);if(p.linked&&!p.blob.size)notice('연결된 원본 파일을 찾을 수 없습니다 (옮기거나 지웠을 수 있음).');current=p;activate();show('review')};
  const edit=make('button','수정','hbtn');edit.onclick=()=>{if(busy())return notice('현재 작업 완료 후 수정해 주세요.');const inp=document.createElement('input');inp.className='hedit';inp.value=p.title;name.replaceWith(inp);inp.focus();inp.select();
   const done=async ok=>{const t=inp.value.trim();if(ok&&t&&t!==p.title){p.title=t.slice(0,80);const {blob,...rest}=p;await store('projects','put',rest);if(current?.id===p.id){current.title=p.title;$('title').value=p.title}}history()};
   inp.onkeydown=e=>{if(e.key==='Enter')done(true);if(e.key==='Escape')done(false)};inp.onblur=()=>done(true)};
  const del=make('button','삭제','hbtn hdel');del.onclick=async()=>{if(busy())return notice('현재 작업 완료 후 삭제해 주세요.');
   if(!await ask('「'+p.title+'」 회의 기록과 녹음 원본을 이 앱에서 지울까요? 되돌릴 수 없습니다. (RECORDING·문서\\DADAM NOTE 폴더에 따로 저장된 파일은 지우지 않습니다)','삭제','취소'))return;
   await store('projects','delete',p.id);await store('audio','delete',p.id).catch(()=>{});await store('audio','delete',p.id+':video').catch(()=>{});if(current?.id===p.id){current=null;$('live').textContent='';liveRendered=0}history()};
  row.append(tag,name,meta,open,edit,del);node.append(row);
 }
}
function activate(){if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl=URL.createObjectURL(current.blob);for(const id of ['audio','reviewAudio']){$(id).src=audioUrl;$(id).hidden=false}$('title').value=current.title;updateConvertAction();status('audioInfo',current.name+' · '+(current.blob.size/1048576).toFixed(2)+' MB'+(current.relativePath?' · '+current.relativePath:''));renderReview()}
async function chooseFolder(){if(!window.showDirectoryPicker){status('recordStatus','이 브라우저는 폴더 직접 저장을 지원하지 않습니다. 원본 다운로드를 사용하세요.');return}try{folder=await showDirectoryPicker({mode:'readwrite'});await store('settings','put',folder,'folder');$('folder').value=folder.name;try{await writeSettingsFile()}catch(e){status('recordStatus','폴더 지정 완료 · 설정 파일 저장 실패')}}catch(e){if(e.name!=='AbortError')status('recordStatus','폴더 접근 실패: '+e.message)}}
async function writeOriginal(p){if(!folder)return;try{if(await folder.queryPermission({mode:'readwrite'})!=='granted')throw new Error('폴더 권한을 다시 지정해 주세요.');const dir=await folder.getDirectoryHandle(p.date,{create:true});const ext=p.name.includes('.')?p.name.split('.').pop().replace(/[^a-zA-Z0-9]/g,''):'webm';const name=p.date+'_'+p.id+'.'+ext;const handle=await dir.getFileHandle(name,{create:true});const w=await handle.createWritable();await w.write(p.blob);await w.close();p.relativePath=p.date+'/'+name;await save()}catch(e){status('recordStatus','원본은 브라우저에 저장됨. 폴더 복사 실패: '+e.message)}}
async function addAudio(blob,name,duration,handle){
 current=newProject(blob,name,duration);
 if(handle){current.fileHandle=handle;current.linked=true;await save();activate();await history();status('recordStatus','내 PC의 원본 파일을 그대로 씁니다 (복사하지 않음): '+name);return} // 내 PC 파일은 앱에 복사하지 않고 그 위치에서 읽는다
 await store('audio','put',blob,current.id);await save();activate();await writeOriginal(current);activate();await history();status('recordStatus',current.relativePath?'원본 저장 완료: '+current.relativePath:'브라우저 원본 저장 완료. 필요시 다운로드하세요.')}
async function linkedBlob(p){ // 연결해 둔 내 PC 파일을 다시 연다(권한을 한 번 묻는다)
 if(!p.fileHandle)return null;try{if(await p.fileHandle.queryPermission({mode:'read'})!=='granted'&&await p.fileHandle.requestPermission({mode:'read'})!=='granted')return null;return await p.fileHandle.getFile()}catch(e){return null}}
$('chooseFolder').onclick=chooseFolder;$('importBtn').onclick=async()=>{if(audioBusy||saving||(rec&&rec.state!=='inactive'))return;
 if(!window.showOpenFilePicker)return $('file').click();
 let h;try{const dir=await store('settings','get','audioDir').catch(()=>null);[h]=await showOpenFilePicker({id:'dadam-audio',...(dir?{startIn:dir}:{}),types:[{description:'음성·영상 파일',accept:{'audio/*':['.mp3','.m4a','.wav','.wma','.opus','.aac','.flac','.ogg','.oga','.amr','.webm'],'video/*':['.mp4','.mov','.mkv','.3gp','.wmv','.avi']}}]})}catch(e){return}
 const f=await h.getFile();audioBusy=true;buttons(false);let ok=false;
 try{await addAudio(f,f.name,0,h);ok=true}catch(x){status('recordStatus','불러오기 실패: '+x.message)}
 audioBusy=false;buttons(false);if(ok)await runAI('transcribe',$('convert'),'jobStatus')};
for(let i=0;i<27;i++)$('bars').append(document.createElement('i'));
function meter(){if(!analyser)return;const d=new Uint8Array(analyser.frequencyBinCount);analyser.getByteFrequencyData(d);[...$('bars').children].forEach((b,i)=>b.style.height=(4+(rec?.state==='recording'?d[i*2]/255*48:0))+'px');raf=requestAnimationFrame(meter)}
function updateClock(){$('clock').textContent=fmt(elapsed+(rec?.state==='recording'?(performance.now()-startAt)/1000:0),true)}
const micHelp=document.createElement('div');micHelp.className='hint';micHelp.hidden=true;micHelp.setAttribute('role','status');
$('recordStatus').after(micHelp);
function showMicHelp(e){
 micHelp.replaceChildren();
 const blocked=['NotAllowedError','PermissionDeniedError','SecurityError'].includes(e?.name)||/permission denied/i.test(e?.message||'');
 const explanation=blocked?'마이크 접근 권한이 차단되었습니다. Windows 설정과 브라우저의 사이트 권한을 모두 확인하세요.':'마이크를 사용할 수 없습니다. 입력 장치 연결 및 다른 앱의 마이크 사용 여부를 확인하세요.';
 micHelp.append(document.createTextNode(explanation),document.createElement('br'));
 const guide=document.createElement('div');guide.style.cssText='background:white;border:1px solid #dce3e6;border-radius:10px;padding:10px;margin:8px 0;color:#203242';
 const caption=document.createElement('strong');caption.textContent='Windows 필수 설정 3개 (켜기)';guide.append(caption);
 for(const label of ['마이크 접근','앱에서 마이크에 액세스하도록 허용','데스크톱 앱이 마이크에 액세스하도록 허용']){
  const row=document.createElement('div');row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid #e6ebed';
  const name=document.createElement('span');name.textContent=label;
  const state=document.createElement('span');state.style.cssText='display:flex;align-items:center;gap:5px;flex-shrink:0';state.append(document.createTextNode('켬'));
  const toggle=document.createElement('span');toggle.style.cssText='display:inline-flex;width:30px;height:17px;border-radius:12px;background:#0067b8;justify-content:flex-end;align-items:center;padding:2px;box-sizing:border-box';toggle.setAttribute('aria-hidden','true');
  const dot=document.createElement('span');dot.style.cssText='border-radius:50%;width:12px;height:12px;background:white';toggle.append(dot);state.append(toggle);row.append(name,state);guide.append(row);
 }
 const note=document.createElement('small');note.textContent='설정 예시. 실제 스위치를 조작하는 화면이 아닙니다. ChatGPT 앱 내부에서 실행하는 경우에만 해당 앱 권한도 확인하세요.';guide.append(note);micHelp.append(guide);
 for(const [label,url] of [['Windows 마이크 권한 설정 안내','https://support.microsoft.com/ko-kr/windows/privacy/turn-on-app-permissions-for-your-microphone-in-windows'],['Chrome 마이크 권한 설정 안내','https://support.google.com/chrome/answer/2693767?hl=ko-KO'],['사이트 권한 변경 안내','https://support.google.com/chrome/answer/114662?hl=ko']]){
 const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=label;micHelp.append(a,document.createElement('br'));
 }
 micHelp.append(document.createTextNode('Windows: 설정 → 개인 정보 및 보안 → 마이크 → 마이크 액세스 및 데스크톱 앱 허용. 브라우저 주소창의 사이트 정보에서 마이크 허용 후 새로고침하고 REC를 다시 누르세요. 회사 PC에서 설정이 잠겨 있으면 IT 담당자에게 문의하세요.'));
 micHelp.hidden=false;
}
function updateConvertAction(){const b=$('convert');b.hidden=!current||!!current.segments.length||!!(rec&&rec.state!=='inactive');b.textContent='스크립트 생성 재시도';b.disabled=audioBusy||saving||(rec&&rec.state!=='inactive')}
function buttons(active){$('start').disabled=active||audioBusy||saving;$('pause').disabled=!active;$('stop').disabled=!active;$('importBtn').disabled=active||audioBusy||saving;$('timer').classList.toggle('recording',active);updateConvertAction()}

window.addEventListener('beforeunload',e=>{if(rec&&rec.state!=='inactive'){e.preventDefault();e.returnValue=''}});
function download(blob,name){const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
function downloadAudio(){if(!current)return notice('음성 원본을 먼저 선택하세요.');download(current.blob,current.name)}
$('saveAudio').onclick=$('exportAudio').onclick=downloadAudio;
function editSave(){save().catch(e=>status('saveStatus','저장 실패: '+e.message));scheduleScript()}
function make(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
$('addSegment').onclick=()=>{if(!current)return;current.segments.push({id:uid(),speaker:current.speakers[0].id,start:Math.floor($('reviewAudio').currentTime||0),text:'',original:''});editSave();renderReview()};
$('notes').oninput=()=>{if(current){current.notes=$('notes').value;editSave()}};
$('title').onchange=()=>{if(current&&!rec?.state?.match(/recording|paused/)){current.title=$('title').value.trim()||current.title;editSave();history()}};
$('back').onclick=()=>show('home');$('openReview').onclick=()=>current?show('review'):notice('음성을 먼저 선택하세요.');
function transcript(){return current.segments.map(s=>(pauseMark(current,s)?pauseMark(current,s)+'\n\n':'')+fmt(s.start)+' '+(current.speakers.find(p=>p.id===s.speaker)?.name||'미지정')+': '+s.text).join('\n\n')}
$('exportMd').onclick=()=>{if(current)download(new Blob(['# '+current.title+'\n\n'+transcript()+'\n\n## 요약\n'+current.notes],{type:'text/markdown;charset=utf-8'}),current.title+'.md')};
$('exportJson').onclick=()=>{if(current){const {blob,...p}=current;download(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}),current.title+'.json')}};
$('print').onclick=()=>window.print();
async function jsonFetch(url,opts){const r=await fetch(url,opts);if(!r.ok)throw new Error('API 응답 오류 '+r.status);return r.json()}
const base='https://generativelanguage.googleapis.com/v1beta/';
function key(){const k=$('geminiKey').value.trim();if(!k)throw new Error('AI 설정에서 Gemini API 키를 입력하세요.');return k}
async function discover(){const k=key();let models=[],page='';do{let d=await jsonFetch(base+'models?pageSize=100'+(page?'&pageToken='+encodeURIComponent(page):''),{headers:{'x-goog-api-key':k}});models.push(...(d.models||[]));page=d.nextPageToken}while(page);const options=models.filter(m=>/^models\/gemini-\d+(?:\.\d+)?-flash$/.test(m.name)&&m.supportedGenerationMethods?.includes('generateContent'));options.sort((a,b)=>parseFloat(b.name.match(/\d+(?:\.\d+)?/)[0])-parseFloat(a.name.match(/\d+(?:\.\d+)?/)[0]));if(!options.length)throw new Error('사용 가능한 안정 Flash 모델을 찾지 못했습니다.');geminiModel=options[0].name;status('geminiStatus','연결 성공: '+geminiModel);return geminiModel}
let deviceId=null, vaultKey=null, vaultRecord=null;
const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a)));
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const rememberLabel=make('label',undefined,'check');
const rememberBox=make('input');rememberBox.type='checkbox';rememberBox.id='rememberGemini';
rememberLabel.append(rememberBox,document.createTextNode('이 브라우저에서 내 API 키 자동 기억 (암호화 저장)'));
$('geminiKey').after(rememberLabel);
const clearButton=[...$('checkGemini').parentElement.querySelectorAll('button')].find(b=>b.textContent.includes('키 지우기'));
const vaultInfo=make('p','키를 기억하면 다음 접속 시 자동으로 복원됩니다. 공용 PC에서는 선택하지 마세요.','muted');
rememberLabel.after(vaultInfo);
const hint=$('geminiKey').parentElement.querySelector('.hint');
if(hint)hint.textContent='Google 로그인으로 키가 자동 발급되지는 않습니다. 각 사용자 API 사용량과 비용은 본인 Google Cloud 프로젝트에 적용됩니다. 키 기억을 선택하면 현재 브라우저의 암호화 저장소와 지정한 폴더의 암호화 설정 파일을 사용합니다. 동일 브라우저 프로필 및 이 사이트의 코드가 키를 사용할 수 있으므로 운영용 중요 키 또는 공용 PC에는 저장하지 마세요. 기밀 회의 외부 전송은 금지합니다.';
const keyLabel=document.querySelector('label[for=geminiKey]');if(keyLabel)keyLabel.textContent='② 내 API 키';
document.querySelector('footer').textContent='다담노트 · DADAM Note v0.4.6 테스트 버전';
const configName=()=> 'DADAM_AI_SETTINGS_'+deviceId+'.json';
async function writeSettingsFile(){
 if(!folder||!db||!deviceId)return '브라우저에 저장됨';
 if(await folder.queryPermission({mode:'readwrite'})!=='granted')return '브라우저에 저장됨 (폴더 접근 권한 재설정 필요)';
 const data={version:1,device:deviceId,provider:$('provider').value,gemini:vaultRecord,updated:new Date().toISOString()};
 const handle=await folder.getFileHandle(configName(),{create:true});const w=await handle.createWritable();await w.write(JSON.stringify(data,null,2));await w.close();
 return '브라우저 및 '+folder.name+'/'+configName()+' 저장 완료';
}
async function persistKey(){
 if(!db)throw new Error('브라우저 저장소 준비 중입니다. 다시 시도하세요.');
 if(!vaultKey){vaultKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await store('settings','put',vaultKey,'geminiVaultKey')}
 const iv=crypto.getRandomValues(new Uint8Array(12));const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},vaultKey,new TextEncoder().encode(key()));
 vaultRecord={iv:b64(iv),ciphertext:b64(ciphertext)};await store('settings','put',vaultRecord,'geminiVaultRecord');
 try{status('geminiStatus','연결 성공: '+geminiModel+' · '+await writeSettingsFile())}catch(e){status('geminiStatus','연결 성공 · 브라우저 저장 완료 (폴더 설정 파일 쓰기 실패)')}
}
async function clearSavedKey(){
 vaultRecord=null;vaultKey=null;if(db){await store('settings','delete','geminiVaultRecord');await store('settings','delete','geminiVaultKey')}
 rememberBox.checked=false;let result='저장 키 삭제됨';
 try{if(db&&deviceId&&folder)result+=' · '+await writeSettingsFile()}catch(e){result+=' · 폴더 파일 갱신 실패(기존 암호문 복호화 키 삭제됨)'}
 status('geminiStatus',result);
}
async function restorePreferences(){
 deviceId=await store('settings','get','deviceId');if(!deviceId){deviceId=uid().slice(0,12);await store('settings','put',deviceId,'deviceId')}
 let pref=await store('settings','get','lastProvider');
 vaultKey=await store('settings','get','geminiVaultKey');vaultRecord=await store('settings','get','geminiVaultRecord');
 if(folder&&await folder.queryPermission({mode:'read'})==='granted'){try{const f=await (await folder.getFileHandle(configName())).getFile();const cfg=JSON.parse(await f.text());if(cfg.device===deviceId){if(!pref)pref=cfg.provider;if(!vaultRecord&&vaultKey&&cfg.gemini)vaultRecord=cfg.gemini}}catch(e){}}
 if(['gemini','local'].includes(pref))$('provider').value=pref;else $('provider').value='local';
 if(vaultKey&&vaultRecord){try{const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(vaultRecord.iv)},vaultKey,unb64(vaultRecord.ciphertext));$('geminiKey').value=new TextDecoder().decode(bytes);rememberBox.checked=true;status('geminiStatus','저장된 API 키 자동 복원됨 · 필요 시 연결 확인')}catch(e){status('geminiStatus','저장된 키를 복원할 수 없습니다. 다시 입력하세요.')}}
}
async function rememberMode(){if(!db)return;try{await store('settings','put',$('provider').value,'lastProvider');await writeSettingsFile()}catch(e){status('jobStatus','최근 처리 방식 저장 실패: '+e.message)}}
const providerSelect=$('provider');
for(const op of [...providerSelect.options])if(!['local','gemini'].includes(op.value))op.remove();
providerSelect.querySelector('[value=local]').textContent='로컬 AI (키 불필요)';
providerSelect.querySelector('[value=gemini]').textContent='Gemini Flash · 내 API 키';
providerSelect.value='local';
const setupButton=[...providerSelect.parentElement.querySelectorAll('button')].find(b=>b.textContent.includes('Gemini API 키 연결'));
if(setupButton){setupButton.textContent='Gemini API 키 설정';setupButton.onclick=()=>openGeminiDialog()}
const setupCard=$('geminiKey').closest('.card');
const dialog=make('dialog');dialog.style.cssText='width:min(92vw,520px);max-height:85vh;overflow:auto;border:1px solid var(--line);border-radius:16px;padding:0;box-shadow:0 20px 65px #0003;background:white;';
dialog.append(setupCard);setupCard.style.border='0';
const closeSetup=make('button','닫기 / 로컬 AI 사용','outline full');closeSetup.type='button';setupCard.append(closeSetup);
document.body.append(dialog);$('nav-settings').hidden=true;$('settings').hidden=true;
$('nav-settings').onclick=()=>openGeminiDialog();
const localHint=make('p','로컬 AI는 처음에 공개 음성 모델을 다운로드합니다. 계정·API 키·Python 설치는 필요 없으며 음성은 브라우저 안에서 처리합니다. 자동 화자 분리와 요약은 아직 지원하지 않습니다.','hint');
providerSelect.after(localHint);
function openGeminiDialog(){if(!dialog.open){if(!$('geminiKey').value.trim()&&!vaultRecord)rememberBox.checked=true;dialog.showModal()}}
async function closeGeminiDialog(){if(dialog.open)dialog.close();if(!geminiModel&&!vaultRecord){$('geminiKey').value='';if(providerSelect.value==='gemini'){providerSelect.value='local';await rememberMode()}}}
closeSetup.onclick=closeGeminiDialog;dialog.addEventListener('cancel',e=>{e.preventDefault();closeGeminiDialog()});
providerSelect.onchange=async()=>{if(providerSelect.value==='gemini'&&!$('geminiKey').value.trim()){openGeminiDialog();return}await rememberMode()};

$('geminiKey').oninput=()=>{geminiModel='';status('geminiStatus','')};
$('checkGemini').onclick=async()=>{const button=$('checkGemini');button.disabled=true;$('geminiKey').disabled=true;rememberBox.disabled=true;if(clearButton)clearButton.disabled=true;try{status('geminiStatus','모델 조회 중…');await discover();if(rememberBox.checked)await persistKey();else if(vaultRecord){await clearSavedKey();status('geminiStatus','연결 성공: '+geminiModel+' · 이번 탭에서만 사용')}providerSelect.value='gemini';await rememberMode();if(dialog.open)dialog.close();status('jobStatus','Gemini 연결 완료: '+geminiModel)}catch(e){status('geminiStatus',e.message+' · 키 또는 이용 권한을 확인하세요.')}finally{button.disabled=false;$('geminiKey').disabled=false;rememberBox.disabled=false;if(clearButton)clearButton.disabled=false}};
if(clearButton)clearButton.onclick=async()=>{$('geminiKey').value='';geminiModel='';try{await clearSavedKey();providerSelect.value='local';await rememberMode();if(dialog.open)dialog.close()}catch(e){status('geminiStatus','저장 키 삭제 실패: '+e.message)}};
rememberBox.onchange=async()=>{if(!rememberBox.checked&&vaultRecord){try{await clearSavedKey()}catch(e){status('geminiStatus','저장 키 삭제 실패: '+e.message)}}else if(rememberBox.checked){status('geminiStatus','연결 확인 버튼을 눌러 키를 저장하세요.')}};

let whisperWorker=null, whisperReady=false;
function localWorkerMain(){
 let asr=null, label='';
 self.onmessage=async({data})=>{
  try {
   if(!asr){
    self.postMessage({type:'progress',message:'로컬 Whisper 모델 준비 중… 최초 다운로드는 시간이 걸릴 수 있습니다.'});
    const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
    env.allowLocalModels=false;env.useBrowserCache=true;
    if(env.backends?.onnx?.wasm)env.backends.onnx.wasm.numThreads=1;
    // 그래픽 가속(WebGPU)이 되면 정확도가 높은 large-v3-turbo, 안 되면 CPU용 small로 내려간다.
    const adapter=await navigator.gpu?.requestAdapter().catch(()=>null);
    const progress_callback=p=>{if(p.status==='progress'&&p.total)self.postMessage({type:'progress',message:'처음 한 번만 준비합니다 · 음성 인식 모델 내려받는 중 '+Math.round(p.progress||0)+'%'})};
    const tries=[];
    if(adapter?.features?.has('shader-f16'))tries.push(['onnx-community/whisper-large-v3-turbo',{device:'webgpu',dtype:{encoder_model:'fp16',decoder_model_merged:'q4'}},'고정밀 모델 · 그래픽 가속']);
    tries.push(['onnx-community/whisper-small',{device:'wasm',dtype:'q8'},'기본 모델 · CPU']);
    let last;
    for(const [model,opts,name] of tries){try{asr=await pipeline('automatic-speech-recognition',model,{...opts,progress_callback});label=name;break}catch(e){last=e;asr=null}}
    if(!asr)throw last;
   }
   if(data.warm){self.postMessage({type:'ready',label});return}
   self.postMessage({type:'progress',message:'내 기기에서 음성 인식 중 ('+label+')… 창을 닫지 마세요.'});
   const out=await asr(data.audio,{language:'korean',task:'transcribe',chunk_length_s:30,stride_length_s:5,return_timestamps:true});
   const chunks=out.chunks?.length?out.chunks:[{timestamp:[0,0],text:out.text}];
   self.postMessage({type:'done',result:{segments:chunks.filter(c=>c.text?.trim()).map(c=>({speaker:'화자 미지정',start:c.timestamp?.[0]||0,end:c.timestamp?.[1],text:c.text.trim()}))}});
  }catch(e){self.postMessage({type:'error',message:e.message||String(e)})}
 };
}
updateConvertAction();$('convert').onclick=()=>runAI('transcribe',$('convert'),'jobStatus');$('recheck').onclick=()=>runAI('recheck',$('recheck'),'summaryStatus');$('summary').onclick=()=>runAI('summary',$('summary'),'summaryStatus');

/* ---------- 접속 확인 (웹판) : 허용된 구글 계정 이메일만 사용 ---------- */
function gateStart(){
 if(location.protocol==='app:'){document.body.classList.remove('locked');return} // PC 설치판은 로그인 없이 사용
 const KEY='dadam-auth-v1', norm=s=>String(s||'').trim().toLowerCase(), allowed=e=>DADAM_ALLOW.map(norm).includes(norm(e));
 const myIp=()=>fetch('https://api.ipify.org?format=json',{cache:'no-store'}).then(r=>r.json()).then(d=>d.ip||'').catch(()=>'');
 const unlock=email=>{document.body.classList.remove('locked');document.getElementById('gate')?.remove();addLogout(email)};
 const save=async email=>{try{localStorage.setItem(KEY,JSON.stringify({email:norm(email),ip:await myIp(),at:Date.now()}))}catch(e){}};
 let saved=null;try{saved=JSON.parse(localStorage.getItem(KEY)||'null')}catch(e){}
 (async()=>{
  // 자동 로그인: 이 브라우저에서 로그인한 적이 있고, 허용된 이메일이며, 접속 IP가 같을 때
  if(saved&&allowed(saved.email)){const ip=await myIp();if(!ip||!saved.ip||ip===saved.ip){unlock(saved.email);return}}
  showGate(saved?.email||'');
 })();
 function showGate(prefill){
  const g=document.createElement('div');g.id='gate';
  g.innerHTML='<div class="gatebox"><span class="brand-logo gatelogo" role="img" aria-label="다담노트"></span>'+
   '<h2>로그인</h2><p>허용된 구글(Gmail) 계정으로만 사용할 수 있습니다.</p>'+
   '<input id="gateEmail" type="email" autocomplete="email" placeholder="ooo@gmail.com">'+
   '<div id="gateGoogle"></div><button id="gateBtn" class="primary">구글 메일로 로그인</button><p id="gateMsg" class="gatemsg"></p></div>';
  document.body.appendChild(g);
  const input=g.querySelector('#gateEmail'), msg=g.querySelector('#gateMsg'), btn=g.querySelector('#gateBtn');input.value=prefill;input.focus();
  const fail=t=>{msg.textContent=t};
  const check=()=>{const e=norm(input.value);if(!/^[^@\s]+@gmail\.com$/.test(e)){fail('구글 메일 주소(ooo@gmail.com)를 입력하세요.');return null}if(!allowed(e)){fail('접속이 허용되지 않은 이메일입니다.');return null}return e};
  if(DADAM_GOOGLE_CLIENT_ID){ // 구글 계정으로 본인 확인(설정된 경우)
   const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;
   s.onload=()=>{google.accounts.id.initialize({client_id:DADAM_GOOGLE_CLIENT_ID,auto_select:false,callback:async r=>{
     let p={};try{p=JSON.parse(decodeURIComponent(escape(atob(r.credential.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')))))}catch(e){}
     const want=check();if(!want)return;
     if(!p.email_verified||norm(p.email)!==want){fail('입력한 이메일과 구글 로그인 계정이 다릅니다.');return}
     await save(want);unlock(want)}})};
   document.head.appendChild(s);
   btn.onclick=()=>{if(!check())return;msg.textContent='구글 로그인 창에서 계정을 선택하세요.';try{google.accounts.id.prompt()}catch(e){fail('구글 로그인을 불러오지 못했습니다. 잠시 후 다시 시도하세요.')}};
  }else btn.onclick=async()=>{const e=check();if(!e)return;await save(e);unlock(e)};
  input.onkeydown=e=>{if(e.key==='Enter')btn.click()};
 }
 function addLogout(email){return; // 로그아웃 표시는 하지 않는다(허용된 이메일로 한 번 로그인하면 계속 사용)
  const f=document.querySelector('footer');if(!f||f.querySelector('.logout'))return;
  const a=document.createElement('a');a.href='#';a.className='logout';a.textContent=' · '+email+' 로그아웃';
  a.onclick=e=>{e.preventDefault();try{localStorage.removeItem(KEY)}catch(x){}location.reload()};f.appendChild(a);
 }
}

// 접속 허용 이메일·구글 클라이언트 ID는 웹판 전용 파일 allow.js에 둔다(PC 설치판에는 넣지 않음)
const DADAM_ALLOW=window.DADAM_ALLOW_LIST||[];
const DADAM_GOOGLE_CLIENT_ID=window.DADAM_GOOGLE_ID||'';
gateStart();
