'use strict';
// 다담노트 v0.3.2 — PCM(WAV) 녹음, 녹음 중 원본 보호·복구, 구간별 실시간/전체 전사, 스크립트 검토 화면.
// app.js 뒤에 로드되며 app.js의 전역(db, current, rec, folder …)을 함께 쓴다.

const RATE=16000;      // 녹음·전사 표준 샘플레이트 (16kHz 모노 16bit ≈ 115MB/시간)
const FLUSH_SEC=5;     // 이 간격으로 녹음 조각을 브라우저 저장소에 기록 → 비정상 종료 시 손실 최대 5초
// 웹에서는 짧은 구간부터 표시하고, 스트리밍 엔진이 있는 PC에서는 기존 정밀 구간을 유지한다.
function liveLimits(provider,native,streaming,backlog){
 if(native)return [10,18];
 if(provider==='gemini')return backlog>2?[8,14]:streaming?[6,10]:[4,7];
 return backlog>2?[6,10]:[3,6];
}
const FULL_SEC=240;    // 전체 전사 구간 길이(초). WAV 7.7MB → Gemini 인라인 요청 한도(20MB) 이내

let recP=null, recRate=RATE, node=null, wake=null, unlock=null, blockAck=null, changingRec=false;
let pending=[], pendingLen=0, seq=0, failed=[], lastWrite=Promise.resolve(), total=0;
let liveOn=false, liveStarted=false, liveProvider='local', liveBuf=[], liveLen=0, liveStart=0, liveDoneSec=0, liveFail=0, liveRendered=0, draining=Promise.resolve();

/* ---------- PCM / WAV ---------- */
const workletUrl=URL.createObjectURL(new Blob([`registerProcessor('dadam-pcm',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(4096);this.n=0;this.hold=false;this.port.onmessage=e=>{if(e.data==='flush'){this.hold=true;if(this.n){this.port.postMessage(this.b.slice(0,this.n));this.n=0}this.port.postMessage('flushed')}else if(e.data==='resume')this.hold=false}}process(i){if(this.hold)return true;const c=i[0]&&i[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===4096){this.port.postMessage(this.b.slice());this.n=0}}return true}})`],{type:'text/javascript'}));
// PAUSE/STOP 직전 워크릿의 마지막 부분 버퍼까지 수신한다.
function drainBlock(){
 if(!node)return Promise.resolve();
 return new Promise(resolve=>{
  const finish=()=>{clearTimeout(timeout);blockAck=null;resolve()};
  const timeout=setTimeout(finish,400);blockAck=finish;node.port.postMessage('flush');
 });
}
function toInt16(f){const o=new Int16Array(f.length);for(let i=0;i<f.length;i++){const v=Math.max(-1,Math.min(1,f[i]));o[i]=v<0?v*32768:v*32767}return o}
function join(parts,len){const o=new Int16Array(len);let at=0;for(const p of parts){o.set(p,at);at+=p.length}return o}
function rms(p,from=0,to=p.length){let s=0,n=0;for(let i=from;i<to;i+=4){s+=p[i]*p[i];n++}return n?Math.sqrt(s/n):0}
function wavBlob(parts,rate){
 const bytes=parts.reduce((n,p)=>n+p.byteLength,0), h=new DataView(new ArrayBuffer(44));
 const w=(o,s)=>[...s].forEach((c,i)=>h.setUint8(o+i,c.charCodeAt(0)));
 w(0,'RIFF');h.setUint32(4,36+bytes,true);w(8,'WAVEfmt ');h.setUint32(16,16,true);h.setUint16(20,1,true);h.setUint16(22,1,true);
 h.setUint32(24,rate,true);h.setUint32(28,rate*2,true);h.setUint16(32,2,true);h.setUint16(34,16,true);w(36,'data');h.setUint32(40,bytes,true);
 return new Blob([h,...parts],{type:'audio/wav'});
}

/* ---------- 녹음 조각 저장소 ---------- */
const chunksOf=pid=>new Promise((res,rej)=>{const r=db.transaction('chunks').objectStore('chunks').index('pid').getAll(pid);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const dropChunks=pid=>new Promise((res,rej)=>{const tx=db.transaction('chunks','readwrite');const r=tx.objectStore('chunks').index('pid').openKeyCursor(IDBKeyRange.only(pid));r.onsuccess=()=>{const c=r.result;if(c){tx.objectStore('chunks').delete(c.primaryKey);c.continue()}};tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error)});
function flush(){
 if(!pendingLen)return lastWrite;
 const rec0={pid:recP.id,seq:seq++,data:join(pending,pendingLen).buffer};pending=[];pendingLen=0;
 // 저장소 기록 실패(용량 부족 등) 시에도 조각은 메모리에 남겨 STOP 때 합친다.
 lastWrite=lastWrite.then(()=>store('chunks','put',rec0)).catch(e=>{failed.push(rec0);status('recordStatus','임시 저장 실패(메모리에 보관 중): '+e.message)});
 return lastWrite;
}
async function recoverRecordings(){
 const run=async()=>{for(const p of await store('projects','getAll')){
  if(!p.recording)continue;
  const parts=(await chunksOf(p.id)).sort((a,b)=>a.seq-b.seq).map(c=>c.data);
  if(!parts.length&&!p.segments.length){await store('projects','delete',p.id);continue}
  if(parts.length){const blob=wavBlob(parts,p.rate||RATE);await store('audio','put',blob,p.id);p.size=blob.size;p.duration=(blob.size-44)/2/(p.rate||RATE);p.title='(복구) '+p.title}
  delete p.recording;await store('projects','put',p);await dropChunks(p.id);
  status('recordStatus','비정상 종료된 녹음을 복구했습니다: '+p.title+' · 최근 회의 기록에서 열 수 있습니다.');
 }};
 if(navigator.locks)await navigator.locks.request('dadam-rec',{ifAvailable:true},l=>l?run():null);else await run();
}

/* ---------- 화자 · 발언 ---------- */
const cleanSpeaker=name=>String(name||'발언자').trim().slice(0,40)||'발언자';
function speakerFor(p,name){
 name=cleanSpeaker(name);
 // AI 내부 화자 표기와 사람이 수정한 화면 이름을 분리한다.
 let s=p.speakers.find(x=>x.aiLabels?.includes(name))||p.speakers.find(x=>!x.aiLabels?.length&&x.name===name);
 if(!s){s={id:uid(),name,role:name.startsWith('질의자')?'question':name.startsWith('답변자')?'answer':'other',aiLabels:[name]};p.speakers.push(s)}
 else if(!s.aiLabels?.length)s.aiLabels=[name];
 return s;
}
function renameSpeaker(sp,name,role){
 if(!sp.aiLabels?.length)sp.aiLabels=[sp.name];
 sp.name=name.trim()||sp.name;sp.role=role;
}
function addSegments(p,segs,offset,dur){
 let last=p.segments.length?p.segments[p.segments.length-1].start:0;
 for(const x of segs){
  const text=String(x?.text||'').trim();if(!text)continue;
  const n=Number(x.start), e=Number(x.end);
  const start=Math.max(last,offset+(Number.isFinite(n)?Math.min(Math.max(0,n),dur):0));last=start;
  const seg={id:uid(),speaker:speakerFor(p,x.speaker).id,start:Math.round(start*10)/10,text,original:text};
  if(Number.isFinite(e)&&offset+e>start)seg.end=Math.round(Math.min(offset+dur,offset+e)*10)/10;
  // 같은 화자의 말은 다음 화자가 나올 때까지 한 블록으로 이어 적는다. (화자 구분이 없는 로컬 인식은 2.5초 이상 쉬면 새 블록)
  const prev=p.segments[p.segments.length-1], sp=p.speakers.find(s=>s.id===seg.speaker);
  const gap=prev?seg.start-(prev.end??prev.start):Infinity;
  if(prev&&prev.speaker===seg.speaker&&sp.name!=='확인필요'&&prev.text===prev.original&&!(p.pauses||[]).some(x=>x.at>prev.start&&x.at<=seg.start+.06)&&(!sp.name.includes('미지정')||gap<2.5)){
   prev.text+=' '+text;prev.original=prev.text;if(seg.end)prev.end=seg.end;else delete prev.end;
  }else p.segments.push(seg);
 }
}
const gapNote=(p,from,to,why)=>addSegments(p,[{speaker:'확인필요',start:0,text:'['+fmt(from)+'~'+fmt(to)+' 구간 변환 실패: '+why+' — 원본을 듣고 직접 입력하거나 「원본 기반 AI 재검토」를 실행하세요.]'}],from,to-from);

/* ---------- 전사 엔진 (Gemini / 로컬 Whisper) ---------- */
const blobB64=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)});
async function geminiCall(parts,generationConfig){
 const d=await jsonFetch(base+(geminiModel||await discover())+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key()},body:JSON.stringify({contents:[{parts}],generationConfig})});
 const c=d.candidates?.[0];
 const text=(c?.content?.parts||[]).filter(x=>!x.thought&&typeof x.text==='string').map(x=>x.text).join('').trim();
 if(!text)throw new Error('Gemini 응답이 비어 있습니다'+(d.promptFeedback?.blockReason?' ('+d.promptFeedback.blockReason+')':''));
 if(c.finishReason&&c.finishReason!=='STOP')throw new Error('Gemini 응답 미완료 ('+c.finishReason+')');
 return text;
}
const SCHEMA={type:'object',properties:{segments:{type:'array',items:{type:'object',properties:{speaker:{type:'string'},start:{type:'number'},end:{type:'number'},text:{type:'string'}},required:['speaker','start','text']}}},required:['segments']};
async function geminiChunk(wav,p){
 const known=p.speakers.filter(s=>s.name!=='확인필요').flatMap(s=>s.aiLabels||[s.name]).join(', ');
 const tail=p.segments.slice(-3).map(s=>(p.speakers.find(x=>x.id===s.speaker)?.aiLabels?.[0]||p.speakers.find(x=>x.id===s.speaker)?.name||'')+': '+s.text.slice(-80)).join('\n');
 const text='한국어 회의 녹음의 한 구간입니다. 들리는 발언을 빠짐없이 그대로 전사하세요. 요약·의역 금지, 숫자·금액·날짜·고유명사는 들린 대로 정확히 적으세요.\n'
  +'목소리로 화자를 구분하고, 발언마다 시작·종료 시각(이 구간 시작 기준 초)을 start, end에 적으세요.\n'
  +'화자 표기는 간단히: 주로 질문하는 사람은 "질의자1", "질의자2"…, 답변하는 사람은 "답변자1", "답변자2"…, 구분이 안 되면 "발언자1"…. 실명·직책·소속은 추측해 적지 마세요. 화자 변경 근거가 불확실하면 새로운 사람으로 단정하지 마세요. 짧은 대답, 말 끊김, 반복 발언도 생략하지 마세요. 숫자나 전문용어가 불확실하면 [불명확]으로 표시하고 임의 수정하지 마세요.\n'
  +'들리지 않는 내용을 만들어내지 말고, 발언이 없으면 segments를 빈 배열로 반환하세요.'
  +(known?'\n지금까지 사용한 화자 표기: '+known+' (같은 사람이면 같은 표기를 유지)':'')
  +(tail?'\n직전 발언(맥락 참고용, 다시 적지 말 것):\n'+tail:'')
  +'\n예상 화자 수: '+($('speakerCount').value||'자동');
 const raw=await geminiCall([{text},{inline_data:{mime_type:'audio/wav',data:await blobB64(wav)}}],{temperature:0,responseMimeType:'application/json',responseJsonSchema:SCHEMA});
 let parsed;try{parsed=JSON.parse(raw.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1'))}catch(e){throw new Error('Gemini가 스크립트 형식(JSON)으로 응답하지 않았습니다')}
 if(!Array.isArray(parsed?.segments))throw new Error('Gemini 응답 형식 오류');
 return parsed;
}
function getWorker(){
 if(!whisperWorker){const u=URL.createObjectURL(new Blob(['('+localWorkerMain.toString()+')();'],{type:'text/javascript'}));whisperWorker=new Worker(u,{type:'module'});URL.revokeObjectURL(u)}
 return whisperWorker;
}
// 로컬 모델을 녹음 전에 미리 내려받아 준비한다 (앱을 열 때 · 로컬 AI를 선택할 때).
let warming=null, localOk=false;
function warmLocal(){
 if(whisperReady)return Promise.resolve();
 if(warming)return warming;
 const w=getWorker(), startBtn=$('start'), startLabel=startBtn.textContent;
 startBtn.disabled=true;startBtn.textContent='준비 중…';startBtn.title='음성 인식 모델 준비가 끝나면 녹음할 수 있습니다.';
 warming=new Promise((resolve,reject)=>{
  const fail=m=>{w.terminate();whisperWorker=null;status('liveStatus','로컬 AI 준비 실패: '+m+' · 인터넷 연결을 확인한 뒤 다시 실행하세요.');reject(new Error(m))};
  w.onmessage=({data})=>{
   if(data.type==='progress')status('liveStatus',data.message);
   else if(data.type==='ready'){whisperReady=true;localOk=true;store('settings','put',true,'localModelOk').catch(()=>{});status('liveStatus','즉시 받아쓰기 준비 완료 ('+data.label+') · 녹음(REC)을 누르면 바로 표시됩니다.');resolve()}
   else if(data.type==='error')fail(data.message);
  };
  w.onerror=e=>fail(e.message||'브라우저 또는 모델 다운로드 오류');
  w.postMessage({warm:true});
 }).finally(()=>{warming=null;startBtn.textContent=startLabel;startBtn.title='';startBtn.disabled=!!(audioBusy||saving||(rec&&rec.state!=='inactive'))});
 return warming;
}
function setupAsk(msg){ // 실시간 스크립트 화면 안에서 YES/NO로 묻는다
 const box=$('setupAsk');box.querySelector('p').textContent=msg;box.hidden=false;
 return new Promise(r=>{$('setupYes').onclick=()=>{box.hidden=true;r(true)};$('setupNo').onclick=()=>{box.hidden=true;r(false)}});
}
async function lockRec(msg,work){ // 설치·준비 중에는 녹음 버튼을 잠근다
 const b=$('start'), label=b.textContent;b.disabled=true;b.textContent='준비 중…';status('liveStatus',msg);
 try{return await work()}finally{b.textContent=label;b.disabled=!!(audioBusy||saving||(rec&&rec.state!=='inactive'))}
}
async function prepareLocal(){
 if(providerSelect.value!=='local'||whisperReady||warming||(rec&&rec.state!=='inactive'))return;
 if(nativeAsr){ // PC 설치판
  if(!nativeAsr.ready){
   const what=nativeAsr.need==='python'?'Python과 음성 인식 엔진(faster-whisper·즉시 받아쓰기)':'음성 인식 엔진(faster-whisper·즉시 받아쓰기, 약 0.6GB)';
   if(!await setupAsk('로컬 AI를 쓰려면 '+what+' 설치가 필요합니다. 다운로드(설치)하겠습니까?\n인터넷이 필요하며 몇 분 걸립니다. 설치 후에는 음성이 외부로 전송되지 않고 이 PC 안에서 인식합니다.')){status('liveStatus','설치하지 않았습니다. 로컬 AI 없이 녹음됩니다.');return}
   warming=lockRec('설치 중입니다… 끝날 때까지 기다려 주세요. (몇 분 걸릴 수 있습니다)',async()=>{nativeAsr=await (await fetch('asr/install',{method:'POST'})).json()}).catch(()=>{}).finally(()=>{warming=null});
   await warming;
   if(!nativeAsr.ready){status('liveStatus','설치 실패: '+(nativeAsr.need==='python'?'Python을 설치하지 못했습니다.':'음성 인식 엔진을 설치하지 못했습니다.')+' 인터넷 연결을 확인한 뒤 앱을 다시 실행하세요.');return}
  }
  warming=lockRec('로컬 AI 모델 준비 중… (처음 한 번은 모델을 내려받아 몇 분 걸립니다)',async()=>{
   const r=await fetch('asr/warm?model='+LIVE_LOCAL_MODEL,{method:'POST'}), d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||r.status);
   nativeStream=!!d.stream;whisperReady=true;localOk=true;status('liveStatus','로컬 AI 준비 완료'+(nativeStream?' (즉시 받아쓰기 켜짐)':'')+' · 녹음(REC)을 누르면 바로 표시됩니다.');
  }).catch(e=>status('liveStatus','로컬 AI 모델 준비 실패: '+e.message)).finally(()=>{warming=null});
  return;
 }
 if(!window.Worker||!window.OfflineAudioContext)return;
 if(!localOk&&!await setupAsk('음성 인식 모델 설치가 필요합니다. 다운로드(설치)하겠습니까?\n최초 1회, 최대 약 0.8GB이며 내 기기 안에서만 동작합니다. (PC 성능이 낮으면 느릴 수 있습니다)')){status('liveStatus','음성 인식 모델을 설치하지 않았습니다.');return}
 localOk=true;warmLocal().catch(()=>{});
}
let asrChain=Promise.resolve(), nativeAsr=null; // nativeAsr: PC 설치판의 로컬 엔진 상태 {ready,need}. 웹에서는 null.
function localAsr(audio,statusId,model='small'){const run=()=>localAsrRaw(audio,statusId,model), p=asrChain.then(run,run);asrChain=p.catch(()=>{});return p}
async function localAsrRaw(audio,statusId,model){
 if(nativeAsr?.ready){ // PC에 설치된 엔진(faster-whisper)으로 인식 — 브라우저 내장 방식보다 훨씬 빠르다
  const pcm=new Int16Array(audio.length);for(let i=0;i<audio.length;i++)pcm[i]=Math.max(-32768,Math.min(32767,audio[i]*32768));
  const r=await fetch('asr?model='+model,{method:'POST',body:pcm}), d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error('로컬 AI 처리 실패: '+(d.error||r.status));
  return {segments:(d.segments||[]).map(x=>({speaker:'화자 미지정',start:x.start,end:x.end,text:x.text}))};
 }
 if(warming)await warming.catch(()=>{});
 const w=getWorker();
 return new Promise((resolve,reject)=>{
  const fail=err=>{whisperReady=false;w.terminate();whisperWorker=null;reject(new Error(err))};
  w.onmessage=({data})=>{if(data.type==='progress'){if(statusId)status(statusId,data.message)}else if(data.type==='done'){whisperReady=true;resolve(data.result)}else if(data.type==='error')fail('로컬 AI 처리 실패: '+data.message)};
  w.onerror=e=>fail('로컬 AI 실행 실패: '+(e.message||'브라우저 또는 모델 다운로드 오류'));
  w.postMessage({audio},[audio.buffer]);
 });
}
// Int16 PCM 한 구간 → {segments:[{speaker,start,end?,text}]} (start는 구간 내 초). 무음 구간은 AI에 보내지 않는다.
async function toF32(pcm,rate){
 if(rate!==RATE)return (await new OfflineAudioContext(1,1,RATE).decodeAudioData(await wavBlob([pcm],rate).arrayBuffer())).getChannelData(0).slice();
 const f=new Float32Array(pcm.length);for(let i=0;i<pcm.length;i++)f[i]=pcm[i]/32768;return f;
}
// 로컬 Whisper는 소음·음악 구간에서 같은 문장을 반복하거나 [괄호 설명]만 내놓는 일이 있어 걸러낸다.
function cleanLocal(segs){
 const out=[];
 for(const x of segs){const t=String(x.text||'').trim();if(!t||/^(?:\[|\(|（)\s*(?:음악|박수|무음|music|applause|silence)\s*(?:\]|\)|）)$/i.test(t))continue;out.push({...x,text:t})}
 return out;
}
// 녹음 중 구간 인식에 쓸 로컬 모델: CPU 코어가 적은 PC는 실시간을 따라가도록 가벼운 모델(base), 그 외는 small.
// 녹음이 끝난 뒤의 「원본 기반 AI 재검토」는 항상 small로 다시 정밀하게 인식한다.
const LIVE_LOCAL_MODEL=(navigator.hardwareConcurrency||4)>4?'small':'base';
async function transcribePcm(pcm,rate,provider,p,statusId,model='small'){
 if(rms(pcm)<20)return {segments:[]}; // 사실상 무음일 때만 건너뜀 (작은 목소리는 그대로 인식)
 if(provider==='gemini')return geminiChunk(wavBlob([pcm],rate),p);
 return {segments:cleanLocal((await localAsr(await toF32(pcm,rate),statusId,model)).segments)};
}
async function geminiReady(message,ok,cancel){
 if(!$('geminiKey').value.trim()){openGeminiDialog();throw new Error('Gemini API 키를 연결하거나 로컬 AI를 선택하세요.')}
 if(!await ask(message,ok,cancel))throw new Error('전송 취소');
 return geminiModel||await discover();
}
async function localReady(extra=''){
 if(nativeAsr){if(!nativeAsr.ready)throw new Error('로컬 음성 인식 엔진이 설치되지 않았습니다. 앱을 다시 열어 설치(YES)를 선택하세요.');return}
 if(!window.Worker||!window.OfflineAudioContext)throw new Error('이 브라우저는 로컬 음성 인식을 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.');
 if(!whisperReady&&!localOk&&!await ask('공개 Whisper 음성 인식 모델을 이 브라우저에 내려받아 실행합니다(최초 1회, 그래픽 가속 지원 PC는 고정밀 모델 약 0.8GB). 음성 원본은 외부 AI로 전송하지 않습니다.'+extra+' 계속하시겠습니까?'))throw new Error('로컬 모델 준비 취소');
}

/* ---------- 저장된 원본 전체 전사 (불러온 파일 · 재시도 · 재검토) ---------- */
function cutPoint(pcm,from){ // 구간 끝 15초 안에서 가장 조용한 지점
 const end=Math.min(pcm.length,from+FULL_SEC*RATE);if(end===pcm.length)return end;
 let best=end,low=Infinity;for(let s=end-15*RATE;s+4000<=end;s+=4000){const e=rms(pcm,s,s+4000);if(e<low){low=e;best=s+2000}}
 return best;
}
async function transcribeAll(p,provider,statusId){
 status(statusId,'음성 파일 해석 중…');
 const buf=await new OfflineAudioContext(1,1,RATE).decodeAudioData(await p.blob.arrayBuffer());
 const pcm=new Int16Array(buf.length);
 {const mix=new Float32Array(buf.length);for(let ch=0;ch<buf.numberOfChannels;ch++){const d=buf.getChannelData(ch);for(let i=0;i<mix.length;i++)mix[i]+=d[i]/buf.numberOfChannels}pcm.set(toInt16(mix))}
 const t={speakers:[],segments:[]};let fails=0;
 for(let from=0;from<pcm.length;){
  const to=cutPoint(pcm,from), a=from/RATE, b=to/RATE;
  status(statusId,'스크립트 생성 중… '+fmt(a)+' / '+fmt(pcm.length/RATE)+(provider==='local'?' (내 기기에서 처리)':''));
  try{addSegments(t,(await transcribePcm(pcm.subarray(from,to),RATE,provider,t,statusId)).segments,a,b-a);fails=0}
  catch(e){gapNote(t,a,b,e.message);if(++fails>=3||from===0)throw new Error(e.message+(t.segments.length>1?' · 연속 오류로 중단했습니다.':''))}
  if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
  from=to;
 }
 if(!t.segments.length)throw new Error('인식된 발언이 없습니다. 원본 음량을 확인하세요.');
 return t;
}
async function runAI(action,button,statusId){
 if(saving)return;
 if(rec&&rec.state!=='inactive'){status(statusId,'녹음 종료 후 처리하세요.');return}
 const p=current;if(!p){status(statusId,'회의를 먼저 선택하세요.');return}
 saving=true;button.disabled=true;$('start').disabled=true;$('importBtn').disabled=true;status(statusId,'AI 처리 중…');
 try{
  const provider=$('provider').value;
  if(action==='summary'){
   if(provider!=='gemini')throw new Error('로컬 음성 인식은 요약 기능을 지원하지 않습니다. Gemini를 선택하거나 직접 요약해 주세요.');
   if(!p.segments.length)throw new Error('요약할 스크립트가 없습니다.');
   await geminiReady('Google Gemini에 현재 스크립트를 전송해 요약할까요? API 비용이 발생할 수 있습니다. 기밀 자료는 전송하지 마세요.');
   const result=await geminiCall([{text:'다음 회의 스크립트를 한국어로 핵심 사실, 주요 질의·답변, 결정사항, 후속조치로 요약하세요. 스크립트에 없는 사실은 추가하지 말고, 각 항목에 근거 발언의 시각을 괄호로 적으세요.\n'+transcript()}],{});
   if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
   p.notes=result;$('notes').value=result;await save();
  }else{
   if(!p.blob?.size)throw new Error('음성 원본이 없습니다.');
   if(provider==='gemini')await geminiReady('Google Gemini에 선택된 음성 원본 전체를 약 4분 단위로 나누어 전송할까요? API 비용이 발생할 수 있습니다. 기밀 자료는 전송하지 마세요.');
   else await localReady();
   const t=await transcribeAll(p,provider,statusId);
   if(p.segments.length&&!await ask('현재 스크립트를 AI 새 초안으로 교체할까요? 원본 음성은 유지됩니다.'))throw new Error('교체 취소 · 기존 스크립트를 유지했습니다.');
   p.previousDraft={speakers:p.speakers,segments:p.segments};p.speakers=t.speakers;p.segments=t.segments;await save();show('review');
  }
  writeScript(p);status(statusId,'처리 완료. 원본과 대조해 주세요.');
 }catch(e){status(statusId,e.message)}
 finally{saving=false;button.disabled=false;buttons(false)}
}

/* ---------- 실시간 초안 ---------- */
const hm=()=>new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false});
// 이 발언 바로 앞에서 녹음이 멈췄다가 이어졌으면 구분선 글자를 돌려준다. 시간은 녹음 파일 기준(멈춘 동안은 흐르지 않음).
function pauseMark(p,seg){
 const i=p.segments.indexOf(seg), prev=i>0?p.segments[i-1].start:-1;
 return (p.pauses||[]).filter(x=>x.at>prev&&x.at<=seg.start+.06).map(x=>'────── '+fmt(x.at)+' 이어서 녹음 ('+x.paused+' 멈춤 · '+(x.resumed||'')+' 재시작) ──────').join('\n');
}
function addPauseMark(p,seg,row){const m=pauseMark(p,seg);if(m)row.append(make('div',m,'pausemark'))}
function rowFor(p,seg){
 const sp=p.speakers.find(s=>s.id===seg.speaker), row=make('div',undefined,'liverow');addPauseMark(p,seg,row);
 const speaker=make('button',sp?.name||'미지정','speakername '+(sp?.role||'other'));
 speaker.type='button';speaker.title='클릭하여 화자 이름·구분 수정';speaker.setAttribute('aria-label',(sp?.name||'미지정')+' 화자 수정');
 speaker.style.cssText='background:transparent;border:0;border-radius:4px;padding:0;text-align:left;white-space:normal;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px';
 speaker.onclick=()=>editSpeaker(seg,p);
 row.append(make('span',fmt(seg.start),'time'),speaker,make('span',seg.text,'livetext'));
 return row;
}
function renderLive(p){
 const box=$('live'), stick=box.scrollHeight-box.scrollTop-box.clientHeight<60;
 if(liveRendered&&box.lastChild){box.lastChild.remove();liveRendered--} // 마지막 블록은 이어 적혔을 수 있어 다시 그린다
 for(;liveRendered<p.segments.length;liveRendered++)box.append(rowFor(p,p.segments[liveRendered]));
 if(stick)box.scrollTop=box.scrollHeight;
}
const liveInfo=msg=>status('liveStatus','실시간 초안 · 처리 '+fmt(liveDoneSec)+' / 녹음 '+fmt(total/recRate)+(pendingJobs.length>1?' · 대기 '+pendingJobs.length+'구간':'')+(msg?' · '+msg:''));
// 즉시 받아쓰기: 아직 확정되지 않은 구간을 로컬 모델로 계속 다시 인식해 회색 줄로 먼저 보여준다 (화자 구분 없음, 외부 전송 없음).
// Gemini 실시간 받아쓰기(Live Transcribe): 녹음 중인 소리를 바로 흘려보내 말하는 즉시 글자를 받는다.
// 화자 구분은 없으므로 회색 줄로 먼저 보여주고, 뒤따라오는 구간 전사(화자 구분)가 확정 문장으로 바꾼다. 한 연결은 10분까지라 9분마다 새로 연결한다.
const STREAM_MODEL='gemini-3.5-transcribe-live';
let ws=null, wsReady=false, wsWant=false, wsOpenedAt=0, wsFails=0, wsFinals=[], wsInterim='';
function streamOpen(){
 wsWant=true;wsReady=false;
 const sock=ws=new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key='+encodeURIComponent($('geminiKey').value.trim()));
 sock.onopen=()=>sock.send(JSON.stringify({setup:{model:'models/'+STREAM_MODEL,generationConfig:{responseModalities:['TEXT']},inputAudioTranscription:{languageCodes:[]}}}));
 sock.onmessage=async e=>{
  if(sock!==ws)return;
  let m;try{m=JSON.parse(typeof e.data==='string'?e.data:await e.data.text())}catch(x){return}
  if(m.setupComplete){wsReady=true;wsOpenedAt=performance.now();wsFails=0;status('liveStatus','실시간 받아쓰기 연결됨 · 말하는 즉시 표시됩니다.');return}
  const c=m.serverContent;if(!c)return;
  if(c.interimInputTranscription)wsInterim=c.interimInputTranscription.text||'';
  if(c.inputTranscription?.text){wsFinals.push({at:total/recRate,text:c.inputTranscription.text.trim()});wsInterim=''}
  showInterim();
 };
 sock.onclose=e=>{
  if(sock!==ws)return;wsReady=false;
  if(!wsWant||!rec||rec.state==='saving')return;
  if(++wsFails<=3)setTimeout(()=>{if(wsWant&&sock===ws)streamOpen()},1000);
  else status('liveStatus','실시간 받아쓰기 연결 실패 (코드 '+e.code+(e.reason?' · '+e.reason.slice(0,160):'')+') · 구간 전사는 계속됩니다.');
 };
}
function streamClose(){wsWant=false;wsReady=false;try{ws?.close()}catch(e){}ws=null;wsFinals=[];wsInterim=''}
function streamSend(pcm){
 if(!wsReady||ws?.readyState!==1)return;
 if(performance.now()-wsOpenedAt>9*60e3){const old=ws;try{old.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}))}catch(e){}setTimeout(()=>{try{old.close()}catch(e){}},2000);streamOpen();return}
 const b=new Uint8Array(pcm.buffer,pcm.byteOffset,pcm.byteLength);let bin='';for(let i=0;i<b.length;i+=8192)bin+=String.fromCharCode.apply(null,b.subarray(i,i+8192));
 ws.send(JSON.stringify({realtimeInput:{audio:{data:btoa(bin),mimeType:'audio/pcm;rate=16000'}}}));
}
let interimBusy=false, interimAt=0, interimGen=0, interimSlow=0, interimText='', pendingJobs=[];
// PC판 즉시 받아쓰기: 0.3초마다 소리 조각을 로컬 스트리밍 엔진(sherpa-onnx)에 보내고, 돌아온 글자를 바로 표시한다.
let nativeStream=false, nsSid='', nsQueue=[], nsQueueLen=0, nsBusy=false, nsReset=false, nsFinals=[], nsPartial='', nsFails=0;
const nsActive=()=>nativeStream&&liveProvider==='local'&&recRate===RATE&&nsFails<3;
function nsStart(){nsSid=Math.random().toString(36).slice(2);nsQueue=[];nsQueueLen=0;nsReset=true;nsFinals=[];nsPartial='';nsFails=0}
function nsPush(pcm){nsQueue.push(pcm);nsQueueLen+=pcm.length;if(nsQueueLen>=RATE*0.3)nsSend()}
async function nsSend(){
 if(nsBusy||!nsQueueLen)return;nsBusy=true;
 const body=join(nsQueue,nsQueueLen), reset=nsReset, sid=nsSid;nsQueue=[];nsQueueLen=0;nsReset=false;
 try{
  const r=await fetch('asr/stream?sid='+sid+(reset?'&reset=1':''),{method:'POST',body:new Uint8Array(body.buffer,body.byteOffset,body.byteLength)});
  const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);
  if(sid===nsSid){for(const f of d.finals||[])if(f.text)nsFinals.push(f.text);nsPartial=d.partial||'';nsFails=0;showInterim()}
 }catch(e){if(++nsFails>=3)liveInfo('즉시 받아쓰기 연결이 끊겨 구간 인식만 사용합니다.')}
 finally{nsBusy=false;if(nsQueueLen>=RATE*0.3)nsSend()}
}
function showInterim(){
 const el=$('liveInterim');el.querySelector('.speakername').textContent='임시 전사 (화자 확인 중)';const t=[...pendingJobs.map(j=>j.interim),interimText,...nsFinals,nsPartial,...wsFinals.map(x=>x.text),wsInterim].filter(Boolean).join(' ');
 el.hidden=!t;el.querySelector('.livetext').textContent=t;if(t){const box=$('live');box.scrollTop=box.scrollHeight}
}
async function interimPass(){
 if(liveProvider==='local'||wsReady||nsActive()||interimBusy||!whisperReady||interimSlow>=2||liveLen<recRate*2||liveLen-interimAt<recRate*1.5)return;
 interimBusy=true;interimAt=liveLen;const gen=interimGen, pcm=join(liveBuf,liveLen), t0=performance.now();
 try{
  if(rms(pcm)>=20){
   const text=cleanLocal((await localAsr(await toF32(pcm,recRate),undefined,'base')).segments).map(x=>x.text).join(' ');
   if(gen===interimGen&&rec?.state==='recording'){interimText=text;showInterim()}
   interimSlow=performance.now()-t0>7000?interimSlow+1:0; // 이 PC에서 너무 느리면 즉시 받아쓰기를 끈다
  }
 }catch(e){interimSlow=2}
 finally{interimBusy=false}
}
function cutLive(){
 if(!liveLen)return;
 const job={pcm:join(liveBuf,liveLen),offset:liveStart/recRate,p:recP,interim:[interimText,...nsFinals,nsPartial].filter(Boolean).join(' ')};nsFinals=[];nsPartial='';nsReset=true;liveStart+=liveLen;liveBuf=[];liveLen=0;
 pendingJobs.push(job);interimText='';interimGen++;interimAt=0;
 draining=draining.then(async()=>{
  const dur=job.pcm.length/recRate;let note='';
  if(liveFail<3){
   liveInfo('구간 인식 중…');
   try{
    let result;
    const model=liveProvider==='local'&&!nativeAsr?'base':LIVE_LOCAL_MODEL;
    try{result=await transcribePcm(job.pcm,recRate,liveProvider,job.p,'liveStatus',model)}
    catch(e){if(liveProvider!=='gemini'||!/API 응답 오류 (?:429|5\d\d)|Failed to fetch|JSON/.test(e.message))throw e;await new Promise(r=>setTimeout(r,1000));result=await transcribePcm(job.pcm,recRate,liveProvider,job.p,'liveStatus',model)}
    addSegments(job.p,result.segments,job.offset,dur);liveFail=0;note=result.segments.length?'':'방금 구간에서 인식된 발언 없음 (입력 음량 '+Math.round(rms(job.pcm))+')';
   }
   catch(e){gapNote(job.p,job.offset,job.offset+dur,e.message);if(++liveFail>=3)liveOn=false}
   await save(job.p).catch(()=>{});renderLive(job.p);updateConvertAction();
  }else{gapNote(job.p,job.offset,job.offset+dur,'연속 오류로 미처리');await save(job.p).catch(()=>{});renderLive(job.p)}
  liveDoneSec=job.offset+dur;pendingJobs=pendingJobs.filter(j=>j!==job);wsFinals=wsFinals.filter(x=>x.at-1.5>liveDoneSec);showInterim();
  liveInfo(liveFail>=3?'연속 오류로 실시간 전사를 중단했습니다. 녹음은 계속됩니다.':note);
 });
}
// 타건음 줄이기: 10ms 단위로 봤을 때 갑자기 튀었다가 40ms 안에 가라앉는 짧은 소리(딸깍)만 작게 만든다.
// 목소리는 튄 뒤에도 소리가 이어지므로 건드리지 않는다.
let declickOn=false, env=0;
function declick(f){
 const N=160, n=Math.floor(f.length/N), e=new Float32Array(n);
 for(let i=0;i<n;i++){let s=0;for(let j=i*N;j<(i+1)*N;j++)s+=f[j]*f[j];e[i]=s/N}
 for(let i=0;i<n;i++){
  const base=Math.max(env,1e-7);
  if(e[i]>base*8){ // 튐
   let k=i;while(k<n&&k-i<4&&e[k]>base*3)k++;
   if(k<n&&k-i<4){for(let j=i*N;j<k*N;j++)f[j]*=.12;i=k-1;continue} // 40ms 안에 가라앉음 → 타건음
  }
  env+=(e[i]-env)*(e[i]>env?.25:.15);
 }
 return f;
}
function onBlock(f){
 if(rec?.state!=='recording')return;
 if(declickOn)declick(f);
 const pcm=toInt16(f);total+=pcm.length;pending.push(pcm);pendingLen+=pcm.length;
 if(pendingLen>=recRate*FLUSH_SEC)flush();
 if(!liveOn)return;
 streamSend(pcm);if(nsActive())nsPush(pcm);liveBuf.push(pcm);liveLen+=pcm.length;
 const sec=liveLen/recRate,[min,max]=liveLimits(liveProvider,nsActive(),wsReady,pendingJobs.length);if(sec>=max||(sec>=min&&rms(pcm)<400))cutLive();else interimPass();
}

/* ---------- REC / PAUSE / STOP ---------- */
function lockInputs(on){$('provider').disabled=on;$('speakerCount').disabled=on}
function teardown(){
 clearInterval(timer);cancelAnimationFrame(raf);stream?.getTracks().forEach(t=>t.stop());
 if(node){node.port.onmessage=null;node=null}
 if(ctx){ctx.close().catch(()=>{});ctx=null}
 analyser=null;wake?.release().catch(()=>{});wake=null;
}
$('start').onclick=async()=>{
 if(audioBusy||saving||warming)return;micHelp.hidden=true;
 if(!navigator.mediaDevices?.getUserMedia||!window.AudioWorkletNode){status('recordStatus','현재 브라우저에서 녹음을 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.');return}
 audioBusy=true;buttons(false);
 try{
  // 지정 폴더 권한은 접속할 때마다 다시 받아야 한다 (REC 클릭 시점에만 요청 가능).
  if(folder&&await folder.queryPermission({mode:'readwrite'})!=='granted')await folder.requestPermission({mode:'readwrite'}).catch(()=>{});
  liveProvider=$('provider').value;liveOn=false;let liveNote='';
  try{
   if(liveProvider==='gemini'){
    if(!$('geminiKey').value.trim())throw new Error('Gemini 키 없음');
    await geminiReady('녹음하는 동안 실시간 스트리밍과 짧은 구간 전사로 음성을 Google Gemini에 전송해 초안을 만듭니다. API 비용이 발생할 수 있으며, 기밀 회의는 전송하지 마세요.','실시간 전사 사용','녹음만 진행');
   }else await localReady(' 로컬 AI는 화자 구분이 없고 정확도·속도가 낮습니다. 화자 구분과 실시간 표시가 필요하면 ⚙ 설정에서 Gemini Flash를 선택하세요.');
   liveOn=true;
  }catch(e){liveNote='실시간 전사 없이 녹음만 진행합니다 ('+e.message+').'}
  stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:false,noiseSuppression:$('noiseCut').checked,autoGainControl:$('noiseCut').checked}});
  ctx=new AudioContext({sampleRate:RATE});recRate=ctx.sampleRate;
  await ctx.audioWorklet.addModule(workletUrl);
  let src=ctx.createMediaStreamSource(stream);declickOn=$('noiseCut').checked;env=0;
  if($('noiseCut').checked){ // 자판·책상 울림 줄이기: 목소리 대역(약 130~4200Hz)만 남기고, 타건처럼 튀는 소리는 눌러 준다.
   const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=130;
   const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=4200;
   const comp=ctx.createDynamicsCompressor();comp.threshold.value=-28;comp.knee.value=6;comp.ratio.value=8;comp.attack.value=.002;comp.release.value=.12;
   src.connect(hp);hp.connect(lp);lp.connect(comp);src=comp;
  }
  analyser=ctx.createAnalyser();analyser.fftSize=128;src.connect(analyser);
  node=new AudioWorkletNode(ctx,'dadam-pcm');node.port.onmessage=e=>{if(e.data==='flushed')blockAck?.();else if(e.data instanceof Float32Array)onBlock(e.data)};
  src.connect(node);node.connect(ctx.destination); // 출력은 무음. 연결해야 브라우저가 처리 노드를 계속 구동한다.
  current=newProject(new Blob([],{type:'audio/wav'}),dateCode(new Date())+'_회의_'+Date.now()+'.wav',0);
  current.recording=true;current.rate=recRate;await save();recP=current;
  pending=[];pendingLen=0;seq=0;failed=[];lastWrite=Promise.resolve();total=0;
  liveStarted=liveOn;liveBuf=[];liveLen=0;liveStart=0;liveDoneSec=0;liveFail=0;liveRendered=0;draining=Promise.resolve();interimAt=0;interimGen++;interimSlow=0;interimText='';pendingJobs=[];streamClose();nsStart();if(liveOn&&liveProvider==='gemini'&&recRate===RATE)streamOpen();showInterim();
  $('live').replaceChildren();$('liveCard').hidden=false;
  status('liveStatus',liveOn?'실시간 초안 · 첫 음성 인식 중… · 표시된 화자 이름을 클릭하면 수정할 수 있습니다.':liveNote);
  navigator.locks?.request('dadam-rec',()=>new Promise(r=>unlock=r));
  navigator.wakeLock?.request('screen').then(w=>wake=w).catch(()=>{});
  elapsed=0;startAt=performance.now();rec={state:'recording'};
  audioBusy=false;buttons(true);lockInputs(true);
  status('recordLabel','녹음 중');status('recordStatus','원본을 '+FLUSH_SEC+'초마다 이 브라우저에 임시 저장합니다.');status('audioInfo','녹음 중…');
  for(const id of ['audio','reviewAudio'])$(id).hidden=true;
  timer=setInterval(updateClock,200);meter();
  $('liveCard').scrollIntoView({behavior:'smooth',block:'nearest'});
 }catch(e){
  teardown();status('recordStatus','녹음 시작 실패: '+e.message);showMicHelp(e);audioBusy=false;buttons(false);
 }
};
$('pause').onclick=async()=>{
 if(changingRec)return;changingRec=true;
 try{
 if(rec.state==='recording'){await drainBlock();elapsed+=(performance.now()-startAt)/1000;rec.state='paused';(recP.pauses??=[]).push({at:total/recRate,paused:hm()});if(liveOn&&liveLen)cutLive();save(recP).catch(()=>{});$('pause').textContent='▶ 계속(RESUME)';$('pause').title='녹음 재개';status('recordLabel','일시정지')}
 else if(rec.state==='paused'){startAt=performance.now();rec.state='recording';node?.port.postMessage('resume');const ps=recP.pauses?.at(-1);if(ps&&!ps.resumed)ps.resumed=hm();liveInfo('── '+fmt(total/recRate)+' 지점부터 이어서 녹음 ('+ps?.paused+' 멈춤 · '+ps?.resumed+' 재시작) ──');$('pause').textContent='Ⅱ 멈춤(PAUSE)';$('pause').title='일시정지';status('recordLabel','녹음 중')}
 updateClock();
 }finally{changingRec=false}
};
$('stop').onclick=async()=>{
 if(changingRec)return;changingRec=true;$('pause').disabled=true;$('stop').disabled=true;
 if(rec.state==='recording'){await drainBlock();elapsed+=(performance.now()-startAt)/1000}
 const p=recP;rec.state='saving';audioBusy=true;$('pause').disabled=true;$('stop').disabled=true;updateClock();teardown();
 status('recordLabel','저장 중');
 let blob=null;
 try{
  // 1) 원본 먼저 안전 저장
  if(liveOn&&liveLen)cutLive();
  await flush();
  const parts=[...(await chunksOf(p.id)),...failed].sort((a,b)=>a.seq-b.seq).map(c=>c.data);
  if(!parts.length)throw new Error('녹음된 음성이 없습니다.');
  blob=wavBlob(parts,recRate);
  await store('audio','put',blob,p.id);
  p.blob=blob;p.size=blob.size;p.duration=total/recRate;delete p.recording;
  await save(p);await dropChunks(p.id);
  rec.state='inactive';
  activate();await writeOriginal(p);activate();await history();
  status('recordLabel','녹음 완료');
  status('recordStatus',p.relativePath?'원본 저장 완료: '+p.relativePath:'브라우저 원본 저장 완료. 필요시 다운로드하세요.');
  // 2) 스크립트
  if(liveStarted){
   liveInfo('남은 구간 처리 중…');await draining;if(liveDoneSec<total/recRate-0.01){gapNote(p,liveDoneSec,total/recRate,'실시간 전사 미처리');renderLive(p)}interimGen++;interimText='';pendingJobs=[];streamClose();nsStart();showInterim();await save(p);writeScript(p);
   if(p.segments.length){status('jobStatus',p.speakers.some(s=>s.aiLabels?.includes('확인필요')||s.name==='확인필요')?'실시간 초안에 미처리 구간이 있습니다. 원본 기반 AI 재검토로 보완하세요.':'실시간 초안 완료. 원본과 대조해 주세요. 더 정밀한 결과는 「원본 기반 AI 재검토」를 실행하세요.');if(current===p)show('review')}
   else status('jobStatus','인식된 발언이 없습니다. 「스크립트 생성 재시도」를 눌러 다시 변환할 수 있습니다.');
  }else{audioBusy=false;await runAI('transcribe',$('convert'),'jobStatus')}
 }catch(e){
  status('recordStatus','저장 실패: '+e.message+(blob?' · 원본을 파일로 내려받습니다.':''));
  if(blob)download(blob,'녹음_복구.wav');
 }finally{
  rec.state='inactive';audioBusy=false;changingRec=false;buttons(false);lockInputs(false);$('pause').textContent='Ⅱ 멈춤(PAUSE)';unlock?.();unlock=null;
 }
};
$('file').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 audioBusy=true;buttons(false);let ok=false;
 try{await addAudio(f,f.name,0);ok=true}catch(x){status('recordStatus','저장 실패: '+x.message)}
 audioBusy=false;buttons(false);e.target.value='';
 if(ok)await runAI('transcribe',$('convert'),'jobStatus');
};

$('saveNow').onclick=async()=>{
 if(rec&&rec.state!=='inactive'){status('recordStatus','녹음 중에는 중단(STOP)을 누르면 원본이 자동 저장됩니다.');return}
 if(!current){status('recordStatus','저장할 회의가 없습니다.');return}
 try{
  await save();
  if(folder&&!current.relativePath){if(await folder.queryPermission({mode:'readwrite'})!=='granted')await folder.requestPermission({mode:'readwrite'}).catch(()=>{});await writeOriginal(current)}
  await writeScript(current);await history();
  status('recordStatus','저장 완료'+(current.relativePath?': '+current.relativePath:' (브라우저 저장소)'));
 }catch(e){status('recordStatus','저장 실패: '+e.message)}
};

/* ---------- 스크립트 파일 (지정 폴더에 원본과 함께 저장 · 불러오기) ---------- */
async function writeScript(p){ // 원본 옆에 같은 이름의 .dadam.json 으로 저장. 폴더가 없거나 권한이 없으면 조용히 건너뛴다.
 if(!folder||!p?.relativePath)return false;
 try{
  if(await folder.queryPermission({mode:'readwrite'})!=='granted')return false;
  const [dir,file]=p.relativePath.split('/'), {blob,previousDraft,...rest}=p;
  const handle=await (await folder.getDirectoryHandle(dir,{create:true})).getFileHandle(file.replace(/\.[^.]+$/,'')+'.dadam.json',{create:true});
  const w=await handle.createWritable();await w.write(JSON.stringify({format:'dadam-note',version:1,...rest},null,2));await w.close();return true;
 }catch(e){return false}
}
let scriptTimer=0;
function scheduleScript(){const p=current;clearTimeout(scriptTimer);scriptTimer=setTimeout(()=>writeScript(p),1500)}
$('loadScript').onclick=()=>{if(audioBusy||saving||(rec&&rec.state!=='inactive'))notice('현재 작업 완료 후 불러와 주세요.');else $('scriptFile').click()};
$('scriptFile').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f)return;
 // 음성 녹음 파일이면 원본으로 가져와 바로 스크립트로 변환한다.
 if(/^(audio|video)\//.test(f.type)||/\.(wav|mp3|m4a|webm|ogg|mp4|aac|flac|wma)$/i.test(f.name)){show('home');return $('file').onchange({target:{files:[f],value:''}})}
 try{
  let d;try{d=JSON.parse(await f.text())}catch(x){throw new Error('음성 녹음 파일 또는 다담노트 스크립트 파일(.json)만 불러올 수 있습니다.')}
  if(!d||!Array.isArray(d.segments)||!Array.isArray(d.speakers))throw new Error('음성 녹음 파일 또는 다담노트 스크립트 파일(.json)만 불러올 수 있습니다.');
  const p={
   id:typeof d.id==='string'&&d.id?d.id:uid(),title:String(d.title||f.name.replace(/(\.dadam)?\.json$/i,'')),created:typeof d.created==='string'?d.created:new Date().toISOString(),
   date:typeof d.date==='string'?d.date:dateCode(new Date()),name:String(d.name||''),duration:Number(d.duration)||0,relativePath:typeof d.relativePath==='string'?d.relativePath:'',notes:String(d.notes||''),
   pauses:(Array.isArray(d.pauses)?d.pauses:[]).filter(x=>x&&Number(x.at)>=0).map(x=>({at:Number(x.at),paused:String(x.paused||'').slice(0,8),resumed:String(x.resumed||'').slice(0,8)})),
   speakers:d.speakers.filter(s=>s&&s.id).map(s=>({id:String(s.id),name:String(s.name||'발언자').slice(0,40),role:['question','answer','other'].includes(s.role)?s.role:'other',...(Array.isArray(s.aiLabels)?{aiLabels:s.aiLabels.map(cleanSpeaker).slice(0,20)}:{})})),
   segments:d.segments.filter(s=>s&&typeof s.text==='string').map(s=>({id:String(s.id||uid()),speaker:String(s.speaker),start:Math.max(0,Number(s.start)||0),...(Number(s.end)>0?{end:Number(s.end)}:{}),text:s.text,original:typeof s.original==='string'?s.original:s.text}))
  };
  if(await store('projects','get',p.id)&&!await ask('같은 회의가 이미 이 PC에 있습니다. 불러온 파일 내용으로 바꿀까요?','바꾸기'))return;
  // 음성 원본: 이 PC에 저장된 것 → 지정 폴더의 원본 순으로 찾는다.
  let blob=await store('audio','get',p.id);
  if(!blob&&folder&&/^[^/]+\/[^/]+$/.test(p.relativePath)){try{
   if(await folder.queryPermission({mode:'read'})!=='granted')await folder.requestPermission({mode:'read'});
   const [dir,file]=p.relativePath.split('/');blob=await (await (await folder.getDirectoryHandle(dir)).getFileHandle(file)).getFile();await store('audio','put',blob,p.id);
  }catch(x){blob=null}}
  p.blob=blob||new Blob([]);p.size=p.blob.size;current=p;await save();activate();await history();show('review');
  if(!p.blob.size)notice('스크립트를 불러왔습니다. 음성 원본은 찾지 못해 다시 듣기는 사용할 수 없습니다.\n(⚙ 설정에서 원본이 있는 저장 폴더를 지정한 뒤 다시 불러오면 연결됩니다.)');
 }catch(x){notice('불러오기 실패: '+x.message)}
};

/* ---------- 스크립트 검토 화면 ---------- */
let stopAt=null;
function playSeg(i){ // 해당 발언 구간만 재생하고 끝에서 정지
 const a=$('reviewAudio'), s=current.segments[i], n=current.segments[i+1];
 const end=s.end>s.start?s.end:n?n.start:null;
 stopAt=end!=null&&end>s.start+0.3?end:null;
 a.currentTime=s.start;a.play().catch(()=>{});
}
$('reviewAudio').addEventListener('timeupdate',()=>{
 const a=$('reviewAudio'), t=a.currentTime;
 if(stopAt!=null){if(t>stopAt+1)stopAt=null;else if(t>=stopAt){a.pause();stopAt=null}}
 if(!current)return;
 let at=-1;current.segments.forEach((s,i)=>{if(s.start<=t)at=i});
 const rows=$('segments').querySelectorAll('.seg');
 rows.forEach((r,i)=>{const on=i===at;if(on&&!r.classList.contains('active')&&!a.paused&&document.activeElement?.tagName!=='TEXTAREA')r.scrollIntoView({block:'nearest',behavior:'smooth'});r.classList.toggle('active',on)});
});
// 화자 이름을 누르면 뜨는 창: 이름·구분 변경(같은 화자의 모든 발언에 반영) 또는 이 발언만 다른 화자로.
function editSpeaker(seg,p=current){
 const sp=p.speakers.find(s=>s.id===seg.speaker), count=p.segments.filter(x=>x.speaker===seg.speaker).length;
 const d=make('dialog',undefined,'ask'), field=(label,el)=>{const l=make('label',label);l.append(el);return l};
 const name=make('input');name.value=sp?.name||'';
 const role=make('select');for(const [v,t] of [['question','질의자 (청록)'],['answer','답변자 (남색)'],['other','기타']]){const o=make('option',t);o.value=v;role.append(o)}role.value=sp?.role||'other';
 const move=make('select');for(const [v,t] of [['','바꾸지 않음'],...p.speakers.filter(x=>x!==sp).map(x=>[x.id,x.name]),['+','＋ 새 화자']]){const o=make('option',t);o.value=v;move.append(o)}
 const row=make('div',undefined,'askrow'), cancel=make('button','취소','askcancel'), ok=make('button','저장','askok');
 const close=()=>{d.close();d.remove()};cancel.onclick=close;d.addEventListener('cancel',e=>{e.preventDefault();close()});
 ok.onclick=()=>{
  if(move.value==='+'){const s={id:uid(),name:name.value.trim()&&name.value.trim()!==sp?.name?name.value.trim():'발언자'+(p.speakers.length+1),role:role.value};p.speakers.push(s);seg.speaker=s.id}
  else if(move.value)seg.speaker=move.value;
  else if(sp)renameSpeaker(sp,name.value,role.value);
  // AI의 기존 화자 ID는 이후 구간과 연결되므로 삭제하지 않는다.
  close();
  if(p===recP){liveRendered=0;$('live').replaceChildren();renderLive(p)}
  if(p===current){editSave();if(rec?.state==='inactive')renderReview()}else save(p).catch(e=>status('saveStatus','저장 실패: '+e.message));
 };
 row.append(cancel,ok);
 d.append(make('p',sp?.aiLabels?.includes('화자 미지정')||sp?.name==='화자 미지정'?'로컬 AI는 화자를 구분하지 못합니다. 이 발언만 다른 화자로 지정하려면 아래에서 선택하세요.':'화자 이름을 바꾸면 이 화자의 기존 발언 '+count+'개와 이후 같은 AI 화자 표기에 반영됩니다.'),field('화자 이름',name),field('구분 (글자 색)',role),field('이 발언만 다른 화자로',move),row);
 document.body.append(d);d.showModal();name.select();
}
$('saveFile').onclick=()=>current?$('saveMenu').showModal():notice('회의를 먼저 선택하세요.');
$('saveMenuClose').onclick=()=>$('saveMenu').close();
$('saveMenu').querySelector('.savegrid').addEventListener('click',e=>{if(e.target.tagName==='BUTTON')$('saveMenu').close()});
function renderReview(){
 const box=$('segments');box.replaceChildren();
 if(!current){status('docTitle','회의 스크립트');status('docMeta','');status('reviewSubtitle','회의를 먼저 선택하세요.');$('notes').value='';return}
 status('docTitle',current.title);
 status('docMeta',new Date(current.created).toLocaleString('ko-KR')+' · '+current.segments.length+'개 발언 · '+current.speakers.length+'개 화자');
 status('reviewSubtitle','시간을 누르면 그 발언만 다시 들리고, 화자 이름을 누르면 바꿀 수 있습니다.');
 $('notes').value=current.notes||'';
 if(!current.segments.length)box.append(make('p','아직 발언이 없습니다. 음성 변환을 실행하거나 발언을 직접 추가하세요.'));
 current.segments.forEach((seg,i)=>{
  const speaker=current.speakers.find(s=>s.id===seg.speaker);
  const row=make('div',undefined,'seg');addPauseMark(current,seg,row);
  const t=make('button',fmt(seg.start),'time');t.title='이 발언 구간만 재생';t.setAttribute('aria-label',fmt(seg.start)+' 발언 구간 재생');t.onclick=()=>playSeg(i);
  const sel=make('button',speaker?.name||'미지정','spk '+(speaker?.role||'other'));sel.title='화자 이름 바꾸기';sel.onclick=()=>editSpeaker(seg);
  const speech=make('textarea',undefined,'speech');speech.rows=1;speech.value=seg.text;speech.setAttribute('aria-label','발언 내용');speech.oninput=()=>{seg.text=speech.value;editSave()};
  const del=make('button','×','del');del.title='발언 삭제';del.setAttribute('aria-label','발언 삭제');del.onclick=async()=>{if(await ask('이 발언을 삭제할까요? 원본 녹음은 유지됩니다.','삭제')){current.segments=current.segments.filter(x=>x.id!==seg.id);editSave();renderReview()}};
  row.append(t,sel,speech,del);
  if(seg.original&&seg.original!==seg.text)row.append(make('div','AI 초안: '+seg.original,'original'));
  box.append(row);
 });
}

/* ---------- 시작 ---------- */
const syncHint=()=>{localHint.hidden=providerSelect.value!=='local'};
providerSelect.addEventListener('change',()=>{syncHint();prepareLocal()});dialog.addEventListener('close',syncHint);
(async()=>{
 try{
  db=await openDb();folder=await store('settings','get','folder');if(folder)$('folder').value=folder.name;
  await restorePreferences();if(providerSelect.value==='gemini'&&!$('geminiKey').value.trim())providerSelect.value='local';
  syncHint();await recoverRecordings();await history();
  localOk=!!await store('settings','get','localModelOk');
  if(location.protocol==='app:')try{const r=await fetch('asr/status');if(r.ok&&(r.headers.get('content-type')||'').includes('json'))nativeAsr=await r.json()}catch(e){}
  prepareLocal();
 }catch(e){status('recordStatus','브라우저 저장소 오류: '+e.message)}
 if(!window.showDirectoryPicker)$('chooseFolder').title='지원 브라우저: 데스크톱 Chrome/Edge 등';
})();


// Web update version marker (native features remain unchanged).
document.querySelector('footer').textContent='다담노트 · DADAM Note v0.3.2';
