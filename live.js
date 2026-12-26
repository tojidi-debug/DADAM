'use strict';
// 다담노트 v0.3 — PCM(WAV) 녹음, 녹음 중 원본 보호·복구, 구간별 실시간/전체 전사, 스크립트 검토 화면.
// app.js 뒤에 로드되며 app.js의 전역(db, current, rec, folder …)을 함께 쓴다.

const RATE=16000;      // 녹음·전사 표준 샘플레이트 (16kHz 모노 16bit ≈ 115MB/시간)
const FLUSH_SEC=5;     // 이 간격으로 녹음 조각을 브라우저 저장소에 기록 → 비정상 종료 시 손실 최대 5초
const LIVE_MIN=10, LIVE_MAX=18; // 실시간 전사 구간 길이(초): 10초 이후 말이 끊기는 지점에서, 늦어도 18초에 자름
const FULL_SEC=240;    // 전체 전사 구간 길이(초). WAV 7.7MB → Gemini 인라인 요청 한도(20MB) 이내

let recP=null, recRate=RATE, node=null, wake=null, unlock=null;
let pending=[], pendingLen=0, seq=0, failed=[], lastWrite=Promise.resolve(), total=0;
let liveOn=false, liveStarted=false, liveProvider='local', liveBuf=[], liveLen=0, liveStart=0, liveDoneSec=0, liveFail=0, liveRendered=0, draining=Promise.resolve();

/* ---------- PCM / WAV ---------- */
const workletUrl=URL.createObjectURL(new Blob([`registerProcessor('dadam-pcm',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(4096);this.n=0}process(i){const c=i[0]&&i[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===4096){this.port.postMessage(this.b.slice());this.n=0}}return true}})`],{type:'text/javascript'}));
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
// 제목에 '문답'이 있으면 화자를 Q(묻는 사람)·A(답하는 사람) 둘로만 적는다 (번호 없이)
const qaMode=p=>/문답/.test(p?.title||'')||(!!p&&typeof recP!=='undefined'&&p===recP&&/문답/.test($('title')?.value||''));
function speakerFor(p,name){
 name=String(name||'발언자').trim().slice(0,40)||'발언자';
 if(qaMode(p)){if(/^질의자\s*\d*$/.test(name))name='Q';else if(/^답변자\s*\d*$/.test(name))name='A'}
 let s=p.speakers.find(x=>x.aiLabels?.includes(name))||p.speakers.find(x=>x.name===name);
 if(!s){s={id:uid(),name,role:name.startsWith('질의자')||name==='Q'?'question':name.startsWith('답변자')||name==='A'?'answer':'other'};p.speakers.push(s)}
 return s;
}
// 화자 구분(PC판): 목소리 특징이 비슷한(코사인 0.55 이상) 발언끼리 같은 사람으로 묶는다.
// 새 사람이 나오면 첫 발언이 질문 같으면 '질의자N', 아니면 '답변자N'으로 이름 붙인다. 이름·역할은 검토 화면에서 고칠 수 있다.
const SPK_TH=0.55;
const isQuestion=t=>/[?？]\s*$|(습니까|십니까|나요|까요|는지요|인가요|건가요|겠죠|지요|죠|어요\?|세요\?)[.!\s]*$/.test(String(t).trim());
function diarize(p,emb,text){
 const m=p.spkEmb||(p.spkEmb={});let best=null,bs=-1;
 for(const [id,v] of Object.entries(m)){if(!v||!p.speakers.some(s=>s.id===id))continue;let d=0,n=0;for(let i=0;i<emb.length;i++){d+=v.c[i]*emb[i];n+=v.c[i]*v.c[i]}const sim=d/Math.sqrt(n||1);if(sim>bs){bs=sim;best=id}}
 if(best&&bs>=SPK_TH){const v=m[best];for(let i=0;i<emb.length;i++)v.c[i]+=emb[i];v.n++;return p.speakers.find(s=>s.id===best).name}
 const role=isQuestion(text)?'question':'answer', base=role==='question'?'질의자':'답변자';
 let k=1;while(p.speakers.some(s=>s.name===base+k&&m[s.id]))k++;
 const sp=speakerFor(p,base+k);m[sp.id]={c:emb.slice(),n:1};return sp.name;
}
// 낱말별 시간이 있으면 화자 정리 결과에 맞춰 한 문장을 화자가 바뀌는 곳에서 나눈다 (Whisper는 여러 사람 말을 한 문장으로 묶기도 한다)
function splitByDiar(segs,offset,diar){
 const spkAt=(a,b)=>{let best=null,bo=0;for(const d of diar){if(d.end<=a)continue;if(d.start>=b)break;const o=Math.min(b,d.end)-Math.max(a,d.start);if(o>bo){bo=o;best=d.spk}}return best};
 const out=[];
 for(const x of segs){
  if(!Array.isArray(x.words)||x.words.length<2){out.push(x);continue}
  let cur=null;
  for(const [ws,we,w] of x.words){const k=spkAt(offset+ws,offset+Math.max(we,ws+.05));
   if(cur&&(k===cur.k||k===null||String(w).trim().length===0)){cur.text+=w;cur.end=we}
   else{if(cur)out.push(cur);cur={...x,words:null,k,start:ws,end:we,text:String(w)}}}
  if(cur)out.push(cur);
 }
 // 너무 짧게 잘린 조각(2글자 이하)은 앞 조각에 붙인다
 const res=[];for(const y of out){y.text=String(y.text).trim();if(!y.text)continue;const pv=res[res.length-1];if(pv&&y.text.replace(/\s/g,'').length<=2&&y.start-pv.end<1){pv.text+=' '+y.text;pv.end=y.end}else res.push(y)}
 return res;
}
// v0.4.6: 화자 정리 실행 (PC판=내장 엔진, 웹판=브라우저 WebAssembly)
async function diarRun(pcm,n,th){return nativeAsr?.ready?fetch('asr/diarize?n='+n+'&th='+th,{method:'POST',body:pcm}).then(r=>r.ok?r.json():null).catch(()=>null):window.dadamWebDiar?window.dadamWebDiar(pcm,n,th).catch(()=>null):null}
function diarStats(dz){const m=new Map();let tot=0;let prev=null;for(const d of dz.segments){const v=m.get(d.spk)||{sec:0,turns:0};const len=Math.max(0,d.end-d.start);v.sec+=len;tot+=len;if(prev!==d.spk)v.turns++;prev=d.spk;m.set(d.spk,v)}return {tot,list:[...m.values()]}}
// 1분 넘는 녹음인데 화자가 1명으로만 묶이면(목소리가 비슷한 진행자·출연자 등) 기준을 낮춰 두 번까지 다시 비교한다.
// 한 사람 녹음을 억지로 나누지 않도록, 두 사람 이상이 각각 말한 시간 8% 이상·2번 이상 말했을 때만 받아들인다.
async function diarRetry(pcm,dz,total,statusId){
 if(!dz?.segments?.length||total<60||new Set(dz.segments.map(d=>d.spk)).size>1)return dz;
 for(const th of [0.55,0.47]){
  status(statusId,'화자가 1명으로만 나와 목소리를 더 세밀하게 다시 비교하는 중… (기준 '+th+')');
  const d2=await diarRun(pcm,-1,th);if(!d2?.segments?.length)continue;
  const st=diarStats(d2),ok=st.list.filter(v=>v.sec>=Math.max(8,0.08*st.tot)&&v.turns>=2);
  if(ok.length>=2){d2.retried=th;return d2}
 }
 return dz;
}
function diarName(p,k,text){ // 화자 정리 결과의 번호 → 이름 (처음 말한 내용이 질문이면 질의자N, 아니면 답변자N)
 const m=p.diarMap||(p.diarMap={});if(m[k])return m[k];
 const base=isQuestion(text)?'질의자':'답변자';let i=1;while(Object.values(m).includes(base+i))i++;return m[k]=base+i;
}
function addSegments(p,segs,offset,dur){
 let last=p.segments.length?p.segments[p.segments.length-1].start:0;
 for(const x of segs){
  const text=(window.dadamAmt||(t=>t))(fixTerms(String(x?.text||'').trim()));if(!text)continue; // 금액은 숫자로 (예: 삼천구백오십만 원 → 39,500,000원)
  const n=Number(x.start), e=Number(x.end);
  const start=Math.max(last,offset+(Number.isFinite(n)?Math.min(Math.max(0,n),dur):0));last=start;
  let who=x.speaker;
  if(x.diar){ // PC판 화자 구분: 목소리 특징이 없는 짧은 말(1초 미만)은 바로 앞 사람의 말로 본다
   const prev0=p.segments[p.segments.length-1], prevName=prev0&&p.speakers.find(s=>s.id===prev0.speaker)?.name;
   if(p.diar){ // 녹음 후 전체 화자 정리 결과가 있으면 그 구간의 화자로 (말소리가 전혀 없는 구간의 짧은·자신 없는 문장은 소음으로 보고 뺀다)
    const a=offset+(Number.isFinite(n)?n:0), b=Number.isFinite(e)?offset+e:a+1;let best=null,bo=0;
    for(const d of p.diar){if(d.end<=a)continue;if(d.start>=b)break;const o=Math.min(b,d.end)-Math.max(a,d.start);if(o>bo){bo=o;best=d}}
    if(!best&&/^(네+|예+|아니요|아니오|아뇨|맞습니다|맞아요|그렇습니다|그렇죠|알겠습니다|네알겠습니다|좋습니다|그럼요)[.!?…]*$/.test(text.replace(/\s/g,''))&&(x.lp??0)>=-1.0){ // 짧은 대답은 목소리 구간이 잡히지 않아도 지우지 않고, 1.5초 안 가장 가까운 화자에게 붙인다
     let nd=1.5;for(const d of p.diar){const dist=Math.max(0,d.start-b,a-d.end);if(dist<nd){nd=dist;best=d}}}
    if(!best&&((x.lp??0)<-0.6||text.replace(/\s/g,'').length<8))continue;
    who=best?diarName(p,best.spk,text):(prevName&&prevName!=='확인필요'?prevName:(isQuestion(text)?'질의자1':'답변자1'));
   }else who=Array.isArray(x.emb)?diarize(p,x.emb,text):(prevName&&prevName!=='확인필요'?prevName:(isQuestion(text)?'질의자1':'답변자1'));
  }
  const seg={id:uid(),speaker:speakerFor(p,who).id,start:Math.round(start*10)/10,text,original:text};
  if(Number.isFinite(x.lp))seg.lp=x.lp; // 인식 확신도(낮을수록 [확인 필요])
  if(Number.isFinite(e)&&offset+e>start)seg.end=Math.round(Math.min(offset+dur,offset+e)*10)/10;
  // 같은 화자의 말은 다음 화자가 나올 때까지 한 블록으로 이어 적는다. (화자 구분이 없는 로컬 인식은 2.5초 이상 쉬면 새 블록)
  const prev=p.segments[p.segments.length-1], sp=p.speakers.find(s=>s.id===seg.speaker);
  const gap=prev?seg.start-(prev.end??prev.start):Infinity;
  if(prev&&prev.speaker===seg.speaker&&sp.name!=='확인필요'&&prev.text===prev.original&&!(p.pauses||[]).some(x=>x.at>prev.start&&x.at<=seg.start+.06)&&gap<2.5&&seg.start-prev.start<30){ /* 한 블록은 30초 이내: 재생하며 따라 읽기 쉽게 */
   prev.text+=' '+text;prev.original=prev.text;if(Number.isFinite(seg.lp))prev.lp=Math.min(prev.lp??0,seg.lp);if(seg.end)prev.end=seg.end;else delete prev.end;
  }else p.segments.push(seg);
 }
}
const gapNote=(p,from,to,why)=>addSegments(p,[{speaker:'확인필요',start:0,text:'['+fmt(from)+'~'+fmt(to)+' 구간 변환 실패: '+why+' — 원본을 듣고 직접 입력하거나 「원본 기반 AI 재검토」를 실행하세요.]'}],from,to-from);

/* ---------- 전사 엔진 (Gemini / 로컬 Whisper) ---------- */
const blobB64=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)});
async function geminiCall(parts,generationConfig){
 let d;try{d=await jsonFetch(base+(geminiModel||await discover())+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key()},body:JSON.stringify({contents:[{parts}],generationConfig})})}
 catch(e){if(/오류 (429|5\d\d)/.test(e.message)&&typeof geminiCallT==='function')return geminiCallT(parts,generationConfig,180000);throw e}
 const c=d.candidates?.[0];
 const text=(c?.content?.parts||[]).filter(x=>!x.thought&&typeof x.text==='string').map(x=>x.text).join('').trim();
 if(!text)throw new Error('Gemini 응답이 비어 있습니다'+(d.promptFeedback?.blockReason?' ('+d.promptFeedback.blockReason+')':''));
 if(c.finishReason&&c.finishReason!=='STOP')throw new Error('Gemini 응답 미완료 ('+c.finishReason+')');
 return text;
}
const SCHEMA={type:'object',properties:{segments:{type:'array',items:{type:'object',properties:{speaker:{type:'string'},start:{type:'number'},end:{type:'number'},text:{type:'string'}},required:['speaker','start','text']}}},required:['segments']};
async function geminiChunk(wav,p){
 const known=p.speakers.map(s=>s.name).filter(n=>n!=='확인필요').join(', ');
 const tail=p.segments.slice(-3).map(s=>(p.speakers.find(x=>x.id===s.speaker)?.name||'')+': '+s.text.slice(-80)).join('\n');
 const text='한국어 회의 녹음의 한 구간입니다. 들리는 발언을 빠짐없이 그대로 전사하세요. 요약·의역 금지, 숫자·금액·날짜·고유명사는 들린 대로 정확히 적으세요.\n'
  +'목소리로 화자를 구분하고, 발언마다 시작·종료 시각(이 구간 시작 기준 초)을 start, end에 적으세요.\n'
  +'화자 표기는 간단히: 주로 질문하는 사람은 "질의자1", "질의자2"…, 답변하는 사람은 "답변자1", "답변자2"…, 구분이 안 되면 "발언자1"…. 실명·직책·소속은 추측해 적지 마세요.\n'
  +'들리지 않는 내용을 만들어내지 말고, 발언이 없으면 segments를 빈 배열로 반환하세요.'
  +(known?'\n지금까지 사용한 화자 표기: '+known+' (같은 사람이면 같은 표기를 유지)':'')
  +(tail?'\n직전 발언(맥락 참고용, 다시 적지 말 것):\n'+tail:'')
  +(termPrompt('ext')?'\n이 회의에서 자주 나오는 전문용어(들리면 이 표기로): '+termPrompt('ext'):'');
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
 const w=getWorker(), startBtn=$('start'), startLabel=startBtn.innerHTML;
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
 }).finally(()=>{warming=null;startBtn.innerHTML=startLabel;startBtn.title='';startBtn.disabled=!!(audioBusy||saving||(rec&&rec.state!=='inactive'))});
 return warming;
}
function setupAsk(msg){ // 실시간 스크립트 화면 안에서 YES/NO로 묻는다
 const box=$('setupAsk');box.querySelector('p').textContent=msg;box.hidden=false;
 return new Promise(r=>{$('setupYes').onclick=()=>{box.hidden=true;r(true)};$('setupNo').onclick=()=>{box.hidden=true;r(false)}});
}
async function lockRec(msg,work){ // 설치·준비 중에는 녹음 버튼을 잠근다
 const b=$('start'), label=b.innerHTML;b.disabled=true;b.textContent='준비 중…';status('liveStatus',msg);
 try{return await work()}finally{b.innerHTML=label;b.disabled=!!(audioBusy||saving||(rec&&rec.state!=='inactive'))}
}
async function prepareLocal(){
 if(providerSelect.value!=='local'||whisperReady||warming||(rec&&rec.state!=='inactive'))return;
 if(nativeAsr){ // PC 설치판
  if(!nativeAsr.ready){
   const what=nativeAsr.need==='python'?'Python과 음성 인식 엔진(faster-whisper·즉시 받아쓰기)':'음성 인식 엔진(faster-whisper·즉시 받아쓰기, 약 0.6GB)';
   if(!await setupAsk('로컬 AI를 쓰려면 '+what+' 설치가 필요합니다. 다운로드(설치)하겠습니까?\n인터넷이 필요하며 몇 분 걸립니다. 설치 후에는 음성이 외부로 전송되지 않고 이 PC 안에서 인식합니다.')){status('liveStatus','설치하지 않았습니다. 로컬 AI 없이 녹음됩니다.');return}
   warming=lockRec('설치 중입니다… 끝날 때까지 기다려 주세요. (몇 분 걸릴 수 있습니다)',async()=>{nativeAsr=await (await fetch('asr/install',{method:'POST'})).json()}).catch(()=>{}).finally(()=>{warming=null});
   await warming;
   if(!nativeAsr.ready){const why=nativeAsr.need==='model'?'음성 인식 모델을 내려받지 못했습니다. 회사망에서 huggingface.co·github.com 접속이 막혀 있지 않은지 확인하세요.':nativeAsr.need==='python'?'Python을 찾지 못했습니다.':'음성 인식 엔진을 실행하지 못했습니다.';status('liveStatus','설치 실패: '+why+(nativeAsr.detail?'\n(상세: '+nativeAsr.detail+')':'')+'\n앱을 다시 실행해 보세요.');return}
  }
  warming=lockRec('로컬 AI 모델 준비 중… (처음 한 번은 모델을 내려받아 몇 분 걸립니다)',async()=>{
   const r=await fetch('asr/warm?model='+LIVE_LOCAL_MODEL,{method:'POST'}), d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||r.status);
   nativeStream=!!d.stream;whisperReady=true;localOk=true;status('liveStatus','로컬 AI 준비 완료'+(nativeStream?' (즉시 받아쓰기 켜짐)':'')+' · 녹음(REC)을 누르면 바로 표시됩니다.');
  }).catch(e=>status('liveStatus','로컬 AI 모델 준비 실패: '+e.message)).finally(()=>{warming=null});
  return;
 }
 if(window.WebAssembly&&window.Worker&&window.caches){ // 웹: 즉시 받아쓰기(WebAssembly)를 기본으로 준비한다
  if(!await store('settings','get','wasmAsrOk').catch(()=>false)&&!await setupAsk('즉시 받아쓰기 모델 설치가 필요합니다. 다운로드(설치)하겠습니까?\n최초 1회 약 160MB이며 이 브라우저에만 저장됩니다. 음성은 기기 밖으로 전송되지 않습니다.')){status('liveStatus','즉시 받아쓰기 모델을 설치하지 않았습니다.');return}
  warming=lockRec('즉시 받아쓰기 모델 준비 중… (처음 한 번은 내려받느라 몇 분 걸릴 수 있습니다)',async()=>{await wasmStreamStart();store('settings','put',true,'wasmAsrOk').catch(()=>{});status('liveStatus','즉시 받아쓰기 준비 완료 (이 브라우저 안에서 처리) · 녹음(REC)을 누르면 바로 표시됩니다.')}).catch(e=>status('liveStatus','즉시 받아쓰기 준비 실패: '+e.message+' · 녹음은 할 수 있습니다.')).finally(()=>{warming=null});
  return;
 }
 if(!window.Worker||!window.OfflineAudioContext)return;
 if(!localOk&&!await setupAsk('음성 인식 모델 설치가 필요합니다. 다운로드(설치)하겠습니까?\n최초 1회, 최대 약 0.8GB이며 내 기기 안에서만 동작합니다. (PC 성능이 낮으면 느릴 수 있습니다)')){status('liveStatus','음성 인식 모델을 설치하지 않았습니다.');return}
 localOk=true;warmLocal().catch(()=>{});
}
let asrChain=Promise.resolve(), nativeAsr=null; // nativeAsr: PC 설치판의 로컬 엔진 상태 {ready,need}. 웹에서는 null.
function localAsr(audio,statusId,model='small',batch=false){if(batch&&nativeAsr?.ready)return localAsrRaw(audio,statusId,model,batch); /* 파일 변환 조각은 순서 대기 없이 동시에 보낸다 */const run=()=>localAsrRaw(audio,statusId,model,batch), p=asrChain.then(run,run);asrChain=p.catch(()=>{});return p}
async function localAsrRaw(audio,statusId,model,batch){
 if(nativeAsr?.ready){ // PC에 설치된 엔진(faster-whisper)으로 인식 — 브라우저 내장 방식보다 훨씬 빠르다
  const pcm=new Int16Array(audio.length);for(let i=0;i<audio.length;i++)pcm[i]=Math.max(-32768,Math.min(32767,audio[i]*32768));
  const r=await fetch('asr?model='+model+(batch?'&batch=1&words=1':'')+(window.DADAM_LANG&&window.DADAM_LANG!=='ko'?'&lang='+window.DADAM_LANG:'')+(termPrompt()&&!(window.DADAM_LANG&&window.DADAM_LANG!=='ko')?'&prompt='+encodeURIComponent(termPrompt()):''),{method:'POST',body:pcm}), d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error('로컬 AI 처리 실패: '+(d.error||r.status));
  return {segments:(d.segments||[]).map(x=>({speaker:'화자 미지정',start:x.start,end:x.end,text:x.text,lp:x.lp,emb:x.emb||null,words:x.words||null,diar:true}))};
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
// 말 없는 구간(타자·소음·음악)에서 Whisper가 지어내는 흔한 문장
const HALLU_RE=/시청해\s?주셔서|구독(과|\s)?\s?좋아요|좋아요(와|\s)?\s?구독|자막\s?제공|(MBC|KBS|SBS)\s?뉴스|다음 영상에서/;
function cleanLocal(segs){
 const out=[];let prev='';
 for(const x of segs){const t=String(x.text||'').replace(/(^|\s)-(?=\S)/g,'$1').trim();if(!t||t===prev||/^[\[(（]/.test(t)||/(.{3,}?)(?:\W{0,4}\1){2,}/.test(t))continue;
  if(HALLU_RE.test(t)&&(x.lp??-1)<-0.45)continue; // 자신 없는 '흔한 헛문장'만 뺀다 (짧은 대답 '네'·'감사합니다'는 지우지 않는다)
  prev=t;out.push({...x,text:t})}
 return out;
}
// 녹음 중 구간 인식에 쓸 로컬 모델: CPU 코어가 적은 PC는 실시간을 따라가도록 가벼운 모델(base), 그 외는 small.
// 녹음이 끝난 뒤의 「원본 기반 AI 재검토」는 항상 small로 다시 정밀하게 인식한다.
const LIVE_LOCAL_MODEL=(navigator.hardwareConcurrency||4)>4?'small':'base';
async function transcribePcm(pcm,rate,provider,p,statusId,model='small',batch=false){
 if(rms(pcm)<20)return {segments:[]}; // 사실상 무음일 때만 건너뜀 (작은 목소리는 그대로 인식)
 if(provider==='gemini')return geminiChunk(wavBlob([pcm],rate),p);
 return {segments:cleanLocal((await localAsr(await toF32(pcm,rate),statusId,model,batch)).segments)};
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
function cutPoint(pcm,from,sec=FULL_SEC){ // 구간 끝 15초 안에서 가장 조용한 지점
 const end=Math.min(pcm.length,from+sec*RATE);if(end===pcm.length)return end;
 let best=end,low=Infinity;for(let s=end-15*RATE;s+4000<=end;s+=4000){const e=rms(pcm,s,s+4000);if(e<low){low=e;best=s+2000}}
 return best;
}
/* 브라우저가 바로 못 여는 형식(wma·amr 등): PC판은 음성 엔진(PyAV)이, 웹판은 이 PC 브라우저 안의 ffmpeg로 16kHz 모노 PCM으로 바꾼다 (파일은 밖으로 보내지 않음) */
const FF_CDN='https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/';let ffCore=null;
async function ffLoad(note){if(ffCore)return ffCore;note&&note('형식 변환 도구 준비 중… (처음 한 번 약 30MB 내려받음, 파일은 이 PC 안에서만 변환)');
 if(!window.createFFmpegCore)await new Promise((ok,no)=>{const sc=document.createElement('script');sc.src=FF_CDN+'ffmpeg-core.js';sc.onload=ok;sc.onerror=()=>no(new Error('형식 변환 도구를 불러오지 못했습니다 (인터넷 연결 확인)'));document.head.append(sc)});
 ffCore=await window.createFFmpegCore({mainScriptUrlOrBlob:FF_CDN+'ffmpeg-core.js#'+btoa(JSON.stringify({wasmURL:FF_CDN+'ffmpeg-core.wasm'}))});return ffCore}
async function decodeFallback(blob,note,path){
 if(nativeAsr?.ready&&path){note&&note('음성 파일 형식 변환 중… (원본 위치에서 읽음)');const r=await fetch('asr/decodepath',{method:'POST',body:path});if(r.ok){const pcm=new Int16Array(await r.arrayBuffer());if(pcm.length)return pcm}}
 if(nativeAsr?.ready){note&&note('음성 파일 형식 변환 중…');const r=await fetch('asr/decode',{method:'POST',body:blob});if(!r.ok)throw new Error('음성 파일 형식을 읽지 못했습니다.');const pcm=new Int16Array(await r.arrayBuffer());if(!pcm.length)throw new Error('음성을 찾지 못했습니다.');return pcm}
 const c=await ffLoad(note);note&&note('음성 파일 형식 변환 중… (이 PC 안에서)');
 const ext=((blob.name||'').match(/\.(\w{1,5})$/)||[,'bin'])[1].toLowerCase(),inn='in.'+ext;
 c.FS.writeFile(inn,new Uint8Array(await blob.arrayBuffer()));
 try{c.exec('-nostdin','-y','-i',inn,'-vn','-ac','1','-ar','16000','-f','s16le','out.pcm');const o=c.FS.readFile('out.pcm');if(!o.length)throw new Error('음성을 찾지 못했습니다.');return new Int16Array(o.buffer,o.byteOffset,o.byteLength>>1).slice()}
 catch(e){throw new Error('이 파일의 음성을 읽지 못했습니다'+(e.message?' ('+e.message+')':''))}
 finally{for(const f of [inn,'out.pcm'])try{c.FS.unlink(f)}catch{}if(c.reset)try{c.reset()}catch{}}}
window.dadamDecodeFallback=decodeFallback;
/* 원본 파일을 다시 읽을 수 있는지 확인하고, 못 읽으면(파일 수정·이동, OneDrive 내려받는 중, 권한 만료 → NotReadableError) 원래 위치에서 다시 연다 */
async function freshBlob(p){
 const ok=async x=>{try{if(!x||!x.size)return false;await x.slice(0,64).arrayBuffer();await x.slice(Math.max(0,x.size-64)).arrayBuffer();return true}catch(e){return false}};
 if(await ok(p.blob))return p.blob;
 if(typeof linkedBlob==='function'&&(p.fileHandle||p.localPath)){const n=await linkedBlob(p).catch(()=>null);if(await ok(n)){p.blob=n.name?n:new File([n],p.name||'audio');return p.blob}}
 const s=await store('audio','get',p.id).catch(()=>null);if(await ok(s)){p.blob=s;return s}
 throw new Error('원본 파일을 읽을 수 없습니다. 파일이 이동·수정됐거나 OneDrive 등에서 아직 내려받는 중일 수 있습니다. 파일을 내 PC에 완전히 내려받은 뒤 「+ 파일」로 다시 불러와 주세요.')}
window.dadamFreshBlob=freshBlob;
/* 음성 → 16kHz 모노 PCM. 큰 파일·영상·wma는 PC판이면 음성 엔진이 조금씩 읽어 변환(브라우저가 통째로 풀다가 멈추거나 창이 닫히는 것 방지) */
async function decodePCM(blob,note,path){
 const nm=(blob.name||'').toLowerCase(),big=blob.size>60*1024*1024,video=/\.(mp4|mov|mkv|avi|wmv|3gp|webm)$/.test(nm),odd=/\.(wma|amr)$/.test(nm);
 if(nativeAsr?.ready&&(big||video||odd||path))return decodeFallback(blob,note,path);
 if(!nativeAsr?.ready&&blob.size>700*1024*1024)throw new Error('파일이 너무 큽니다(700MB 초과). 웹판에서는 브라우저 메모리가 부족해 멈출 수 있어 PC판을 쓰거나 음성만 mp3·m4a로 줄여 넣어 주세요.');
 try{note&&note(big?'큰 파일이라 해석에 시간이 걸립니다…':'음성 파일 해석 중…');const buf=await new OfflineAudioContext(1,1,RATE).decodeAudioData(await blob.arrayBuffer());
  const mix=new Float32Array(buf.length);for(let ch=0;ch<buf.numberOfChannels;ch++){const d=buf.getChannelData(ch);for(let i=0;i<mix.length;i++)mix[i]+=d[i]/buf.numberOfChannels}return toInt16(mix)}
 catch(e){if(e&&e.name==='NotReadableError')throw e;return decodeFallback(blob,note,path)}}
window.dadamDecodePCM=decodePCM;
async function transcribeAll(p,provider,statusId){
 status(statusId,'음성 파일 해석 중…');
 const src=nativeAsr?.ready&&p.localPath?(p.blob||new Blob([])):await freshBlob(p); // PC판 내 PC 파일은 원본 위치에서 바로 읽음
 const pcm=await decodePCM(src,m=>status(statusId,m),nativeAsr?.ready?p.localPath:'');
 if(provider==='gemini'&&pcm.length/RATE>600&&nativeAsr?.ready){provider='local';status(statusId,'10분 넘는 음성은 API 키를 쓰지 않고 로컬 AI로 받아씁니다.')} // 길이를 안 뒤 한 번 더 확인
 const t={speakers:[],segments:[],pauses:p.pauses||[],blob:p.blob,title:p.title,id:p.id};let fails=0;$('live').textContent='';liveRendered=0;
 if(provider==='local'){ // 로컬: 말이 끊기는 곳에서 미리 나눠 3조각씩 동시에 처리하고, 앞 조각부터 순서대로 화면에 쌓는다
  const parts=[];for(let from=0;from<pcm.length;){const to=cutPoint(pcm,from,60);parts.push([from,to]);from=to}
  const res=new Array(parts.length);let next=0,shown=0,done=0;const total=pcm.length/RATE,t0=Date.now();
  const flush=()=>{while(shown<parts.length&&res[shown]){const [f,to]=parts[shown],r=res[shown];if(r.err)gapNote(t,f/RATE,to/RATE,r.err);else addSegments(t,r.segs,f/RATE,(to-f)/RATE);shown++}
   if(current===p){$('live').textContent='';liveRendered=0;renderLive(t)}};
  const work=async()=>{while(next<parts.length){const i=next++,[f,to]=parts[i];
    try{res[i]={segs:(await transcribePcm(pcm.subarray(f,to),RATE,'local',t,statusId,nativeAsr?.ready?(window.DADAM_FILE_MODEL||'small'):'small',true)).segments}}catch(e){res[i]={err:e.message}}
    done++;if(current!==p)return;flush();const el=(Date.now()-t0)/1000,left=el/done*(parts.length-done);
    status(statusId,'스크립트 생성 중… '+done+'/'+parts.length+' 조각 · 남은 시간 약 '+fmt(left)+' (내 기기에서 동시 처리)')}};
  status(statusId,'스크립트 생성 중… 0/'+parts.length+' 조각 (전체 '+fmt(total)+')');
  // 화자 정리: 받아쓰기와 동시에 전체 음성에서 '누가 언제 말했는지'를 찾는다
  // 시험(4명 회의실 음성): 화자 수를 정해 주는 방식(77%)보다 목소리 차이 기준으로 스스로 묶는 방식이 정확해 자동으로 둔다. 기준값은 앱으로 실제 녹음한 소리 시험에서 0.65가 가장 좋았다(0.65: 90%, 0.7: 73%)
  const nSpk=window.DADAM_DIAR_N||-1, th=window.DADAM_DIAR_TH||0.65, useDiar=!!(total>=15&&window.dadamDiarOn?.()!==false&&(nativeAsr?.ready||window.dadamWebDiar));
  const diarP=!useDiar?Promise.resolve(null):nativeAsr?.ready?fetch('asr/diarize?n='+nSpk+'&th='+th,{method:'POST',body:pcm}).then(r=>r.ok?r.json():null).catch(()=>null)
   :window.dadamWebDiar(pcm,nSpk,th).catch(()=>null); // 웹판: 브라우저 안(WebAssembly)에서 처리
  await Promise.all([work(),work(),work()]);
  if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
  if(res.every(r=>r.err))throw new Error(res[0].err);
  if(useDiar){status(statusId,'화자 정리 중… (전체 음성에서 목소리 비교)');let dz=await diarP;if(current===p&&!window.DADAM_DIAR_N)dz=await diarRetry(pcm,dz,total,statusId);
   if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
   if(dz?.segments?.length){ // 받아쓴 문장에 정리된 화자를 붙여 다시 쌓는다
    const all=[],covered=[];
    const take=(segs,off)=>{for(const x of segs){if(x.words?.length)for(const w of x.words)covered.push([off+w[0],off+w[1]]);else if(Number.isFinite(x.end))covered.push([off+x.start,off+x.end])}
     for(const x of splitByDiar(segs,off,dz.segments))all.push({...x,start:off+(Number(x.start)||0),end:Number.isFinite(x.end)?off+x.end:undefined,diar:true})};
    parts.forEach(([f,to],i)=>{const r=res[i];if(r.err)all.push({gap:[f/RATE,to/RATE,r.err],start:f/RATE});else take(r.segs,f/RATE)});
    // Whisper가 통째로 건너뛴 말(작은 목소리·울림·겹친 소음에서 가끔 생김): 말소리는 있는데 글자가 거의 없는 구간만 다시 받아쓴다
    const miss=dz.segments.filter(d=>{if(d.end-d.start<1.2)return false;let c=0;for(const [a,b] of covered)c+=Math.max(0,Math.min(b,d.end)-Math.max(a,d.start));return c<0.3*(d.end-d.start)});
    for(let i=0;i<miss.length;i++){if(current!==p)break;const d=miss[i],f=Math.max(0,Math.floor((d.start-0.3)*RATE)),to=Math.min(pcm.length,Math.ceil((d.end+0.3)*RATE));
     status(statusId,'빠진 말 다시 받아쓰는 중… '+(i+1)+'/'+miss.length);
     try{take((await transcribePcm(pcm.subarray(f,to),RATE,'local',t,statusId,nativeAsr?.ready?(window.DADAM_FILE_MODEL||'small'):'small',true)).segments,f/RATE)}catch(e){}}
    all.sort((a,b)=>a.start-b.start);
    t.speakers=[];t.segments=[];t.diar=dz.segments;t.diarMap={};
    for(const x of all){if(x.gap)gapNote(t,...x.gap);else addSegments(t,[x],0,total)}
    t.recovered=miss.length;
    t.diarInfo={n:new Set(dz.segments.map(d=>d.spk)).size,sec:dz.sec,...(dz.retried?{retried:dz.retried}:{})};delete t.diar;
    if(current===p){$('live').textContent='';liveRendered=0;renderLive(t)}
   }
  }
 } else for(let from=0;from<pcm.length;){
  const to=cutPoint(pcm,from,FULL_SEC), a=from/RATE, b=to/RATE;
  status(statusId,'스크립트 생성 중… '+fmt(a)+' / '+fmt(pcm.length/RATE));
  try{addSegments(t,(await transcribePcm(pcm.subarray(from,to),RATE,provider,t,statusId,'small',true)).segments,a,b-a);fails=0}
  catch(e){gapNote(t,a,b,e.message);if(++fails>=3||from===0)throw new Error(e.message+(t.segments.length>1?' · 연속 오류로 중단했습니다.':''))}
  if(current===p){$('live').textContent='';liveRendered=0;renderLive(t)}
  if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
  from=to;
 }
 if(!t.segments.length)throw new Error('인식된 발언이 없습니다. 원본 음량을 확인하세요.');
 return t;
}
// 키 없이 쓰는 요약: 스크립트에서 금액·수치, 결정·요청·후속조치, 주요 질의와 답변을 시각과 함께 뽑는다 (지어내지 않고 원문 문장만)
function localSummary(p){
 const nm=s=>p.speakers.find(x=>x.id===s.speaker)?.name||'미지정', cut=t=>{t=String(t).trim();return t.length>140?t.slice(0,140)+'…':t};
 const line=s=>'- ('+fmt(s.start)+') '+nm(s)+': '+cut(s.text), segs=p.segments.filter(s=>s.text?.trim()), used=new Set(), pick=(f,n)=>{const o=[];for(const s of segs){if(o.length>=n)break;if(!used.has(s.id)&&f(s)){used.add(s.id);o.push(line(s))}}return o};
 const amt=pick(s=>/\d[\d,.]*\s*(?:억|만|천|백만|원|%|퍼센트)|[일이삼사오육칠팔구십백천]+\s*(?:억|만)\s*원/.test(s.text),15);
 const dec=pick(s=>/하기로|결정|합의|확정|제출|요청|기한|까지\s|보완|추가로|조치|검토하겠|확인하겠|드리겠|해\s?주시|바랍니다|부탁/.test(s.text),15);
 const qa=[];for(let i=0;i<segs.length&&qa.length<20;i++){const s=segs[i];if(/[?？]\s*$|습니까|십니까|나요|까요|는지요|인가요/.test(s.text.trim())&&!used.has(s.id)){used.add(s.id);qa.push(line(s));const a=segs[i+1];if(a&&a.speaker!==s.speaker){used.add(a.id);qa.push('  → '+line(a).slice(2))}}}
 const out=['[자동 추출 요약 · 스크립트 원문 문장을 그대로 뽑았습니다. 원음과 대조해 주세요]',''];
 if(amt.length)out.push('■ 금액·수치',...amt,'');if(dec.length)out.push('■ 결정·요청·후속조치',...dec,'');if(qa.length)out.push('■ 주요 질의와 답변',...qa,'');
 if(out.length===2)out.push('(금액·결정·질의로 볼 만한 문장을 찾지 못했습니다)');
 return out.join('\n').trim();
}
async function runAI(action,button,statusId){
 if(saving)return;
 if(rec&&rec.state!=='inactive'){status(statusId,'녹음 종료 후 처리하세요.');return}
 const p=current;if(!p){status(statusId,'회의를 먼저 선택하세요.');return}
 saving=true;button.disabled=true;$('start').disabled=true;$('importBtn').disabled=true;status(statusId,'AI 처리 중…');
 try{
  let provider=$('provider').value;
  if(action==='transcribe'&&provider==='gemini'&&nativeAsr?.ready&&((p.blob?.size||0)>10*1048576||(p.duration||0)>600)){provider='local';status(statusId,'10분 넘는 음성 파일은 API 키를 쓰지 않고 이 PC의 로컬 AI로 받아씁니다. 오타 수정·핵심 정리는 「AI 활용」에서 하세요.')} // 용량이 큰 파일은 API를 쓰지 않는다
  if(action==='summary'){
   if(!p.segments.length)throw new Error('요약할 스크립트가 없습니다.');
   const useAI=window.dadamUseAI?await window.dadamUseAI('요약'):!!$('geminiKey').value.trim();if(useAI===null)throw new Error('API 키를 입력한 뒤 다시 누르세요.');
   if(!useAI){ // Gemini 키가 없거나 「아니오」를 고르면: 내 PC에서 핵심 문장(금액·결정·요청·질의)을 뽑아 정리 (외부 전송 없음)
    const r=localSummary(p);if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
    p.notes=r;$('notes').value=r;await save();writeScript(p);status(statusId,'요약 완료 (내 PC에서 핵심 문장 뽑기 · Gemini 키를 연결하면 문장으로 정리된 요약도 만들 수 있습니다)');return}
   await geminiReady('Google Gemini에 현재 스크립트를 전송해 요약할까요? API 비용이 발생할 수 있습니다. 기밀 자료는 전송하지 마세요.');
   let result;try{result=await geminiCall([{text:'다음 회의 스크립트를 한국어로 핵심 사실, 주요 질의·답변, 결정사항, 후속조치로 요약하세요. 스크립트에 없는 사실은 추가하지 말고, 각 항목에 근거 발언의 시각을 괄호로 적으세요.\n'+transcript()}],{})}
   catch(e){if(!/오류 (429|5\d\d)|시간 초과|Failed to fetch/.test(e.message))throw e;const r=localSummary(p);if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');p.notes=r;$('notes').value=r;await save();writeScript(p);status(statusId,'Gemini 혼잡('+e.message+')으로 내 PC에서 핵심 문장 뽑기로 요약했습니다. 잠시 뒤 다시 누르면 Gemini 요약을 시도합니다.');return}
   if(current!==p)throw new Error('회의가 변경되어 결과를 적용하지 않았습니다.');
   p.notes=result;$('notes').value=result;await save();
  }else{
   if(!p.blob?.size)throw new Error('음성 원본이 없습니다.');
   if(provider==='gemini'&&window.dadamUseAI){ // 키가 없거나·틀리거나·「AI 모델 사용」이 꺼져 있으면 묻고, 「아니오」면 이 PC의 로컬 AI로 받아쓴다
    const u=await window.dadamUseAI('스크립트 생성');if(u===null)throw new Error('API 키를 입력한 뒤 「스크립트 생성 재시도」를 누르세요.');
    if(!u){provider='local';status(statusId,'API 키를 쓰지 않고 이 PC의 로컬 AI로 받아씁니다 (음성은 밖으로 보내지 않음).')}}
   if(provider==='gemini')await geminiReady('Google Gemini에 선택된 음성 원본 전체를 약 4분 단위로 나누어 전송할까요? API 비용이 발생할 수 있습니다. 기밀 자료는 전송하지 마세요.');
   else await localReady();
   const t=await transcribeAll(p,provider,statusId);
   if(p.segments.length&&!window.dadamAutoReplace&&!await ask('현재 스크립트를 AI 새 초안으로 교체할까요? 원본 음성은 유지됩니다.'))throw new Error('교체 취소 · 기존 스크립트를 유지했습니다.');
   p.previousDraft={speakers:p.speakers,segments:p.segments};p.speakers=t.speakers;p.segments=t.segments;if(t.diarInfo)p.diarInfo=t.diarInfo;{const k=window.dadamIntroNames?.(p);if(k)status(statusId,'자기소개한 이름 '+k+'곳을 화자명으로 붙였습니다.')}await save();$('live').textContent='';liveRendered=0;renderLive(p);if(!$('review').hidden)renderReview();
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
// 실시간 화면의 시간을 누르면 그 지점부터 녹음을 들려준다(녹음 중에도 지금까지 저장된 부분을 재생)
let liveUrl='';
async function liveSeek(p,t){
 let a=$('liveAudio');
 if(!a){a=make('audio',undefined,'liveaudio');a.id='liveAudio';a.controls=true;$('live').before(a)}
 let blob=p.blob;
 if(rec&&rec.state!=='inactive'&&p===recP){ // 녹음 중: 저장된 조각 + 아직 안 쓴 조각으로 임시 원본을 만든다
  const parts=[...(await chunksOf(p.id))].sort((x,y)=>x.seq-y.seq).map(c=>c.data);
  if(pendingLen)parts.push(join(pending,pendingLen).buffer);
  blob=wavBlob(parts,recRate);
  status('liveStatus','녹음 중에 재생하면 스피커 소리가 다시 녹음될 수 있습니다. 이어폰을 쓰세요.');
 }
 if(!blob){status('liveStatus','재생할 녹음 원본이 없습니다.');return}
 if(liveUrl)URL.revokeObjectURL(liveUrl);liveUrl=URL.createObjectURL(blob);
 a.src=liveUrl;a.hidden=false;
 a.addEventListener('loadedmetadata',()=>{a.currentTime=Math.max(0,t-0.5);a.play().catch(()=>{})},{once:true});
}
function rowFor(p,seg){
 const sp=p.speakers.find(s=>s.id===seg.speaker), row=make('div',undefined,'liverow');addPauseMark(p,seg,row);
 const tm=make('button',fmt(seg.start),'time seek');tm.type='button';tm.title=fmt(seg.start)+'부터 듣기';tm.onclick=()=>liveSeek(p,seg.start);
 const who=make('button',sp?.name||'미지정','speakername editable '+(sp?.role||'other'));who.type='button';who.title='눌러서 화자 이름 바꾸기 (이 사람의 모든 발언에 반영)';who.onclick=()=>liveRename(p,seg,who);
 const tx=make('span',seg.text,'livetext editable');tx.title='눌러서 문장 고치기';tx.onclick=()=>liveEditText(p,seg,tx);if(seg.edited)tx.classList.add('edited');
 row.append(tm,who,tx);
 return row;
}
function renderLive(p){
 const box=$('live'), stick=box.scrollHeight-box.scrollTop-box.clientHeight<60;
 if(liveRendered&&box.lastChild){box.lastChild.remove();liveRendered--} // 마지막 블록은 이어 적혔을 수 있어 다시 그린다
 for(;liveRendered<p.segments.length;liveRendered++)box.append(rowFor(p,p.segments[liveRendered]));
 if(stick)box.scrollTop=box.scrollHeight;
}
const liveInfo=msg=>status('liveStatus','실시간 초안 · 변환 완료 '+fmt(liveDoneSec)+' / 녹음 '+fmt(total/recRate)+(msg?' · '+msg:''));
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
// 웹판 즉시 받아쓰기: 같은 한국어 스트리밍 모델을 WebAssembly로 브라우저 안(작업 스레드)에서 돌린다.
let wasmWorker=null, wasmReady=false, wasmLoading=null, nsGen=0;
function wasmStreamStart(){
 if(wasmLoading)return wasmLoading;
 wasmLoading=new Promise((res,rej)=>{
  const w=new Worker('wasm/ko-stream-worker.js');
  w.onmessage=({data:d})=>{
   if(d.type==='progress')status('liveStatus','즉시 받아쓰기 모델 내려받는 중… '+Math.min(100,Math.round(d.loaded/d.total*100))+'% (최초 1회 약 160MB · 이 브라우저에만 저장)');
   else if(d.type==='ready'){wasmWorker=w;wasmReady=true;res()}
   else if(d.type==='error'){w.terminate();rej(new Error(d.message))}
   else if(d.type==='warn')console.warn('즉시 받아쓰기 경고: '+d.message);
   else if(d.type==='result'&&d.gen===nsGen){for(const f of d.finals||[])if(f)nsFinals.push(f);nsPartial=d.partial||'';showInterim()}
  };
  w.onerror=e=>{console.warn('즉시 받아쓰기 작업 스레드 오류: '+(e.message||''));w.terminate();if(wasmWorker===w){wasmWorker=null;wasmReady=false;wasmLoading=null}rej(new Error(e.message||'작업 스레드 오류'))};
 });
 wasmLoading.catch(()=>{wasmLoading=null});
 return wasmLoading;
}
const nsActive=()=>(nativeStream||wasmReady)&&liveProvider==='local'&&recRate===RATE&&nsFails<3;
function nsStart(){nsSid=Math.random().toString(36).slice(2);nsQueue=[];nsQueueLen=0;nsReset=true;nsFinals=[];nsPartial='';nsFails=0}
function nsPush(pcm){nsQueue.push(pcm);nsQueueLen+=pcm.length;if(nsQueueLen>=RATE*0.3)nsSend()}
async function nsSend(){
 if(!nsQueueLen)return;
 if(!nativeStream&&wasmReady){ // 웹: 작업 스레드로 바로 넘긴다(결과는 wasmStreamStart의 onmessage에서 표시)
  const body=join(nsQueue,nsQueueLen), f=new Float32Array(body.length);nsQueue=[];nsQueueLen=0;
  for(let i=0;i<body.length;i++)f[i]=body[i]/32768;
  if(nsReset){nsReset=false;nsGen++;wasmWorker.postMessage({type:'reset'})}
  wasmWorker.postMessage({type:'pcm',gen:nsGen,samples:f},[f.buffer]);return;
 }
 if(nsBusy)return;nsBusy=true;
 const body=join(nsQueue,nsQueueLen), reset=nsReset, sid=nsSid;nsQueue=[];nsQueueLen=0;nsReset=false;
 try{
  const r=await fetch('asr/stream?sid='+sid+(reset?'&reset=1':''),{method:'POST',body:new Uint8Array(body.buffer,body.byteOffset,body.byteLength)});
  const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);
  if(sid===nsSid){for(const f of d.finals||[])if(f.text)nsFinals.push(f.text);nsPartial=d.partial||'';nsFails=0;showInterim()}
 }catch(e){if(++nsFails>=3)liveInfo('즉시 받아쓰기 연결이 끊겨 구간 인식만 사용합니다.')}
 finally{nsBusy=false;if(nsQueueLen>=RATE*0.3)nsSend()}
}
function showInterim(){
 const el=$('liveInterim'), t=[...pendingJobs.map(j=>j.interim),interimText,...nsFinals,nsPartial,...wsFinals.map(x=>x.text),wsInterim].filter(Boolean).join(' ');
 el.hidden=!t;el.querySelector('.livetext').textContent=t;if(t){const box=$('live');box.scrollTop=box.scrollHeight}
}
async function interimPass(){
 if(nsActive()||interimBusy||!whisperReady||interimSlow>=2||liveLen<recRate*2||liveLen-interimAt<recRate*1.5)return;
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
// 녹음 중 밀려서 건너뛴 구간을 녹음이 끝난 뒤 차례로 받아써 제자리에 넣는다
async function fillLater(p){
 const L=p._later||[];delete p._later;let i=0;
 for(const j of L){i++;liveInfo('밀린 구간 받아쓰는 중… '+i+'/'+L.length);
  const k=p.segments.findIndex(s=>s.text===j.mark);if(k<0)continue;
  const tmp={...p,segments:[]};
  try{addSegments(tmp,(await transcribePcm(j.pcm,recRate,'local',p,'liveStatus',LIVE_LOCAL_MODEL)).segments,j.offset,j.dur)}catch(e){tmp.segments=[];p.segments[k].text='['+fmt(j.offset)+'~'+fmt(j.offset+j.dur)+' 구간 변환 실패: '+e.message+' — 「원본 기반 AI 재검토」를 실행하세요.]';continue}
  p.segments.splice(k,1,...tmp.segments);await save(p).catch(()=>{});
 }
 if(L.length){liveRendered=0;$('live').replaceChildren();renderLive(p)}
}
function cutLive(end=false){
 // 웹 즉시 받아쓰기: 말하는 중인 문장(nsPartial)은 끊지 않고 다음 구간으로 이어간다 → 문장 끝이 잘리지 않는다
 const keep=!end&&!nativeAsr&&wasmReady&&liveProvider==='local';
 const job={pcm:join(liveBuf,liveLen),offset:liveStart/recRate,p:recP,interim:[interimText,...nsFinals,...(keep?[]:[nsPartial])].filter(Boolean).join(' ')};nsFinals=[];if(!keep){nsPartial='';nsReset=true}liveStart+=liveLen;liveBuf=[];liveLen=0;
 pendingJobs.push(job);interimText='';interimGen++;interimAt=0;
 draining=draining.then(async()=>{
  const dur=job.pcm.length/recRate;let note='';
  const lag=liveStart/recRate-(job.offset+dur); // 이 구간 뒤에 아직 처리 못 한 녹음(초)
  if(liveFail<3&&!end&&!nativeAsr&&liveProvider==='local'&&!wasmReady&&rec?.state==='recording'&&lag>40){ // 웹판 기기(휴대폰 등)가 실시간을 못 따라가면: 이 구간은 건너뛰고 녹음을 마친 뒤 채운다
   const mark='['+fmt(job.offset)+'~'+fmt(job.offset+dur)+' 대기: 기기 처리가 밀려 녹음을 마치면 이어서 받아씁니다]';
   addSegments(job.p,[{speaker:'확인필요',start:0,end:dur,text:mark}],job.offset,dur);(job.p._later||(job.p._later=[])).push({pcm:job.pcm,offset:job.offset,dur,mark});
   await save(job.p).catch(()=>{});renderLive(job.p);note='기기 처리가 '+Math.round(lag)+'초 밀려 일부 구간은 녹음 후 채웁니다';
  }else if(liveFail<3){
   liveInfo('구간 인식 중… '+(lag>15?'(처리 '+Math.round(lag)+'초 밀림)':''));
   try{const before=job.p.segments.length;addSegments(job.p,(!nativeAsr&&wasmReady&&liveProvider==='local')?(job.interim?[{start:0,end:dur,text:job.interim}]:[]):(await transcribePcm(job.pcm,recRate,liveProvider,job.p,'liveStatus',LIVE_LOCAL_MODEL)).segments,job.offset,dur);liveFail=0;note=job.p.segments.length>before?'':'방금 구간에서 인식된 발언 없음 (입력 음량 '+Math.round(rms(job.pcm))+')'}
   catch(e){gapNote(job.p,job.offset,job.offset+dur,e.message);if(++liveFail>=3)liveOn=false}
   await save(job.p).catch(()=>{});renderLive(job.p);updateConvertAction();
  }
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
  if(e[i]>base*25){ // 아주 짧고 센 튐만(자판 소리) — 말의 첫소리는 건드리지 않게 약하게
   let k=i;while(k<n&&k-i<2&&e[k]>base*4)k++;
   if(k<n&&k-i<2){for(let j=i*N;j<k*N;j++)f[j]*=.45;i=k-1;continue} // 20ms 안에 가라앉음 → 타건음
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
 const sec=liveLen/recRate;if(sec>=LIVE_MAX||(sec>=LIVE_MIN&&rms(pcm)<400))cutLive();else interimPass();
}

/* ---------- REC / PAUSE / STOP ---------- */
function lockInputs(on){$('provider').disabled=on;$('speakerCount').disabled=on;$('recSource').disabled=on;$('micLevel').disabled=on}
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
  liveProvider=$('provider').value;liveOn=false;let liveNote='';const media=activeMedia();
  try{
   if(media&&mediaMode(media)==='audio')throw new Error('소리만 녹음');
   if(liveProvider==='gemini'){
    if(!$('geminiKey').value.trim())throw new Error('Gemini 키 없음');
    await geminiReady('녹음하는 동안 약 10~20초 단위로 음성을 Google Gemini에 전송해 실시간 초안을 만듭니다. API 비용이 발생할 수 있으며, 기밀 회의는 전송하지 마세요.','실시간 전사 사용','녹음만 진행');
   }else if(!wasmReady)await localReady(' 로컬 AI는 화자 구분이 없고 정확도·속도가 낮습니다. 화자 구분과 실시간 표시가 필요하면 ⚙ 설정에서 Gemini Flash를 선택하세요.');
   liveOn=true;
  }catch(e){liveNote='실시간 전사 없이 녹음만 진행합니다 ('+e.message+').'}
  let source=media?'pc':$('recSource').value, useMic=source!=='pc', usePc=source!=='mic', spk=false;const tracks=[];let micStream=null, pcStream=null;
  // 휴대폰 브라우저에는 탭·화면 소리 캡처(getDisplayMedia)가 없다 → 마이크로 스피커 소리를 받는다
  if(usePc&&!(media?.id==='tv'&&tvCap())&&!(media?.id==='radio'&&radioCap())&&!navigator.mediaDevices.getDisplayMedia){spk=source==='pc';usePc=false;useMic=true;source='mic';liveNote=(liveNote?liveNote+' ':'')+'이 기기는 재생 소리를 직접 녹음할 수 없어 마이크로 녹음합니다. 스피커 소리를 키워 주세요.';notice('이 기기는 재생 소리 직접 녹음을 지원하지 않아 마이크로 녹음합니다.')}
  if(usePc&&media?.id==='tv'&&tvCap()){pcStream=tvCap();tracks.push(...pcStream.getAudioTracks())} // TV(HLS): 재생 중인 방송 소리만 받는다
  else if(usePc&&media?.id==='radio'&&radioCap()){pcStream=radioCap();tracks.push(...pcStream.getAudioTracks())} // 라디오: 재생 중인 소리를 그대로 받는다(다른 PC 소리 섞이지 않음)
  else if(usePc){ // 재생 소리: PC판은 이 PC에서 나는 소리 전체, 웹판은 고른 탭의 소리(탭 오디오 공유 체크 필요)
   pcStream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true,systemAudio:'include',...(media&&!isApp?{selfBrowserSurface:'include',preferCurrentTab:true}:{selfBrowserSurface:'exclude'})}) /* 웹판 라디오·유튜브는 이 탭 안에서 재생되므로 '이 탭'을 바로 고를 수 있게 */.catch(e=>{throw new Error('재생 소리 녹음을 시작하지 못했습니다 ('+(e.name==='NotAllowedError'?'공유를 취소함':e.message)+')')});
   pcStream.getVideoTracks().forEach(t=>t.stop());
   if(!pcStream.getAudioTracks().length){pcStream.getTracks().forEach(t=>t.stop());throw new Error('재생 소리가 공유되지 않았습니다. 탭을 고를 때 「탭 오디오도 공유」를 켜 주세요.')}
   tracks.push(...pcStream.getAudioTracks());
   pcStream.getAudioTracks().forEach(t=>t.addEventListener('ended',()=>{if(!rec||rec.state==='inactive')return;const m='⚠ 탭 공유가 중지되어 재생 소리(유튜브·웹세미나)는 이제 녹음·받아쓰기되지 않습니다'+(source==='both'?'. 마이크 소리는 계속 녹음합니다.':'. 다시 받으려면 정지 후 다시 녹음하세요. 여기까지 녹음·스크립트는 그대로 남습니다.');status('recordStatus',m);notice(m)})); // v0.4.5b: 「공유 중지」를 알린다
  }
  if(useMic){micStream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:usePc,noiseSuppression:!spk&&$('noiseCut').checked&&!(window.dadamRnOn&&window.dadamRnOn()),autoGainControl:false}});if(window.dadamRnnoise)micStream=await window.dadamRnnoise(micStream); /* 자동으로 키우지 않는다(마이크 음량은 낮게/보통 유지) */tracks.push(...micStream.getAudioTracks())}
  stream=new MediaStream(tracks);
  ctx=new AudioContext({sampleRate:RATE});recRate=ctx.sampleRate;
  await ctx.audioWorklet.addModule(workletUrl);
  let src;
  const micIn=()=>{const g=ctx.createGain();g.gain.value=Math.min(1,Math.max(.2,Number($('micLevel').value)||.75));ctx.createMediaStreamSource(micStream).connect(g);return g}; // 설정한 비율로 마이크 소리를 줄인다
  if(micStream&&pcStream){src=ctx.createGain();micIn().connect(src);ctx.createMediaStreamSource(pcStream).connect(src)}
  else src=micStream?micIn():ctx.createMediaStreamSource(pcStream);
  declickOn=$('noiseCut').checked&&source==='mic';env=0;
  if($('noiseCut').checked&&source==='mic'){ // 잡음 줄이기: 웅웅거림(90Hz 아래)과 쉿 소리(7.6kHz 위)만 덜고, 자음 대역은 살린다
   const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=90;hp.Q.value=.7;
   const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=7600;
   src.connect(hp);hp.connect(lp);src=lp;
  }
  if(source==='mic'){ // 자동 음량 맞춤: 멀리서 작은 목소리는 키우고 가까운 큰 소리는 눌러 고르게(넓은 회의실 대비), 마지막에 찢어짐 방지
   const lev=ctx.createDynamicsCompressor();lev.threshold.value=-34;lev.knee.value=12;lev.ratio.value=3;lev.attack.value=.006;lev.release.value=.25;
   const mk=ctx.createGain();mk.gain.value=1.7;
   const lim=ctx.createDynamicsCompressor();lim.threshold.value=-3;lim.knee.value=0;lim.ratio.value=20;lim.attack.value=.001;lim.release.value=.08;
   src.connect(lev);lev.connect(mk);mk.connect(lim);src=lim;
  }
  analyser=ctx.createAnalyser();analyser.fftSize=128;src.connect(analyser);
  node=new AudioWorkletNode(ctx,'dadam-pcm');node.port.onmessage=e=>onBlock(e.data);
  src.connect(node);node.connect(ctx.destination); // 출력은 무음. 연결해야 브라우저가 처리 노드를 계속 구동한다.
  current=newProject(new Blob([],{type:'audio/wav'}),dateCode(new Date())+'_회의_'+Date.now()+'.wav',0);
  current.recording=true;current.rate=recRate;if(media){media.querySelector('.liveSlot').append($('liveCard'));current.mediaKind=media.id;current.soundOnly=mediaMode(media)==='audio';current.textOnly=mediaMode(media)==='text'}await save();recP=current;
  pending=[];pendingLen=0;seq=0;failed=[];lastWrite=Promise.resolve();total=0;
  liveStarted=liveOn;liveBuf=[];liveLen=0;liveStart=0;liveDoneSec=0;liveFail=0;liveRendered=0;draining=Promise.resolve();interimAt=0;interimGen++;interimSlow=0;interimText='';pendingJobs=[];streamClose();nsStart();if(liveOn&&liveProvider==='gemini'&&recRate===RATE)streamOpen();showInterim();
  $('live').replaceChildren();$('liveCard').hidden=false;
  status('liveStatus',liveOn?'실시간 초안 · 첫 구간(10~20초)을 기다리는 중…':liveNote);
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
$('pause').onclick=()=>{
 if(rec.state==='recording'){elapsed+=(performance.now()-startAt)/1000;rec.state='paused';(recP.pauses??=[]).push({at:total/recRate,paused:hm()});if(liveOn&&liveLen>recRate)cutLive(true);save(recP).catch(()=>{});$('pause').textContent='▶ 계속(RESUME)';$('pause').title='녹음 재개';status('recordLabel','일시정지')}
 else if(rec.state==='paused'){startAt=performance.now();rec.state='recording';const ps=recP.pauses?.at(-1);if(ps&&!ps.resumed)ps.resumed=hm();liveInfo('── '+fmt(total/recRate)+' 지점부터 이어서 녹음 ('+ps?.paused+' 멈춤 · '+ps?.resumed+' 재시작) ──');$('pause').textContent='Ⅱ 멈춤(PAUSE)';$('pause').title='일시정지';status('recordLabel','녹음 중')}
 updateClock();
};
$('stop').onclick=async()=>{
 if(rec.state==='recording')elapsed+=(performance.now()-startAt)/1000;
 const p=recP;rec.state='saving';audioBusy=true;$('pause').disabled=true;$('stop').disabled=true;updateClock();teardown();
 status('recordLabel','저장 중');
 let blob=null;
 try{
  // 1) 원본 먼저 안전 저장
  if(liveOn&&liveLen>recRate)cutLive(true);
  await flush();
  const parts=[...(await chunksOf(p.id)),...failed].sort((a,b)=>a.seq-b.seq).map(c=>c.data);
  if(!parts.length)throw new Error('녹음된 음성이 없습니다.');
  blob=wavBlob(parts,recRate);
  await store('audio','put',blob,p.id);
  p.blob=blob;p.size=blob.size;p.duration=total/recRate;delete p.recording;
  await save(p);await dropChunks(p.id);
  rec.state='inactive';
  activate();await writeOriginal(p);activate();await history();
  if(p.mediaKind&&!p.textOnly)await exportMedia(p,blob,'wav'); // 라디오·유튜브·웹세미나 녹음은 녹음 파일을 따로 저장
  status('recordLabel','녹음 완료');
  status('recordStatus',p.relativePath?'원본 저장 완료: '+p.relativePath:'브라우저 원본 저장 완료. 필요시 다운로드하세요.');
  // 2) 스크립트
  if(liveStarted){
   liveInfo('남은 구간 처리 중…');await draining;await fillLater(p);interimGen++;interimText='';pendingJobs=[];streamClose();nsStart();showInterim();await save(p);writeScript(p);
   if(p.mediaKind&&p.segments.length)await exportMedia(p,new Blob(['\ufeff'+scriptText(p)],{type:'text/plain;charset=utf-8'}),'txt');
   if(p.textOnly){await store('audio','delete',p.id).catch(()=>{});p.blob=new Blob([],{type:'audio/wav'});p.size=0;p.noAudio=true;await save(p);await history();if(p.mediaKind)mstatus($(p.mediaKind),'받아쓰기만 저장했습니다 (녹음 파일은 지웠습니다).')} // 받아쓰기만: 스크립트만 남긴다
   if(p.segments.length){status('jobStatus','실시간 초안 완료. 원본과 대조해 주세요. 더 정밀한 결과는 「원본 기반 AI 재검토」를 실행하세요.');if(current===p&&!p.mediaKind)show('review')}
   else status('jobStatus','인식된 발언이 없습니다. 「스크립트 생성 재시도」를 눌러 다시 변환할 수 있습니다.');
  }else if(!p.soundOnly){audioBusy=false;await runAI('transcribe',$('convert'),'jobStatus')}
 }catch(e){
  status('recordStatus','저장 실패: '+e.message+(blob?' · 원본을 파일로 내려받습니다.':''));
  if(blob)download(blob,'녹음_복구.wav');
 }finally{
  rec.state='inactive';audioBusy=false;buttons(false);lockInputs(false);$('pause').textContent='Ⅱ 멈춤(PAUSE)';unlock?.();unlock=null;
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
 if(/^(audio|video)\//.test(f.type)||/\.(wav|mp3|m4a|webm|ogg|oga|opus|mp4|aac|flac|wma|amr|3gp|mov|mkv|wmv|avi)$/i.test(f.name)){show('home');return $('file').onchange({target:{files:[f],value:''}})}
 try{
  let d;try{d=JSON.parse(await f.text())}catch(x){throw new Error('음성 녹음 파일 또는 다담노트 스크립트 파일(.json)만 불러올 수 있습니다.')}
  if(!d||!Array.isArray(d.segments)||!Array.isArray(d.speakers))throw new Error('음성 녹음 파일 또는 다담노트 스크립트 파일(.json)만 불러올 수 있습니다.');
  const p={
   id:typeof d.id==='string'&&d.id?d.id:uid(),title:String(d.title||f.name.replace(/(\.dadam)?\.json$/i,'')),created:typeof d.created==='string'?d.created:new Date().toISOString(),
   date:typeof d.date==='string'?d.date:dateCode(new Date()),name:String(d.name||''),duration:Number(d.duration)||0,relativePath:typeof d.relativePath==='string'?d.relativePath:'',notes:String(d.notes||''),
   pauses:(Array.isArray(d.pauses)?d.pauses:[]).filter(x=>x&&Number(x.at)>=0).map(x=>({at:Number(x.at),paused:String(x.paused||'').slice(0,8),resumed:String(x.resumed||'').slice(0,8)})),
   speakers:d.speakers.filter(s=>s&&s.id).map(s=>({id:String(s.id),name:String(s.name||'발언자').slice(0,40),role:['question','answer','other'].includes(s.role)?s.role:'other'})),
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
function editSpeaker(seg){
 const sp=current.speakers.find(s=>s.id===seg.speaker), count=current.segments.filter(x=>x.speaker===seg.speaker).length;
 const d=make('dialog',undefined,'ask'), field=(label,el)=>{const l=make('label',label);l.append(el);return l};
 const name=make('input');name.value=sp?.name||'';
 const role=make('select');for(const [v,t] of [['question','질의자 (청록)'],['answer','답변자 (남색)'],['other','기타']]){const o=make('option',t);o.value=v;role.append(o)}role.value=sp?.role||'other';
 const move=make('select');for(const [v,t] of [['','바꾸지 않음'],...current.speakers.filter(x=>x!==sp).map(x=>[x.id,x.name]),['+','＋ 새 화자']]){const o=make('option',t);o.value=v;move.append(o)}
 const row=make('div',undefined,'askrow'), cancel=make('button','취소','askcancel'), ok=make('button','저장','askok');
 const close=()=>{d.close();d.remove()};cancel.onclick=close;d.addEventListener('cancel',e=>{e.preventDefault();close()});
 ok.onclick=()=>{
  if(move.value==='+'){const s={id:uid(),name:'발언자'+(current.speakers.length+1),role:'other'};current.speakers.push(s);seg.speaker=s.id}
  else if(move.value)seg.speaker=move.value;
  else if(sp){sp.name=name.value.trim()||sp.name;sp.role=role.value}
  current.speakers=current.speakers.filter(s=>current.segments.some(x=>x.speaker===s.id));
  editSave();close();renderReview();
 };
 row.append(cancel,ok);
 d.append(make('p','화자 이름을 바꾸면 이 화자의 발언 '+count+'개에 모두 반영됩니다.'),field('화자 이름',name),field('구분 (글자 색)',role),field('이 발언만 다른 화자로',move),row);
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
  await restorePreferences();try{const v=await store('settings','get','micLevel');if(v)$('micLevel').value=v}catch(e){}
  if(providerSelect.value==='gemini'&&!$('geminiKey').value.trim())providerSelect.value='local';
  syncHint();await recoverRecordings();await history();
  localOk=!!await store('settings','get','localModelOk');
  if(location.protocol==='app:')try{const r=await fetch('asr/status');if(r.ok&&(r.headers.get('content-type')||'').includes('json'))nativeAsr=await r.json()}catch(e){}
  prepareLocal();
 }catch(e){status('recordStatus','브라우저 저장소 오류: '+e.message)}
 if(!window.showDirectoryPicker)$('chooseFolder').title='지원 브라우저: 데스크톱 Chrome/Edge 등';
})();

/* ---------- 스크립트 오타 수정(AI) · 다른 AI용 저장 ---------- */
const liveTarget=()=>(rec&&rec.state!=='inactive'&&recP)?recP:current;
const safeName=t=>String(t||'회의').replace(/[^\p{L}\p{N} ._-]/gu,'').trim().slice(0,60)||'회의';
function scriptData(p){ // 다른 AI에 올리기 쉬운 단순 구조(화자 특징값 등 내부 자료는 뺀다)
 return {title:p.title,created:p.created,speakers:p.speakers.filter(s=>p.segments.some(x=>x.speaker===s.id)).map(s=>({name:s.name,role:s.role})),
  segments:p.segments.map(s=>({time:fmt(s.start),start:s.start,speaker:p.speakers.find(x=>x.id===s.speaker)?.name||'미지정',text:s.text}))};
}
function scriptText(p){return p.title+'\n\n'+p.segments.map(s=>fmt(s.start)+' '+(p.speakers.find(x=>x.id===s.speaker)?.name||'미지정')+': '+s.text).join('\n\n')+'\n'}
$('saveScriptJson').onclick=()=>{const p=liveTarget();if(!p?.segments?.length)return status('fixStatus','저장할 스크립트가 없습니다.');download(new Blob([JSON.stringify(scriptData(p),null,2)],{type:'application/json'}),safeName(p.title)+'_script.json')};
$('saveScriptTxt').onclick=()=>{const p=liveTarget();if(!p?.segments?.length)return status('fixStatus','저장할 스크립트가 없습니다.');download(new Blob(['\ufeff'+scriptText(p)],{type:'text/plain;charset=utf-8'}),safeName(p.title)+'_script.txt')};
$('fixTypos').onclick=async()=>{
 const p=liveTarget(), b=$('fixTypos');
 if(!p?.segments?.length)return status('fixStatus','고칠 스크립트가 없습니다.');
 if(rec&&rec.state!=='inactive')return status('fixStatus','녹음을 마친 뒤 실행하세요. (녹음 중에는 스크립트가 계속 바뀝니다)');
 try{
  await geminiReady('스크립트 글자(음성 아님)를 Google Gemini로 보내 오타를 고치고 핵심을 정리합니다. 기밀 자료라면 보내기 전에 확인하세요. 계속할까요?','보내기','취소');
  b.disabled=true;let fixed=0;
  const list=p.segments.filter(s=>s.text.trim()&&!/^\[.*구간 변환 실패/.test(s.text));
  for(let i=0;i<list.length;i+=40){
   const part=list.slice(i,i+40);status('fixStatus','오타 수정 중… '+Math.min(i+40,list.length)+'/'+list.length);
   const prompt='다음은 한국어 회의 음성을 자동으로 받아쓴 스크립트입니다. 음성 인식이 잘못 알아들은 단어, 오타, 띄어쓰기만 바로잡으세요.\n'
    +'규칙: 뜻·어순·말투는 바꾸지 말고 요약하거나 문장을 추가하지 마세요. 확실하지 않으면 그대로 두세요. 회계·감사 용어(K-IFRS, 충당부채, 손상차손 등)와 고유명사는 문맥상 분명할 때만 고치세요.'+(termPrompt('ext')?' 전문용어 사전: '+termPrompt('ext'):'')+(fixPrompt()?' 과거에 사람이 고친 표기(틀린→맞는, 같은 말이 나오면 이렇게): '+fixPrompt():'')+'\n'
    +'바뀐 발언만 id와 고친 전체 문장으로 돌려주세요.\n\n'+part.map(s=>JSON.stringify({id:s.id,text:s.text})).join('\n');
   const out=JSON.parse(await geminiCall([{text:prompt}],{responseMimeType:'application/json',responseSchema:{type:'object',properties:{fixes:{type:'array',items:{type:'object',properties:{id:{type:'string'},text:{type:'string'}},required:['id','text']}}},required:['fixes']},temperature:0}));
   for(const f of out.fixes||[]){const s=part.find(x=>x.id===f.id);const t=String(f.text||'').trim();if(s&&t&&t!==s.text&&t.length<s.text.length*1.5+20){s.text=t;fixed++}}
  }
  await save(p).catch(()=>{});
  const box=$('live');box.textContent='';liveRendered=0;renderLive(p);if(current===p)renderReview();
  status('fixStatus',(fixed?'오타 수정 '+fixed+'개 발언':'고칠 오타 없음')+' · 핵심 정리 중…');
  const tr=p.segments.map(x=>fmt(x.start)+' '+(p.speakers.find(y=>y.id===x.speaker)?.name||'')+': '+x.text).join('\n').slice(0,180000);
  const sum=await geminiCall([{text:'다음 회의 스크립트를 한국어로 정리하세요. 형식: ① 핵심 요약(3~5줄) ② 주요 질의·답변(질의자/답변자별) ③ 결정·확인사항 ④ 추가 확인 필요사항. 스크립트에 없는 내용은 만들지 말고, 각 항목 끝에 근거 발언 시각을 (00:00)처럼 적으세요. 숫자·금액·부정 표현은 원문 그대로 옮기고 불확실하면 [확인 필요]로 표시하세요.\n\n'+tr}],{temperature:0});
  p.notes=sum;await save(p).catch(()=>{});if(current===p)$('notes').value=sum;
  status('fixStatus','AI 활용 완료: '+(fixed?'오타 '+fixed+'개 수정, ':'')+'핵심 정리는 「스크립트 검토」의 핵심사항 칸에 넣었습니다. 원래 문장은 검토 화면에서 확인할 수 있습니다.');
 }catch(e){status('fixStatus','오타 수정 실패: '+e.message)}
 finally{b.disabled=false}
};



/* ---------- 라디오 · 유튜브 · 웹세미나: 바로보기 + 채널 + 녹음 ---------- */
const isApp=location.protocol==='app:';
const activeMedia=()=>[...document.querySelectorAll('section.media')].find(x=>!x.hidden)||null;
const prox=u=>isApp?'proxy?u='+encodeURIComponent(u):u; // PC판: 방송사 서버를 앱이 대신 불러 같은 출처로 만든다(녹음·물결 표시 가능)
const KBS=c=>'https://onair.kbs.co.kr/index.html?sname=onair&stype=live&ch_code='+c;
const STATIONS=[
 ['KBS','1라디오','kbs:21',KBS(21)],['KBS','2라디오','kbs:22',KBS(22)],['KBS','3라디오','kbs:23',KBS(23)],['KBS','1FM','kbs:24',KBS(24)],['KBS','2FM','kbs:25',KBS(25)],
 ['MBC','표준FM','mbc:sfm','https://mini.imbc.com'],['MBC','FM4U','mbc:mfm','https://mini.imbc.com'],['MBC','올댓뮤직','mbc:chm','https://mini.imbc.com'],
 ['SBS','파워FM','sbs:powerpc/powerfm','https://www.sbs.co.kr/live/S07'],['SBS','러브FM','sbs:lovepc/lovefm','https://www.sbs.co.kr/live/S08'],
 ['YTN','YTN 라디오','url:https://radiolive.ytn.co.kr/radio/_definst_/20211118_fmlive/playlist.m3u8','https://radio.ytn.co.kr'],
 ['EBS','EBS FM','url:https://ebsonair.ebs.co.kr/fmradiofamilypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair/radio'],
 ['CBS','음악FM','url:https://m-aac.cbs.co.kr/mweb_cbs939/_definst_/cbs939.stream/playlist.m3u8','https://www.cbs.co.kr/radio']];
async function resolveStream(r){
 const [k,v]=[r.slice(0,r.indexOf(':')),r.slice(r.indexOf(':')+1)], get=async u=>{const x=await fetch(prox(u));if(!x.ok)throw new Error('방송사 응답 '+x.status);return x.text()};
 if(k==='url')return v;
 if(k==='kbs'){const d=JSON.parse(await get('https://cfpwwwapi.kbs.co.kr/api/v1/landing/live/channel_code/'+v));const u=d.channel_item?.find(x=>x.service_url)?.service_url;if(!u)throw new Error('KBS 주소를 받지 못했습니다');return u}
 if(k==='mbc')return (await get('https://sminiplay.imbc.com/aacplay.ashx?agent=webapp&channel='+v)).trim();
 if(k==='sbs')return (await get('https://apis.sbs.co.kr/play-api/1.0/livestream/'+v+'?protocol=hls&ssl=Y')).trim();
 throw new Error('알 수 없는 채널');
}
let radioEl=null, radioHls=null, radioCtx=null, radioAna=null, radioDest=null, radioOut=null, radioCapNode=null, radioRaf=0, radioPage='';
const radioCap=()=>radioEl&&!radioEl.paused&&radioDest?radioDest.stream:null; // 재생 소리를 그대로 녹음용으로 넘긴다
function stopRadio(){cancelAnimationFrame(radioRaf);rcap.lines=[];rcap.partial='';rcap.reset=true;rcap.proj={speakers:[],segments:[],spkEmb:{}};rcap.letters={};rcapRender();radioHls?.destroy();radioHls=null;if(radioEl){radioEl.pause();radioEl.removeAttribute('src');radioEl.load()}}
async function playRadio(st,btn){
 const sec=$('radio'), box=sec.querySelector('.viewerbox');stopRadio();stopOtherViews('radio');
 sec.querySelectorAll('.ch').forEach(b=>b.classList.toggle('on',b===btn));
 sec.querySelector('.viewerTitle').textContent=st[0]+' '+st[1];radioPage=st[3];mstatus(sec,'연결 중…');
 box.textContent='';const cv=document.createElement('canvas');cv.width=960;cv.height=540;const tag=make('div',st[0]+' '+st[1],'radioinfo');box.append(cv,tag);
 if(!radioEl){radioEl=new Audio();radioEl.crossOrigin='anonymous'}
 try{
  const url=await resolveStream(st[2]);
  if(window.Hls&&Hls.isSupported()){radioHls=new Hls({xhrSetup:(xhr,u)=>{if(isApp&&/^https:/i.test(u))xhr.open('GET',prox(u),true)}});radioHls.loadSource(url);radioHls.attachMedia(radioEl);radioHls.on(Hls.Events.ERROR,(e,d)=>{console.warn('hls error',d.type,d.details,d.fatal,d.response?.code||'',d.url||'');if(d.fatal)mstatus(sec,'재생 오류: '+(d.details||d.type)+' · 「채널로 이동」으로 방송사 화면에서 들어 보세요.')})}
  else radioEl.src=url;
  await radioEl.play();
  mstatus(sec,'재생 중 · 필요한 부분에서 녹음(REC)을 누르세요.');
  if(isApp&&!radioCtx){radioCtx=new AudioContext();const src=radioCtx.createMediaElementSource(radioEl);radioAna=radioCtx.createAnalyser();radioAna.fftSize=1024;radioOut=radioCtx.createGain();src.connect(radioAna);radioAna.connect(radioOut);radioOut.connect(radioCtx.destination);radioDest=radioCtx.createMediaStreamDestination();src.connect(radioDest);applyVol($('radio'));radioCapStart(src)} // 듣는 음량만 바꾸고 녹음 크기는 그대로
  radioCtx?.resume();drawWave(cv);
 }catch(e){
  console.warn('radio fail',e.message);mstatus(sec,'이 채널을 바로 재생하지 못했습니다 ('+e.message+'). 「채널로 이동」을 누르면 방송사 화면에서 들을 수 있습니다.'+(isApp?'':' (웹판은 녹음할 때 그 탭을 고르고 「탭 오디오도 공유」를 켜세요)'));
 }
}
const MASCOT=new Image();MASCOT.src='img/mascot_circle.png';
function drawWave(cv){ // 영상 없이 잔잔한 물결만: 소리 크기를 천천히 따라 높이만 살짝 바뀐다
 const g=cv.getContext('2d'), d=new Uint8Array(1024), W=cv.width, H=cv.height;let ph=0, lv=0, al=1;
 const waves=[[1.6,.55,'#ff9a4a',3],[2.3,.35,'#f3b87788',2],[1.1,.25,'#f3b87744',2]];
 const step=()=>{radioRaf=requestAnimationFrame(step);
  let rms=0;if(radioAna&&radioEl&&!radioEl.paused){radioAna.getByteTimeDomainData(d);for(let i=0;i<d.length;i++){const v=(d[i]-128)/128;rms+=v*v}rms=Math.sqrt(rms/d.length)}else if(radioEl&&!radioEl.paused)rms=.08;
  lv+=(Math.min(1,rms*4)-lv)*.03;ph+=.012; // 천천히 따라가고 천천히 흐른다
  g.globalAlpha=1;g.fillStyle='#ffffff';g.fillRect(0,0,W,H);
  al+=((cv.parentElement?.querySelector('.capline')?.3:1)-al)*.03;g.globalAlpha=al; // 자막이 나오면 물결은 뒤에서 연하게
  for(const [f,a,c,w] of waves){g.strokeStyle=c;g.lineWidth=w;g.beginPath();
   for(let x=0;x<=W;x+=6){const t=x/W, env=Math.sin(Math.PI*t), y=H/2+Math.sin(t*Math.PI*2*f+ph*(1+f*.3))*H*.18*a*(.25+lv)*env;x?g.lineTo(x,y):g.moveTo(x,y)}g.stroke()}
  if(MASCOT.complete&&MASCOT.naturalWidth){const m=Math.min(H*.3,W*.12),bob=Math.sin(ph*2.2)*m*.04*(1+lv*2);g.drawImage(MASCOT,(W-m)/2,H*.2-m/2+bob,m,m)}};
 step();
}
const mstatus=(sec,t)=>{sec.querySelector('.mStatus').textContent=t};
function ytEmbed(u){const m=String(u).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/);return m?'https://www.youtube.com/embed/'+m[1]+'?autoplay=1':null}
const DEF_FAV={youtube:[['YouTube 홈','https://www.youtube.com'],['구독','https://www.youtube.com/feed/subscriptions'],['나중에 볼 동영상','https://www.youtube.com/playlist?list=WL'],['시청 기록','https://www.youtube.com/feed/history']],
 webinar:[['Zoom 웹 참가','https://app.zoom.us/wc/join'],['Google Meet','https://meet.google.com'],['Microsoft Teams','https://teams.microsoft.com'],['Webex','https://web.webex.com']]};
const favs={};
async function loadFavs(kind){favs[kind]=(await store('settings','get','fav-'+kind).catch(()=>null))||DEF_FAV[kind].map(x=>x.slice());renderFavs(kind)}
function saveFavs(kind){store('settings','put',favs[kind],'fav-'+kind).catch(()=>{});renderFavs(kind)}
function renderFavs(kind){
 const col=$(kind).querySelector('.chcol');col.textContent='';
 favs[kind].forEach(([n,u],i)=>{if(!isApp&&kind==='youtube'&&!ytEmbed(u)&&/youtube\.com\/?($|feed\/|playlist\?list=WL)/i.test(u))return; // 웹판: 유튜브가 막는 목록(홈·구독·나중에 볼·시청 기록)은 숨김
const row=make('div',undefined,'chrow'),b=make('button',n,'ch');b.type='button';b.title=u;b.onclick=()=>openSite(kind,u,n,b);
  const del=make('button','✕','chdel');del.type='button';del.title='목록에서 빼기';del.onclick=()=>{favs[kind].splice(i,1);saveFavs(kind)};row.append(b,del);col.append(row)});
 const h3=col.previousElementSibling;if(h3&&h3.tagName==='H3')h3.hidden=!col.children.length;
}
const siteUrl={};
function openSite(kind,url,name,btn){
 url=String(url||'').trim();const sec=$(kind);if(!/^https:\/\//i.test(url))return mstatus(sec,'https:// 로 시작하는 링크를 넣어 주세요.');
 siteUrl[kind]=url;stopRadio();stopOtherViews(kind);const box=sec.querySelector('.viewerbox');box.textContent='';sec.querySelector('.viewerTitle').textContent=name||url;
 sec.querySelectorAll('.ch').forEach(b=>b.classList.toggle('on',b===btn));
 if(isApp){const w=document.createElement('webview');w.setAttribute('partition','persist:dadam-player');w.setAttribute('src',url);w.addEventListener('dom-ready',()=>w.insertCSS(VIEW_CSS).catch(()=>{}));if(kind==='youtube')ytWatch(w);w.addEventListener('page-title-updated',e=>{if(!name)sec.querySelector('.viewerTitle').textContent=e.title});box.append(w);mstatus(sec,'재생한 뒤 필요한 부분에서 녹음(REC)을 누르세요. (이 PC에서 나는 다른 소리도 함께 녹음되니 꺼 두세요)');return}
 const yt=kind==='youtube'&&ytEmbed(url);
 if(yt)ytWebVideo(url);
 if(yt)ytRecentAdd(url,name);
 if(yt){const f=document.createElement('iframe');f.src=yt;f.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';box.append(f);mstatus(sec,'녹음(REC)을 누르면 공유할 화면을 묻습니다. 「이 탭」을 고르고 「탭 오디오도 공유」를 켜 주세요.');return}
 // 새 탭은 열지 않는다. 유튜브 목록(홈·구독 등)은 유튜브가 화면 안 표시를 막아(X-Frame-Options) 안내만 하고, 영상 링크를 넣으면 여기서 재생
 if(kind==='youtube'){box.append(make('p','유튜브 목록(홈·구독 등)은 유튜브가 막아 웹판 바로보기에 띄울 수 없습니다. 영상 링크를 오른쪽 「링크 열기」에 붙여 넣거나 이 칸으로 끌어다 놓으면 여기서 바로 재생합니다. (PC판은 목록도 바로보기에서 보입니다)','viewerempty'));mstatus(sec,'영상 링크를 넣으면 바로보기에서 재생합니다.');return}
 // 그 밖의 사이트: 이름 붙인 iframe(바로보기)에 연다. 사이트가 막으면 브라우저가 「연결을 거부했습니다」를 표시한다
 const fname='dadamView_'+kind, f=document.createElement('iframe');
 f.name=fname;f.title=name||url;f.allow='autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write';f.referrerPolicy='no-referrer';f.style.cssText='width:100%;height:100%;border:0;background:#111';
 box.append(f);window.open(url,fname);
 mstatus(sec,'녹음(REC)을 누르면 공유할 화면을 묻습니다. 「이 탭」을 고르고 「탭 오디오 공유」를 켜 주세요.');
}
// 웹판 유튜브: 최근 연 영상 (최대 15개, 이 브라우저에만 저장)
const YTR_KEY='dadamYtRecent';
const ytRecent=()=>{try{return JSON.parse(localStorage.getItem(YTR_KEY)||'[]')}catch{return[]}};
function ytRecentSave(a){try{localStorage.setItem(YTR_KEY,JSON.stringify(a.slice(0,15)))}catch{}renderYtRecent()}
function ytRecentAdd(url,name){if(isApp)return;const id=(String(url).match(/(?:v=|live\/|shorts\/|embed\/|youtu\.be\/)([\w-]{11})/)||[])[1];if(!id)return;
 const a=ytRecent().filter(x=>x.id!==id),old=ytRecent().find(x=>x.id===id),t=(name&&!/^https?:/.test(name)?name:'')||old?.t||'';a.unshift({id,u:url,t,at:Date.now()});ytRecentSave(a);
 if(!t)fetch('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+id)).then(r=>r.ok?r.json():null).then(j=>{if(!j?.title)return;const b=ytRecent();const x=b.find(y=>y.id===id);if(x){x.t=j.title;ytRecentSave(b)}}).catch(()=>{})}
function renderYtRecent(){if(isApp)return;const sec=$('youtube');if(!sec)return;let box=sec.querySelector('.ytrecent');
 if(!box){box=make('div',undefined,'ytrecent');sec.querySelector('.chcol').after(box)}box.textContent='';const a=ytRecent();if(!a.length)return;
 const h=make('div',undefined,'ytrh');h.append(make('span','최근 연 영상'));const clr=make('button','지우기','chdel');clr.type='button';clr.title='최근 목록 모두 지우기';clr.onclick=()=>{if(confirm('최근 연 영상 목록을 지울까요?'))ytRecentSave([])};h.append(clr);box.append(h);
 a.forEach((x,i)=>{const row=make('div',undefined,'chrow'),b=make('button',undefined,'ch ytr');b.append(make('span',x.t||('영상 '+x.id),'ytrt'));b.type='button';b.title=(x.t?x.t+'\n':'')+x.u;b.onclick=()=>{sec.querySelector('.urlIn').value=x.u;openSite('youtube',x.u,x.t||'',b)};
  const del=make('button','✕','chdel');del.type='button';del.title='목록에서 빼기';del.onclick=()=>{const c=ytRecent();c.splice(i,1);ytRecentSave(c)};row.append(b,del);box.append(row)})}
/* ---------- TV: 공식 스트림(HLS)·유튜브 라이브·방송사 온에어 화면 + 녹음·스크립트 ----------
   kind: url=HLS 주소, kbs=KBS 온에어 주소 받기, yt=유튜브 채널의 지금 라이브, page=방송사 온에어 화면(PC판 바로보기 / 웹판은 막히면 새 창) */
const YT='yt:';
const TVCH={kr:[
 ['뉴스·경제','YTN',YT+'UChlgI3UHCOnwUGzWzbJ3H5w'],['뉴스·경제','YTN2',YT+'UCFt2P4SpG-Cbiwd8qscP8Fg'],['뉴스·경제','KBS News',YT+'UCcQTRi69dsVYHN3exePtZ1A'],['뉴스·경제','MBC NEWS',YT+'UCF4Wxdo3inmxP-Y59wXDsFw'],['뉴스·경제','SBS 뉴스',YT+'UCkinYTS9IHqOEwR1Sze2JTw'],['뉴스·경제','JTBC News',YT+'UCsU-I-vHLiaMfV_ceaYz5rQ'],['뉴스·경제','연합뉴스TV',YT+'UCTHCOPwqNfZ0uiKOvFyhGwg'],['뉴스·경제','채널A News',YT+'UCfq4V1DAuaojnr2ryvWNysw'],['뉴스·경제','TV조선 뉴스',YT+'UCWlV3Lz_55UaX4JsMj-z__Q'],['뉴스·경제','MBN News',YT+'UCG9aFJTZ-lMCHAiO1KJsirg'],['뉴스·경제','한국경제TV',YT+'UCF8AeLlUbEpKju6v1H6p8Eg'],
 ['지상파','KBS1','kbs:11',KBS(11)],['지상파','KBS2','kbs:12',KBS(12)],['지상파','MBC','page:https://onair.imbc.com/','https://onair.imbc.com/'],['지상파','SBS','page:https://www.sbs.co.kr/live/S01','https://www.sbs.co.kr/live/S01'],['종편·보도','JTBC','page:https://onair.jtbc.co.kr/','https://onair.jtbc.co.kr/'],['종편·보도','tvN','page:https://www.tving.com/','https://www.tving.com/'],['종편·보도','TV조선','url:http://onair.cdn.tvchosun.com/origin1/_definst_/tvchosun_s1/playlist.m3u8','https://broadcast.tvchosun.com/onair/on.cstv'],['종편·보도','채널A','url:http://channelalive.ktcdn.co.kr/chalivepc/_definst_/atv2/playlist.m3u8','https://www.ichannela.com/'],['오락·연예','tvN D ENT',YT+'UCsRIHt5FkbGc6cQtCxt-ufA'],['오락·연예','TV조선 JOY',YT+'UCYeeEwH_s9yD9HQe4e2JuBw'],['오락·연예','TBS TV',YT+'UC5HSw5OY2vfVFSihpiB-AVQ'],['교육','EBS 1','url:https://ebsonair.ebs.co.kr/ebs1familypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair'],['교육','EBS 2','url:https://ebsonair.ebs.co.kr/ebs2familypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair'],['교육','EBS E','url:https://ebsonair.ebs.co.kr/plus3familypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair'],['교육','EBS kids','url:https://ebsonair.ebs.co.kr/ebsufamilypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair'],['교육','EBS+ 1','url:https://ebsonair.ebs.co.kr/plus1familypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair'],['교육','EBS+ 2','url:https://ebsonair.ebs.co.kr/plus2familypc/familypc1m/playlist.m3u8','https://www.ebs.co.kr/onair'],['기타','아리랑TV','url:https://amdlive-ch04-ctnd-com.akamaized.net/arirang_4ch/smil:arirang_4ch.smil/playlist.m3u8','https://www.arirang.com/'],['기타','아리랑TV World','url:http://amdlive-ch01.ctnd.com.edgesuite.net/arirang_1ch/smil:arirang_1ch.smil/playlist.m3u8','https://www.arirang.com/'],['기타','국회방송','page:https://www.natv.go.kr/','https://www.natv.go.kr/']]};
// 유튜브 채널별 24시간 라이브 영상 번호 (2026-12-24 확인). 라이브가 바뀌면 PC판은 채널 라이브 화면에서 새 번호를 찾고, 웹판은 다음 방법으로 넘어간다
const YT_LIVE={"UChlgI3UHCOnwUGzWzbJ3H5w": "9Qh1cWh_RHs", "UCcQTRi69dsVYHN3exePtZ1A": "0MOYlhl0thE", "UCF4Wxdo3inmxP-Y59wXDsFw": "8ldGIeE3-78", "UCkinYTS9IHqOEwR1Sze2JTw": "UbKBtaEZeP4", "UCsU-I-vHLiaMfV_ceaYz5rQ": "IpFiyLsmKq4", "UCTHCOPwqNfZ0uiKOvFyhGwg": "sFf89gvKmdY", "UCfq4V1DAuaojnr2ryvWNysw": "7D04bPf22N4", "UCWlV3Lz_55UaX4JsMj-z__Q": "XaljBh8WS3k", "UCG9aFJTZ-lMCHAiO1KJsirg": "c4QDSM9IT54", "UCsRIHt5FkbGc6cQtCxt-ufA": "WpvCQaOxA7s", "UCYeeEwH_s9yD9HQe4e2JuBw": "VdAL6mPD8sU", "UCF8AeLlUbEpKju6v1H6p8Eg": "XCL51C8fuu4", "UC5HSw5OY2vfVFSihpiB-AVQ": "aIh7y0IS63k"};
const tvProxOk=u=>{try{const h=new URL(u).hostname;return /(^|\.)(kbs\.co\.kr|imbc\.com|sbs\.co\.kr|ytn\.co\.kr|ebs\.co\.kr|cbs\.co\.kr|tvchosun\.com|ktcdn\.co\.kr|ctnd\.com|edgesuite\.net|akamaized\.net|tbs\.seoul\.kr)$/i.test(h)}catch{return false}}; // PC판: 이 방송사들은 앱이 대신 받아 녹음까지 되게 한다 (그 밖의 나라 채널은 직접)
let tvEl=null,tvHls=null,tvCtx=null,tvDest=null,tvOut=null,tvPage='';
const tvCap=()=>tvEl&&!tvEl.paused&&tvDest?tvDest.stream:null;
window.dadamTvCap=tvCap;
function stopTV(){tvHls?.destroy();tvHls=null;if(tvEl){tvEl.pause();tvEl.removeAttribute('src');tvEl.load()}const b=$('tv')?.querySelector('.viewerbox');b?.querySelector('webview,iframe')?.remove()}
// 유튜브 라이브 재생: famelack과 같은 방식(youtube-nocookie 퍼가기 + 24시간 라이브 영상 번호). 번호가 없으면 채널의 지금 라이브
let tvTok=0;
function ytLivePlay(sec,box,ch,vid,note){
 const url=vid?'https://www.youtube-nocookie.com/embed/'+vid+'?autoplay=1&playsinline=1&rel=0':'https://www.youtube.com/embed/live_stream?channel='+ch+'&autoplay=1';
 if(isApp){const w=document.createElement('webview');w.setAttribute('partition','persist:dadam-player');w.setAttribute('src',url);w.addEventListener('dom-ready',()=>w.insertCSS(VIEW_CSS).catch(()=>{}));box.append(w)}
 else{const f=document.createElement('iframe');f.src=url;f.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';f.referrerPolicy='strict-origin-when-cross-origin';f.style.cssText='width:100%;height:100%;border:0;background:#000';box.append(f)}
 mstatus(sec,note+(vid?'':' (저장된 라이브 번호가 없어 채널의 지금 라이브로 열었습니다. 안 나오면 「↻」로 목록을 새로 받거나 「↗ 채널로 이동」)'))}
// famelack 공개 데이터(data.famelack.com)에서 최신 라이브 번호·스트림 주소를 받아 반영 (6시간 보관, 「↻」로 즉시 갱신)
const FAME_NAME={'UChlgI3UHCOnwUGzWzbJ3H5w':'YTN','UCFt2P4SpG-Cbiwd8qscP8Fg':'YTN 2','UCcQTRi69dsVYHN3exePtZ1A':'KBS News','UCF4Wxdo3inmxP-Y59wXDsFw':'MBC News','UCkinYTS9IHqOEwR1Sze2JTw':'SBS','UCsU-I-vHLiaMfV_ceaYz5rQ':'JTBC News','UCTHCOPwqNfZ0uiKOvFyhGwg':'Yonhap News TV','UCF8AeLlUbEpKju6v1H6p8Eg':'한국경제TV','UCsRIHt5FkbGc6cQtCxt-ufA':'tvN D ENT','UCYeeEwH_s9yD9HQe4e2JuBw':'TVCHOSUN JOY'};
const FAME_HLS={'EBS 1':'EBS 1TV','EBS 2':'EBS 2TV','EBS E':'EBS English','EBS kids':'EBS Kids','EBS+ 1':'EBS Plus 1','EBS+ 2':'EBS Plus 2','아리랑TV':'Arirang TV','TBS TV':'TBS TV'};
async function fameData(cc,force){const k='dadamFame_'+cc;try{const c=JSON.parse(localStorage.getItem(k)||'null');if(!force&&c&&Date.now()-c.t<6*3600e3)return c.d}catch{}
 const r=await fetch('https://data.famelack.com/tv/countries/'+cc+'.json',{cache:'no-store'});if(!r.ok)throw new Error('famelack 응답 '+r.status);const d=await r.json();try{localStorage.setItem(k,JSON.stringify({t:Date.now(),d}))}catch{}return d}
async function tvSync(force){const d=await fameData('kr',force);const by=n=>d.find(x=>x.name===n);let n=0;
 for(const [ch,nm] of Object.entries(FAME_NAME)){const v=(by(nm)?.sources?.youtube||[])[0]?.split('/').pop()?.slice(0,11);if(v&&/^[\w-]{11}$/.test(v)){if(YT_LIVE[ch]!==v)n++;YT_LIVE[ch]=v}}
 for(const st of TVCH.kr){const nm=FAME_HLS[st[1]];if(!nm)continue;const u=(by(nm)?.sources?.streams||[]).find(x=>/^https:/.test(x));if(u&&st[2]!=='url:'+u){st[2]='url:'+u;n++}}
 return n}
window.dadamTvSync=tvSync;
// 방송사 온에어 화면은 PC 화면 크기(1280×800)로 열고 바로보기 칸에 맞게 줄인다 (영상이 잘리지 않게)
function fitPage(box){const el=box.querySelector('iframe,webview');if(!el)return;const W=1280,H=800;el.style.cssText='position:absolute;left:0;top:0;width:'+W+'px;height:'+H+'px;border:0;transform-origin:0 0;background:#000';
 const fit=()=>{if(!el.isConnected)return ro.disconnect();const s=Math.min(box.clientWidth/W,box.clientHeight/H);el.style.transform='scale('+s+')';el.style.left=((box.clientWidth-W*s)/2)+'px';el.style.top=((box.clientHeight-H*s)/2)+'px'};const ro=new ResizeObserver(fit);ro.observe(box);fit()}
async function playTV(st,btn){
 const sec=$('tv'),box=sec.querySelector('.viewerbox'),tok=++tvTok;stopRadio();stopTV();stopOtherViews('tv');
 sec.querySelectorAll('.ch').forEach(b=>b.classList.toggle('on',b===btn));sec.querySelector('.viewerTitle').textContent=st[1];
 const [k,v]=[st[2].slice(0,st[2].indexOf(':')),st[2].slice(st[2].indexOf(':')+1)];tvPage=st[3]||'';siteUrl.tv=tvPage;box.textContent='';
 const frame=(url,note)=>{if(isApp){const w=document.createElement('webview');w.setAttribute('partition','persist:dadam-player');w.setAttribute('src',url);w.addEventListener('dom-ready',()=>w.insertCSS(VIEW_CSS).catch(()=>{}));box.append(w)}
  else{const f=document.createElement('iframe');f.src=url;f.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';f.referrerPolicy='strict-origin-when-cross-origin';f.style.cssText='width:100%;height:100%;border:0;background:#111';box.append(f)}
  mstatus(sec,note)};
 const tabNote=isApp?'재생 중 · 녹음(REC)을 누르면 이 PC에서 나는 소리를 녹음합니다.':'녹음(REC)을 누르면 공유할 화면을 묻습니다. 「이 탭」을 고르고 「탭 오디오도 공유」를 켜 주세요.';
 if(k==='ytv'){tvPage='https://www.youtube.com/watch?v='+v;siteUrl.tv=tvPage;return ytLivePlay(sec,box,'',v,tabNote)}
 if(k===YT.slice(0,-1)){tvPage='https://www.youtube.com/channel/'+v+'/live';siteUrl.tv=tvPage;await tvSyncP;if(tok!==tvTok)return;return ytLivePlay(sec,box,v,YT_LIVE[v]||'',tabNote)}
 if(k==='page'){frame(v,isApp?tabNote+' (방송사 화면 · 로그인·이용권이 필요한 채널도 있습니다)':'방송사 화면을 바로보기 크기에 맞춰 줄여 보여 줍니다. 막히면 「↗ 채널로 이동」으로 새 탭에서 보고, 녹음할 때 그 탭을 고르세요.');fitPage(box);return}
 if(false)return frame(v,isApp?tabNote+' (방송사 화면 · 로그인·이용권이 필요한 채널도 있습니다)':'방송사가 다른 사이트 안 표시를 막으면 빈 화면이 나옵니다. 그때는 「↗ 채널로 이동」으로 새 탭에서 보고, 녹음할 때 그 탭을 고르세요.');
 // HLS: 영상 태그로 재생하고, 소리는 녹음용으로도 넘긴다
 if(!isApp&&/^http:/.test(v)){box.append(make('p','이 채널은 보안 연결(https)이 아닌 주소라 웹판에서는 재생할 수 없습니다. PC판에서 보거나 「↗ 채널로 이동」을 누르세요.','viewerempty'));return mstatus(sec,'웹판에서 재생할 수 없는 채널입니다.')}
 mstatus(sec,'연결 중…');
 if(!tvEl){tvEl=document.createElement('video');tvEl.crossOrigin='anonymous';tvEl.playsInline=true;tvEl.controls=false}
 tvEl.style.cssText='width:100%;height:100%;background:#000;object-fit:contain';box.append(tvEl);
 try{
  const url=k==='kbs'?await resolveStream(st[2]):v;if(tok!==tvTok)return;
  if(window.Hls&&Hls.isSupported()){tvHls=new Hls({xhrSetup:(xhr,u)=>{if(isApp&&tvProxOk(u))xhr.open('GET',prox(u),true)}});tvHls.loadSource(isApp?url:url);tvHls.attachMedia(tvEl);
   await new Promise((ok,no)=>{tvHls.on(Hls.Events.MANIFEST_PARSED,ok);tvHls.on(Hls.Events.ERROR,(e,d)=>{if(d.fatal)no(new Error(d.details||d.type))});setTimeout(()=>no(new Error('응답 없음')),15000)})}
  else tvEl.src=url;
  await tvEl.play();
  if(!tvCtx){tvCtx=new AudioContext();const src=tvCtx.createMediaElementSource(tvEl);tvOut=tvCtx.createGain();tvDest=tvCtx.createMediaStreamDestination();src.connect(tvOut);tvOut.connect(tvCtx.destination);src.connect(tvDest)}
  tvCtx.resume();mstatus(sec,'재생 중 · 필요한 부분에서 녹음(REC)을 누르세요. (화면 공유 없이 이 방송 소리만 녹음합니다)');
 }catch(e){console.warn('tv fail',e.message);stopTV();box.textContent='';
  if(st[3]&&isApp)return frame(st[3],'바로 재생이 안 되어 방송사 화면으로 열었습니다 ('+e.message+'). '+tabNote);
  box.append(make('p','이 채널을 바로 재생하지 못했습니다 ('+e.message+'). 해외 접속 차단·방송 시간 외·방송사 정책 때문일 수 있습니다. 「↗ 채널로 이동」을 눌러 보세요.','viewerempty'));mstatus(sec,'재생 실패: '+e.message)}
}
function renderTV(cc='kr'){const col=$('tv').querySelector('.chcol');col.textContent='';col.classList.add('tvgrid');col.classList.toggle('long',(TVCH[cc]||[]).length>34);let g='',wrap=null;
 for(const st of TVCH[cc]||[]){if(st[0]!==g){g=st[0];col.append(make('div',g,'tvgroup'));wrap=make('div',undefined,'tvchips');col.append(wrap)}
  const b=make('button',st[1],'ch tvch'+(st[4]?' part':''));b.type='button';b.title=st[1]+(st[2].startsWith(YT)?' · 유튜브 라이브':st[2].startsWith('page:')?' · 방송사 온에어 화면':' · 바로 재생')+(st[4]?' · 24시간 방송 아님':'');b.onclick=()=>playTV(st,b);wrap.append(b)}}
// 다른 나라: iptv-org 공개 목록(국가별 m3u)에서 뉴스·종합·오락 위주로 고른다 (쇼핑·종교·성인 제외, 웹판은 https 주소만)
const TV_COUNTRIES=[['kr','🇰🇷 대한민국'],['us','🇺🇸 미국','en'],['gb','🇬🇧 영국','en'],['jp','🇯🇵 일본','ja'],['cn','🇨🇳 중국','zh'],['tw','🇹🇼 대만','zh'],['hk','🇭🇰 홍콩','zh'],['sg','🇸🇬 싱가포르','en'],['ca','🇨🇦 캐나다','en'],['au','🇦🇺 호주','en'],['in','🇮🇳 인도','en'],['fr','🇫🇷 프랑스'],['de','🇩🇪 독일'],['es','🇪🇸 스페인'],['it','🇮🇹 이탈리아'],['vn','🇻🇳 베트남'],['th','🇹🇭 태국'],['ph','🇵🇭 필리핀','en']];
const TV_GROUP={News:'뉴스',General:'종합',Business:'경제',Entertainment:'오락',Movies:'영화',Series:'드라마',Documentary:'다큐',Education:'교육',Culture:'문화',Sports:'스포츠',Music:'음악',Kids:'어린이',Lifestyle:'생활',Science:'과학',Weather:'날씨',Travel:'여행'};
const TV_SKIP=/Shop|Religious|XXX|Adult|Undefined|Legislative|Auto|Outdoor|Cooking|Animation|Classic|Comedy|Family|Relax|Public/;
async function loadCountry(cc,force){
 if(TVCH[cc]&&!force)return TVCH[cc];
 const d=await fameData(cc,force),out=[],seen=new Set();
 for(const x of d){const nm=String(x.name||'').trim();if(!nm||seen.has(nm.toLowerCase())||/shop|teleshop|home ?shopping|qvc|hsn|church|bible|gospel|islam|quran|religio|adult|xxx|홈쇼핑|쇼핑/i.test(nm))continue;
  const yt=(x.sources?.youtube||[])[0],hs=(x.sources?.streams||[]).filter(u=>/^https?:/.test(u)),h=hs.find(u=>/^https:/.test(u))||(isApp?hs[0]:'');
  let src='';if(yt){const v=yt.split('/').pop().slice(0,11);src='ytv:'+v}else if(h)src='url:'+h;if(!src)continue;
  seen.add(nm.toLowerCase());out.push([src.startsWith('ytv:')?'유튜브 라이브':'방송',nm,src,'',false,x.isGeoBlocked])}
 out.sort((a,b)=>(a[0]==='방송')-(b[0]==='방송'));return TVCH[cc]=out.slice(0,80)}
window.dadamTV={TVCH,renderTV,playTV,stopTV,loadCountry};
let tvSyncP=Promise.resolve();
renderTV('kr');tvSyncP=tvSync(false).catch(()=>0);
(()=>{const sel=$('tv').querySelector('.tvCountry');if(!sel)return;sel.textContent='';
 for(const [v,t] of TV_COUNTRIES){const o=document.createElement('option');o.value=v;o.textContent=t;sel.append(o)}
 const rb=make('button','↻','tvRefresh');rb.type='button';rb.title='famelack에서 채널 주소(유튜브 라이브 번호·방송 주소)를 새로 받아 반영합니다';sel.after(rb);
 rb.onclick=async()=>{const cc=sel.value;rb.disabled=true;mstatus($('tv'),'채널 주소를 새로 받는 중…');try{let n;if(cc==='kr'){n=await tvSync(true);renderTV('kr')}else{const before=JSON.stringify(TVCH[cc]||[]);await loadCountry(cc,true);renderTV(cc);n=before===JSON.stringify(TVCH[cc])?0:TVCH[cc].length}mstatus($('tv'),'새로 받았습니다 · 바뀐 주소 '+n+'곳 (famelack 공개 데이터)')}catch(e){mstatus($('tv'),'새로 받지 못했습니다: '+e.message)}finally{rb.disabled=false}};
 sel.onchange=async()=>{const cc=sel.value,sec=$('tv'),col=sec.querySelector('.chcol'),c=TV_COUNTRIES.find(x=>x[0]===cc);
  if(cc!=='kr'){col.textContent='';col.append(make('p','채널 목록을 불러오는 중…','tvnote'))}
  try{await loadCountry(cc);renderTV(cc);if(!TVCH[cc].length)col.append(make('p','이 나라는 지금 재생할 수 있는 공개 채널이 없습니다.','tvnote'))
   const lang=sec.querySelector('.optLang');if(lang)lang.value=c&&c[2]&&[...lang.options].some(o=>o.value===c[2])?c[2]:'ko';
   mstatus(sec,cc==='kr'?'채널을 고르세요.':c[1]+' 채널 '+TVCH[cc].length+'개 (famelack 공개 데이터) · 음성 언어를 '+(c[2]?'맞춰 두었습니다. 「AI 모델 사용」을 켜면 한국어 번역 자막도 나옵니다.':'한국어로 두었습니다. 받아쓰기는 그 나라 말로 됩니다.'))}
  catch(e){col.textContent='';col.append(make('p','채널 목록을 불러오지 못했습니다 ('+e.message+').','tvnote'))}}})();
// 화면 만들기
(()=>{
 const col=$('radio').querySelector('.chcol');col.classList.add('compact');let g='', wrap=null;
 for(const st of STATIONS){if(st[0]!==g){g=st[0];const row=make('div',undefined,'chline');row.append(make('span',g,'chgname'));wrap=make('div',undefined,'chchips');row.append(wrap);col.append(row)}
  const b=make('button',st[1].replace(/^YTN |^EBS /,''),'ch chip');b.type='button';b.title=st[0]+' '+st[1];b.onclick=()=>playRadio(st,b);wrap.append(b)} // 방송사별 한 줄에 채널을 나란히
 for(const kind of ['youtube','webinar']){const sec=$(kind);loadFavs(kind);if(kind==='youtube')renderYtRecent();
  sec.querySelector('.urlGo').onclick=()=>openSite(kind,sec.querySelector('.urlIn').value);
  sec.querySelector('.urlIn').addEventListener('keydown',e=>{if(e.key==='Enter')openSite(kind,e.target.value)});
  sec.querySelector('.vStar').onclick=()=>{const w=sec.querySelector('webview');const u=w?w.getURL():siteUrl[kind];if(!u)return mstatus(sec,'먼저 링크를 여세요.');
   const n=(w?w.getTitle():'')||sec.querySelector('.viewerTitle').textContent||u;if(favs[kind].some(x=>x[1]===u))return mstatus(sec,'이미 목록에 있습니다.');favs[kind].unshift([n.slice(0,40),u]);saveFavs(kind);mstatus(sec,'자주 가는 링크에 추가했습니다.')};
 }
 for(const sec of document.querySelectorAll('section.media')){
  const kind=sec.id;
  sec.querySelector('.vFull').onclick=()=>{const b=sec.querySelector('.viewerbox');(document.fullscreenElement?document.exitFullscreen():b.requestFullscreen()).catch(()=>{})};
  sec.querySelector('.vOpen').onclick=()=>{const w=sec.querySelector('webview');const u=kind==='radio'?radioPage:kind==='tv'?(tvPage||siteUrl.tv):(w?w.getURL():siteUrl[kind]);if(u)window.open(u,'_blank');else mstatus(sec,'먼저 채널이나 링크를 여세요.')};
  sec.querySelector('.mStart').onclick=async()=>{if(!(rec&&rec.state!=='inactive')&&!await mediaNotice())return;if(!$('title').value.trim())$('title').value=sec.querySelector('.viewerTitle').textContent+' 녹음';$('start').click()};
  sec.querySelector('.mPause').onclick=()=>$('pause').click();sec.querySelector('.mStop').onclick=()=>$('stop').click();sec.querySelector('.mSave').onclick=async()=>{ // 녹음 파일(wav)과 스크립트(txt)를 문서\DADAM NOTE 폴더에 다시 저장
   if(rec&&rec.state!=='inactive')return mstatus(sec,'녹음 중에는 중단(STOP)을 누르면 자동으로 저장됩니다.');
   const p=current;if(!p)return mstatus(sec,'저장할 녹음이 없습니다.');if(!p.mediaKind)p.mediaKind=kind;
   if(p.blob?.size)await exportMedia(p,p.blob,'wav');if(p.segments.length)await exportMedia(p,new Blob(['\ufeff'+scriptText(p)],{type:'text/plain;charset=utf-8'}),'txt');await save(p).catch(()=>{})};
 }
})();
const syncMedia=()=>{const sec=activeMedia();if(!sec)return;
 for(const [a,b] of [['.mStart','start'],['.mPause','pause'],['.mStop','stop']])sec.querySelector(a).disabled=$(b).disabled;
 sec.querySelector('.mPause').innerHTML=$('pause').innerHTML;sec.querySelector('.mPause').classList.toggle('two',$('pause').classList.contains('two'));sec.querySelector('.rclock').textContent=$('clock').textContent;sec.querySelectorAll('.optAudio,.optText').forEach(c=>c.disabled=!!(rec&&rec.state!=='inactive'))};
setInterval(syncMedia,500);
new MutationObserver(()=>{const sec=activeMedia();if(sec&&$('recordStatus').textContent)mstatus(sec,$('recordStatus').textContent)}).observe($('recordStatus'),{childList:true,characterData:true,subtree:true});

// 마이크 음량 설정 기억
$('micLevel').addEventListener('change',()=>store('settings','put',$('micLevel').value,'micLevel').catch(()=>{}));

// 바로보기 음량: 막대 또는 화면 위 마우스 휠로 조절(라디오는 바로, 유튜브·웹세미나는 그 화면 안의 영상·소리에 적용)
function applyVol(sec){
 const v=Number(sec.querySelector('.vVol').value)/100;
 if(sec.id==='radio'){if(radioOut)radioOut.gain.value=v;else if(radioEl)radioEl.volume=v;return}
 if(sec.id==='tv'&&tvEl){if(tvOut)tvOut.gain.value=v;else tvEl.volume=v;return}
 const w=sec.querySelector('webview');if(w)w.executeJavaScript('document.querySelectorAll("video,audio").forEach(m=>m.volume='+v+')').catch(()=>{});
}
for(const sec of document.querySelectorAll('section.media')){
 const r=sec.querySelector('.vVol');r.addEventListener('input',()=>applyVol(sec));
 sec.querySelector('.viewerbox').addEventListener('wheel',e=>{e.preventDefault();r.value=Math.max(0,Math.min(100,Number(r.value)+(e.deltaY<0?5:-5)));applyVol(sec);mstatus(sec,'음량 '+r.value+'%')},{passive:false});
 sec.querySelector('.viewerbox').addEventListener('dom-ready',()=>applyVol(sec),true);
}
setInterval(()=>{const sec=activeMedia();if(sec&&sec.id!=='radio'&&sec.querySelector('webview'))applyVol(sec)},3000); // 새로 열린 영상에도 같은 음량 적용

// 녹음 파일 따로 저장: PC판은 문서\DADAM NOTE\(라디오|유튜브|웹세미나) 폴더, 웹판은 내려받기
const MEDIA_LABEL={radio:'라디오',youtube:'유튜브',webinar:'웹세미나'};
const MEDIA_NOTE='개인 이용 목적으로만 사용할 수 있습니다 (사적 및 영리적 무단 배포는 허용하지 않음)';
async function mediaNotice(){ // 라디오·유튜브·웹세미나 녹음/스크립트 저장 전 한 번 동의를 받는다
 try{if(localStorage.getItem('dadamMediaNotice')==='1')return true}catch{}
 const ok=await ask('방송·영상의 녹음과 스크립트는 '+MEDIA_NOTE.replace('개인 이용 목적으로만 사용할 수 있습니다','개인 이용 목적으로만 사용할 수 있습니다.')+'\n\n권리자의 허락 없이 공유·배포하거나 업무 자료로 외부에 제공하지 마세요. 동의하면 다음부터 이 안내를 띄우지 않습니다.','동의하고 계속','취소');
 if(ok)try{localStorage.setItem('dadamMediaNotice','1')}catch{}
 return ok}
async function exportMedia(p,blob,ext){
 if(ext==='wav'&&typeof recFmt==='function'&&recFmt()==='mp3'&&blob?.size>44)try{const buf=await blob.arrayBuffer();blob=await toMp3(buf.slice(44,44+((buf.byteLength-44)&~1)),new DataView(buf).getUint32(24,true)||RATE);ext='mp3'}catch(e){} // 설정이 MP3면 줄여서 저장
 const d=new Date(p.created), pad=n=>String(n).padStart(2,'0');
 const name=d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'_'+pad(d.getHours())+pad(d.getMinutes())+'_'+safeName(p.title)+'.'+ext;
 const sec=$(p.mediaKind);
 try{
  if(isApp){const r=await fetch('save?kind='+encodeURIComponent(p.mediaKind)+'&name='+encodeURIComponent(name),{method:'POST',body:blob});const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);
   const msg=(/wav|mp3/.test(ext)?'녹음 파일':'스크립트')+' 저장: '+j.path;if(sec)mstatus(sec,msg);status('recordStatus',msg)}
  else{download(blob,name);if(sec)mstatus(sec,(/wav|mp3/.test(ext)?'녹음 파일':'스크립트')+'을 내려받았습니다: '+name)}
 }catch(e){if(sec)mstatus(sec,'파일 저장 실패: '+e.message+' · 「녹음 및 변환」 목록의 원본은 남아 있습니다.')}
}

// 한 번에 하나만 소리 나게: 다른 화면에서 재생 중인 유튜브·웹세미나 화면을 닫는다(녹음 중인 화면은 그대로)
function stopOtherViews(keep){if(keep!=='tv'&&typeof stopTV==='function'&&!(rec&&rec.state!=='inactive'&&recP?.mediaKind==='tv'))stopTV();for(const k of ['youtube','webinar']){if(k===keep)continue;const sec=$(k), w=sec.querySelector('webview');if(w&&!(rec&&rec.state!=='inactive'&&recP?.mediaKind===k)){w.remove();sec.querySelector('.viewerbox').append(make('p','다른 화면을 재생해서 이 화면은 멈췄습니다. 링크를 다시 누르면 이어서 볼 수 있습니다.','viewerempty'));sec.querySelectorAll('.ch').forEach(b=>b.classList.remove('on'))}}}

// 녹음 방식: 소리만 녹음(스크립트X) / 스크립트만 생성(녹음X) — 둘 중 하나만 고를 수 있다
const mediaMode=sec=>sec.querySelector('.optAudio').checked?'audio':sec.querySelector('.optText').checked?'text':'both';
for(const sec of document.querySelectorAll('section.media')){const a=sec.querySelector('.optAudio'), t=sec.querySelector('.optText');a.onchange=()=>{if(a.checked)t.checked=false};t.onchange=()=>{if(t.checked)a.checked=false}}

/* ---------- 최소화 · 아래쪽 작은 재생 막대 ---------- */
const mediaPlaying=k=>k==='radio'?!!(radioEl&&!radioEl.paused):k==='tv'?!!(tvEl&&tvEl.isConnected&&!tvEl.paused)||!!$('tv').querySelector('webview'):!!$(k).querySelector('webview');
for(const sec of document.querySelectorAll('section.media'))sec.querySelector('.vMini').onclick=()=>{sec.classList.add('mini');syncMini()};
function miniTarget(){ // 재생 중인데 화면이 접혀 있거나 다른 메뉴를 보고 있으면 막대에 띄운다
 for(const k of ['tv','radio','youtube','webinar']){const sec=$(k);if(mediaPlaying(k)&&(sec.classList.contains('mini')||sec.hidden))return sec}
 if(rec&&rec.state!=='inactive'&&recP?.mediaKind&&$(recP.mediaKind).hidden)return $(recP.mediaKind);return null}
function syncMini(){
 const sec=miniTarget(), bar=$('miniBar');bar.hidden=!sec;if(!sec)return;
 bar.querySelector('.mbIcon').textContent={radio:'📻',youtube:'▶',webinar:'🖥'}[sec.id];bar.querySelector('.mbTitle').textContent=sec.querySelector('.viewerTitle').textContent;
 const recording=rec&&rec.state!=='inactive';bar.querySelector('.mbRec').textContent=recording?'● '+$('clock').textContent:'';
 bar.querySelector('.mbRecBtn').textContent=recording?'■ 중단':'● 음성녹음';bar.dataset.kind=sec.id;
 const v=sec.querySelector('.vVol').value;if(document.activeElement!==bar.querySelector('.mbVol'))bar.querySelector('.mbVol').value=v;
}
setInterval(syncMini,500);
$('miniBar').querySelector('.mbOpen').onclick=()=>{const k=$('miniBar').dataset.kind;$(k).classList.remove('mini');show(k)};
$('miniBar').querySelector('.mbOff').onclick=()=>{const k=$('miniBar').dataset.kind, sec=$(k);if(rec&&rec.state!=='inactive'&&recP?.mediaKind===k)return mstatus(sec,'녹음 중입니다. 먼저 중단(STOP)하세요.');
 if(k==='radio')stopRadio();else{sec.querySelector('webview')?.remove();sec.querySelector('.viewerbox').append(make('p','재생을 껐습니다. 링크를 다시 누르면 열립니다.','viewerempty'))}
 sec.classList.remove('mini');sec.querySelectorAll('.ch').forEach(b=>b.classList.remove('on'));syncMini()};
$('miniBar').querySelector('.mbVol').addEventListener('input',e=>{const sec=$($('miniBar').dataset.kind);sec.querySelector('.vVol').value=e.target.value;applyVol(sec)});
$('miniBar').querySelector('.mbRecBtn').onclick=()=>{const sec=$($('miniBar').dataset.kind);if(rec&&rec.state!=='inactive')$('stop').click();else{const cur=activeMedia();if(cur!==sec){show(sec.id)}sec.querySelector('.mStart').click()}};

// 「이름(영문)」 버튼은 두 줄로: 이름은 위, 괄호 안은 아래 작게. 버튼 글자가 바뀌어도 다시 적용한다
function twoLine(b){if(b.querySelector('small'))return;const m=b.textContent.match(/^(.*?)\s*\(([^)]*)\)\s*$/);if(!m){b.classList.remove('two');return}b.replaceChildren(make('span',m[1]),make('small',m[2]));b.classList.add('two')}
const twoTargets=['start','pause','stop','saveNow'].map(id=>$(id)).concat([...document.querySelectorAll('.radiorec button')]);
for(const b of twoTargets){twoLine(b);new MutationObserver(()=>twoLine(b)).observe(b,{childList:true,characterData:true,subtree:true})}

// 녹음 줄 순서: 소리만 녹음 · 스크립트만 · 음성녹음 · 멈춤 · 중단 · 저장 · 시계 · 물결
for(const sec of document.querySelectorAll('section.media')){
 const bar=sec.querySelector('.radiorec'), opts=[...bar.querySelectorAll('.opt')], clock=bar.querySelector('.rclock');
 opts.reverse().forEach(o=>bar.prepend(o));bar.append(clock);
 const cv=document.createElement('canvas');cv.className='mwave';cv.width=180;cv.height=40;bar.append(cv);
}
// 작은 막대 미터(세로 막대): 녹음 중이면 소리 크기를 부드럽게 따라가고, 처리 중이면 천천히 일렁인다
(()=>{const N=22, lv=new Float32Array(N);let ph=0;const d=new Uint8Array(64);const draw=()=>{requestAnimationFrame(draw);
 const recOn=rec&&rec.state==='recording', busy=!!(saving||audioBusy||pendingJobs.length);document.body.classList.toggle('dadamWork',!!(recOn||busy));if(analyser&&recOn)analyser.getByteFrequencyData(d);ph+=.03;
 for(let i=0;i<N;i++){const target=recOn&&analyser?d[2+i*2]/255:busy?(.25+.2*Math.sin(ph+i*.5)):.05;lv[i]+=(target-lv[i])*.12}
 for(const cv of document.querySelectorAll('section.media:not([hidden]) .mwave')){const g=cv.getContext('2d'),W=cv.width,H=cv.height,w=W/N;g.clearRect(0,0,W,H);
  for(let i=0;i<N;i++){const h=Math.max(3,lv[i]*H*.95);g.fillStyle=recOn?'#e5a48a':'#efcfbf';const x=i*w+w*.25;g.beginPath();g.roundRect?g.roundRect(x,(H-h)/2,w*.5,h,2):g.rect(x,(H-h)/2,w*.5,h);g.fill()}}};draw()})();

// 라디오 물결 화면 위 자막: 최근 발언이 아래에서 위로 올라간다. 바뀐 줄만 고쳐 깜빡이지 않게 한다
setInterval(()=>{
 const box=$('radio').querySelector('.viewerbox');if($('radio').hidden||!box.querySelector('canvas'))return;
 let cap=box.querySelector('.capbox');if(!cap){cap=make('div',undefined,'capbox');box.append(cap)}
 const recRadio=rec&&rec.state!=='inactive'&&recP?.mediaKind==='radio', cut=t=>t.length>110?'…'+t.slice(-110):t, lines=[];
 if(recRadio){const p=recP;for(const seg of p.segments.slice(-4))lines.push({k:'s'+seg.id,who:p.speakers.find(x=>x.id===seg.speaker)?.name||'',text:cut(seg.text)});
  const it=$('liveInterim').querySelector('.livetext')?.textContent||'';if(it)lines.push({k:'live',who:'',text:cut(it),live:true})}
 else{for(const x of rcap.lines.slice(-4))lines.push({k:'r'+x.k,who:x.who,text:cut(x.text)});if(rcap.partial)lines.push({k:'live',who:'',text:cut(rcap.partial),live:true})}
 const keep=new Set(lines.map(l=>l.k));
 for(const el of [...cap.children])if(!keep.has(el.dataset.k)){el.remove()}
 lines.forEach((l,i)=>{let el=[...cap.children].find(x=>x.dataset.k===l.k);
  if(!el){el=make('div',undefined,'capline'+(l.live?' live':''));el.dataset.k=l.k;el.append(make('b',''),make('span',''));if(l.live)el.style.animation='none'}
  const b=el.firstChild, sp=el.lastChild;b.textContent=l.who?l.who+': ':'';if(sp.textContent!==l.text)sp.textContent=l.text;
  if(cap.children[i]!==el)cap.insertBefore(el,cap.children[i]||null)});
},400);

// 바로보기 화면 안의 스크롤바도 앱과 같은 얇은 하늘색으로
const VIEW_CSS='::-webkit-scrollbar{width:9px;height:9px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:linear-gradient(180deg,#ffffff,#cbe7fb 35%,#9fd1f3);border-radius:8px;border:2px solid transparent;background-clip:padding-box}::-webkit-scrollbar-button{display:none;height:0;width:0}';
// 유튜브 화면에 처음 들어오면 구독 목록부터 연다(PC판, 로그인은 한 번만 하면 유지된다)
new MutationObserver(()=>{const sec=$('youtube');if(!sec.hidden&&isApp&&!sec.querySelector('webview')&&!sec.dataset.auto){sec.dataset.auto='1';const b=[...sec.querySelectorAll('.ch')].find(x=>/feed\/subscriptions/.test(x.title));openSite('youtube','https://www.youtube.com/feed/subscriptions','구독',b)}}).observe($('youtube'),{attributes:true,attributeFilter:['hidden']});

// 바로보기 크기 조절: 화면 아래 손잡이를 끌어 높이를 바꾸고, '넓게'로 채널 목록을 접어 가로를 넓힌다(크기는 기억)
for(const sec of document.querySelectorAll('section.media')){
 const box=sec.querySelector('.viewerbox'), key='dadam-vh-'+sec.id, h=make('div',undefined,'vResize');h.title='끌어서 화면 높이 조절 (두 번 누르면 원래 크기)';box.after(h);
 try{const v=localStorage.getItem(key);if(v){box.style.aspectRatio='auto';box.style.height=v+'px'}if(localStorage.getItem(key+'-wide')==='1')sec.classList.add('wide')}catch(e){}
 h.addEventListener('pointerdown',e=>{e.preventDefault();const y0=e.clientY,h0=box.getBoundingClientRect().height;box.style.aspectRatio='auto';box.querySelectorAll('webview,iframe').forEach(w=>w.style.pointerEvents='none');h.setPointerCapture(e.pointerId);
  const mv=ev=>{box.style.height=Math.max(160,Math.min(innerHeight*.92,h0+ev.clientY-y0))+'px'};
  const up=()=>{h.removeEventListener('pointermove',mv);h.removeEventListener('pointerup',up);box.querySelectorAll('webview,iframe').forEach(w=>w.style.pointerEvents='');try{localStorage.setItem(key,parseInt(box.style.height))}catch(e){}};
  h.addEventListener('pointermove',mv);h.addEventListener('pointerup',up)});
 h.addEventListener('dblclick',()=>{box.style.height='';box.style.aspectRatio='';try{localStorage.removeItem(key)}catch(e){}});
 const wb=make('button','↔ 넓게','outline compact vWide');wb.type='button';wb.title='채널 목록을 접어 화면을 넓게';sec.querySelector('.vFull').before(wb);
 const sync=()=>{wb.textContent=sec.classList.contains('wide')?'↔ 목록 보기':'↔ 넓게'};sync();
 wb.onclick=()=>{sec.classList.toggle('wide');sync();try{localStorage.setItem(key+'-wide',sec.classList.contains('wide')?'1':'0')}catch(e){}};
}

/* ---------- 유튜브 영상 스크립트: 자막을 통째로 가져와 표시, 지금 재생 중인 줄 강조, Gemini 정밀 스크립트 ---------- */
const yt={vid:'',title:'',segs:[],source:'',w:null};
const ytPanel=(()=>{const sec=$('youtube'), pn=make('div',undefined,'card sectionspace ytscript');pn.hidden=true;
 const head=make('div',undefined,'ytsHead');head.append(make('strong','영상 스크립트'),make('span','','ytsInfo'));
 const tools=make('span',undefined,'ytsTools');for(const [t,c] of [['✨ Gemini 정밀 스크립트','btn-ai ytsGem'],['다담노트에 저장','btn-json ytsSave'],['txt 저장','btn-txt ytsTxt']]){const b=make('button',t,'compact '+c);b.type='button';tools.append(b)}
 head.append(tools);pn.append(head,make('div',undefined,'ytsList'));sec.querySelector('.liveSlot').before(pn);return pn})();
const ytInfo=t=>{ytPanel.querySelector('.ytsInfo').textContent=t};
const ytVidOf=u=>{try{const x=new URL(u);if(/youtu\.be$/.test(x.hostname))return x.pathname.slice(1,12);if(x.pathname==='/watch')return x.searchParams.get('v')||'';const m=x.pathname.match(/^\/(?:live|shorts|embed)\/([\w-]{11})/);return m?m[1]:''}catch(e){return ''}};
function ytWatch(w){ // 재생 창의 주소가 영상으로 바뀌면 자막을 가져온다
 yt.w=w;let timer=0;const check=()=>{const v=ytVidOf(w.getURL());if(!v){if(!yt.segs.length)ytPanel.hidden=true;return}if(v===yt.vid)return;yt.vid=v;yt.segs=[];yt.source='';clearTimeout(timer);ytPanel.hidden=false;ytInfo('자막 불러오는 중…');ytRender();timer=setTimeout(()=>ytLoadCaptions(w,v),2500)};
 for(const ev of ['did-navigate','did-navigate-in-page','dom-ready'])w.addEventListener(ev,check);
}
function ytWebVideo(url){const v=ytVidOf(url);if(!v)return;yt.vid=v;yt.w=null;yt.segs=[];yt.source='';yt.title='';ytPanel.hidden=false;ytRender();ytInfo('웹판은 유튜브 자막을 바로 가져올 수 없습니다. 「Gemini 정밀 스크립트」를 쓰거나 PC판을 이용하세요.')}
async function ytLoadCaptions(w,vid){
 const PARSE=`const ev=(JSON.parse(txt).events||[]).filter(e=>e.segs).map(e=>({start:e.tStartMs/1000,end:(e.tStartMs+(e.dDurationMs||0))/1000,text:e.segs.map(x=>x.utf8||'').join('').replace(/\\s+/g,' ').trim()})).filter(x=>x.text);`;
 try{
  // 1) 영상 정보와 자막 목록 확인 → 자막 파일을 바로 받아 본다
  const r=await w.executeJavaScript(`(async()=>{
   const P=document.querySelector('#movie_player'), get=()=>(P&&P.getPlayerResponse&&P.getPlayerResponse())||window.ytInitialPlayerResponse;
   let pr=get();for(let i=0;i<6&&(!pr||pr.videoDetails?.videoId!==${JSON.stringify(vid)});i++){await new Promise(r=>setTimeout(r,1000));pr=get()}
   const title=pr?.videoDetails?.title||document.title, tr=pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks||[];
   if(!tr.length)return {title,err:'이 영상에는 자막이 없습니다'};
   const pick=tr.find(t=>t.languageCode==='ko'&&t.kind!=='asr')||tr.find(t=>t.languageCode==='ko')||tr.find(t=>t.kind!=='asr')||tr[0];
   let txt='';try{txt=await (await fetch(pick.baseUrl+'&fmt=json3',{credentials:'include'})).text()}catch(e){}
   if(txt){${PARSE}if(ev.length)return {title,lang:pick.languageCode,asr:pick.kind==='asr',ev}}
   // 바로 못 받으면 플레이어 자막을 켜서 플레이어가 받는 자막 주소를 쓴다
   const btn=document.querySelector('.ytp-subtitles-button'), wasOff=!btn||btn.getAttribute('aria-pressed')!=='true';
   try{P.loadModule&&P.loadModule('captions');P.setOption&&P.setOption('captions','track',{languageCode:pick.languageCode,kind:pick.kind||''})}catch(e){}
   if(btn&&wasOff)btn.click();
   return {title,lang:pick.languageCode,asr:pick.kind==='asr',need:true,wasOff};
  })()`,true);
  if(vid!==yt.vid)return;
  yt.title=r.title||'';
  let ev=r.ev;
  if(!ev&&r.need&&isApp){
   let url='';for(let i=0;i<14&&!url;i++){await new Promise(z=>setTimeout(z,700));try{url=(await (await fetch('ytcap?v='+encodeURIComponent(vid))).json()).url||''}catch(e){}}
   if(url){const u=new URL(url);u.searchParams.set('fmt','json3');
    ev=await w.executeJavaScript(`(async()=>{let txt='';try{txt=await (await fetch(${JSON.stringify(u.toString())},{credentials:'include'})).text()}catch(e){}if(!txt)return [];${PARSE}return ev})()`,true);}
   if(r.wasOff)w.executeJavaScript(`(b=>{if(b&&b.getAttribute('aria-pressed')==='true')b.click()})(document.querySelector('.ytp-subtitles-button'))`).catch(()=>{}); // 켜 두었던 자막은 다시 끈다
  }
  if(vid!==yt.vid)return;
  if(r.err||!ev?.length){ytInfo((r.err||'자막을 받지 못했습니다')+'. '+($('geminiKey').value.trim()?'「Gemini 정밀 스크립트」로 만들 수 있습니다.':'Gemini 키를 넣으면 「Gemini 정밀 스크립트」로 만들 수 있습니다.'));ytRender();return}
  const segs=[];for(const e of ev){const last=segs[segs.length-1]; // 자동 자막 조각을 15초 안쪽 문장 단위로 묶는다
   if(last&&e.start-last.start<15&&!/[.?!。]$/.test(last.text))last.text+=' '+e.text,last.end=Math.max(last.end,e.end);else segs.push({...e})}
  yt.segs=segs;yt.source=(r.asr?'자동 자막':'자막')+' ('+r.lang+')';ytInfo(yt.source+' · '+segs.length+'줄 · 줄을 누르면 그 부분부터 재생');ytRender();
 }catch(e){if(vid===yt.vid){ytInfo('자막을 가져오지 못했습니다 ('+e.message+')');ytRender()}}
}
function ytRender(){
 const list=ytPanel.querySelector('.ytsList');list.textContent='';
 yt.segs.forEach((g,i)=>{const row=make('div',undefined,'ytsRow');row.dataset.i=i;const tm=make('button',fmt(g.start),'time seek');tm.type='button';
  row.append(tm);if(g.speaker)row.append(make('strong',g.speaker,'speakername answer'));row.append(make('span',g.text,'livetext'));row.onclick=()=>ytSeek(g.start);list.append(row)});
}
function ytSeek(t){if(yt.w)yt.w.executeJavaScript(`(v=>{if(v){v.currentTime=${Number(t)||0};v.play()}})(document.querySelector('video'))`).catch(()=>{})}
setInterval(async()=>{ // 지금 재생 중인 줄을 강조하고 화면 안으로 따라간다
 if($('youtube').hidden||!yt.w||!yt.segs.length||!yt.w.isConnected)return;
 let t=0;try{t=await yt.w.executeJavaScript('document.querySelector("video")?.currentTime||0')}catch(e){return}
 let at=-1;yt.segs.forEach((g,i)=>{if(g.start<=t+.3)at=i});
 const rows=ytPanel.querySelectorAll('.ytsRow');rows.forEach((r,i)=>{const on=i===at;if(on&&!r.classList.contains('now')){const L=r.parentElement;L.scrollTo({top:r.offsetTop-L.offsetTop-L.clientHeight/3,behavior:'smooth'})}r.classList.toggle('now',on)});
},800);
ytPanel.querySelector('.ytsGem').onclick=async()=>{
 const b=ytPanel.querySelector('.ytsGem'), vid=yt.vid;if(!vid)return ytInfo('먼저 유튜브 영상을 여세요.');
 try{
  await geminiReady('유튜브 영상 링크를 Google Gemini에 보내 전체 스크립트(화자 포함)를 만듭니다. 영상 길이에 따라 수십 초~몇 분 걸리고 API 사용량이 생길 수 있습니다. 계속할까요?','보내기','취소');
  b.disabled=true;ytInfo('Gemini가 영상을 분석하는 중… (긴 영상은 몇 분 걸릴 수 있습니다)');
  const prompt='이 유튜브 영상의 말소리를 처음부터 끝까지 빠짐없이 한국어 스크립트로 받아 적으세요. 요약하지 말고 들리는 그대로 적되, 맞춤법·띄어쓰기는 바르게 하세요. 말하는 사람이 바뀌면 새 항목으로 나누고, 화자는 이름이 나오면 이름, 아니면 진행자·출연자1·출연자2처럼 구분하세요. start는 그 말이 시작되는 초(숫자)입니다.';
  const out=JSON.parse(await geminiCall([{fileData:{fileUri:'https://www.youtube.com/watch?v='+vid}},{text:prompt}],{responseMimeType:'application/json',responseSchema:{type:'object',properties:{segments:{type:'array',items:{type:'object',properties:{start:{type:'number'},speaker:{type:'string'},text:{type:'string'}},required:['start','text']}}},required:['segments']},temperature:0}));
  if(vid!==yt.vid)return;
  yt.segs=(out.segments||[]).filter(x=>String(x.text||'').trim()).map(x=>({start:Math.max(0,Number(x.start)||0),text:String(x.text).trim(),speaker:String(x.speaker||'').slice(0,20)})).sort((a,b)=>a.start-b.start);
  yt.source='Gemini 정밀 스크립트';ytInfo(yt.source+' · '+yt.segs.length+'개 발언 · 원본과 대조해 주세요');ytRender();
 }catch(e){ytInfo('Gemini 스크립트 실패: '+e.message)}finally{b.disabled=false}
};
function ytProject(){
 const p=newProject(new Blob([],{type:'audio/wav'}),'youtube_'+yt.vid+'.txt',yt.segs.length?yt.segs[yt.segs.length-1].start:0);
 p.title=(yt.title||'유튜브 '+yt.vid).slice(0,80);p.mediaKind='youtube';p.noAudio=true;p.size=0;p.url='https://www.youtube.com/watch?v='+yt.vid;p.speakers=[];
 p.segments=yt.segs.map(g=>{const sp=speakerFor(p,g.speaker||'화자 미지정');return {id:uid(),speaker:sp.id,start:Math.round(g.start*10)/10,text:g.text,original:g.text}});return p}
ytPanel.querySelector('.ytsSave').onclick=async()=>{if(!yt.segs.length)return ytInfo('저장할 스크립트가 없습니다.');if(!await mediaNotice())return;const p=ytProject();await save(p);await history();await exportMedia(p,new Blob(['\ufeff'+p.url+'\n'+scriptText(p)],{type:'text/plain;charset=utf-8'}),'txt');ytInfo('다담노트 회의 목록에 저장했습니다 (스크립트 검토에서 열 수 있습니다).')};
ytPanel.querySelector('.ytsTxt').onclick=async()=>{if(!yt.segs.length)return ytInfo('저장할 스크립트가 없습니다.');if(!await mediaNotice())return;const p=ytProject();download(new Blob(['\ufeff'+p.url+'\n'+scriptText(p)],{type:'text/plain;charset=utf-8'}),safeName(p.title)+'_script.txt')};

/* ---------- 라디오 실시간 자막: 녹음하지 않아도 채널을 누르면 바로 자막(PC판) ---------- */
const rcap={lines:[],partial:'',buf:[],len:0,busy:false,reset:true,t0:0,n:0,proj:{speakers:[],segments:[],spkEmb:{}},letters:{}};
const rcapPanel=(()=>{const sec=$('radio'), pn=make('div',undefined,'card sectionspace ytscript rcap');pn.hidden=true;const head=make('div',undefined,'ytsHead');head.append(make('strong','라디오 실시간 자막'),make('span','녹음하지 않아도 표시됩니다. 저장하려면 음성녹음(REC)을 누르세요.','ytsInfo'));pn.append(head,make('div',undefined,'ytsList'));sec.querySelector('.liveSlot').before(pn);return pn})();
async function radioCapStart(src){
 if(!isApp||radioCapNode)return;
 try{await radioCtx.audioWorklet.addModule(workletUrl);radioCapNode=new AudioWorkletNode(radioCtx,'dadam-pcm');const mute=radioCtx.createGain();mute.gain.value=0;src.connect(radioCapNode);radioCapNode.connect(mute);mute.connect(radioCtx.destination);
  radioCapNode.port.onmessage=e=>rcapPush(e.data)}catch(e){console.warn('radio caption',e.message)}
}
function rcapPush(f){
 if(!radioEl||radioEl.paused||!nativeStream||(rec&&rec.state!=='inactive'))return; // 녹음 중에는 녹음 쪽 받아쓰기를 쓴다
 const ratio=radioCtx.sampleRate/RATE, n=Math.floor(f.length/ratio), out=new Int16Array(n);
 for(let i=0;i<n;i++){const x=i*ratio, j=Math.floor(x), a=f[j]||0, b=f[j+1]??a, v=a+(b-a)*(x-j);out[i]=Math.max(-32768,Math.min(32767,v*32767))}
 rcap.buf.push(out);rcap.len+=n;if(rcap.len>=RATE*.3&&!rcap.busy)rcapSend();
}
async function rcapSend(){
 const body=join(rcap.buf,rcap.len);rcap.buf=[];rcap.len=0;rcap.busy=true;const reset=rcap.reset;rcap.reset=false;if(reset)rcap.t0=radioEl?.currentTime||0;
 try{const r=await fetch('asr/stream?sid=radio-caption'+(reset?'&reset=1':''),{method:'POST',body});const d=await r.json();
  for(const f of d.finals||[])if(f.text){let who='';if(Array.isArray(f.emb)){const nm=diarize(rcap.proj,f.emb,f.text), id=speakerFor(rcap.proj,nm).id;who=rcap.letters[id]||(rcap.letters[id]=String.fromCharCode(65+Object.keys(rcap.letters).length))}else if(rcap.lines.length)who=rcap.lines[rcap.lines.length-1].who;rcap.lines.push({t:f.start,text:f.text,who,k:++rcap.n})}if(rcap.lines.length>300)rcap.lines.splice(0,100);rcap.partial=d.partial||'';rcapRender()}catch(e){}
 rcap.busy=false;
}
function rcapRender(){
 const recording=rec&&rec.state!=='inactive';rcapPanel.hidden=recording||!(rcap.lines.length||rcap.partial);
 const L=rcapPanel.querySelector('.ytsList'), stick=L.scrollHeight-L.scrollTop-L.clientHeight<40;L.textContent='';
 for(const x of rcap.lines.slice(-120)){const row=make('div',undefined,'ytsRow');row.append(make('span',fmt(x.t),'time'));if(x.who)row.append(make('strong',x.who,'speakername answer'));row.append(make('span',x.text,'livetext'));L.append(row)}
 if(rcap.partial){const row=make('div',undefined,'ytsRow now');row.append(make('span','지금','time'),make('span',rcap.partial,'livetext'));L.append(row)}
 if(stick)L.scrollTop=L.scrollHeight;
}

// 정지: 재생을 멈추고 아무것도 선택하지 않은 상태로(녹음 중이면 먼저 중단하라고 알림)
for(const sec of document.querySelectorAll('section.media'))sec.querySelector('.vStop').onclick=()=>{
 if(rec&&rec.state!=='inactive'&&recP?.mediaKind===sec.id)return mstatus(sec,'녹음 중입니다. 먼저 중단(STOP)을 누르세요.');
 if(sec.id==='radio')stopRadio();else if(sec.id==='tv')stopTV();else sec.querySelector('webview,iframe')?.remove();
 const box=sec.querySelector('.viewerbox');box.textContent='';box.append(make('p','정지했습니다. 채널이나 링크를 누르면 다시 재생합니다.','viewerempty'));
 sec.querySelector('.viewerTitle').textContent={tv:'TV',radio:'라디오',youtube:'유튜브',webinar:'웹세미나'}[sec.id]+' 바로보기';sec.querySelectorAll('.ch').forEach(b=>b.classList.remove('on'));sec.classList.remove('mini');
 if(sec.id==='youtube'){yt.vid='';yt.segs=[];yt.w=null;ytPanel.hidden=true}mstatus(sec,'정지했습니다.');syncMini()};

// 바로보기 화면 안의 재생 조절: ❚❚ 멈춤 · ▶ 재생 · ■ 정지 (채널을 고르기 전에는 빈 화면)
function mediaPause(sec,play){
 if(sec.id==='radio'){if(!radioEl)return;if(play){radioEl.play().catch(()=>{});radioCtx?.resume()}else radioEl.pause();return}
 if(sec.id==='tv'&&tvEl&&tvEl.isConnected){if(play){tvEl.play().catch(()=>{});tvCtx?.resume()}else tvEl.pause();return}
 const w=sec.querySelector('webview');if(w)w.executeJavaScript(`document.querySelectorAll('video,audio').forEach(m=>{${play?'m.play()':'m.pause()'}})`).catch(()=>{});
}
setInterval(()=>{for(const sec of document.querySelectorAll('section.media')){
 const box=sec.querySelector('.viewerbox'), has=!!box.querySelector('canvas,webview,iframe,video:not(.introvid)');let c=box.querySelector('.vctl');
 if(!has){c?.remove();continue}
 if(!c){c=make('div',undefined,'vctl');for(const [t,ti,fn] of [['❚❚','멈춤',()=>mediaPause(sec,false)],['▶','재생',()=>mediaPause(sec,true)],['■','정지',()=>sec.querySelector('.vStop').click()]]){const b=make('button',t);b.type='button';b.title=ti;b.onclick=e=>{e.stopPropagation();fn()};c.append(b)}box.append(c)}
 if(sec.id==='radio'&&radioEl){c.children[0].classList.toggle('on',!radioEl.paused);c.children[1].classList.toggle('on',radioEl.paused)}
}},500);

/* ---------- 녹음 중에도 화자 이름·문장 고치기 ---------- */
function rerenderLive(p){$('live').textContent='';liveRendered=0;renderLive(p);if(current===p&&!$('review').hidden)renderReview()}
function liveRename(p,seg,el){
 const sp=p.speakers.find(s=>s.id===seg.speaker);if(!sp)return;
 const inp=document.createElement('input');inp.className='inlineedit';inp.value=sp.name;el.replaceWith(inp);inp.focus();inp.select();
 const list=document.createElement('datalist');list.id='spkList';list.replaceChildren(...p.speakers.filter(x=>x!==sp).map(x=>{const o=document.createElement('option');o.value=x.name;return o}));inp.setAttribute('list','spkList');document.body.append(list);
 const done=ok=>{list.remove();const name=inp.value.trim().slice(0,40);
  if(ok&&name&&name!==sp.name){const other=p.speakers.find(x=>x!==sp&&x.name===name);
   if(other){if(!confirm('「'+name+'」(으)로 합칠까요? 이 발언만 바꾸려면 [취소]를 누르세요.')){seg.speaker=other.id}else{for(const g of p.segments)if(g.speaker===sp.id)g.speaker=other.id;other.aiLabels=[...new Set([...(other.aiLabels||[other.name]),...(sp.aiLabels||[sp.name])])];if(p.spkEmb?.[sp.id]){p.spkEmb[other.id]??=p.spkEmb[sp.id];delete p.spkEmb[sp.id]}p.speakers=p.speakers.filter(x=>x!==sp)}}
   else{sp.aiLabels=[...new Set([...(sp.aiLabels||[]),sp.name])];sp.name=name;if(/^질의|질문/.test(name))sp.role='question';rememberSpeaker(name,sp.role)}
   save(p).catch(()=>{})}
  rerenderLive(p)};
 inp.onkeydown=e=>{if(e.key==='Enter')done(true);if(e.key==='Escape')done(false)};inp.onblur=()=>done(true);
}
function liveEditText(p,seg,el){
 if(el.isContentEditable)return;el.contentEditable='true';el.focus();
 const fin=()=>{el.contentEditable='false';const t=el.textContent.trim();if(t&&t!==seg.text){const before=seg.text;seg.text=t;seg.edited=true;save(p).catch(()=>{});learnTerm(before,t)}else el.textContent=seg.text;el.classList.toggle('edited',!!seg.edited)};
 el.onblur=fin;el.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();el.blur()}if(e.key==='Escape'){el.textContent=seg.text;el.blur()}};
}
/* ---------- DADAM Memory: 사용할수록 정확해지게 — 전문용어·교정 이력·화자 정보를 쌓아 다음 회의에 다시 쓴다 ----------
   - 사용자가 확인한 교정만 자동 적용, AI 추측·숫자·금액 수정은 저장하지 않는다
   - PC판: 문서\DADAM NOTE\DADAM_MEMORY.md 한 파일에 계속 갱신 / 웹판: 이 브라우저에 저장(내보내기 가능) */
const DEF_TERMS=`K-IFRS, 일반기업회계기준, 외부감사법, 매출채권, 파생상품, 사용권자산, 이연법인세, 충당부채, 우발부채, 손상차손, RCPS, CB, BW, 전환사채, 신주인수권부사채, TRS, Extended AP, 중요성, 감사조서, 회계추정치, 감사증거, 지적사항, 조치수준, 양정, 과징금, 동기판단, 심사, 감리, 심사감리`;
const DEF_MEM=()=>({v:1,terms:DEF_TERMS,names:'',fixes:[{from:'전환 사체',to:'전환사채',count:1,ok:true},{from:'충당 부체',to:'충당부채',count:1,ok:true},{from:'심사 관리',to:'심사감리',count:1,ok:true},{from:'알씨피에스',to:'RCPS',count:1,ok:true}],speakers:[],opt:{useFix:true,useTerms:true,autoSave:true,autoLoad:true},updated:''});
let MEM=DEF_MEM(), TERMS={words:[],fix:[]};
function rebuildTerms(){const o=MEM.opt||{};const words=o.useTerms!==false?[...String(MEM.terms||'').split(/[,，\n]/),...String(MEM.names||'').split(/[,，\n]/)].map(x=>x.trim()).filter(Boolean):[];
 if(o.useFix!==false){const fw=MEM.fixes.filter(f=>f.ok&&f.to&&f.to.length>=2&&!/\s/.test(f.to)).sort((p,q)=>(q.count||1)-(p.count||1)||(q.auto||0)-(p.auto||0)).map(f=>f.to);words.unshift(...fw)} // 고친 낱말도 받아쓰기 힌트로
 TERMS={words:[...new Set(words)],fix:o.useFix!==false?MEM.fixes.filter(f=>f.ok&&f.from&&f.to).map(f=>[f.from,f.to]):[]}}
const termPrompt=(ext)=>[...new Set([...(!ext&&window.dadamMeetTerms?window.dadamMeetTerms():[]),...TERMS.words])] /* ext=외부 AI(Gemini)로 보낼 때: 참고자료·회의 맥락 용어는 빼고 이 PC 받아쓰기에만 쓴다 */.slice(0,ext?60:28).join(', ')+(MEM.speakers?.length&&MEM.opt?.useTerms!==false?(TERMS.words.length?', ':'')+MEM.speakers.slice(0,ext?10:6).map(x=>x.name).join(', '):''); // 이 PC 받아쓰기(Whisper) 힌트는 224토큰 한도라 용어 28·이름 6개로 줄인다 (참고자료·맥락 용어가 앞에 온다)
// AI 교정에 함께 보내는 '과거에 사람이 직접 고친 표기' (찾기·바꾸기·수정 이력, 최근·자주 쓴 것 우선 40개)
const fixPrompt=()=>MEM.opt?.useFix===false?'':(MEM.fixes||[]).filter(f=>f.from&&f.to&&f.from!==f.to).sort((a,b)=>(b.count||1)-(a.count||1)).slice(0,40).map(f=>f.from+'→'+f.to).join(', ');
function fixTerms(t){for(const [a,b] of TERMS.fix)if(a&&t.includes(a)){if(b.includes(a)){const k='\u0001';t=t.split(b).join(k).split(a).join(b).split(k).join(b)}else t=t.split(a).join(b)}return t} // 고친 말 안에 원래 말이 들어 있어도(감리→심사감리) 두 번 바뀌지 않게
function memToMd(m){const rows=m.fixes.map(f=>'| '+f.from+' | '+f.to+' | '+(f.count||1)+'회 | '+(f.ok?'자동 교정':'문맥 참고')+' |').join('\n');
 return '# DADAM_MEMORY\n\n다담노트가 음성 인식 정확도를 높이려고 쌓는 개인 기억입니다. (API 키·인증정보는 넣지 않습니다)\n마지막 갱신: '+m.updated+'\n\n## 오인식 교정 사전\n| AI 오인식 | 사용자 수정 | 누적 | 다음 회의 활용 |\n|---|---|---|---|\n'+rows
  +'\n\n## 회계·감사 전문용어\n'+m.terms+'\n\n## 고유명사(회사명·기관명·참석자)\n'+(m.names||'(없음)')+'\n\n## 확인된 화자 정보\n'+(m.speakers.map(x=>'- '+x.name+(x.role==='question'?' (질의)':x.role==='answer'?' (답변)':'')).join('\n')||'(없음)')
  +'\n\n<!-- 아래는 다담노트가 읽는 자료입니다. 직접 고치지 마세요. -->\n```json\n'+JSON.stringify(m)+'\n```\n'}
function mdToMem(t){const m=String(t||'').match(/```json\n([\s\S]*?)\n```/);if(!m)return null;try{const o=JSON.parse(m[1]);return o&&Array.isArray(o.fixes)?o:null}catch(e){return null}}
async function saveMem(){MEM.updated=new Date().toLocaleString('ko-KR');rebuildTerms();await store('settings','put',MEM,'memory').catch(()=>{});
 if(isApp&&MEM.opt?.autoSave!==false)try{await fetch('memory',{method:'POST',body:memToMd(MEM)})}catch(e){}}
async function loadMem(){
 try{const m=await store('settings','get','memory');if(m&&Array.isArray(m.fixes))MEM={...DEF_MEM(),...m,opt:{...DEF_MEM().opt,...(m.opt||{})}}
  else{const old=await store('settings','get','terms');if(typeof old==='string'){MEM.terms=old.split('\n').filter(l=>!/→|->|=>/.test(l)).join('\n')||DEF_TERMS;for(const l of old.split('\n')){const x=l.split(/\s*(?:→|->|=>)\s*/);if(x.length===2&&x[0].trim()&&x[1].trim()&&!MEM.fixes.some(f=>f.from===x[0].trim()))MEM.fixes.push({from:x[0].trim(),to:x[1].trim(),count:1,ok:true})}}}}catch(e){}
 if(isApp&&MEM.opt?.autoLoad!==false)try{const r=await (await fetch('memory')).json();const f=mdToMem(r.text);if(f&&(!MEM.updated||(f.updated||'')>=(MEM.updated||'')))MEM={...MEM,...f,opt:{...MEM.opt,...(f.opt||{})}}}catch(e){} // PC를 바꾸거나 다시 설치해도 기억파일로 이어 쓴다
 rebuildTerms();
}
async function loadTerms(){return MEM.terms}
function learnTerm(before,after){ // 고친 낱말 차이만 본다: 숫자·금액이 들어간 수정, 긴 문장 수정은 이 발언에만 반영
 if(MEM.opt?.useFix===false)return;
 const a=before.split(/\s+/), b=after.split(/\s+/);if(Math.abs(a.length-b.length)>2)return;
 let i=0;while(i<a.length&&a[i]===b[i])i++;let ja=a.length-1, jb=b.length-1;while(ja>=i&&jb>=i&&a[ja]===b[jb]){ja--;jb--}
 const x=a.slice(i,ja+1).join(' '), y=b.slice(i,jb+1).join(' ');if(!x||!y||x.length>20||y.length>20||/\d/.test(x+y))return;
 const hit=MEM.fixes.find(f=>f.from===x&&f.to===y);
 if(hit){hit.count=(hit.count||1)+1;if(!hit.ok&&hit.count>=2)hit.ok=true;saveMem();return} // 같은 수정을 다시 하면 횟수만 올리고, 2번째부터 자동 교정
 // 묻지 않고 바로 자동 교정에 추가 (다음 받아쓰기 힌트·교정에 반영). 잠깐 뜨는 안내에서 되돌릴 수 있다
 const f={from:x,to:y,count:1,ok:true,auto:Date.now()};MEM.fixes.push(f);saveMem();
 try{const t=document.createElement('div');t.className='learntoast';t.innerHTML='';t.append(make('span','🧠 「'+x+'」→「'+y+'」 다음부터 자동 교정'));const u=make('button','되돌리기');u.type='button';
  u.onclick=()=>{MEM.fixes=MEM.fixes.filter(z=>z!==f);saveMem();t.remove()};t.append(u);document.body.append(t);setTimeout(()=>t.remove(),6000)}catch(e){}
}
function rememberSpeaker(name,role){if(!name||/^(질의자|답변자|발언자|화자)\s*\d*$|미지정|확인필요/.test(name))return;const s=MEM.speakers.find(x=>x.name===name);if(s)s.role=role||s.role;else MEM.speakers.unshift({name,role:role||'other'});MEM.speakers=MEM.speakers.slice(0,50);saveMem()}
(async()=>{for(let i=0;i<20&&!db;i++)await new Promise(r=>setTimeout(r,300));await loadMem()})();
function buildMem(host){ // 관리(Admin) 화면 안에 DADAM Memory 편집 화면을 그린다
 host.replaceChildren();
 const tabs=make('div',undefined,'memtabs'), pane=make('div',undefined,'mempane');
 const show2=k=>{tabs.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.k===k));pane.replaceChildren(VIEWS[k]())};
 const ta=(v,rows)=>{const t=document.createElement('textarea');t.rows=rows;t.value=v;return t};
 let tTerms,tNames;
 const VIEWS={
  terms:()=>{tTerms=ta(MEM.terms,4);tNames=ta(MEM.names||'',2);const w=make('div');w.append(make('label','회계·감사 전문용어'),tTerms,make('label','고유명사 (회사명·회계법인·기관·참석자 이름)'),tNames);return w},
  fixes:()=>{const w=make('div');
   const tb=make('table',undefined,'memtable');tb.innerHTML='<tr><th>AI 오인식</th><th>사용자 수정</th><th>누적</th><th>활용</th><th></th></tr>';
   MEM.fixes.forEach((f,i)=>{const tr=document.createElement('tr');const a=document.createElement('input');a.value=f.from;a.onchange=()=>f.from=a.value.trim();const b=document.createElement('input');b.value=f.to;b.onchange=()=>f.to=b.value.trim();
    const sel=document.createElement('select');sel.innerHTML='<option value="1">자동 교정</option><option value="0">문맥 참고</option>';sel.value=f.ok?'1':'0';sel.onchange=()=>f.ok=sel.value==='1';
    const del=make('button','✕','chdel');del.type='button';del.onclick=()=>{MEM.fixes.splice(i,1);show2('fixes')};
    for(const el of [a,b,make('span',(f.count||1)+'회'),sel,del]){const td=document.createElement('td');td.append(el);tr.append(td)}tb.append(tr)});
   const add=make('button','＋ 교정 추가','outline compact');add.type='button';add.onclick=()=>{MEM.fixes.push({from:'',to:'',count:1,ok:true});show2('fixes')};w.append(tb,add);return w},
  opt:()=>{const w=make('div');for(const [k,t] of [['useFix','과거 교정 이력 활용'],['useTerms','회계·감사 전문용어·고유명사 활용'],['autoSave','교정·화자 정보를 기억파일에 자동 저장'],['autoLoad','시작할 때 기억파일 자동 불러오기']]){const l=make('label',undefined,'check');const c=document.createElement('input');c.type='checkbox';c.checked=MEM.opt?.[k]!==false;c.onchange=()=>MEM.opt[k]=c.checked;l.append(c,document.createTextNode(' '+t));w.append(l)}
   w.append(make('p',isApp?'문서\\DADAM NOTE\\DADAM_MEMORY.md':'이 브라우저에 저장','muted'));
   const ex=make('button','기억파일 내보내기','outline compact'),im=make('button','기억파일 불러오기','outline compact');ex.type=im.type='button';
   ex.onclick=()=>download(new Blob([memToMd(MEM)],{type:'text/markdown;charset=utf-8'}),'DADAM_MEMORY.md');
   im.onclick=()=>{const f=document.createElement('input');f.type='file';f.accept='.md,text/markdown';f.onchange=async()=>{const m=mdToMem(await f.files[0].text());if(!m)return alert('다담노트 기억파일이 아닙니다.');MEM={...DEF_MEM(),...m,opt:{...DEF_MEM().opt,...(m.opt||{})}};show2('opt')};f.click()};
   const r=make('div',undefined,'askrow');r.style.justifyContent='flex-start';r.append(ex,im);w.append(r);return w}};
 for(const [k,t] of [['terms','전문용어'],['fixes','교정 이력'],['opt','설정·기억파일']]){const b=make('button',t);b.type='button';b.dataset.k=k;b.onclick=()=>{if(tTerms){MEM.terms=tTerms.value;MEM.names=tNames.value}show2(k)};tabs.append(b)}
 const row=make('div',undefined,'askrow');const c=make('button','닫기','askcancel'),o=make('button','저장','askok');c.type=o.type='button';row.append(c,o);
 c.textContent='되돌리기';c.onclick=async()=>{await loadMem();buildMem(host)};
 o.onclick=async()=>{if(tTerms&&tTerms.isConnected){MEM.terms=tTerms.value;MEM.names=tNames.value}MEM.fixes=MEM.fixes.filter(f=>f.from&&f.to);await saveMem();buildMem(host);status('adminStatus','DADAM Memory 저장: 용어 '+TERMS.words.length+'개 · 자동 교정 '+TERMS.fix.length+'개'+(isApp?' · 문서\\DADAM NOTE\\DADAM_MEMORY.md':''))};
 host.append(make('h2','🧠 DADAM Memory'),tabs,pane,row);show2('terms');
}
$('termsBtn').onclick=()=>show('admin');
/* ---------- 중요 발언 표시: 녹음 중 한 번 눌러 표시, 나중에 그 부분만 모아 듣기 ---------- */
const MARKS={star:['⭐','중요'],ask:['❓','추가 확인'],check:['⚑','검토'],book:['🔖','북마크']};
function addMark(type){
 if(!(rec&&rec.state!=='inactive'&&recP))return status('recordStatus','녹음 중에 누르면 지금 위치를 표시합니다.');
 const at=Math.max(0,total/recRate-2);(recP.marks??=[]).push({at:Math.round(at*10)/10,type});save(recP).catch(()=>{});renderMarks(recP);
 const sec=activeMedia();const msg=MARKS[type][0]+' '+MARKS[type][1]+' 표시: '+fmt(at);status('recordStatus',msg);if(sec)mstatus(sec,msg);
}
function markBar(){const g=make('span',undefined,'markbar');for(const [k,[ic,t]] of Object.entries(MARKS)){const b=make('button',ic,'markbtn');b.type='button';b.title=t+' 표시 (녹음 중 지금 위치)';b.onclick=()=>addMark(k);g.append(b)}return g}
$('home').querySelector('.recrow #recordLabel').after(markBar());
for(const sec of document.querySelectorAll('section.media'))sec.querySelector('.radiorec .rclock').before(markBar());
for(const sec of document.querySelectorAll('section.media')){const n=document.createElement('p');n.className='mnotice';n.textContent='ⓘ '+MEDIA_NOTE;sec.querySelector('.radiorec').after(n)} // 녹음 바 아래 상시 안내
function renderMarks(p){
 let box=$('liveCard').querySelector('.marklist');if(!box){box=make('div',undefined,'marklist');$('live').before(box)}
 box.replaceChildren(...(p?.marks||[]).map(m=>{const b=make('button',(MARKS[m.type]||MARKS.book)[0]+' '+fmt(m.at),'markchip');b.type='button';b.title=(MARKS[m.type]||MARKS.book)[1]+' · 눌러서 그 부분 듣기';b.onclick=()=>liveSeek(p,m.at);return b}));box.hidden=!box.children.length;
}
setInterval(()=>{const p=(rec&&rec.state!=='inactive')?recP:current;renderMarks(p)},1500);
const _scriptText=scriptText;scriptText=p=>{const m=(p.marks||[]).map(x=>(MARKS[x.type]||MARKS.book)[1]+' '+fmt(x.at)).join(', ');return _scriptText(p)+(m?'\n[표시한 구간] '+m+'\n':'')};

// 관리(Admin) 화면: 설정 + DADAM Memory를 한곳에서 저장·갱신
(()=>{const st=document.querySelector('details.settings');if(st){st.open=true;$('admin').querySelector('.adminSettings').append(st)}})();
new MutationObserver(()=>{if(!$('admin').hidden)buildMem($('admin').querySelector('.adminMem'))}).observe($('admin'),{attributes:true,attributeFilter:['hidden']});

// 음성 파일 폴더(회사 폴더 등): 「+ 파일」이 이 폴더부터 열린다
$('audioDirBtn').onclick=async()=>{if(!window.showDirectoryPicker)return;try{const d=await showDirectoryPicker({id:'dadam-audio-dir',mode:'read'});await store('settings','put',d,'audioDir');$('audioDir').value=d.name}catch(e){}};
(async()=>{for(let i=0;i<20&&!db;i++)await new Promise(r=>setTimeout(r,300));try{const d=await store('settings','get','audioDir');if(d)$('audioDir').value=d.name}catch(e){}})();
