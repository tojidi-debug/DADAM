'use strict';
const $=id=>document.getElementById(id);
const status=(id,msg)=>$(id).textContent=msg;
const uid=()=>crypto.randomUUID();
const dateCode=d=>[String(d.getFullYear()).slice(-2),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('');
const fmt=(s,full=false)=>{s=Math.max(0,Math.floor(Number(s)||0));return (full||s>=3600?String(Math.floor(s/3600)).padStart(2,'0')+':':'')+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
let db, current=null, folder=null, rec, stream, ctx, analyser, raf, timer, startAt=0, elapsed=0, chunks=[], audioUrl='', geminiModel='', saving=false, audioBusy=false;
const openDb=()=>new Promise((resolve,reject)=>{const r=indexedDB.open('dadam-note-web',1);r.onupgradeneeded=()=>{r.result.createObjectStore('projects',{keyPath:'id'});r.result.createObjectStore('settings')};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
function store(name,method,...args){return new Promise((resolve,reject)=>{const tx=db.transaction(name,['put','delete'].includes(method)?'readwrite':'readonly');const request=tx.objectStore(name)[method](...args);tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})}
function show(view){for(const id of ['home','review','settings']){$(id).hidden=id!==view;$('nav-'+id).classList.toggle('active',id===view)}if(view==='review')renderReview()}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>show(b.dataset.view));
function newProject(blob,name,duration=0){const d=new Date();return {id:uid(),title:$('title').value.trim()||name.replace(/\.[^.]+$/,''),created:d.toISOString(),date:dateCode(d),name,blob,duration,relativePath:'',speakers:[{id:'s1',name:'질의자1',role:'question'},{id:'s2',name:'답변자1',role:'answer'}],segments:[],notes:''}}
function fileExtension(type){return type.includes('mp4')?'m4a':type.includes('ogg')?'ogg':type.includes('wav')?'wav':'webm'}
async function save(){if(!current||!db)return;await store('projects','put',current)}
async function history(){let projects=await store('projects','getAll');projects.sort((a,b)=>b.created.localeCompare(a.created));const node=$('history');node.replaceChildren();if(!projects.length){node.textContent='아직 저장된 회의가 없습니다.';return}for(const p of projects){const row=document.createElement('div');row.className='list-item';const info=document.createElement('div');const name=document.createElement('strong');name.textContent=p.title;const line=document.createElement('small');line.textContent=new Date(p.created).toLocaleString('ko-KR')+' · '+Math.round(p.blob.size/1024)+' KB';info.append(name,document.createElement('br'),line);const btn=document.createElement('button');btn.className='outline';btn.textContent='열기';btn.onclick=async()=>{if(audioBusy||saving||(rec&&rec.state!=='inactive')){alert('현재 작업 완료 후 열어주세요.');return}current=p;activate();show('review')};row.append(info,btn);node.append(row)}}
function activate(){if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl=URL.createObjectURL(current.blob);for(const id of ['audio','reviewAudio']){$(id).src=audioUrl;$(id).hidden=false}$('title').value=current.title;updateConvertAction();status('audioInfo',current.name+' · '+(current.blob.size/1048576).toFixed(2)+' MB'+(current.relativePath?' · '+current.relativePath:''));renderReview()}
async function chooseFolder(){if(!window.showDirectoryPicker){status('recordStatus','이 브라우저는 폴더 직접 저장을 지원하지 않습니다. 원본 다운로드를 사용하세요.');return}try{folder=await showDirectoryPicker({mode:'readwrite'});await store('settings','put',folder,'folder');$('folder').value=folder.name;try{await writeSettingsFile()}catch(e){status('recordStatus','폴더 지정 완료 · 설정 파일 저장 실패')}}catch(e){if(e.name!=='AbortError')status('recordStatus','폴더 접근 실패: '+e.message)}}
async function writeOriginal(p){if(!folder)return;try{if(await folder.queryPermission({mode:'readwrite'})!=='granted')throw new Error('폴더 권한을 다시 지정해 주세요.');const dir=await folder.getDirectoryHandle(p.date,{create:true});const ext=p.name.includes('.')?p.name.split('.').pop().replace(/[^a-zA-Z0-9]/g,''):'webm';const name=p.date+'_'+p.id+'.'+ext;const handle=await dir.getFileHandle(name,{create:true});const w=await handle.createWritable();await w.write(p.blob);await w.close();p.relativePath=p.date+'/'+name;await save()}catch(e){status('recordStatus','원본은 브라우저에 저장됨. 폴더 복사 실패: '+e.message)}}
async function addAudio(blob,name,duration){current=newProject(blob,name,duration);await save();activate();await writeOriginal(current);activate();await history();status('recordStatus',current.relativePath?'원본 저장 완료: '+current.relativePath:'브라우저 원본 저장 완료. 필요시 다운로드하세요.')}
$('chooseFolder').onclick=chooseFolder;$('importBtn').onclick=()=>{if(!audioBusy&&!saving&&(!rec||rec.state==='inactive'))$('file').click()};$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;audioBusy=true;buttons(false);try{await addAudio(f,f.name,0);await runAI('transcribe',$('convert'),'jobStatus')}catch(x){status('recordStatus','저장 실패: '+x.message)}finally{audioBusy=false;buttons(false);updateConvertAction();e.target.value=''}};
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
function updateConvertAction(){const b=$('convert');b.hidden=!current||!!current.segments.length;b.textContent='스크립트 생성 재시도';b.disabled=audioBusy||saving||(rec&&rec.state!=='inactive')}
function buttons(active){$('start').disabled=active||audioBusy||saving;$('pause').disabled=!active;$('stop').disabled=!active;$('importBtn').disabled=active||audioBusy||saving;$('timer').classList.toggle('recording',active);updateConvertAction()}

$('start').onclick=async()=>{if(audioBusy||saving)return;micHelp.hidden=true;if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){status('recordStatus','현재 브라우저에서 녹음을 지원하지 않습니다.');showMicHelp({});return}audioBusy=true;buttons(false);try{stream=await navigator.mediaDevices.getUserMedia({audio:true});rec=new MediaRecorder(stream);chunks=[];elapsed=0;startAt=performance.now();rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};rec.onstop=async()=>{const blob=new Blob(chunks,{type:rec.mimeType||'audio/webm'});clearInterval(timer);cancelAnimationFrame(raf);stream.getTracks().forEach(t=>t.stop());if(ctx)ctx.close();analyser=null;status('recordLabel','저장 중');try{await addAudio(blob,dateCode(new Date())+'_회의_'+Date.now()+'.'+fileExtension(blob.type),elapsed);status('recordLabel','녹음 완료');await runAI('transcribe',$('convert'),'jobStatus')}catch(e){status('recordStatus','저장 실패: '+e.message);download(blob,'녹음_복구.'+fileExtension(blob.type))}finally{audioBusy=false;buttons(false);$('pause').textContent='Ⅱ PAUSE'}};rec.start(1000);audioBusy=false;buttons(true);status('recordLabel','녹음 중');status('recordStatus','');timer=setInterval(updateClock,200);try{ctx=new AudioContext();analyser=ctx.createAnalyser();analyser.fftSize=128;ctx.createMediaStreamSource(stream).connect(analyser);meter()}catch(e){}}catch(e){stream?.getTracks().forEach(t=>t.stop());status('recordStatus','녹음 시작 실패: '+e.message);showMicHelp(e);audioBusy=false;buttons(false)}};
$('pause').onclick=()=>{if(rec.state==='recording'){elapsed+=(performance.now()-startAt)/1000;rec.pause();$('pause').textContent='▶ RESUME';status('recordLabel','일시정지')}else if(rec.state==='paused'){startAt=performance.now();rec.resume();$('pause').textContent='Ⅱ PAUSE';status('recordLabel','녹음 중')}updateClock()};
$('stop').onclick=()=>{if(rec.state==='recording')elapsed+=(performance.now()-startAt)/1000;audioBusy=true;rec.stop();$('pause').disabled=true;$('stop').disabled=true;updateClock()};
window.addEventListener('beforeunload',e=>{if(rec&&rec.state!=='inactive'){e.preventDefault();e.returnValue=''}});
function download(blob,name){const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
function downloadAudio(){if(!current)return alert('음성 원본을 먼저 선택하세요.');download(current.blob,current.name)}
$('saveAudio').onclick=$('exportAudio').onclick=downloadAudio;
function editSave(){save().catch(e=>status('saveStatus','저장 실패: '+e.message))}
function make(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
function renderReview(){const list=$('speakerList'),segments=$('segments');list.replaceChildren();segments.replaceChildren();if(!current){status('docTitle','회의 스크립트');status('docMeta','');status('reviewSubtitle','회의를 먼저 선택하세요.');$('notes').value='';return}status('docTitle',current.title);status('docMeta',new Date(current.created).toLocaleString('ko-KR')+' · '+current.segments.length+'개 발언');status('reviewSubtitle','원본 음성을 들으며 화자 및 발언을 검토하세요.');$('notes').value=current.notes||'';for(const s of current.speakers){const row=make('div',undefined,'speakerrow');const role=make('select');for(const [value,label] of [['question','질의자'],['answer','답변자'],['other','기타']]){const op=make('option',label);op.value=value;role.append(op)}role.value=s.role;role.onchange=()=>{s.role=role.value;editSave();renderReview()};const inp=make('input');inp.value=s.name;inp.setAttribute('aria-label','화자 이름');inp.onchange=()=>{s.name=inp.value.trim()||'발언자';editSave();renderReview()};row.append(role,inp);list.append(row)}if(!current.segments.length)segments.append(make('p','아직 발언이 없습니다. 음성 변환을 실행하거나 발언을 직접 추가하세요.'));for(const seg of current.segments){let speaker=current.speakers.find(s=>s.id===seg.speaker);const box=make('div',undefined,'seg');const head=make('div',undefined,'segheader');const t=make('button',fmt(seg.start),'time');t.title='원본 해당 지점 재생';t.onclick=()=>{$('reviewAudio').currentTime=seg.start;$('reviewAudio').play().catch(()=>{})};const jump=make('input');jump.type='number';jump.min=0;jump.value=seg.start;jump.style.width='72px';jump.title='시작 초';jump.onchange=()=>{seg.start=Math.max(0,Number(jump.value)||0);editSave();renderReview()};const sel=make('select');for(const sp of current.speakers){const op=make('option',sp.name);op.value=sp.id;sel.append(op)}sel.value=seg.speaker;sel.onchange=()=>{seg.speaker=sel.value;editSave();renderReview()};const name=make('strong',speaker?.name||'미지정','speakername '+(speaker?.role||'other'));const del=make('button','×');del.title='발언 삭제';del.onclick=()=>{if(confirm('이 발언을 삭제할까요? 원본 녹음은 유지됩니다.')){current.segments=current.segments.filter(x=>x.id!==seg.id);editSave();renderReview()}};head.append(t,jump,name,sel,del);const speech=make('textarea',undefined,'speech');speech.rows=Math.max(2,Math.ceil(seg.text.length/55));speech.value=seg.text;speech.setAttribute('aria-label','발언 내용');speech.oninput=()=>{seg.text=speech.value;editSave()};box.append(head,speech);if(seg.original&&seg.original!==seg.text)box.append(make('div','AI 초안: '+seg.original,'original'));segments.append(box)}}
$('addSpeaker').onclick=()=>{if(!current)return;const role=prompt('화자 역할: 질의자 / 답변자 / 기타','답변자');if(role===null)return;const r=role==='질의자'?'question':role==='답변자'?'answer':'other';current.speakers.push({id:uid(),name:(r==='other'?'발언자':role)+(current.speakers.filter(s=>s.role===r).length+1),role:r});editSave();renderReview()};
$('addSegment').onclick=()=>{if(!current)return;current.segments.push({id:uid(),speaker:current.speakers[0].id,start:Math.floor($('reviewAudio').currentTime||0),text:'',original:''});editSave();renderReview()};
$('notes').oninput=()=>{if(current){current.notes=$('notes').value;editSave()}};
$('title').onchange=()=>{if(current&&!rec?.state?.match(/recording|paused/)){current.title=$('title').value.trim()||current.title;editSave();history()}};
$('saveProject').onclick=async()=>{if(!current)return;try{await save();status('saveStatus','저장 완료');await history()}catch(e){status('saveStatus',e.message)}};
$('back').onclick=()=>show('home');$('openReview').onclick=()=>current?show('review'):alert('음성을 먼저 선택하세요.');
function transcript(){return current.segments.map(s=>fmt(s.start)+' '+(current.speakers.find(p=>p.id===s.speaker)?.name||'미지정')+': '+s.text).join('\n\n')}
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
document.querySelector('footer').textContent='다담노트 · DADAM Note Web v0.2.2 테스트 버전';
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
$('audioInfo').closest('.card').querySelector('h2').textContent='AI 처리 설정 및 결과';
const autoInfo=make('p','녹음 종료 또는 음성 파일 불러오기 후 원본을 저장하고 스크립트 생성을 자동으로 시작합니다. 외부 전송은 확인 후 진행합니다.','muted');
$('convert').before(autoInfo);
for(const op of [...providerSelect.options])if(!['local','gemini'].includes(op.value))op.remove();
providerSelect.querySelector('[value=local]').textContent='로컬 AI · 브라우저 Whisper (키 불필요)';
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
 let asr=null;
 self.onmessage=async({data})=>{
  try {
   if(!asr){
    self.postMessage({type:'progress',message:'로컬 Whisper 모델 준비 중… 최초 다운로드는 시간이 걸릴 수 있습니다.'});
    const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
    env.allowLocalModels=false;env.useBrowserCache=true;
    if(env.backends?.onnx?.wasm)env.backends.onnx.wasm.numThreads=1;
    asr=await pipeline('automatic-speech-recognition','onnx-community/whisper-small',{device:'wasm',dtype:'q8',progress_callback:p=>{if(p.status==='progress'&&p.total)self.postMessage({type:'progress',message:'모델 다운로드 중: '+Math.round(p.progress||0)+'%'})}});
   }
   self.postMessage({type:'progress',message:'내 기기에서 음성 인식 중… 창을 닫지 마세요.'});
   const out=await asr(data.audio,{language:'korean',task:'transcribe',chunk_length_s:30,stride_length_s:5,return_timestamps:true});
   const chunks=out.chunks?.length?out.chunks:[{timestamp:[0,0],text:out.text}];
   self.postMessage({type:'done',result:{segments:chunks.filter(c=>c.text?.trim()).map(c=>({speaker:'화자 미지정',start:c.timestamp?.[0]||0,text:c.text.trim()}))}});
  }catch(e){self.postMessage({type:'error',message:e.message||String(e)})}
 };
}
async function localTranscribe(blob,statusId){
 if(!window.Worker||!window.OfflineAudioContext)throw new Error('이 브라우저는 로컬 음성 인식을 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.');
 if(!whisperReady&&!confirm('공개 Whisper 음성 인식 모델을 다운로드해 이 브라우저에서 실행합니다. 음성 원본은 외부 AI로 전송하지 않습니다. 첫 실행은 시간이 걸릴 수 있습니다. 계속하시겠습니까?'))throw new Error('로컬 모델 준비 취소');
 status(statusId,'음성 파일 해석 중…');
 const offline=new OfflineAudioContext(1,1,16000);const decoded=await offline.decodeAudioData(await blob.arrayBuffer());
 if(decoded.duration>30*60)throw new Error('로컬 웹 테스트 버전은 30분 이하 음성을 지원합니다. 긴 원본은 분할하여 처리하세요.');
 const audio=new Float32Array(decoded.length);for(let ch=0;ch<decoded.numberOfChannels;ch++){const data=decoded.getChannelData(ch);for(let i=0;i<audio.length;i++)audio[i]+=data[i]/decoded.numberOfChannels}
 if(!whisperWorker){const u=URL.createObjectURL(new Blob(['('+localWorkerMain.toString()+')();'],{type:'text/javascript'}));whisperWorker=new Worker(u,{type:'module'});URL.revokeObjectURL(u)}
 return new Promise((resolve,reject)=>{
  const w=whisperWorker;
  const fail=err=>{whisperReady=false;w.terminate();whisperWorker=null;reject(new Error(err))};
  w.onmessage=({data})=>{if(data.type==='progress')status(statusId,data.message);else if(data.type==='done'){whisperReady=true;resolve(data.result)}else if(data.type==='error')fail('로컬 AI 처리 실패: '+data.message)};
  w.onerror=e=>fail('로컬 AI 실행 실패: '+(e.message||'브라우저 또는 모델 다운로드 오류'));
  w.postMessage({audio},[audio.buffer]);
 });
}
async function audioData(blob){if(blob.size>12*1024*1024)throw new Error('웹 테스트 버전은 12MB 이하 음성만 Gemini에 전송합니다. 긴 회의는 분할하여 처리하세요.');return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(blob)})}
function parseGeminiTranscript(raw){
 const clean=raw.trim().replace(/^﻿/,'').replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1').trim();
 let parsed;try{parsed=JSON.parse(clean)}catch(e){throw new Error('Gemini가 요청한 스크립트 형식(JSON)으로 응답하지 않았습니다. 원본은 저장되어 있습니다. 다시 시도하거나 로컬 AI로 변환하세요.')}
 if(!parsed||!Array.isArray(parsed.segments)||!parsed.segments.length)throw new Error('Gemini가 유효한 발언을 반환하지 않았습니다. 원본은 유지됩니다.');
 if(parsed.segments.some(x=>!x||typeof x.speaker!=='string'||typeof x.text!=='string'||!Number.isFinite(x.start)||x.start<0))throw new Error('Gemini 스크립트의 화자 또는 시간 형식이 잘못되었습니다. 다시 시도하세요.');
 return parsed;
}
async function ai(action){if(!current)throw new Error('회의를 먼저 선택하세요.');const p=current, provider=$('provider').value, hasAudio=action!=='summary';const instructions=action==='summary'?'다음 회의 스크립트를 한국어로 핵심 사실, 주요 질의·답변, 결정사항, 후속조치로 요약하세요. 없는 사실은 추가하지 마세요.\n'+transcript():'한국어 원본 음성을 듣고 실제 발언을 충실하게 전사하세요. 화자별로 구분하고 시작 초를 기록하세요. 역할이 불명확하면 발언자 번호로 표기하고 추측하지 마세요. JSON만 반환: {"segments":[{"speaker":"발언자1","start":0,"text":"발언"}]}. 예상 화자 수: '+($('speakerCount').value||'자동')+(action==='recheck'?'\n기존 스크립트(참고용): '+transcript():'');
if(provider==='gemini'){if(!$('geminiKey').value.trim()){openGeminiDialog();throw new Error('Gemini API 키를 연결하거나 로컬 AI를 선택하세요.')}key();if(!confirm('Google Gemini에 '+(hasAudio?'선택된 음성 원본 및 요청 내용':'현재 스크립트')+'을 전송할까요? API 비용이 발생할 수 있습니다. 기밀 자료는 전송하지 마세요.'))throw new Error('전송 취소');const model=geminiModel||await discover();let parts=[{text:instructions}];if(hasAudio)parts.push({inline_data:{mime_type:p.blob.type.split(';')[0]||'audio/webm',data:await audioData(p.blob)}});const d=await jsonFetch(base+model+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key()},body:JSON.stringify({contents:[{parts}],generationConfig:hasAudio?{responseMimeType:'application/json',responseJsonSchema:{type:'object',properties:{segments:{type:'array',items:{type:'object',properties:{speaker:{type:'string'},start:{type:'number'},text:{type:'string'}},required:['speaker','start','text']}}},required:['segments']}}:{}})});const candidate=d.candidates?.[0];const result=(candidate?.content?.parts||[]).filter(x=>!x.thought&&typeof x.text==='string').map(x=>x.text).join('').trim();if(!result)throw new Error('Gemini 응답이 비어 있습니다. 음성 파일 또는 모델 연결을 확인하세요. 원본은 유지됩니다.');if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');if(action==='summary')return result;if(candidate.finishReason&&candidate.finishReason!=='STOP')throw new Error('Gemini 응답이 완료되지 않았습니다 ('+candidate.finishReason+'). 짧은 파일로 다시 시도하세요. 원본은 유지됩니다.');return parseGeminiTranscript(result)}
if(provider==='local'){if(action==='summary')throw new Error('로컬 음성 인식은 요약 기능을 지원하지 않습니다. Gemini를 선택하거나 직접 요약해 주세요.');const result=await localTranscribe(p.blob,action==='recheck'?'summaryStatus':'jobStatus');if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');return result}throw new Error('지원되지 않는 처리 방식입니다.')}
function applySegments(result){if(!Array.isArray(result?.segments)||!result.segments.length)throw new Error('유효한 발언을 반환하지 않았습니다.');const map=new Map(), speakers=[], segments=[];for(const x of result.segments){if(typeof x.text!=='string'||!x.text.trim())continue;const name=String(x.speaker||'미지정').slice(0,80);if(!map.has(name)){const id=uid();map.set(name,id);speakers.push({id,name,role:'other'})}segments.push({id:uid(),speaker:map.get(name),start:Math.max(0,Number(x.start)||0),text:x.text,original:x.text})}if(!segments.length)throw new Error('빈 발언입니다.');if(current.segments.length&&!confirm('현재 스크립트를 AI 새 초안으로 교체할까요? 원본 음성은 유지됩니다.'))return;current.previousDraft={speakers:current.speakers,segments:current.segments};current.speakers=speakers;current.segments=segments;editSave();renderReview();show('review')}
async function runAI(action,button,statusId){if(saving)return;if(rec&&rec.state!=='inactive'){status(statusId,'녹음 종료 후 처리하세요.');return;}saving=true;button.disabled=true;$('start').disabled=true;$('importBtn').disabled=true;status(statusId,'AI 처리 중…');try{const result=await ai(action);if(action==='summary'){if(typeof result!=='string'||!result.trim())throw new Error('유효한 요약이 없습니다.');current.notes=result;$('notes').value=result;await save()}else applySegments(result);status(statusId,'처리 완료. 원본과 대조해 주세요.')}catch(e){status(statusId,e.message)}finally{saving=false;button.disabled=false;buttons(false)}}
updateConvertAction();$('convert').onclick=()=>runAI('transcribe',$('convert'),'jobStatus');$('recheck').onclick=()=>runAI('recheck',$('recheck'),'summaryStatus');$('summary').onclick=()=>runAI('summary',$('summary'),'summaryStatus');
(async()=>{try{db=await openDb();folder=await store('settings','get','folder');if(folder)$('folder').value=folder.name;await restorePreferences();if(providerSelect.value==='gemini'&&!$('geminiKey').value.trim())providerSelect.value='local';await history()}catch(e){status('recordStatus','브라우저 저장소 오류: '+e.message)}if(!window.showDirectoryPicker)$('chooseFolder').title='지원 브라우저: 데스크톱 Chrome/Edge 등'})()
