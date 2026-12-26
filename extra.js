/* 다담노트 추가 기능 (v0.3.6)
   - 녹음 소리 자동(녹음 및 변환=마이크, 라디오·유튜브·웹세미나=재생 소리)
   - AI 모델 사용 체크(회의별 외부 AI 잠금) · 녹음 동의 안내
   - 장시간 녹음 분할 저장: 제목(1).wav, 제목(2).wav … (끊김 없이 이어짐)
   - [확인 필요] 표시 · 의심 구간 정밀 재변환 · 녹음 누락 검사
   - 검색 · 중요 표시 모아 보기 · 화자 나누기/합치기
   - 질의·답변서 · 회의록 내보내기(Word .docx / 한글 .hwpx)
   - 플로팅 최근 목록 */
'use strict';

/* ---------- 공통 ---------- */
const X={};
const lsGet=(k,d)=>{try{const v=localStorage.getItem(k);return v===null?d:v}catch{return d}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const spName=(p,seg)=>p.speakers.find(s=>s.id===seg.speaker)?.name||'미지정';
const spRole=(p,seg)=>p.speakers.find(s=>s.id===seg.speaker)?.role||'other';

/* ---------- 1. 녹음 소리: 선택 없이 자동 ---------- */
(()=>{const r=$('recSource');if(!r)return;r.value='mic';const row=r.closest('.sourcerow');if(row)row.hidden=true})();

/* ---------- 2. AI 모델 사용 체크 ---------- */
const aiOn=()=>lsGet('dadamAiUse','0')==='1';
// 외부 AI를 써도 되는가: 키가 있고 「AI 모델 사용」이 켜져 있을 때만. 아니면 각 기능은 내 PC 방식으로 대신한다 (v0.4.6 검토 반영)
window.dadamAIok=()=>!!$('geminiKey')?.value.trim()&&aiOn();
// v0.4.6: AI 버튼을 눌렀을 때 Google AI(Gemini)를 쓸지 정한다.
//  키가 있고 유효하면 → Google AI / 키가 없거나 유효하지 않으면 → 「API KEY 정보를 입력하겠습니까?」
//  예(YES) → 관리 화면의 API 키 입력으로 이동(이번 작업은 멈춤, 키 입력 후 다시 누르기) · 아니오(NO) → 이 PC의 로컬 AI 방식으로 바로 처리
//  반환: true=Google AI, false=로컬, null=중단(키 입력하러 감)
const keyCheck=new Map();
async function keyState(k){const c=keyCheck.get(k);if(c&&Date.now()-c.t<600000)return c.v;let v='ok';
 try{const r=await fetch(base+'models?pageSize=1',{headers:{'x-goog-api-key':k}});if([400,401,403].includes(r.status))v='bad'}catch(e){v='offline'}
 keyCheck.set(k,{v,t:Date.now()});return v}
window.dadamUseAI=async(what='이 작업')=>{
 const k=$('geminiKey')?.value.trim();
 const askKey=async msg=>{if(window.__aiNo)return false;
  if(await ask(msg+'\n\n· 예(YES): 관리 화면에서 API 키를 입력합니다 (입력 후 다시 누르세요)\n· 아니오(NO): 이 PC의 로컬 AI 방식으로 바로 처리합니다','예(YES)','아니오(NO)')){show('admin');openGeminiDialog();setTimeout(()=>$('geminiKey')?.focus(),60);return null}
  window.__aiNo=true;return false};
 if(!k)return askKey('Google AI(Gemini) API 키가 등록되어 있지 않습니다. API KEY 정보를 입력하겠습니까?');
 const v=await keyState(k);
 if(v==='bad')return askKey('등록된 Google AI API 키가 유효하지 않습니다. API KEY 정보를 다시 입력하겠습니까?');
 if(v==='offline'){notice('Google AI에 연결할 수 없어 이 PC의 로컬 AI 방식으로 처리합니다.');return false}
 if(!aiOn()){if(window.__aiNo)return false;
  if(await ask('「AI 모델 사용(외부 전송 허용)」이 꺼져 있습니다. 이번 '+what+'만 Google AI로 처리할까요?\n· 아니오(NO): 이 PC의 로컬 AI 방식으로 처리합니다','예(YES)','아니오(NO)')){window.__aiOnce=Date.now();return true}
  window.__aiNo=true;return false}
 return true};
// 키를 바꾸거나 「AI 모델 사용」을 바꾸면 「아니오」 기억을 지운다
document.addEventListener('input',e=>{if(e.target?.id==='geminiKey'){window.__aiNo=false;keyCheck.clear()}},true);
document.addEventListener('change',e=>{if(e.target?.classList?.contains('optAI'))window.__aiNo=false},true);
function aiBox(){
 const l=make('label',undefined,'opt aiopt');l.title='체크하면 Gemini 등 외부 AI로 보낼 수 있습니다. 끄면 이 회의는 내 PC 안에서만 처리합니다.';
 const c=document.createElement('input');c.type='checkbox';c.className='optAI';c.checked=aiOn();
 const s=make('span','AI 모델 사용');s.append(make('small','외부 전송 허용'));
 c.onchange=()=>{lsSet('dadamAiUse',c.checked?'1':'0');document.querySelectorAll('.optAI').forEach(x=>x.checked=c.checked);
  const p=(rec&&rec.state!=='inactive')?recP:null;if(p){p.aiAllowed=c.checked;save(p).catch(()=>{})}};
 l.append(c,s);return l;
}
$('home').querySelector('.recrow #importBtn').before(aiBox());
for(const sec of document.querySelectorAll('section.media'))sec.querySelector('.radiorec').append(aiBox());
// 녹음 동의 안내(녹음 및 변환 화면)
(()=>{const n=make('p','ⓘ 회의 녹음은 참석자에게 알리고 동의를 받은 뒤 시작하세요. 「AI 모델 사용」을 끄면 녹음·스크립트가 이 PC 밖으로 나가지 않습니다.','mnotice');$('recordStatus').before(n)})();

let startingRec=false;
const _start=$('start').onclick;
$('start').onclick=async e=>{
 if(rec&&rec.state!=='inactive')return _start(e);
 const media=activeMedia();
 if(!media&&lsGet('dadamConsent','0')!=='1'){
  if(!await ask('회의를 녹음하기 전에 참석자에게 녹음 사실을 알리고 동의를 받아 주세요.\n\n동의를 받았으면 「녹음 시작」을 누르세요. 다음부터는 이 안내를 띄우지 않습니다.','녹음 시작','취소'))return;
  lsSet('dadamConsent','1');
 }
 if(!media)$('recSource').value='mic';
 const ai=aiOn(), pv=$('provider');let restore=null;
 if(!ai&&pv.value==='gemini'){restore=pv.value;pv.value='local'} // AI 사용을 끄면 실시간 인식도 로컬로만
 startingRec=true;
 try{await _start(e)}finally{startingRec=false;if(restore)pv.value=restore}
 if(rec&&rec.state!=='inactive'&&recP){recP.aiAllowed=ai;recP.partsSaved=0;save(recP).catch(()=>{})}
};
const _geminiReady=geminiReady;
geminiReady=async(...a)=>{
 if(!startingRec){
  const p=liveTarget();
  if(!aiOn()&&!(window.__aiOnce&&Date.now()-window.__aiOnce<600000))throw new Error('「AI 모델 사용」이 꺼져 있어 외부 AI(Gemini)로 보내지 않았습니다. 보내려면 「AI 모델 사용」을 켜세요.'); // 전역 스위치가 꺼져 있으면 어떤 경로든 막는다
  if(p&&p.aiAllowed===false){if(!await ask('이 회의는 「AI 모델 사용」을 끄고 녹음했습니다. 외부 AI(Gemini)로 보내도 될까요?','보내기','취소'))throw new Error('전송 취소');p.aiAllowed=true;save(p).catch(()=>{})}
 }
 return _geminiReady(...a);
};

/* ---------- 3. 장시간 녹음 분할 저장 ---------- */
(()=>{ // 관리 화면 설정에 분할 단위 추가
 const grid=document.querySelector('.setgrid');if(!grid)return;
 const cell=make('div',undefined,'setcell');const l=make('label','녹음 분할 저장','sl');l.htmlFor='partMin';
 const s=document.createElement('select');s.id='partMin';s.title='긴 녹음을 이 길이마다 (1)(2)(3)… 파일로 나눠 저장합니다 (끊김 없이 이어짐)';
 for(const [v,t] of [['30','30분마다 (약 58MB)'],['60','1시간마다 (약 115MB, 기본)'],['120','2시간마다 (약 230MB)']]){const o=document.createElement('option');o.value=v;o.textContent=t;s.append(o)}
 s.value=lsGet('dadamPartMin','60');s.onchange=()=>lsSet('dadamPartMin',s.value);cell.append(l,s);grid.append(cell);
})();
const partSec=()=>Number(lsGet('dadamPartMin','60'))*60;
function wavHead(bytes,rate){
 const h=new DataView(new ArrayBuffer(44)),w=(o,s)=>[...s].forEach((c,i)=>h.setUint8(o+i,c.charCodeAt(0)));
 w(0,'RIFF');h.setUint32(4,36+bytes,true);w(8,'WAVEfmt ');h.setUint32(16,16,true);h.setUint16(20,1,true);h.setUint16(22,1,true);
 h.setUint32(24,rate,true);h.setUint32(28,rate*2,true);h.setUint16(32,2,true);h.setUint16(34,16,true);w(36,'data');h.setUint32(40,bytes,true);return h.buffer;
}
function partBase(p){
 if(p.partBase)return p.partBase;const d=new Date(p.created),pad=n=>String(n).padStart(2,'0');
 return p.partBase=d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'_'+pad(d.getHours())+pad(d.getMinutes())+'_'+safeName(p.title);
}
// 녹음 파일 형식: MP3(작게, 기본 · 1시간 약 29MB) / WAV(원음 · 1시간 약 115MB). 받아쓰기·정밀 변환은 앱 안의 원음으로 하므로 정확도는 같다
const recFmt=()=>lsGet('dadamRecFmt','mp3');
function toMp3(buf,rate){return new Promise((res,rej)=>{const w=new Worker('lame/mp3-worker.js');w.onmessage=e=>{w.terminate();e.data.blob?res(e.data.blob):rej(new Error(e.data.error||'mp3'))};w.onerror=e=>{w.terminate();rej(new Error(e.message||'mp3'))};w.postMessage({pcm:buf,rate,kbps:64},[buf])})}
async function savePart(p,k,blob){ // blob: 소리 데이터만(머리말 없음)
 let ext='wav',body=new Blob([wavHead(blob.size,p.rate||RATE),blob],{type:'audio/wav'});
 if(recFmt()==='mp3'){try{body=await toMp3(await blob.arrayBuffer(),p.rate||RATE);ext='mp3'}catch(e){console.warn('mp3',e.message)}} // 실패하면 원음(wav)으로
 const name=partBase(p)+(k?'('+k+')':'')+'.'+ext, kind=p.mediaKind||'record';
 const r=await fetch('save?kind='+kind+'&name='+encodeURIComponent(name),{method:'POST',body});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||r.status);
 (p.partFiles??=[]).push(j.path);return j.path;
}
let partBusy=false;
setInterval(async()=>{ // 녹음 중: 정해진 길이가 찰 때마다 그 부분을 바로 파일로 저장(비정상 종료에도 안전)
 if(!isApp||partBusy||!(rec&&rec.state!=='inactive'&&recP)||recP.textOnly)return;
 const p=recP,rate=recRate,P=partSec()*rate,k=(p.partsSaved||0)+1;
 if(total<k*P+rate*8)return; // 경계 뒤 8초 여유(저장소 기록 대기)
 partBusy=true;
 try{
  await flush();
  const list=(await chunksOf(p.id)).sort((a,b)=>a.seq-b.seq), from=(k-1)*P, to=k*P, out=[];let at=0;
  for(const c of list){const n=c.data.byteLength/2, a=at, b=at+n;at=b;if(b<=from||a>=to)continue;out.push(new Int16Array(c.data).subarray(Math.max(0,from-a),Math.min(n,to-a)))}
  const got=out.reduce((n,x)=>n+x.length,0);if(got<P*0.98)return; // 아직 다 기록되지 않음
  const path=await savePart(p,k,new Blob(out));p.partsSaved=k;await save(p);
  const msg='녹음 파일 ('+k+') 저장: '+path+' · 녹음은 이어서 계속됩니다.';status('recordStatus',msg);const sec=activeMedia();if(sec)mstatus(sec,msg);
 }catch(e){status('recordStatus','분할 저장 실패(녹음은 계속됨): '+e.message)}
 finally{partBusy=false}
},5000);
const _exportMedia=exportMedia;
exportMedia=async(p,blob,ext)=>{ // 분할 대상(정해진 길이 초과) 녹음은 아래 분할 저장이 대신한다
 if(ext==='wav'&&isApp&&((p.partsSaved||0)>0||(p.duration||0)>partSec()))return;
 return _exportMedia(p,blob,ext);
};
const _stop=$('stop').onclick;
$('stop').onclick=async e=>{
 const p=recP;await _stop(e);
 if(!isApp||!p||p.textOnly||!p.blob||p.blob.size<=44)return;
 try{
  const rate=p.rate||RATE, bytes=p.blob.size-44, P=partSec()*rate*2, n=Math.max(1,Math.ceil(bytes/P)), done=p.partsSaved||0;
  if(n===1&&!done){if(p.mediaKind)return; // 라디오 등은 기존대로 한 파일(위에서 이미 저장)
   const path=await savePart(p,0,p.blob.slice(44));status('recordStatus','녹음 파일 저장: '+path);return}
  for(let k=done+1;k<=n;k++)await savePart(p,k,p.blob.slice(44+(k-1)*P,44+Math.min(bytes,k*P)));
  p.partsSaved=n;await save(p);
  const msg='녹음 파일 '+n+'개로 나눠 저장했습니다: '+partBase(p)+'(1)~('+n+').wav ('+(p.mediaKind?'문서\\DADAM NOTE\\'+({radio:'라디오',youtube:'유튜브',webinar:'웹세미나'}[p.mediaKind]):(window.DADAM_REC_DIR||'설치 폴더\\RECORDING'))+')';
  status('recordStatus',msg);if(p.mediaKind)mstatus($(p.mediaKind),msg);
 }catch(x){status('recordStatus','분할 저장 실패: '+x.message+' · 원본은 「녹음 및 변환」 목록에 남아 있습니다.')}
};

/* ---------- 4. [확인 필요] 판정 ---------- */
const NUM_RE=/\d|[일이삼사오육칠팔구십백천만억조]\s?(?:원|억|만|천|퍼센트|프로|%|년|월|일|개|건|명|주|회)|원\b|퍼센트|프로\b/;
const NEG_RE=/(?:^|\s)(?:안|못)\s|않|없|아니|모르|모릅/;
function checkReasons(seg){
 if(seg.checked||/^\[/.test(seg.text))return [];
 const r=[];
 if(Number.isFinite(seg.lp)&&seg.lp<-0.8)r.push('작게·불분명하게 들림');
 if(NUM_RE.test(seg.text))r.push('숫자·금액·날짜');
 if(NEG_RE.test(seg.text))r.push('부정 표현(했다/안 했다)');
 return r;
}
function checkChip(p,seg,play){
 const r=checkReasons(seg);if(!r.length)return null;
 const g=make('span',undefined,'chkwrap');
 const b=make('button','확인','chkchip'+(r[0].startsWith('작게')?' low':''));b.type='button';b.title='[확인 필요] '+r.join(' · ')+'\n눌러서 그 부분 듣기';b.onclick=play;
 const ok=make('button','✓','chkok');ok.type='button';ok.title='확인 완료 (표시 지우기)';ok.onclick=ev=>{ev.stopPropagation();seg.checked=true;save(p).catch(()=>{});g.remove();refreshReviewBar()};
 g.append(b,ok);return g;
}
const _rowFor=rowFor;
rowFor=(p,seg)=>{const row=_rowFor(p,seg);const c=checkChip(p,seg,()=>liveSeek(p,seg.start));if(c){row.classList.add('needcheck');row.querySelector('.livetext')?.before(c)}return row};

/* ---------- 5. 스크립트 검토: 도구 막대 ---------- */
const rv={q:'',only:false,hit:-1};
function reviewBar(){
 let bar=$('rvBar');if(bar)return bar;
 bar=make('div',undefined,'rvbar');bar.id='rvBar';
 const q=document.createElement('input');q.type='search';q.placeholder='🔍 검색 (Enter: 다음)';q.title='이름·용어·금액 검색 · Enter: 다음 결과';q.className='rvsearch';
 q.oninput=()=>{rv.q=q.value.trim();rv.hit=-1;applyFilter()};q.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();nextHit()}};
 const cnt=make('span','','rvcount');cnt.id='rvCount';
 const only=make('label',undefined,'rvonly');const oc=document.createElement('input');oc.type='checkbox';oc.onchange=()=>{rv.only=oc.checked;applyFilter()};only.append(oc,document.createTextNode(' 확인'));
 const btn=(t,cls,title,fn)=>{const b=make('button',t,'compact '+cls);b.type='button';b.title=title;b.onclick=fn;return b};
 bar.append(q,cnt,only,
  btn('🎯 정밀','btn-ai','[확인 필요] 구간만 더 큰 모델로 다시 받아씁니다 (내 PC에서 처리)',precise),
  btn('🔎 누락','outline','소리는 있는데 스크립트가 빈 구간을 찾습니다',gapScan),
  btn('⭐ 표시','outline','중요 표시한 구간만 모아 봅니다',markView),
  btn('👥 합치기','outline','같은 사람이 두 화자로 나뉘었을 때 하나로 합칩니다',mergeSpeakers),
  btn('📋 문답서','outline','질문과 답변을 짝지어 문답 표로 정리합니다',qaView));
 const info=make('div','','rvinfo');info.id='rvInfo';
 $('segments').before(bar);bar.after(info);return bar;
}
function refreshReviewBar(){
 const bar=reviewBar();
 const n=current?current.segments.filter(s=>checkReasons(s).length).length:0;
 bar.querySelector('.rvonly').lastChild.textContent=' 확인('+n+')';bar.querySelector('.rvonly').title='[확인 필요] 발언만 보기';
}
function toggleLock(){if(!current)return;current.aiAllowed=current.aiAllowed===false;save().catch(()=>{});refreshReviewBar()}
function applyFilter(){
 const rows=[...$('segments').querySelectorAll('.seg')], q=rv.q.toLowerCase();let hits=0;
 rows.forEach((row,i)=>{const s=current?.segments[i];if(!s)return;
  const txt=(s.text+' '+spName(current,s)).toLowerCase(), m=!q||txt.includes(q), c=!rv.only||checkReasons(s).length>0;
  row.hidden=!c;row.classList.toggle('hit',!!q&&m);if(q&&m)hits++});
 status('rvCount',q?hits+'건':'');
}
function nextHit(){
 const rows=[...$('segments').querySelectorAll('.seg.hit')];if(!rows.length)return;
 rv.hit=(rv.hit+1)%rows.length;const r=rows[rv.hit];r.scrollIntoView({behavior:'smooth',block:'center'});
 rows.forEach(x=>x.classList.remove('cur'));r.classList.add('cur');status('rvCount',(rv.hit+1)+' / '+rows.length+'건');
}
const _renderReview=renderReview;
renderReview=()=>{
 _renderReview();reviewBar();refreshReviewBar();if(!current)return;
 const rows=[...$('segments').querySelectorAll('.seg')];
 rows.forEach((row,i)=>{const seg=current.segments[i];if(!seg)return;
  const sp=row.querySelector('.speech'), cell=make('div',undefined,'speechcell');if(sp){sp.before(cell);cell.append(sp)}
  const c=checkChip(current,seg,()=>playSeg(current.segments.indexOf(seg)));if(c){row.classList.add('needcheck');cell.prepend(c)}
  const star=make('button',seg.star?'★':'☆','rvstar'+(seg.star?' on':''));star.type='button';star.title='중요 표시';star.onclick=()=>{seg.star=!seg.star;star.textContent=seg.star?'★':'☆';star.classList.toggle('on',seg.star);editSave()};
  const cut=make('button','✂','rvcut');cut.type='button';cut.title='커서 위치에서 이 발언을 둘로 나누기 (다른 사람 말이 섞였을 때)';
  cut.onmousedown=ev=>ev.preventDefault();cut.onclick=()=>splitSeg(seg,row.querySelector('.speech'));
  const del=row.querySelector('.del'), tools=make('div',undefined,'segtools');if(del){del.before(tools);tools.append(star,cut,del)}
 });
 applyFilter();
};
function splitSeg(seg,ta){
 const at=ta?.selectionStart??-1, t=seg.text;
 if(at<=0||at>=t.length)return notice('나눌 위치(글자 사이)에 커서를 두고 ✂를 누르세요.');
 const a=t.slice(0,at).trim(), b=t.slice(at).trim();if(!a||!b)return;
 const i=current.segments.indexOf(seg), next=current.segments[i+1], end=seg.end??next?.start??seg.start+Math.max(2,t.length/6);
 const mid=Math.round((seg.start+(end-seg.start)*at/t.length)*10)/10;
 const ns={id:uid(),speaker:seg.speaker,start:mid,text:b,original:b};if(seg.end)ns.end=seg.end;
 seg.text=a;seg.end=mid;current.segments.splice(i+1,0,ns);editSave();renderReview();
 setTimeout(()=>{const row=$('segments').querySelectorAll('.seg')[i+1];row?.querySelector('.spk')?.click()},50); // 나눈 뒤쪽의 화자를 바로 지정
}
function mergeSpeakers(){
 if(!current)return;const used=current.speakers.filter(s=>current.segments.some(x=>x.speaker===s.id));
 if(used.length<2)return notice('합칠 화자가 2명 이상이어야 합니다.');
 const d=document.createElement('dialog');d.className='ask';
 const mk=()=>{const s=document.createElement('select');for(const sp of used){const o=document.createElement('option');o.value=sp.id;o.textContent=sp.name+' (발언 '+current.segments.filter(x=>x.speaker===sp.id).length+')';s.append(o)}return s};
 const a=mk(),b=mk();b.selectedIndex=1;const row=make('div',undefined,'askrow');
 const no=make('button','취소','askcancel'),ok=make('button','합치기','askok');
 no.onclick=()=>{d.close();d.remove()};
 ok.onclick=()=>{if(a.value===b.value)return;for(const s of current.segments)if(s.speaker===a.value)s.speaker=b.value;current.speakers=current.speakers.filter(s=>s.id!==a.value);d.close();d.remove();editSave();renderReview()};
 row.append(no,ok);d.append(make('p','왼쪽 화자의 발언을 모두 오른쪽 화자로 옮기고, 왼쪽 화자는 지웁니다.'),a,make('span',' → '),b,row);document.body.append(d);d.showModal();
}

/* ---------- 6. 음성 → 16kHz PCM (정밀 재변환·누락 검사용) ---------- */
async function projectPcm(p){
 if(X.pcmFor===p.id&&X.pcm)return X.pcm;
 const lp=nativeAsr?.ready?p.localPath:'',blob=lp?(p.blob||new Blob([])):await freshBlob(p);
 const pcm=await decodePCM(blob,null,lp);
 X.pcmFor=p.id;X.pcm=pcm;return pcm;
}
const info=t=>status('rvInfo',t);
async function precise(){
 if(!current)return;if(!nativeAsr?.ready)return notice('정밀 재변환은 PC판의 로컬 음성 인식 엔진이 필요합니다.');
 const p=current, list=p.segments.filter(s=>checkReasons(s).length&&!s.rechecked);
 if(!list.length)return info('다시 받아쓸 [확인 필요] 구간이 없습니다.');
 if(!await ask('[확인 필요] 구간 '+list.length+'개를 더 큰 모델(large-v3-turbo)로 다시 받아씁니다.\n내 PC 안에서만 처리하며, 처음에는 모델 준비에 몇 분 걸릴 수 있습니다. 진행할까요?','진행','취소'))return;
 let changed=0,done=0;const t0=Date.now();
 try{
  const pcm=await projectPcm(p);
  for(const s of list){
   if(current!==p)break;
   const i=p.segments.indexOf(s), end=s.end??p.segments[i+1]?.start??s.start+15;
   const a=Math.max(0,Math.floor((s.start-0.3)*RATE)), b=Math.min(pcm.length,Math.ceil((end+0.3)*RATE));
   info('정밀 재변환 중… '+(++done)+' / '+list.length+(done>1?' · 남은 시간 약 '+fmt((Date.now()-t0)/1000/(done-1)*(list.length-done+1)):''));
   if(b-a<RATE/2)continue;
   const f=new Float32Array(b-a);for(let k=0;k<f.length;k++)f[k]=pcm[a+k]/32768;
   const r=await localAsr(f,'rvInfo','turbo'), t=cleanLocal(r.segments).map(x=>x.text).join(' ').trim();
   s.rechecked=true;
   if(t&&t!==s.text){s.original=s.original&&s.original!==s.text?s.original:s.text;s.text=t;s.lp=Math.min(0,...r.segments.map(x=>x.lp).filter(Number.isFinite));changed++}
  }
  await save(p);renderReview();info('정밀 재변환 완료: '+done+'개 중 '+changed+'개 문장이 바뀌었습니다. 바뀐 곳은 아래에 「AI 초안」(이전 문장)이 함께 보입니다.');
 }catch(e){info('정밀 재변환 실패: '+e.message)}
}
async function gapScan(){
 if(!current)return;const p=current;
 try{
  info('녹음 누락 검사 중… (음성 해석)');const pcm=await projectPcm(p), dur=pcm.length/RATE, segs=[...p.segments].sort((a,b)=>a.start-b.start), gaps=[];
  const endOf=i=>segs[i].end??(segs[i+1]?Math.min(segs[i+1].start,segs[i].start+30):segs[i].start+5);
  let prev=0;
  for(let i=0;i<=segs.length;i++){const st=i<segs.length?segs[i].start:dur;
   if(st-prev>=4){let loud=0,n=0;for(let t=prev;t<st-0.5;t+=0.5){n++;if(rms(pcm,Math.floor(t*RATE),Math.floor((t+0.5)*RATE))>400)loud++}
    if(n&&loud/n>0.35)gaps.push([prev,st])}
   if(i<segs.length)prev=Math.max(prev,endOf(i))}
  X.gaps=gaps;renderGaps(p);
 }catch(e){info('누락 검사 실패: '+e.message)}
}
function renderGaps(p){
 const box=$('rvInfo');box.replaceChildren();
 if(!X.gaps.length){box.textContent='누락 의심 구간이 없습니다. (소리가 있는데 스크립트가 빈 4초 이상 구간 기준)';return}
 box.append(make('span','누락 의심 '+X.gaps.length+'곳: '));
 X.gaps.forEach(([a,b],k)=>{const g=make('span',undefined,'gapchip');
  const pl=make('button','▶ '+fmt(a)+'~'+fmt(b),'compact outline');pl.type='button';pl.onclick=()=>{const au=$('reviewAudio');stopAt=b;au.currentTime=a;au.play().catch(()=>{})};
  const re=make('button','다시 받아쓰기','compact btn-ai');re.type='button';re.onclick=()=>fillGap(p,k);g.append(pl,re);box.append(g)});
}
async function fillGap(p,k){
 const [a,b]=X.gaps[k];
 try{info(fmt(a)+'~'+fmt(b)+' 다시 받아쓰는 중…');const pcm=await projectPcm(p), part=pcm.subarray(Math.floor(a*RATE),Math.ceil(b*RATE));
  const r=await transcribePcm(part,RATE,'local',p,'rvInfo','small');
  const tmp={speakers:p.speakers,segments:[],spkEmb:p.spkEmb,pauses:[]};addSegments(tmp,r.segments,a,b-a);
  if(!tmp.segments.length){info('이 구간에서 인식된 말이 없습니다 (음악·소음일 수 있음).');return}
  p.segments.push(...tmp.segments);p.segments.sort((x,y)=>x.start-y.start);X.gaps.splice(k,1);await save(p);renderReview();renderGaps(p);
 }catch(e){info('다시 받아쓰기 실패: '+e.message)}
}

/* ---------- 7. 중요 표시 모아 보기 ---------- */
function markedItems(p){
 const items=[];
 for(const m of p.marks||[]){const i=p.segments.findIndex((s,j)=>s.start<=m.at+2&&(p.segments[j+1]?.start??Infinity)>m.at);items.push({at:m.at,ic:(MARKS[m.type]||MARKS.book)[0],label:(MARKS[m.type]||MARKS.book)[1],seg:p.segments[i]})}
 p.segments.forEach(s=>{if(s.star)items.push({at:s.start,ic:'★',label:'중요',seg:s})});
 return items.sort((a,b)=>a.at-b.at);
}
function markView(){
 if(!current)return;const items=markedItems(current);
 if(!items.length)return notice('표시한 구간이 없습니다. 녹음 중 ⭐❓⚑🔖 버튼이나, 스크립트 검토의 ☆를 눌러 표시하세요.');
 const d=document.createElement('dialog');d.className='ask wide';const list=make('div',undefined,'marklistv');
 for(const it of items){const r=make('div',undefined,'mvrow');const b=make('button',it.ic+' '+fmt(it.at),'compact outline');b.type='button';
  b.onclick=()=>{const i=current.segments.indexOf(it.seg);if(i>=0)playSeg(i);else{const au=$('reviewAudio');au.currentTime=it.at;au.play().catch(()=>{})}};
  r.append(b,make('span',it.label,'mvlabel'),make('span',it.seg?spName(current,it.seg)+': '+it.seg.text:'','mvtext'));list.append(r)}
 const row=make('div',undefined,'askrow'),txt=make('button','txt로 저장','askcancel'),cl=make('button','닫기','askok');
 txt.onclick=()=>download(new Blob(['\ufeff'+current.title+' — 표시한 구간\n\n'+items.map(it=>it.ic+' '+fmt(it.at)+' ['+it.label+'] '+(it.seg?spName(current,it.seg)+': '+it.seg.text:'')).join('\n\n')+'\n'],{type:'text/plain;charset=utf-8'}),safeName(current.title)+'_표시구간.txt');
 cl.onclick=()=>{d.close();d.remove()};row.append(txt,cl);d.append(make('p','표시한 구간 '+items.length+'개 · 시간을 누르면 그 부분을 듣습니다.'),list,row);document.body.append(d);d.showModal();
}

/* ---------- 8. 질의·답변서 ---------- */
function qaPairs(p){
 const out=[];let cur=null;
 for(const s of p.segments){const role=spRole(p,s);
  if(role==='question'){if(!cur||cur.a.length){cur={q:[],a:[],t:s.start,qs:new Set(),as:new Set()};out.push(cur)}cur.q.push(s.text);cur.qs.add(spName(p,s))}
  else{if(!cur){cur={q:[],a:[],t:s.start,qs:new Set(),as:new Set()};out.push(cur)}cur.a.push(s.text);cur.as.add(spName(p,s))}}
 return out.map((x,i)=>({no:i+1,t:x.t,qWho:[...x.qs].join(', '),q:x.q.join(' '),aWho:[...x.as].join(', '),a:x.a.join(' ')}));
}
function qaView(){
 if(!current)return;const rows=qaPairs(current);if(!rows.length)return notice('발언이 없습니다.');
 const d=document.createElement('dialog');d.className='ask wide';const tb=document.createElement('table');tb.className='qatable';
 tb.innerHTML='<thead><tr><th>번호</th><th>시간</th><th>질의</th><th>답변</th></tr></thead>';
 const body=document.createElement('tbody');
 for(const r of rows){const tr=document.createElement('tr');tr.innerHTML='<td>'+r.no+'</td><td>'+fmt(r.t)+'</td><td><b>'+esc(r.qWho)+'</b><br>'+esc(r.q)+'</td><td><b>'+esc(r.aWho)+'</b><br>'+esc(r.a)+'</td>';body.append(tr)}
 tb.append(body);const wrap=make('div',undefined,'qawrap');wrap.append(tb);
 const row=make('div',undefined,'askrow'),b=(t,fn,c='askcancel')=>{const x=make('button',t,c);x.type='button';x.onclick=fn;row.append(x)};
 b('Word(.docx)',()=>exportDoc('docx','qa'));b('한글(.hwpx)',()=>exportDoc('hwpx','qa'));b('닫기',()=>{d.close();d.remove()},'askok');
 d.append(make('p','질의·답변서 (질의자 발언 → 이어지는 답변 묶음) · 화자 구분이 맞는지 먼저 확인하세요.'),wrap,row);document.body.append(d);d.showModal();
}

/* ---------- 9. 문서 내보내기: zip(무압축) · docx · hwpx ---------- */
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
const crc32=u=>{let c=0xFFFFFFFF;for(let i=0;i<u.length;i++)c=CRC[(c^u[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0};
function zipStore(files){ // [{name, data:Uint8Array}] → Blob (모두 무압축, 순서 유지)
 const enc=new TextEncoder(),parts=[],cen=[];let off=0;
 for(const f of files){const nm=enc.encode(f.name),d=typeof f.data==='string'?enc.encode(f.data):f.data,c=crc32(d);
  const h=new DataView(new ArrayBuffer(30));h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(8,0,true);h.setUint16(10,0,true);h.setUint16(12,0x21,true);
  h.setUint32(14,c,true);h.setUint32(18,d.length,true);h.setUint32(22,d.length,true);h.setUint16(26,nm.length,true);h.setUint16(28,0,true);
  parts.push(h.buffer,nm,d);
  const ce=new DataView(new ArrayBuffer(46));ce.setUint32(0,0x02014b50,true);ce.setUint16(4,20,true);ce.setUint16(6,20,true);ce.setUint16(8,0x0800,true);ce.setUint16(10,0,true);ce.setUint16(12,0,true);ce.setUint16(14,0x21,true);
  ce.setUint32(16,c,true);ce.setUint32(20,d.length,true);ce.setUint32(24,d.length,true);ce.setUint16(28,nm.length,true);ce.setUint32(42,off,true);cen.push(ce.buffer,nm);
  off+=30+nm.length+d.length}
 const cs=cen.reduce((n,x)=>n+(x.byteLength??x.length),0),e=new DataView(new ArrayBuffer(22));
 e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,cs,true);e.setUint32(16,off,true);
 return new Blob([...parts,...cen,e.buffer]);
}
async function unzip(buf){ // 중앙 디렉터리를 읽어 파일들을 푼다(무압축·deflate)
 const v=new DataView(buf),u=new Uint8Array(buf),dec=new TextDecoder();let e=buf.byteLength-22;while(e>0&&v.getUint32(e,true)!==0x06054b50)e--;
 const n=v.getUint16(e+10,true);let p=v.getUint32(e+16,true);const out=[];
 for(let i=0;i<n;i++){const method=v.getUint16(p+10,true),csz=v.getUint32(p+20,true),nl=v.getUint16(p+28,true),xl=v.getUint16(p+30,true),cl=v.getUint16(p+32,true),lo=v.getUint32(p+42,true);
  const name=dec.decode(u.subarray(p+46,p+46+nl)),ds=lo+30+v.getUint16(lo+26,true)+v.getUint16(lo+28,true),raw=u.slice(ds,ds+csz);
  let data=raw;if(method===8)data=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  out.push({name,data});p+=46+nl+xl+cl}
 return out;
}
function docModel(p,kind,variant='all'){
 const d=new Date(p.created), when=d.toLocaleString('ko-KR');
 const who=p.speakers.filter(s=>p.segments.some(x=>x.speaker===s.id)).map(s=>s.name).join(', ');
 const head=[['일시',when],['녹음 길이',p.duration?fmt(p.duration):'—'],['참석(화자)',who||'—']];
 if(kind==='qa')return {title:p.title+' — 질의·답변서',head,table:{cols:['번호','시간','질의','답변'],rows:qaPairs(p).map(r=>[String(r.no),fmt(r.t),r.q?r.qWho+': '+r.q:'',r.a?r.aWho+': '+r.a:''])},notes:''};
 const notes=(p.notes||'').trim(),ln=p.segments.map(s=>'['+fmt(s.start)+'] '+spName(p,s)+': '+s.text);
 if(variant==='sum')return {title:p.title+' — 요약본',head,lines:[],notes:notes||'(요약이 없습니다. 「AI 활용」 또는 「AI 요약」을 먼저 실행하세요.)'};
 return {title:p.title+(variant==='script'?' — 스크립트':' — 회의록'),head,lines:ln,notes:variant==='script'?'':notes};
}
function docxBlob(m){
 const x=s=>esc(s).replace(/\n/g,'</w:t><w:br/><w:t xml:space="preserve">');
 const P=(t,o={})=>'<w:p>'+(o.h?'<w:pPr><w:jc w:val="center"/><w:spacing w:after="200"/></w:pPr>':'<w:pPr><w:spacing w:after="80"/></w:pPr>')+'<w:r><w:rPr>'+(o.b||o.h?'<w:b/>':'')+'<w:sz w:val="'+(o.h?32:o.sz||21)+'"/><w:rFonts w:ascii="맑은 고딕" w:eastAsia="맑은 고딕" w:hAnsi="맑은 고딕"/></w:rPr><w:t xml:space="preserve">'+x(t)+'</w:t></w:r></w:p>';
 const cell=(t,w,b)=>'<w:tc><w:tcPr><w:tcW w:w="'+w+'" w:type="dxa"/>'+(b?'<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>':'')+'</w:tcPr>'+P(t,{b,sz:19})+'</w:tc>';
 const tbl=(rows,ws,headRow)=>'<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(k=>'<w:'+k+' w:val="single" w:sz="4" w:color="999999"/>').join('')+'</w:tblBorders></w:tblPr><w:tblGrid>'+ws.map(w=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>'+rows.map((r,i)=>'<w:tr>'+r.map((c,j)=>cell(c,ws[j],(headRow&&i===0)||(!headRow&&j===0))).join('')+'</w:tr>').join('')+'</w:tbl>';
 let body=P(m.title,{h:true})+tbl(m.head,[1800,7200],false)+P('');
 if(m.table)body+=tbl([m.table.cols,...m.table.rows],[700,900,3700,3700],true);
 else if(m.lines.length)body+=P('발언 내용',{b:true,sz:24})+m.lines.map(l=>P(l)).join('');
 if(m.notes)body+=P('')+P('핵심사항 및 결정사항',{b:true,sz:24})+m.notes.split('\n').map(l=>P(l)).join('');
 const doc='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1200" w:bottom="1440" w:left="1200" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>';
 return zipStore([
  {name:'[Content_Types].xml',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'},
  {name:'_rels/.rels',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'},
  {name:'word/document.xml',data:doc}]);
}
async function hwpxBlob(m){
 const files=await unzip(await (await fetch('tpl/blank.hwpx')).arrayBuffer()), dec=new TextDecoder();
 const sec=files.find(f=>f.name==='Contents/section0.xml');let s=dec.decode(sec.data);
 const lines=[];m.head.forEach(([k,v])=>lines.push(k+': '+v));lines.push('');
 if(m.table)m.table.rows.forEach(r=>{lines.push('['+r[0]+'] '+r[1]);lines.push('  질의) '+r[2]);lines.push('  답변) '+r[3]);lines.push('')});
 else if(m.lines.length){lines.push('■ 발언 내용');lines.push(...m.lines)}
 if(m.notes){lines.push('');lines.push('■ 핵심사항 및 결정사항');lines.push(...m.notes.split('\n'))}
 let id=1;const para=(t,cp=0)=>'<hp:p id="'+(id++)+'" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="'+cp+'"><hp:t>'+esc(t)+'</hp:t></hp:run></hp:p>';
 s=s.replace('<hp:run charPrIDRef="0"><hp:t>TEST_PARA</hp:t></hp:run>','<hp:run charPrIDRef="5"><hp:t>'+esc(m.title)+'</hp:t></hp:run>');
 s=s.replace('</hs:sec>',lines.map(l=>para(l)).join('')+'</hs:sec>');
 sec.data=new TextEncoder().encode(s);
 const pv=files.find(f=>f.name==='Preview/PrvText.txt');if(pv)pv.data=new TextEncoder().encode(m.title);
 files.sort((a,b)=>(a.name==='mimetype'?-1:b.name==='mimetype'?1:0));
 return new Blob([zipStore(files)],{type:'application/hwp+zip'});
}
async function exportDoc(fmtKind,kind,variant='all'){
 if(!current)return notice('회의를 먼저 선택하세요.');
 try{const m=docModel(current,kind,variant),name=safeName(current.title)+(kind==='qa'?'_질의답변서':{all:'_회의록',script:'_스크립트',sum:'_요약본'}[variant])+'.'+fmtKind;
  const blob=fmtKind==='docx'?docxBlob(m):await hwpxBlob(m);download(new Blob([blob],{type:fmtKind==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/hwp+zip'}),name);
  status('saveStatus',name+' 저장');}
 catch(e){notice('문서 만들기 실패: '+e.message)}
}
(()=>{const g=$('saveMenu').querySelector('.savegrid');for(const [t,f,k] of [['회의록 (Word .docx)','docx','min'],['회의록 (한글 .hwpx)','hwpx','min'],['질의·답변서 (Word .docx)','docx','qa'],['질의·답변서 (한글 .hwpx)','hwpx','qa']]){const b=make('button',t,'outline');b.type='button';b.onclick=()=>exportDoc(f,k);g.append(b)}})();

/* ---------- 10. 플로팅 최근 목록 ---------- */
(()=>{
 const fl=make('div',undefined,'floatrec collapsed');fl.id='floatRec';
 const tab=make('button','🕘','frtab');tab.type='button';tab.title='최근 목록 열기';
 const panel=make('div',undefined,'frpanel');const head=make('div',undefined,'frhead');head.append(make('strong','최근 사용'));
 const close=make('button','닫기 ✕','frclose');close.type='button';head.append(close);const list=make('div',undefined,'frlist');panel.append(head,list);
 fl.append(tab,panel);document.body.append(fl);
 const KIND={radio:'📻',youtube:'▶',webinar:'🖥'};
 async function fill(){
  let ps=[];try{ps=await store('projects','getAll')}catch{}
  ps.sort((a,b)=>b.created.localeCompare(a.created));list.replaceChildren();
  if(!ps.length){list.append(make('p','아직 기록이 없습니다.','frempty'));return}
  for(const p of ps.slice(0,15)){const d=new Date(p.created),pad=n=>String(n).padStart(2,'0');
   const b=make('button',undefined,'fritem');b.type='button';b.title=p.title+' · 눌러서 스크립트 검토로 열기';
   b.append(make('span',KIND[p.mediaKind]||(p.name&&!/_회의_\d+\.wav$/.test(p.name)?'📄':'🎙'),'fric'),make('span',p.title,'frtitle'),make('span',pad(d.getMonth()+1)+'.'+pad(d.getDate()),'frdate'));
   b.onclick=async()=>{if(audioBusy||saving||(rec&&rec.state!=='inactive'))return notice('현재 작업 완료 후 열어주세요.');p.blob=await store('audio','get',p.id)||await linkedBlob(p)||new Blob([]);current=p;activate();show('review')};
   list.append(b)}
 }
 const open=v=>{fl.classList.toggle('collapsed',!v);lsSet('dadamFloat',v?'1':'0');if(v)fill()};
 tab.onclick=()=>open(true);close.onclick=()=>open(false);
 if(lsGet('dadamFloat','0')==='1')open(true);
 const _h=history;history=async(...a)=>{const r=await _h(...a);if(!fl.classList.contains('collapsed'))fill();return r};
})();

/* ---------- 11. 번역 자막 (Gemini · 「AI 모델 사용」 체크 시) ---------- */
async function translateTexts(texts,to='한국어'){
 const out=[];
 for(let i=0;i<texts.length;i+=50){
  const part=texts.slice(i,i+50);
  const t=await geminiCall([{text:'다음 JSON 배열의 각 문장을 자연스러운 '+to+'로 번역해 같은 길이의 JSON 문자열 배열로만 답하세요. '+(to==='한국어'?'회계·감사 용어는 한국 실무 용어(K-IFRS 등)로 옮기세요.':'회계·감사 용어는 그 언어의 표준 회계 용어(IFRS 등)로 옮기세요.')+'\n'+JSON.stringify(part)}],{responseMimeType:'application/json',temperature:0.2});
  let arr=[];try{arr=JSON.parse(t)}catch{arr=[]}
  for(let k=0;k<part.length;k++)out.push(String(arr[k]??''));
 }
 return out;
}
X.transOk=false;
async function transReady(msg,direct){if(X.transOk)return;await (direct?_geminiReady:geminiReady)(msg,'번역 사용','취소');X.transOk=true}
// 유튜브: 자막 줄 번역
(()=>{
 const tools=ytPanel.querySelector('.ytsTools');if(!tools)return;
 const b=make('button','🌐 번역 자막','compact btn-ai ytsTr');b.type='button';b.title='유튜브 자막을 한국어로 번역해 각 줄 아래에 보여 줍니다 (자막 글자만 Gemini로 전송)';tools.prepend(b);
 b.onclick=async()=>{
  if(!yt.segs.length)return ytInfo('먼저 자막을 불러오세요.');
  try{await transReady('유튜브 자막 글자를 Google Gemini로 보내 한국어로 번역합니다. 계속할까요?');
   ytInfo('번역 중… ('+yt.segs.length+'줄)');const tr=await translateTexts(yt.segs.map(g=>g.text));yt.segs.forEach((g,i)=>g.tr=tr[i]);ytRender();ytInfo('번역 자막 표시 중 · 줄을 누르면 그 부분부터 재생');}
  catch(e){ytInfo('번역 실패: '+e.message)}
 };
 const _ytRender=ytRender;
 ytRender=()=>{_ytRender();const rows=ytPanel.querySelectorAll('.ytsRow');rows.forEach(r=>{const g=yt.segs[Number(r.dataset.i)];if(g?.tr)r.append(make('div',g.tr,'trline'))})};
})();
// 라디오·유튜브·웹세미나 녹음: 음성 언어 + 실시간 번역
for(const sec of document.querySelectorAll('section.media')){
 const l=make('label',undefined,'opt langopt');l.title='외국어 방송·웨비나면 「영어」를 고르세요. 「AI 모델 사용」을 켜면 한국어 번역 자막이 함께 표시됩니다.';
 const s=document.createElement('select');s.className='optLang';for(const [v,t] of [['ko','한국어'],['en','영어→한국어'],['ja','일본어→한국어'],['zh','중국어→한국어'],['ko>en','한국어→영어'],['ko>ja','한국어→일본어'],['ko>zh','한국어→중국어']]){const o=document.createElement('option');o.value=v;o.textContent=t;s.append(o)}
 const sp=make('span','음성 언어');sp.append(s);l.append(sp);sec.querySelector('.radiorec').append(l);
}
// 웹세미나: 화면도 녹화
(()=>{const bar=$('webinar').querySelector('.radiorec');const l=make('label',undefined,'opt');const c=document.createElement('input');c.type='checkbox';c.className='optVideo';
 const s=make('span','화면도 녹화');s.append(make('small','영상 webm'));l.append(c,s);l.title='웹세미나 화면을 영상으로 함께 저장합니다. 스크립트 검토에서 시간을 누르면 그 장면으로 이동합니다.';bar.querySelector('.opt')?.before(l)})();
const _start2=$('start').onclick;
$('start').onclick=async e=>{
 if(rec&&rec.state!=='inactive')return _start2(e);
 const media=activeMedia(), lv=media?.querySelector('.optLang')?.value||'ko', [lang,dst]=lv.includes('>')?lv.split('>'):[lv,lv==='ko'?'':'ko'];
 window.DADAM_LANG=lang;X.liveTrans=false;X.transTo={ko:'한국어',en:'영어',ja:'일본어',zh:'중국어(간체)'}[dst]||'한국어';
 if(dst&&aiOn()){try{await transReady('인식한 문장을 Google Gemini로 보내 '+X.transTo+' 번역 자막을 만듭니다 (글자만 전송). 계속할까요?',true);X.liveTrans=true}catch(x){}}
 await _start2(e);
 if(!(rec&&rec.state!=='inactive'&&recP))return;
 if(lang!=='ko'){nsFails=99;recP.lang=lang;save(recP).catch(()=>{})} // 즉시 받아쓰기(한국어 전용)는 끄고 구간 인식만
 if(media?.id==='webinar'&&media.querySelector('.optVideo')?.checked)startVideo(recP);
};
setInterval(async()=>{ // 실시간 번역: 새로 생긴 문장만 모아 번역
 if(!X.liveTrans||X.trBusy||!(rec&&rec.state!=='inactive'&&recP)||recP.aiAllowed===false)return;
 const todo=recP.segments.filter(s=>!s.tr&&s.text&&!/^\[/.test(s.text)).slice(0,20);if(!todo.length)return;
 X.trBusy=true;
 try{const tr=await translateTexts(todo.map(s=>s.text),X.transTo||'한국어');todo.forEach((s,i)=>{s.tr=tr[i]||' ';const row=$('live').querySelector('[data-sid="'+s.id+'"]');if(row&&!row.querySelector('.trline'))row.append(make('div',s.tr,'trline'))});save(recP).catch(()=>{})}
 catch(e){status('liveStatus','번역 실패: '+e.message)}
 finally{X.trBusy=false}
},3000);
const _rowFor2=rowFor;
rowFor=(p,seg)=>{const row=_rowFor2(p,seg);row.dataset.sid=seg.id;if(seg.tr&&seg.tr.trim())row.append(make('div',seg.tr,'trline'));return row};
// 화면 녹화
async function startVideo(p){
 try{
  const vs=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:5,max:10}},audio:false});
  const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(m=>MediaRecorder.isTypeSupported(m));
  const mr=new MediaRecorder(vs,{mimeType:mime,videoBitsPerSecond:700000}),parts=[];
  mr.ondataavailable=e=>{if(e.data.size)parts.push(e.data)};mr.start(10000);
  X.vrec={mr,vs,parts,p};mstatus($('webinar'),'화면 녹화 중 (영상은 중단 시 함께 저장됩니다)');
 }catch(e){mstatus($('webinar'),'화면 녹화를 시작하지 못했습니다: '+e.message+' · 음성 녹음은 계속됩니다.')}
}
const _pause=$('pause').onclick;
$('pause').onclick=e=>{_pause(e);const v=X.vrec;if(!v)return;if(rec.state==='paused'&&v.mr.state==='recording')v.mr.pause();else if(rec.state==='recording'&&v.mr.state==='paused')v.mr.resume()};
const _stop2=$('stop').onclick;
$('stop').onclick=async e=>{
 const v=X.vrec;X.vrec=null;let vblob=null;
 if(v){await new Promise(r=>{v.mr.onstop=r;try{v.mr.stop()}catch{r()}});v.vs.getTracks().forEach(t=>t.stop());vblob=new Blob(v.parts,{type:'video/webm'})}
 await _stop2(e);
 if(v&&vblob?.size){const p=v.p;
  try{await store('audio','put',vblob,p.id+':video');p.hasVideo=true;await save(p);
   if(isApp){const r=await fetch('save?kind=webinar&name='+encodeURIComponent(partBase(p)+'_화면.webm'),{method:'POST',body:vblob});const j=await r.json().catch(()=>({}));if(r.ok)mstatus($('webinar'),'화면 영상 저장: '+j.path)}
  }catch(x){mstatus($('webinar'),'화면 영상 저장 실패: '+x.message)}}
};
// 스크립트 검토: 영상이 있으면 함께 보여 주고, 시간을 누르면 그 장면으로
let rvVideoFor='';
const _renderReview2=renderReview;
renderReview=()=>{
 _renderReview2();let v=$('rvVideo');
 if(!current?.hasVideo){if(v){v.hidden=true;v.removeAttribute('src')}rvVideoFor='';return}
 if(!v){v=document.createElement('video');v.id='rvVideo';v.className='rvvideo';v.muted=true;v.playsInline=true;$('reviewAudio').before(v)}
 v.hidden=false;
 if(rvVideoFor!==current.id){rvVideoFor=current.id;store('audio','get',current.id+':video').then(b=>{if(b&&rvVideoFor===current.id)v.src=URL.createObjectURL(b)}).catch(()=>{})}
};
(()=>{const a=$('reviewAudio');const sync=()=>{const v=$('rvVideo');if(!v||v.hidden||!v.src)return;if(Math.abs(v.currentTime-a.currentTime)>0.6)v.currentTime=a.currentTime;if(a.paused)v.pause();else v.play().catch(()=>{})};
 a.addEventListener('play',sync);a.addEventListener('pause',sync);a.addEventListener('seeked',sync);a.addEventListener('timeupdate',()=>{const v=$('rvVideo');if(v&&!v.hidden&&v.src&&Math.abs(v.currentTime-a.currentTime)>1.2)v.currentTime=a.currentTime})})();

/* ---------- 12. 스크립트 읽어주기 (배속 조절) ---------- */
const tts={on:false,i:0,rate:Number(lsGet('dadamTtsRate','1.25'))};
function ttsVoice(){return speechSynthesis.getVoices().find(v=>/ko/i.test(v.lang))||null}
function ttsStop(){tts.on=false;clearTimeout(tts.tm);speechSynthesis.cancel();document.querySelectorAll('.seg.reading').forEach(r=>r.classList.remove('reading'));const b=$('ttsBtn');if(b)b.textContent='🔊 읽기'}
function ttsNext(){
 if(!tts.on||!current)return;const segs=current.segments;
 while(tts.i<segs.length&&!segs[tts.i].text?.trim())tts.i++;
 if(tts.i>=segs.length)return ttsStop();
 const rows=$('segments').querySelectorAll('.seg');rows.forEach(r=>r.classList.remove('reading'));const row=rows[tts.i];if(row){row.classList.add('reading');row.scrollIntoView({behavior:'smooth',block:'center'})}
 const s=segs[tts.i],u=new SpeechSynthesisUtterance((document.querySelector('.ttsWho')?.checked?spName(current,s)+'. ':'')+s.text);
 u.lang='ko-KR';const v=ttsVoice();if(v)u.voice=v;u.rate=tts.rate;
 u.onend=()=>{if(!tts.on)return;tts.i++;let j=tts.i;while(j<segs.length&&!segs[j].text?.trim())j++;const gap=j<segs.length&&segs[j].speaker!==s.speaker?Math.round(700/tts.rate):0;gap?(tts.tm=setTimeout(()=>{if(tts.on)ttsNext()},gap)):ttsNext()}; // 화자가 바뀌면 잠깐 쉼u.onerror=()=>{if(tts.on){tts.i++;ttsNext()}};
 speechSynthesis.speak(u);
}
(()=>{
 const bar=reviewBar(),g=make('span',undefined,'ttsgroup');
 const b=make('button','🔊 읽기','compact outline');b.id='ttsBtn';b.type='button';b.title='스크립트를 소리 내어 읽어 줍니다 (내 PC 음성 사용). 발언 칸을 눌러 두면 거기부터 읽습니다.';
 const sp=document.createElement('select');sp.className='ttsRate';sp.title='읽는 속도';for(const r of ['0.75','1','1.25','1.5','1.75','2','2.5']){const o=document.createElement('option');o.value=r;o.textContent=r+'배';sp.append(o)}
 sp.value=String(tts.rate);sp.onchange=()=>{tts.rate=Number(sp.value);lsSet('dadamTtsRate',sp.value)};
 const who=make('label',undefined,'rvonly');const wc=document.createElement('input');wc.type='checkbox';wc.className='ttsWho';who.title='읽을 때 화자 이름도 읽기';who.append(wc,document.createTextNode(' 화자명'));
 let lastFocus=-1;$('segments').addEventListener('focusin',e=>{const rows=[...$('segments').querySelectorAll('.seg')];const i=rows.indexOf(e.target.closest('.seg'));if(i>=0)lastFocus=i});
 b.onclick=()=>{if(tts.on)return ttsStop();if(!current?.segments.length)return;if(!('speechSynthesis' in window))return notice('이 환경에서는 읽어주기를 쓸 수 없습니다.');
  tts.on=true;tts.i=lastFocus>=0?lastFocus:0;b.textContent='■ 그만';ttsNext()};
 g.append(b,sp,who);bar.append(g);
 // 속도 변경 시: 현재 문장을 새 속도로 다시 읽는다
 sp.addEventListener('change',()=>{if(tts.on){const i=tts.i;tts.on=false;speechSynthesis.cancel();setTimeout(()=>{tts.on=true;tts.i=i;ttsNext()},80)}});
 new MutationObserver(()=>{if($('review').hidden&&tts.on)ttsStop()}).observe($('review'),{attributes:true,attributeFilter:['hidden']});
})();

/* ---------- 13. 자막 파일 내보내기 (SRT · VTT, 번역 자막 포함) ---------- */
function subCues(p,useTr){
 const segs=p.segments.filter(s=>s.text?.trim());
 return segs.map((s,i)=>{const end=s.end>s.start?s.end:(segs[i+1]?.start??s.start+4);return {a:s.start,b:Math.max(s.start+0.8,Math.min(end,s.start+12)),t:useTr&&s.tr?.trim()?s.tr:s.text}});
}
const subTime=(t,sep)=>{const ms=Math.round(t*1000),h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60,r=ms%1000,pad=(n,k=2)=>String(n).padStart(k,'0');return pad(h)+':'+pad(m)+':'+pad(s)+sep+pad(r,3)};
function exportSub(kind,useTr){
 if(!current)return notice('회의를 먼저 선택하세요.');const cues=subCues(current,useTr);if(!cues.length)return notice('자막으로 만들 발언이 없습니다.');
 const body=kind==='srt'?cues.map((c,i)=>(i+1)+'\n'+subTime(c.a,',')+' --> '+subTime(c.b,',')+'\n'+c.t).join('\n\n')+'\n'
  :'WEBVTT\n\n'+cues.map(c=>subTime(c.a,'.')+' --> '+subTime(c.b,'.')+'\n'+c.t).join('\n\n')+'\n';
 download(new Blob([body],{type:'text/plain;charset=utf-8'}),safeName(current.title)+(useTr?'_번역':'')+'.'+kind);
}
(()=>{const g=$('saveMenu').querySelector('.savegrid');for(const [t,k,tr] of [['자막 파일 (SRT)','srt',false],['자막 파일 (VTT)','vtt',false],['번역 자막 (SRT)','srt',true]]){const b=make('button',t,'outline');b.type='button';b.onclick=()=>{if(tr&&!current?.segments.some(s=>s.tr))return notice('번역된 문장이 없습니다. 외국어 녹음에서 「AI 모델 사용」을 켜고 번역 자막을 만든 뒤 쓰세요.');exportSub(k,tr)};g.append(b)}})();

/* ---------- 14. 긴 파일 변환 완료 알림 ---------- */
function doneToast(title,sub,onOpen){
 $('doneToast')?.remove();
 const t=make('div',undefined,'donetoast');t.id='doneToast';t.setAttribute('role','alert');
 const x=make('button','✕','dtx');x.type='button';x.title='닫기 (ESC)';
 const body=make('div',undefined,'dtbody');body.append(make('strong','✅ '+title),make('span',sub,'dtsub'));
 t.append(body);if(onOpen){const o=make('button','열기','dtopen');o.type='button';o.onclick=()=>{close();onOpen()};t.append(o)}t.append(x);
 const close=()=>{t.remove();document.removeEventListener('keydown',key)},key=e=>{if(e.key==='Escape')close()};
 x.onclick=close;document.addEventListener('keydown',key);document.body.append(t);
 if(document.hidden||!document.hasFocus())try{if(Notification.permission==='granted')new Notification('다담노트 · '+title,{body:sub});else if(Notification.permission!=='denied')Notification.requestPermission()}catch{}
}
const _transcribeAll=transcribeAll;
transcribeAll=async(p,provider,statusId)=>{
 const t0=Date.now(), big=(p.blob?.size||0)>50*1048576||(p.duration||0)>=3600;
 const t=await _transcribeAll(p,provider,statusId);
 const len=Math.max(p.duration||0,...t.segments.map(s=>s.end||s.start));
 if(big||len>=3600)doneToast('스크립트 작성 완료',p.title+' · 음성 '+fmt(len)+' · 발언 '+t.segments.length+'개 · 걸린 시간 '+fmt((Date.now()-t0)/1000),()=>{current===p&&show('review')});
 return t;
};

/* ---------- 15. 음질 개선 (기본 적용: 파일 변환 전) ---------- */
const ENH_DEF={noise:true,level:true,voice:true,reverb:true};
let ENH={...ENH_DEF};try{Object.assign(ENH,JSON.parse(lsGet('dadamEnh','{}')))}catch{}
(()=>{ // 관리 화면: 음질 개선 항목 선택
 const grid=document.querySelector('.setgrid');if(!grid)return;
 const cell=make('div',undefined,'setcell enhcell');cell.append(make('span','음질 개선 (변환 전 자동)','sl'));
 const box=make('div',undefined,'setctl enhopts');
 for(const [k,t] of [['noise','잡음 제거'],['level','음량 고르게'],['voice','목소리 강조'],['reverb','울림 줄이기']]){
  const l=make('label',undefined,'check');const c=document.createElement('input');c.type='checkbox';c.checked=!!ENH[k];
  c.onchange=()=>{ENH[k]=c.checked;lsSet('dadamEnh',JSON.stringify(ENH))};l.append(c,document.createTextNode(' '+t));box.append(l)}
 cell.append(box);grid.append(cell);
})();
async function enhancePcm(pcm,rate){
 if(!Object.values(ENH).some(Boolean)||pcm.length<rate/2)return pcm;
 const f=new Float32Array(pcm.length);for(let i=0;i<f.length;i++)f[i]=pcm[i]/32768;
 const ctx=new OfflineAudioContext(1,f.length,rate),buf=ctx.createBuffer(1,f.length,rate);buf.copyToChannel(f,0);
 let node=ctx.createBufferSource();node.buffer=buf;const src=node;
 const chain=n=>{node.connect(n);node=n};
 if(ENH.noise||ENH.reverb){const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=ENH.reverb?120:90;chain(hp);
  const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=7200;chain(lp)}
 if(ENH.voice){const pk=ctx.createBiquadFilter();pk.type='peaking';pk.frequency.value=2600;pk.Q.value=0.9;pk.gain.value=4;chain(pk);
  const mud=ctx.createBiquadFilter();mud.type='peaking';mud.frequency.value=300;mud.Q.value=1;mud.gain.value=ENH.reverb?-3:-1.5;chain(mud)}
 if(ENH.level){const c=ctx.createDynamicsCompressor();c.threshold.value=-30;c.knee.value=8;c.ratio.value=4;c.attack.value=.005;c.release.value=.2;chain(c)} // 크롬 압축기는 자동 보정 이득이 있어 따로 키우지 않는다
 node.connect(ctx.destination);src.start();
 const out=(await ctx.startRendering()).getChannelData(0);
 if(ENH.noise||ENH.reverb){ // 말소리 사이의 낮은 소리(잡음·울림 꼬리)를 줄인다
  const W=Math.round(rate*0.02),n=Math.floor(out.length/W),e=new Float32Array(n);
  for(let k=0;k<n;k++){let s=0;for(let i=k*W;i<(k+1)*W;i++)s+=out[i]*out[i];e[k]=Math.sqrt(s/W)}
  const floor=[...e].sort((a,b)=>a-b)[Math.floor(n*0.1)]||0,th=floor*(ENH.reverb?3:2.2),low=ENH.reverb?0.25:0.4;let g=1;
  for(let k=0;k<n;k++){const want=e[k]>th?1:low;g+=(want-g)*(want>g?0.6:0.12);for(let i=k*W;i<(k+1)*W;i++)out[i]*=g}
 }
 let peak=0;for(let i=0;i<out.length;i++){const a=Math.abs(out[i]);if(a>peak)peak=a}
 const norm=peak>0.98?0.98/peak:1,o=new Int16Array(out.length);for(let i=0;i<o.length;i++)o[i]=Math.max(-32768,Math.min(32767,out[i]*norm*32767));
 return o;
}
const _transcribePcm=transcribePcm;
transcribePcm=async(pcm,rate,provider,p,statusId,model,batch)=>{
 if(batch&&provider==='local')try{pcm=await enhancePcm(pcm,rate)}catch(e){} // 개선이 실패하면 원래 음성으로
 return _transcribePcm(pcm,rate,provider,p,statusId,model,batch);
};

/* ---------- 16. 플로팅 메모 (포스트잇) ---------- */
(()=>{
 const COLORS=['#fff8d6','#e6f4ff','#e9f8ee','#fde8f1','#f3ecff'];
 let MEMOS=[];const saveMemos=()=>store('settings','put',MEMOS,'memos').catch(e=>notice('메모 저장 실패: '+e.message));
 const ctxNow=()=>{
  if(!$('youtube').hidden&&yt.vid)return {kind:'youtube',key:yt.vid,label:'유튜브 · '+(yt.title||yt.vid)};
  const m=activeMedia?.();if(m&&m.id!=='youtube'){const t=m.querySelector('.viewerTitle')?.textContent?.trim();if(t&&!/바로보기$/.test(t))return {kind:m.id,key:m.id+':'+t,label:({radio:'라디오',webinar:'웹세미나'}[m.id]||'')+' · '+t}}
  const p=(rec&&rec.state!=='inactive')?recP:current;if(p)return {kind:'meeting',key:p.id,label:p.title};
  return {kind:'general',key:'',label:'일반 메모'};
 };
 const fl=make('div',undefined,'floatmemo collapsed');fl.id='floatMemo';
 const tab=make('button','📝','fmtab');tab.type='button';tab.title='메모 열기';
 const panel=make('div',undefined,'fmpanel');
 const head=make('div',undefined,'fmhead');const tt=make('div',undefined,'fmtitle');tt.append(make('small','MEMO · 이 PC에 저장'),make('strong','포스트잇'));
 const btns=make('div',undefined,'fmbtns');const B=(t,c,title,fn)=>{const b=make('button',t,'fmb '+(c||''));b.type='button';b.title=title;b.onclick=fn;btns.append(b);return b};
 const only=make('label',undefined,'fmonly');const oc=document.createElement('input');oc.type='checkbox';oc.checked=lsGet('dadamMemoOnly','0')==='1';oc.onchange=()=>{lsSet('dadamMemoOnly',oc.checked?'1':'0');render()};only.append(oc,document.createTextNode(' 지금 화면 것만'));
 head.append(tt,btns);const sub=make('div',undefined,'fmsub');const ctxl=make('span','','fmctx');sub.append(ctxl,only);
 const list=make('div',undefined,'fmlist');panel.append(head,sub,list);fl.append(tab,panel);document.body.append(fl);
 B('추가','','지금 화면(회의·유튜브 등)에 연결된 새 메모',()=>{const c=ctxNow();MEMOS.unshift({id:uid(),text:'',color:0,ctx:c,created:Date.now(),updated:Date.now(),...(rec&&rec.state!=='inactive'&&recP&&c.key===recP.id?{at:Math.round(total/recRate)}:{})});saveMemos();render(true)});
 B('백업','','메모 전체를 파일(json)로 내려받기',()=>download(new Blob([JSON.stringify(MEMOS,null,1)],{type:'application/json'}),'다담노트_메모_'+new Date().toISOString().slice(0,10)+'.json'));
 B('전체 삭제','danger','메모 전체 삭제',async()=>{if(!MEMOS.length)return;if(!await ask('메모 '+MEMOS.length+'개를 모두 지울까요? 되돌릴 수 없습니다. (먼저 「백업」을 권합니다)','전체 삭제'))return;MEMOS=[];saveMemos();render()});
 B('닫기 ✕','','메모 닫기',()=>open(false));
 function render(focusFirst){
  const c=ctxNow();ctxl.textContent='지금: '+c.label;
  const shown=oc.checked?MEMOS.filter(m=>m.ctx?.key===c.key):MEMOS;list.replaceChildren();
  if(!shown.length){list.append(make('p',oc.checked?'이 화면에 연결된 메모가 없습니다. 「추가」를 누르세요.':'메모가 없습니다. 「추가」를 누르세요.','fmempty'));return}
  for(const m of shown){
   const card=make('div',undefined,'postit');card.style.background=COLORS[m.color]||COLORS[0];
   const x=make('button','×','pdel');x.type='button';x.title='이 메모 삭제';x.onclick=async()=>{if(m.text.trim()&&!await ask('이 메모를 지울까요?','삭제'))return;MEMOS=MEMOS.filter(z=>z.id!==m.id);saveMemos();render()};
   const ta=document.createElement('textarea');ta.className='ptext';ta.value=m.text;ta.placeholder='메모를 적으세요 (자동 저장)';ta.rows=Math.min(10,Math.max(3,m.text.split('\n').length+1));
   let tmr=0;ta.oninput=()=>{m.text=ta.value;m.updated=Date.now();clearTimeout(tmr);tmr=setTimeout(saveMemos,500);ta.rows=Math.min(10,Math.max(3,ta.value.split('\n').length+1))};
   const foot=make('div',undefined,'pfoot');
   const link=make('button',m.ctx?.label||'일반 메모','plink');link.type='button';link.title='연결된 회의 열기';
   link.onclick=async()=>{if(m.ctx?.kind==='meeting'){const p=await store('projects','get',m.ctx.key).catch(()=>null);if(!p)return notice('연결된 회의를 찾을 수 없습니다 (삭제되었을 수 있음).');if(audioBusy||saving||(rec&&rec.state!=='inactive'))return notice('현재 작업 완료 후 열어주세요.');p.blob=await store('audio','get',p.id)||await linkedBlob(p)||new Blob([]);current=p;activate();show('review')}
    else if(m.ctx?.kind==='youtube'){show('youtube')}else if(m.ctx?.kind==='radio'||m.ctx?.kind==='webinar')show(m.ctx.kind)};
   const dots=make('span',undefined,'pdots');COLORS.forEach((col,i)=>{const d=make('button',i===m.color?'✓':'','pdot');d.type='button';d.style.background=col;d.title='색 바꾸기';d.onclick=()=>{m.color=i;saveMemos();render()};dots.append(d)});
   const d=new Date(m.updated),pad=n=>String(n).padStart(2,'0');
   foot.append(dots,link,make('span',pad(d.getMonth()+1)+'.'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes()),'ptime'));
   card.append(x,ta,foot);list.append(card);
  }
  if(focusFirst)list.querySelector('.ptext')?.focus();
 }
 const open=v=>{fl.classList.toggle('collapsed',!v);lsSet('dadamMemo',v?'1':'0');if(v)render()};
 tab.onclick=()=>open(true);
 store('settings','get','memos').then(v=>{MEMOS=Array.isArray(v)?v:[];if(lsGet('dadamMemo','0')==='1')open(true)}).catch(()=>{});
 setInterval(()=>{if(!fl.classList.contains('collapsed')&&!list.contains(document.activeElement)){const c=ctxNow();if(ctxl.textContent!=='지금: '+c.label)render()}},2000);
})();

/* ---------- 17. AI 활용(오타 수정) 개선: 시간 제한·재시도·동시 처리·이어하기 ---------- */
let gmAlt=null;
async function gmModels(){if(gmAlt)return gmAlt;try{const k=key();let ms=[],pg='';do{const r=await fetch(base+'models?pageSize=100'+(pg?'&pageToken='+encodeURIComponent(pg):''),{headers:{'x-goog-api-key':k}});if(!r.ok)break;const d=await r.json();ms.push(...(d.models||[]));pg=d.nextPageToken}while(pg);
 const v=n=>parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/)||[0,0])[1]);
 gmAlt=ms.filter(m=>/^models\/gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/.test(m.name)&&m.supportedGenerationMethods?.includes('generateContent')).map(m=>m.name).sort((a,b)=>(/lite/.test(a)-/lite/.test(b))||v(b)-v(a))}catch(e){gmAlt=[]}return gmAlt}
async function geminiCallT(parts,cfg,ms=90000){
 let last;const first=geminiModel||await discover(),alts=(await gmModels()).filter(m=>m!==first),order=[first,first,...alts.slice(0,3).flatMap(m=>[m,m])];
 for(let t=0;t<order.length;t++){
  const model=order[t],ac=new AbortController(),tm=setTimeout(()=>ac.abort(),ms);
  try{
   const r=await fetch(base+model+':generateContent',{method:'POST',signal:ac.signal,headers:{'Content-Type':'application/json','x-goog-api-key':key()},body:JSON.stringify({contents:[{parts}],generationConfig:cfg})});
   if(r.status===429||r.status>=500){last=new Error('API 응답 오류 '+r.status+(r.status===503?' (Google 서버 혼잡)':r.status===429?' (사용량 한도)':''));await new Promise(z=>setTimeout(z,Math.min(20000,2500*2**(t%3))+Math.random()*1500));continue}
   if(!r.ok)throw new Error('API 응답 오류 '+r.status);
   const d=await r.json(),c=d.candidates?.[0],text=(c?.content?.parts||[]).filter(x=>!x.thought&&typeof x.text==='string').map(x=>x.text).join('').trim();
   if(!text)throw new Error('Gemini 응답이 비어 있습니다');
   if(model!==first)X.gmUsed=model.replace('models/','');return text;
  }catch(e){last=e.name==='AbortError'?new Error('응답 시간 초과('+Math.round(ms/1000)+'초)'):e;if(!/시간 초과|Failed to fetch|network/i.test(last.message))throw last}
  finally{clearTimeout(tm)}
 }
 throw last;
}
$('fixTypos').onclick=async()=>{
 const p=liveTarget(),b=$('fixTypos');
 if(!p?.segments?.length)return status('fixStatus','고칠 스크립트가 없습니다.');
 if(rec&&rec.state!=='inactive')return status('fixStatus','녹음을 마친 뒤 실행하세요. (녹음 중에는 스크립트가 계속 바뀝니다)');
 {const u=await window.dadamUseAI('AI 활용');if(u===null)return status('fixStatus','API 키를 입력한 뒤 「AI 활용」을 다시 누르세요.');if(!u){const n=await window.dadamLocalFix(p,true);status('fixStatus','AI 활용(내 PC): 용어사전·바꾸기 내역으로 '+n+'개 발언 수정 · 핵심 문장 정리는 「스크립트 검토」 핵심사항 칸에 넣었습니다. (Gemini 키 연결 + 「AI 모델 사용」을 켜면 문맥으로 오타까지 고칩니다)');return}}
 try{
  await geminiReady('스크립트 글자(음성 아님)를 Google Gemini로 보내 오타를 고치고 핵심을 정리합니다. 기밀 자료라면 보내기 전에 확인하세요. 계속할까요?','보내기','취소');
  b.disabled=true;
  const all=p.segments.filter(s=>s.text.trim()&&!/^\[.*구간 변환 실패/.test(s.text)), list=all.filter(s=>!s.aiFixed);
  const resumed=all.length-list.length, batches=[];for(let i=0;i<list.length;i+=20)batches.push(list.slice(i,i+20));
  let fixed=0,done=0,fail=0,next=0;const t0=Date.now();
  const prog=()=>status('fixStatus','오타 수정 중… '+(resumed+done)+'/'+all.length+' 발언'+(done?' · 남은 시간 약 '+fmt((Date.now()-t0)/1000/done*(list.length-done)):'')+(fail?' · 실패 '+fail+'묶음(다시 누르면 이어서)':''));
  prog();
  const work=async()=>{while(next<batches.length){const part=batches[next++];
   const prompt='다음은 한국어 회의 음성을 자동으로 받아쓴 스크립트입니다. 음성 인식이 잘못 알아들은 단어, 오타, 띄어쓰기만 바로잡으세요.\n규칙: 뜻·어순·말투는 바꾸지 말고 요약하거나 문장을 추가하지 마세요. 확실하지 않으면 그대로 두세요. 회계·감사 용어(K-IFRS, 충당부채, 손상차손 등)와 고유명사는 문맥상 분명할 때만 고치세요.'+(termPrompt('ext')?' 전문용어 사전: '+termPrompt('ext'):'')+(fixPrompt()?' 과거에 사람이 고친 표기(틀린→맞는, 같은 말이 나오면 이렇게): '+fixPrompt():'')+'\n바뀐 발언만 id와 고친 전체 문장으로 돌려주세요.\n\n'+part.map(s=>JSON.stringify({id:s.id,text:s.text})).join('\n');
   try{const out=JSON.parse(await geminiCallT([{text:prompt}],{responseMimeType:'application/json',responseSchema:{type:'object',properties:{fixes:{type:'array',items:{type:'object',properties:{id:{type:'string'},text:{type:'string'}},required:['id','text']}}},required:['fixes']},temperature:0}));
    for(const f of out.fixes||[]){const s=part.find(x=>x.id===f.id),t=String(f.text||'').trim();if(s&&t&&t!==s.text&&t.length<s.text.length*1.5+20){if(!s.original)s.original=s.text;s.text=t;fixed++}}
    part.forEach(s=>s.aiFixed=true);done+=part.length;save(p).catch(()=>{});}
   catch(e){fail++;X.fixErr=e.message}
   prog()}};
  await Promise.all([work(),work(),work()]); // 3묶음씩 동시에
  const box=$('live');box.textContent='';liveRendered=0;renderLive(p);if(current===p)renderReview();
  if(fail){status('fixStatus','오타 수정 '+fixed+'개 발언 · '+fail+'묶음 실패('+X.fixErr+') · 「AI 활용」을 다시 누르면 남은 부분만 이어서 합니다.');return}
  status('fixStatus',(fixed?'오타 수정 '+fixed+'개 발언':'고칠 오타 없음')+' · 핵심 정리 중…');
  const tr=p.segments.map(x=>fmt(x.start)+' '+spName(p,x)+': '+x.text).join('\n').slice(0,180000);
  const sum=await geminiCallT([{text:'다음 회의 스크립트를 한국어로 정리하세요. 형식: ① 핵심 요약(3~5줄) ② 주요 질의·답변(질의자/답변자별) ③ 결정·확인사항 ④ 추가 확인 필요사항. 스크립트에 없는 내용은 만들지 말고, 각 항목 끝에 근거 발언 시각을 (00:00)처럼 적으세요. 숫자·금액·부정 표현은 원문 그대로 옮기고 불확실하면 [확인 필요]로 표시하세요.\n\n'+tr}],{temperature:0},240000);
  p.notes=sum;await save(p).catch(()=>{});if(current===p)$('notes').value=sum;
  status('fixStatus','AI 활용 완료: '+(fixed?'오타 '+fixed+'개 수정, ':'')+'핵심 정리는 「스크립트 검토」의 핵심사항 칸에 넣었습니다.');
  if(all.length>200)doneToast('AI 활용 완료',p.title+' · 오타 '+fixed+'개 수정 · 핵심 정리 완료',()=>{current===p&&show('review')});
 }catch(e){status('fixStatus','AI 활용 실패: '+e.message)}
 finally{b.disabled=false}
};

/* ---------- 18. 실시간 화면의 재생 막대: ✕로 닫기 ---------- */
const _liveSeek=liveSeek;
liveSeek=async(p,t)=>{
 await _liveSeek(p,t);
 const a=$('liveAudio');if(!a)return;
 let bar=$('liveAudioBar');
 if(!bar){bar=make('div',undefined,'liveaudiobar');bar.id='liveAudioBar';a.before(bar);bar.append(a);
  const x=make('button','✕','lax');x.type='button';x.title='재생 막대 닫기';x.onclick=()=>{a.pause();bar.hidden=true};bar.append(x)}
 bar.hidden=false;
};

/* ---------- 19. 「+ 파일」로 스크립트 파일(json·txt)도 불러오기 ---------- */
const isScriptFile=f=>/\.(json|txt)$/i.test(f.name)||/^(application\/json|text\/plain)$/.test(f.type);
function toSec(t){const a=t.split(':').map(Number);return a.length===3?a[0]*3600+a[1]*60+a[2]:a[0]*60+a[1]}
function buildProject(title,rows,extra={}){ // rows: [{start,speaker(이름),text}]
 const names=[...new Set(rows.map(r=>r.speaker||'미지정'))];
 const speakers=names.map((n,i)=>({id:'s'+(i+1),name:n.slice(0,40),role:/질의|질문|조사|위원/.test(n)?'question':/답변|회사|대표/.test(n)?'answer':'other'}));
 return {id:uid(),title,created:new Date().toISOString(),speakers,segments:rows.map(r=>({id:uid(),speaker:speakers[names.indexOf(r.speaker||'미지정')].id,start:r.start,text:r.text,original:r.text})),...extra};
}
function parseScriptTxt(text,fname){
 const lines=text.replace(/^\ufeff/,'').split(/\r?\n/),rows=[],RE=/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([^:：]{1,40})[:：]\s*(.*)$/;let title='',url='';
 for(const raw of lines){const l=raw.trim();if(!l)continue;
  if(/^\[표시한 구간\]/.test(l))continue;
  const m=l.match(RE);
  if(m){rows.push({start:toSec(m[1]),speaker:m[2].trim(),text:m[3].trim()});continue}
  if(/^https?:\/\//.test(l)&&!url&&!rows.length){url=l;continue}
  if(!rows.length){if(!title)title=l;continue}
  rows[rows.length-1].text+=(rows[rows.length-1].text?' ':'')+l; // 줄바꿈된 발언은 앞 발언에 잇는다
 }
 if(!rows.length)throw new Error('「00:12 화자: 내용」 형식의 발언을 찾지 못했습니다. 다담노트에서 저장한 스크립트(txt)인지 확인하세요.');
 return buildProject(title||fname.replace(/\.txt$/i,''),rows,url?{url}:{});
}
function normalizeJson(d,fname){
 if(d&&Array.isArray(d.segments)&&Array.isArray(d.speakers)&&d.speakers.every(s=>s&&s.id))return d; // 다담노트 프로젝트 자료
 if(d&&Array.isArray(d.segments)) // Script저장(json): 화자가 이름으로 들어 있음
  return buildProject(String(d.title||fname.replace(/\.json$/i,'')),d.segments.filter(s=>s&&typeof s.text==='string').map(s=>({start:Number.isFinite(Number(s.start))?Number(s.start):(typeof s.time==='string'?toSec(s.time):0),speaker:String(s.speaker||'미지정'),text:s.text})),d.created?{created:String(d.created)}:{});
 throw new Error('다담노트에서 저장한 스크립트 파일(json)이 아닙니다.');
}
async function importScript(f){
 if(audioBusy||saving||(rec&&rec.state!=='inactive'))return notice('현재 작업 완료 후 불러와 주세요.');
 try{
  const text=await f.text();let d;
  if(/\.json$/i.test(f.name)||/^\s*[{[]/.test(text)){try{d=JSON.parse(text.replace(/^\ufeff/,''))}catch{throw new Error('json 형식이 올바르지 않습니다.')}d=normalizeJson(d,f.name)}
  else d=parseScriptTxt(text,f.name);
  await $('scriptFile').onchange({target:{files:[new File([JSON.stringify(d)],(d.title||'script')+'.json',{type:'application/json'})],value:''}});
 }catch(e){notice('불러오기 실패: '+e.message)}
}
$('importBtn').title='음성·영상·스크립트 파일 불러오기 (여러 개 선택 가능 · 화면에 끌어다 놓아도 됨)';
$('importBtn').onclick=async()=>{
 if(audioBusy||saving||(rec&&rec.state!=='inactive'))return;
 if(!window.showOpenFilePicker)return $('file').click();
 let h;try{const dir=await store('settings','get','audioDir').catch(()=>null);
  [h]=await showOpenFilePicker({id:'dadam-audio',...(dir?{startIn:dir}:{}),types:[
   {description:'음성·영상·스크립트 파일',accept:{'audio/*':['.mp3','.m4a','.wav','.wma','.opus','.aac','.flac','.ogg','.oga','.amr','.webm'],'video/*':['.mp4','.mov','.mkv','.3gp','.wmv','.avi'],'application/json':['.json'],'text/plain':['.txt']}},
   {description:'스크립트 파일 (json·txt)',accept:{'application/json':['.json'],'text/plain':['.txt']}}]})}catch(e){return}
 const f=await h.getFile();
 if(isScriptFile(f))return importScript(f);
 audioBusy=true;buttons(false);let ok=false;
 try{await addAudio(f,f.name,0,h);ok=true}catch(x){status('recordStatus','불러오기 실패: '+x.message)}
 audioBusy=false;buttons(false);if(ok)await runAI('transcribe',$('convert'),'jobStatus');
};
(()=>{const inp=$('file');inp.accept+=',.json,.txt';const _ch=inp.onchange;inp.onchange=e=>{const f=e.target.files?.[0];if(f&&isScriptFile(f)){e.target.value='';return importScript(f)}return _ch&&_ch.call(inp,e)}})();

/* ---------- 20. 스크립트 검토: 제목 줄 재생 막대 + 지금 재생 중인 발언 표시 ---------- */
(()=>{
 const a=$('reviewAudio'),head=$('docTitle').closest('.transhead');if(!a||!head)return;
 const pl=make('div',undefined,'rvplayer');pl.id='rvPlayer';
 const play=make('button','▶','rvpbtn');play.type='button';play.title='재생 / 멈춤';
 const tm=make('span','0:00 / 0:00','rvptime');
 const bar=document.createElement('input');bar.type='range';bar.min=0;bar.max=1000;bar.value=0;bar.step=1;bar.className='rvpbar';bar.setAttribute('aria-label','재생 위치');
 const mute=make('button','🔊','rvpbtn');mute.type='button';mute.title='소리 끄기/켜기';
 pl.append(play,tm,bar,mute);head.firstElementChild.after(pl);
 const f=s=>fmt(s);let drag=false;
 const paint=()=>{const d=a.duration||0,t=a.currentTime||0,pc=d?t/d*100:0;if(!drag)bar.value=Math.round(pc*10);
  bar.style.setProperty('--pc',pc+'%');tm.textContent=f(t)+' / '+(d?f(d):'0:00');play.textContent=a.paused?'▶':'❚❚'};
 play.onclick=()=>{if(!a.src)return;a.paused?a.play().catch(()=>{}):a.pause()};
 mute.onclick=()=>{a.muted=!a.muted;mute.textContent=a.muted?'🔇':'🔊'};
 bar.oninput=()=>{drag=true;const d=a.duration||0;bar.style.setProperty('--pc',bar.value/10+'%');if(d)tm.textContent=f(bar.value/1000*d)+' / '+f(d)};
 bar.onchange=()=>{const d=a.duration||0;if(d)a.currentTime=bar.value/1000*d;drag=false};
 for(const ev of ['timeupdate','play','pause','loadedmetadata','durationchange','seeked','emptied'])a.addEventListener(ev,paint);
 // 지금 재생 중인 발언 강조(흰 바탕 · 파란 테두리), 지난 발언은 회색 글자
 let lastIdx=-1;
 a.addEventListener('timeupdate',()=>{
  if(!current||$('review').hidden)return;const t=a.currentTime;let idx=-1;
  current.segments.forEach((s,i)=>{if(s.start<=t+0.2)idx=i});
  if(idx===lastIdx)return;lastIdx=idx;
  const rows=$('segments').querySelectorAll('.seg');
  rows.forEach((r,i)=>{r.classList.toggle('playing',i===idx);r.classList.toggle('played',i<idx)});
 });
 a.addEventListener('emptied',()=>{lastIdx=-1});
 paint();
})();

/* ---------- 21. 스크립트 글자 크기 A- A A+ ---------- */
(()=>{
 const add=$('addSegment');if(!add)return;add.textContent='＋ 발언 추가';add.title='빠진 말을 직접 써넣을 발언 줄을 하나 추가합니다';
 const g=make('span',undefined,'fsgroup');const SIZES=[12,13,14,16,18,20];
 let fs=Number(lsGet('dadamSegFs','14'));if(!SIZES.includes(fs))fs=14;
 let mid;const apply=()=>{$('segments').style.setProperty('--segfs',fs+'px');lsSet('dadamSegFs',String(fs));mid.classList.toggle('on',fs===14)};
 const B=(t,title,fn)=>{const b=make('button',t);b.type='button';b.title=title;b.onclick=()=>{fn();apply()};g.append(b);return b};
 B('A-','글자 작게',()=>{fs=SIZES[Math.max(0,SIZES.indexOf(fs)-1)]});mid=B('A','기본 크기',()=>{fs=14});B('A+','글자 크게',()=>{fs=SIZES[Math.min(SIZES.length-1,SIZES.indexOf(fs)+1)]});
 add.before(g);apply();
})();

/* ---------- 22. 일괄 바꾸기 ---------- */
let lastReplace=null;
function replaceAllDialog(){
 if(!current)return;const p=current;
 const d=document.createElement('dialog');d.className='ask rpdlg';
 const mk=(ph,v='')=>{const i=document.createElement('input');i.type='text';i.placeholder=ph;i.value=v;return i};
 const from=mk('찾을 말 (예: 갈리)',$('rvBar')?.querySelector('.rvsearch')?.value||''),to=mk('바꿀 말 (예: 감리)');
 const r1=make('div',undefined,'rprow');r1.append(from,make('span','→'),to);
 const opt=make('div',undefined,'rpopt');
 const cb=(t,on)=>{const l=make('label');const c=document.createElement('input');c.type='checkbox';c.checked=on;l.append(c,document.createTextNode(' '+t));opt.append(l);return c};
 const word=cb('낱말 단위로만',false),mem=cb('DADAM Memory에 교정으로 등록 (다음부터 자동 교정)',true);
 const prev=make('div','찾을 말을 입력하면 바뀔 곳을 미리 보여 줍니다.','rpprev');
 const rx=()=>{const f=from.value;if(!f)return null;const e=f.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp(word.checked?'(^|[\\s.,!?·])('+e+')(?=$|[\\s.,!?·])':'('+e+')','g')};
 const hits=()=>{const r=rx();return r?p.segments.filter(s=>{r.lastIndex=0;return r.test(s.text)}):[]};
 const preview=()=>{const r=rx(),h=hits();if(!r){prev.textContent='찾을 말을 입력하면 바뀔 곳을 미리 보여 줍니다.';return}
  let n=0;h.forEach(s=>{r.lastIndex=0;n+=(s.text.match(r)||[]).length});
  prev.innerHTML='<b>'+n+'곳</b> (발언 '+h.length+'개)<br>'+h.slice(0,30).map(s=>fmt(s.start)+' '+esc(s.text).replace(new RegExp(esc(from.value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'g'),m=>'<mark>'+m+'</mark>')).join('<br>')+(h.length>30?'<br>…':'')};
 from.oninput=preview;word.onchange=preview;
 const row=make('div',undefined,'askrow'),no=make('button','닫기','askcancel'),ok=make('button','모두 바꾸기','askok');
 no.onclick=()=>{d.close();d.remove()};
 ok.onclick=()=>{const r=rx();if(!r)return;const t=to.value,h=hits();if(!h.length)return prev.textContent='바꿀 곳이 없습니다.';
  lastReplace=h.map(s=>({s,text:s.text}));let n=0;
  h.forEach(s=>{if(!s.original)s.original=s.text;s.text=s.text.replace(r,(...m)=>{n++;return word.checked?m[1]+t:t});s.edited=true});
  if(mem.checked&&typeof MEM==='object'&&t&&from.value.length>=2){const fx=(MEM.fixes||=[]).find(x=>x.from===from.value);if(fx){fx.to=t;fx.ok=true;fx.count=(fx.count||0)+1}else MEM.fixes.push({from:from.value,to:t,count:1,ok:true});saveMem().catch(()=>{})}
  d.close();d.remove();editSave();renderReview();
  const box=$('rvInfo');box.replaceChildren(make('span','「'+from.value+'」→「'+t+'」 '+n+'곳 바꿨습니다'+(mem.checked?' · DADAM Memory에 등록':'')+' '));
  const u=make('button','되돌리기','compact outline');u.type='button';u.onclick=()=>{if(!lastReplace)return;lastReplace.forEach(x=>x.s.text=x.text);lastReplace=null;editSave();renderReview();status('rvInfo','바꾸기를 되돌렸습니다.')};box.append(u)};
 row.append(no,ok);d.append(make('p','일괄 바꾸기 — 이 회의의 모든 발언에서 한 번에 바꿉니다.'),r1,opt,prev,row);document.body.append(d);d.showModal();from.focus();preview();
}
/* (찾기·바꾸기는 23번 떠 있는 창으로 대체) */

/* ---------- 23. 찾기·바꾸기 떠 있는 창 (Ctrl+F / Ctrl+H, ESC 닫기) ---------- */
(()=>{
 const bar=reviewBar(),q=bar.querySelector('.rvsearch');q.hidden=true;
 const open=make('button','🔍 찾기·바꾸기','compact outline');open.type='button';open.title='찾기 Ctrl+F · 바꾸기 Ctrl+H';q.after(open);
 const w=make('div',undefined,'frwin');w.id='findWin';w.hidden=true;
 const tabs=make('div',undefined,'frtabs');const tF=make('button','찾기','on');const tR=make('button','바꾸기');tF.type=tR.type='button';
 const x=make('button','✕','frx');x.type='button';x.title='닫기 (ESC)';tabs.append(tF,tR,x);
 const inp=ph=>{const i=document.createElement('input');i.type='text';i.placeholder=ph;return i};
 const fq=inp('찾을 내용'),rq=inp('바꿀 내용');
 const r1=make('div',undefined,'frrow');r1.append(make('label','찾을 내용'),fq);
 const r2=make('div',undefined,'frrow frrep');r2.append(make('label','바꿀 내용'),rq);
 const opt=make('div',undefined,'fropt');const cb=t=>{const l=make('label');const c=document.createElement('input');c.type='checkbox';l.append(c,document.createTextNode(' '+t));opt.append(l);return c};
 const word=cb('낱말 단위');
 const msg=make('span','','frmsg');
 const btns=make('div',undefined,'frbtns');const B=(t,fn,cls='')=>{const b=make('button',t,cls);b.type='button';b.onclick=fn;btns.append(b);return b};
 const esc2=v=>v.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const rx=g=>{const f=fq.value;if(!f)return null;return new RegExp(word.checked?'(^|[\\s.,!?·])('+esc2(f)+')(?=$|[\\s.,!?·])':'()('+esc2(f)+')',g?'g':'')};
 const doFind=()=>{rv.q=fq.value.trim();rv.hit=-1;applyFilter();const n=$('segments').querySelectorAll('.seg.hit').length;msg.textContent=fq.value?(n?n+'개 발언에서 찾음':'찾지 못했습니다'):'';return n};
 const next=()=>{if(rv.q!==fq.value.trim())doFind();nextHit();const c=$('rvCount').textContent;if(c)msg.textContent=c};
 const replaceOne=()=>{if(!current||!fq.value)return;if(rv.q!==fq.value.trim()||rv.hit<0){doFind();next();return}
  const rows=[...$('segments').querySelectorAll('.seg.hit')],row=rows[rv.hit],all=[...$('segments').querySelectorAll('.seg')],s=current.segments[all.indexOf(row)];
  if(!s)return;const r=rx(false);if(!r.test(s.text)){next();return}if(!s.original)s.original=s.text;s.text=s.text.replace(r,(m,a)=>a+rq.value);s.edited=true;editSave();
  const ta=row.querySelector('.speech');if(ta)ta.value=s.text;doFind();next()};
 const regMem=()=>{const f=fq.value,t=rq.value;if(!t||f.length<2||typeof MEM!=='object')return;const fx=(MEM.fixes||=[]).find(z=>z.from===f);if(fx){fx.to=t;fx.ok=true;fx.count=(fx.count||0)+1}else MEM.fixes.push({from:f,to:t,count:1,ok:true});saveMem().catch(()=>{})};
 const replaceAll=()=>{if(!current||!fq.value)return;const r=rx(true),h=current.segments.filter(s=>{r.lastIndex=0;return r.test(s.text)});if(!h.length){msg.textContent='바꿀 곳이 없습니다';return}
  lastReplace=h.map(s=>({s,text:s.text}));let n=0;h.forEach(s=>{if(!s.original)s.original=s.text;r.lastIndex=0;s.text=s.text.replace(r,(m,a)=>{n++;return a+rq.value});s.edited=true});
  regMem();editSave();renderReview();msg.textContent=n+'곳 바꿈 · Memory에 저장(다음부터 자동 교정)';undo.hidden=false};
 const findAll=B('모두 찾기',doFind);B('다음 찾기',next,'frmain');const one=B('바꾸기',replaceOne),all=B('모두 바꾸기',replaceAll);
 const undo=B('되돌리기',()=>{if(!lastReplace)return;lastReplace.forEach(z=>z.s.text=z.text);lastReplace=null;editSave();renderReview();msg.textContent='되돌렸습니다';undo.hidden=true});undo.hidden=true;
 w.append(tabs,r1,r2,opt,btns,msg);document.body.append(w);
 const mode=rep=>{tF.classList.toggle('on',!rep);tR.classList.toggle('on',rep);r2.hidden=!rep;one.hidden=!rep;all.hidden=!rep;findAll.hidden=rep};
 const show=rep=>{if($('review').hidden)return;mode(rep);w.hidden=false;fq.focus();fq.select()};
 const close=()=>{w.hidden=true;rv.q='';applyFilter()};
 tF.onclick=()=>mode(false);tR.onclick=()=>mode(true);x.onclick=close;open.onclick=()=>show(false);
 fq.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();next()}};rq.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();replaceOne()}};
 fq.oninput=()=>{msg.textContent='';undo.hidden=true};
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!w.hidden){e.preventDefault();close();return}
  if(e.ctrlKey&&!$('review').hidden&&(e.key==='f'||e.key==='F'||e.key==='h'||e.key==='H')){e.preventDefault();show(e.key.toLowerCase()==='h')}
 });
 new MutationObserver(()=>{if($('review').hidden)w.hidden=true}).observe($('review'),{attributes:true,attributeFilter:['hidden']});
})();

/* ---------- 24. 체크 두 개(확인·화자명)를 버튼 모양으로 맨 끝에 나란히 + 맨 위로 버튼 ---------- */
(()=>{
 const bar=reviewBar(),only=bar.querySelector('.rvonly'),who=bar.querySelector('.ttsWho')?.closest('label');
 const g=make('span',undefined,'chkpair');if(only)g.append(only);if(who)g.append(who);bar.append(g);
 for(const l of g.querySelectorAll('label')){l.classList.add('chkbtn');const c=l.querySelector('input');const sync=()=>l.classList.toggle('on',c.checked);c.addEventListener('change',sync);sync()}
})();
(()=>{
 const t=make('button','↑','totop');t.type='button';t.title='맨 위로';t.setAttribute('aria-label','맨 위로');t.hidden=true;document.body.append(t);
 t.onclick=()=>window.scrollTo({top:0,behavior:'smooth'});
 const upd=()=>{t.hidden=!(document.documentElement.scrollHeight>innerHeight+200&&scrollY>200)};
 addEventListener('scroll',upd,{passive:true});addEventListener('resize',upd);setInterval(upd,1500);
})();


/* ---------- 25. 파일로 저장: 내용 탭 · 화자 선택 · 형식 버튼 · 미리보기 ---------- */
(()=>{
 const dlg=$('saveMenu');dlg.querySelector('.savegrid').hidden=true;dlg.classList.add('savedlg');dlg.querySelector('p').textContent='파일로 저장';
 const st={v:'all',sp:null,f:'txt'};
 const box=make('div',undefined,'sv2');
 const tabs=make('div',undefined,'sv2tabs'),spk=make('div',undefined,'sv2spk'),fmts=make('div',undefined,'sv2fmt'),etc=make('div',undefined,'sv2etc');
 const ph=make('div',undefined,'sv2head'),pt=make('span','','sv2title'),go=make('button','저장','svgo');go.type='button';ph.append(pt,go);
 const pv=make('div','','svbody');
 box.append(tabs,spk,fmts,etc,ph,pv);dlg.querySelector('.askrow').before(box);
 const seg=(host,items,cur,on)=>{host.replaceChildren();for(const [k,t,title] of items){const b=make('button',t,k===cur()?'on':'');b.type='button';if(title)b.title=title;b.onclick=()=>{on(k);host.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));render()};host.append(b)}};
 const fp=()=>{const p=current;if(!st.sp)return p;return {...p,segments:p.segments.filter(s=>st.sp.has(s.speaker))}};
 const spSuffix=()=>{if(!st.sp)return '';const n=current.speakers.filter(s=>st.sp.has(s.id)).map(s=>s.name);return '_'+n.join('·').slice(0,40)};
 const VS={all:'_회의록',script:'_스크립트',sum:'_요약본'};
 const noSum='(요약이 없습니다. 「AI 활용」 또는 「AI 요약」을 먼저 실행하세요.)';
 const txtOf=p=>{const n=(p.notes||'').trim();if(st.v==='sum')return p.title+' — 요약본\n\n'+(n||noSum)+'\n';const body=scriptText(p);return st.v==='script'?body:body+(n?'\n\n■ 핵심사항 및 결정사항\n'+n+'\n':'')};
 const mdOf=p=>{const n=(p.notes||'').trim();if(st.v==='sum')return '# '+p.title+' — 요약본\n\n'+(n||noSum)+'\n';const body='# '+p.title+'\n\n'+p.segments.map(s=>'**['+fmt(s.start)+'] '+spName(p,s)+'**: '+s.text).join('\n\n');return st.v==='script'?body+'\n':body+(n?'\n\n## 핵심사항 및 결정사항\n\n'+n:'')+'\n'};
 const jsonOf=p=>{const d=scriptData(p);d.note='다담노트 스크립트 데이터(JSON). 다른 AI에 올리거나 웹(HTML) 화면에서 불러 쓰는 용도이며, 사람이 읽기에는 TXT·Word가 편합니다.';if(st.v!=='script')d.summary=(p.notes||'').trim();if(st.v==='sum')d.segments=[];return d};
 const docHtml=m=>'<h3>'+esc(m.title)+'</h3><table class="svmeta">'+m.head.map(([k,v])=>'<tr><th>'+esc(k)+'</th><td>'+esc(v)+'</td></tr>').join('')+'</table>'
  +(m.table?'<table class="svqa"><tr>'+m.table.cols.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr>'+m.table.rows.slice(0,60).map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</table>'
   :(m.lines.length?'<p class="svsub">발언 내용</p>':'')+m.lines.slice(0,80).map(l=>'<div>'+esc(l)+'</div>').join('')+(m.lines.length>80?'<p class="svmore">… 외 '+(m.lines.length-80)+'개 발언</p>':''))
  +(m.notes?'<p class="svsub">핵심사항 및 결정사항</p><pre>'+esc(m.notes)+'</pre>':'');
 const pre=t=>'<pre>'+esc(t.length>12000?t.slice(0,12000)+'\n…':t)+'</pre>';
 const name=ext=>safeName(current.title)+VS[st.v]+spSuffix()+'.'+ext;
 const withSp=(fn)=>{const p=fp();const keep=current;return fn(p,keep)};
 const docExport=async(kind,ext)=>{const p=fp();try{const m=docModel(p,kind,st.v);const blob=ext==='docx'?docxBlob(m):await hwpxBlob(m);download(new Blob([blob],{type:ext==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/hwp+zip'}),kind==='qa'?safeName(current.title)+'_질의답변서'+spSuffix()+'.'+ext:name(ext))}catch(e){notice('문서 만들기 실패: '+e.message)}};
 const subPrev=(k,tr)=>{const c=subCues(fp(),tr);return pre(k==='srt'?c.slice(0,40).map((x,i)=>(i+1)+'\n'+subTime(x.a,',')+' --> '+subTime(x.b,',')+'\n'+x.t).join('\n\n'):'WEBVTT\n\n'+c.slice(0,40).map(x=>subTime(x.a,'.')+' --> '+subTime(x.b,'.')+'\n'+x.t).join('\n\n'))};
 const F={
  txt:['TXT','기본 · 메모장 등 어디서나 열림',()=>pre(txtOf(fp())),()=>download(new Blob(['\ufeff'+txtOf(fp())],{type:'text/plain;charset=utf-8'}),name('txt'))],
  docx:['Word','',()=>docHtml(docModel(fp(),'min',st.v)),()=>docExport('min','docx')],
  hwpx:['한글','HWPX',()=>docHtml(docModel(fp(),'min',st.v)),()=>docExport('min','hwpx')],
  json:['JSON','HTML·AI용 데이터 — 다른 AI에 올리거나 웹 화면에서 읽는 형식',()=>'<p class="svnote">ⓘ HTML·AI용 데이터 형식입니다. 다른 AI에 올리거나 웹(HTML) 화면에서 불러 쓰는 용도이며, 사람이 읽기에는 TXT·Word가 편합니다.</p>'+pre(JSON.stringify(jsonOf(fp()),null,1)),()=>download(new Blob([JSON.stringify(jsonOf(fp()),null,1)],{type:'application/json'}),name('json'))],
  md:['Markdown','',()=>pre(mdOf(fp())),()=>download(new Blob([mdOf(fp())],{type:'text/markdown;charset=utf-8'}),name('md'))],
  pdf:['PDF·인쇄','스크립트 검토 화면을 인쇄/PDF로 저장',()=>docHtml(docModel(fp(),'min',st.v)),()=>{dlg.close();$('print').click()}],
  qaw:['문답서 Word','질의·답변서',()=>docHtml(docModel(fp(),'qa')),()=>docExport('qa','docx'),1],
  qah:['문답서 한글','질의·답변서',()=>docHtml(docModel(fp(),'qa')),()=>docExport('qa','hwpx'),1],
  srt:['자막 SRT','',()=>subPrev('srt',false),()=>{const p=fp(),c=current;current=p;try{exportSub('srt',false)}finally{current=c}},1],
  vtt:['자막 VTT','',()=>subPrev('vtt',false),()=>{const p=fp(),c=current;current=p;try{exportSub('vtt',false)}finally{current=c}},1],
  trs:['번역 자막','SRT',()=>current.segments.some(s=>s.tr)?subPrev('srt',true):'<p class="svmore">번역된 문장이 없습니다.</p>',()=>{if(!current.segments.some(s=>s.tr))return;const p=fp(),c=current;current=p;try{exportSub('srt',true)}finally{current=c}},1],
  wav:['음성 원본','',()=>'<p>'+esc(current.name||'')+' · '+((current.blob?.size||0)/1048576).toFixed(1)+'MB · '+fmt(current.duration||0)+'</p>',()=>$('exportAudio').click(),1],
  proj:['프로젝트 자료','다담노트에서 다시 불러오는 전체 자료',()=>'<p>화자·발언·표시까지 모두 담은 다담노트 전용 자료입니다. 다른 PC의 다담노트에서 「+ 파일」로 불러올 수 있습니다.</p>',()=>$('exportJson').click(),1]};
 function render(){
  if(!current)return;
  const used=current.speakers.filter(s=>current.segments.some(x=>x.speaker===s.id));
  spk.replaceChildren(make('span','화자','sv2lab'));
  const all=make('button','전체',!st.sp?'on':'');all.type='button';all.onclick=()=>{st.sp=null;render()};spk.append(all);
  for(const s of used){const b=make('button',s.name,st.sp?.has(s.id)?'on':'');b.type='button';b.onclick=()=>{st.sp=st.sp||new Set();st.sp.has(s.id)?st.sp.delete(s.id):st.sp.add(s.id);if(!st.sp.size||st.sp.size===used.length)st.sp=null;render()};spk.append(b)}
  for(const [host,keys] of [[fmts,['txt','docx','hwpx','json','md','pdf']],[etc,['qaw','qah','srt','vtt','trs','wav','proj']]]){
   host.replaceChildren(make('span',host===fmts?'형식':'기타','sv2lab'));
   for(const k of keys){const b=make('button',F[k][0],k===st.f?'on':'');b.type='button';if(F[k][1])b.title=F[k][1];b.onclick=()=>{st.f=k;render()};host.append(b)}}
  const it=F[st.f],n=fp().segments.length;
  tabs.classList.toggle('dim',!!it[4]);
  pt.textContent=it[0]+(it[4]?'':' · '+{all:'전체+요약',script:'스크립트만',sum:'요약만'}[st.v])+(st.sp?' · '+current.speakers.filter(s=>st.sp.has(s.id)).map(s=>s.name).join(', '):'')+(st.v!=='sum'?' · 발언 '+n+'개':'');
  try{pv.innerHTML=it[2]()}catch(e){pv.textContent='미리보기 실패: '+e.message}
 }
 seg(tabs,[['all','전체+요약'],['script','스크립트만'],['sum','요약만']],()=>st.v,k=>st.v=k);
 go.onclick=()=>{if(current)F[st.f][3]()};
 new MutationObserver(()=>{if(dlg.open)render()}).observe(dlg,{attributes:true,attributeFilter:['open']});
 dlg.addEventListener('keydown',e=>{if(e.key==='Escape')dlg.close()});
 dlg.addEventListener('close',()=>{st.sp=null});
})();

/* ---------- 26. 메모·최근 목록: 떠 있는 버튼 대신 상단 아이콘 (스크립트 검토에서는 「파일로 저장」 옆) ---------- */
(()=>{
 const rec=$('floatRec'),memo=$('floatMemo');if(!rec||!memo)return;
 const tR=rec.querySelector('.frtab'),tM=memo.querySelector('.fmtab');
 const q=make('span',undefined,'qicons');tR.title='최근 사용';tM.title='메모';q.append(tR,tM);
 rec.classList.add('docked');memo.classList.add('docked');
 // 상단 메뉴가 길어져, 아이콘은 오른쪽 가장자리(상단 메뉴 바로 아래)에 떠 있는 세로 막대로 둔다
 let dock=$('sideDock');if(!dock){dock=make('div',undefined,'sidedock');dock.id='sideDock';document.body.append(dock)}
 if(!dock.querySelector('.dkhome')){const nb=(t,ti,c,v)=>{const b=make('button',t,'dkbtn '+c);b.type='button';b.title=ti;b.onclick=()=>show(v);return b};
  const top=make('div',undefined,'dktop');top.append(nb('🏠','처음 화면 (녹음 및 변환)','dkhome','home'),nb('⚙','관리','dkadmin','admin'));dock.prepend(top);
  $('nav-admin').classList.add('navgone')} // 관리는 상단 메뉴 대신 떠 있는 막대에서
 const place=()=>{if(q.parentElement!==dock){const t=dock.querySelector('.dktop');t?t.after(q):dock.prepend(q)}pos()};
 const pos=()=>{for(const [fl,t] of [[rec,tR],[memo,tM]]){const r=t.getBoundingClientRect();fl.style.top=Math.max(8,r.top)+'px';fl.style.right=Math.max(8,innerWidth-r.left+8)+'px'}};
 new MutationObserver(place).observe($('review'),{attributes:true,attributeFilter:['hidden']});
 addEventListener('resize',pos);addEventListener('scroll',pos,{passive:true});
 for(const [fl,t] of [[rec,tR],[memo,tM]])t.addEventListener('click',()=>{pos();(fl===rec?memo:rec).classList.add('collapsed')},true);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('findWin')?.hidden===false)return;if(e.key==='Escape'){rec.classList.add('collapsed');memo.classList.add('collapsed')}});
 place();
})();

/* ---------- 27. 스크립트 검토: 제목·재생 막대·도구 막대를 위에 고정 ---------- */
(()=>{
 const head=$('docTitle').closest('.transhead'),bar=reviewBar();if(!head||!bar)return;
 const box=make('div',undefined,'rvsticky');head.before(box);box.append(head,bar);
 const info=$('rvInfo');if(info)box.after(info);
})();

/* ---------- 28. 🎯 정밀 = 스크립트 맥락 교정 (AI가 회계·감사·경영 맥락에 맞는 용어로) ---------- */
async function contextFix(){
 if(!current)return;const p=current;
 const flagged=p.segments.filter(s=>checkReasons(s).length&&!s.ctxFixed&&!/^\[/.test(s.text));
 const list=flagged.length?flagged:p.segments.filter(s=>!s.ctxFixed&&s.text.trim()&&!/^\[/.test(s.text));
 if(!list.length)return info('교정할 발언이 없습니다. (이미 모두 맥락 교정됨)');
 {const u=await window.dadamUseAI('맥락 교정');if(u===null)return info('API 키를 입력한 뒤 「맥락 교정」을 다시 누르세요.');if(!u){const n=await window.dadamLocalFix(p,false);return info('맥락 교정(내 PC): 용어사전·바꾸기 내역·참고자료 용어로 '+n+'개 발언 수정 · Gemini 키를 연결하면 문맥으로 더 고칩니다.')}}
 try{await geminiReady('발언 '+list.length+'개'+(flagged.length?'([확인 필요])':'')+'의 글자를 앞뒤 문맥과 함께 Google Gemini로 보내, 잘못 알아들은 말을 회계·감사·경영 맥락에 맞는 용어로 고칩니다. (음성은 보내지 않습니다) 계속할까요?','보내기','취소')}catch(e){return info(e.message)}
 const idx=new Map(p.segments.map((s,i)=>[s.id,i])),batches=[];for(let i=0;i<list.length;i+=15)batches.push(list.slice(i,i+15));
 const changes=[];let done=0,fail=0,next=0;const t0=Date.now();
 const prog=()=>info('맥락 교정 중… '+done+' / '+list.length+(done?' · 남은 시간 약 '+fmt((Date.now()-t0)/1000/done*(list.length-done)):'')+(fail?' · 실패 '+fail+'묶음':''));prog();
 const work=async()=>{while(next<batches.length){const part=batches[next++];
  const items=part.map(s=>{const i=idx.get(s.id),pv=p.segments[i-1],nx=p.segments[i+1];return {id:s.id,before:pv?pv.text.slice(-120):'',text:s.text,after:nx?nx.text.slice(0,120):''}});
  const prompt='당신은 한국 회계·감사·재무 전문가입니다. 아래는 회계감사·심사감리 관련 회의를 음성 인식으로 받아쓴 문장입니다(before/after는 앞뒤 문맥).\n'
   +'text에서 음성 인식이 잘못 알아들은 단어를 문맥과 회계·감사·경영 용어(K-IFRS, 외부감사법, 감리, 충당부채, 손상차손, 매출인식, 특수관계자 등)에 맞게 바로잡으세요.\n'
   +'규칙: 뜻·어순·말투는 바꾸지 말고 요약·추가 금지. 숫자·금액·날짜·부정 표현은 그대로. 확실하지 않으면 고치지 마세요.'+(termPrompt('ext')?' 전문용어 사전: '+termPrompt('ext'):'')+(fixPrompt()?' 과거에 사람이 고친 표기(틀린→맞는, 같은 말이 나오면 이렇게): '+fixPrompt():'')+'\n'
   +'고친 발언만, 고친 전체 문장과 바뀐 낱말 쌍(from→to)을 함께 돌려주세요.\n\n'+items.map(x=>JSON.stringify(x)).join('\n');
  try{const out=JSON.parse(await geminiCallT([{text:prompt}],{responseMimeType:'application/json',temperature:0,responseSchema:{type:'object',properties:{fixes:{type:'array',items:{type:'object',properties:{id:{type:'string'},text:{type:'string'},words:{type:'array',items:{type:'object',properties:{from:{type:'string'},to:{type:'string'}},required:['from','to']}}},required:['id','text']}}},required:['fixes']}}));
   for(const f of out.fixes||[]){const s=part.find(x=>x.id===f.id),t=String(f.text||'').trim();if(s&&t&&t!==s.text&&t.length<s.text.length*1.5+20)changes.push({s,to:t,words:(f.words||[]).filter(w=>w.from&&w.to&&w.from!==w.to)})}
   part.forEach(s=>{if(!changes.some(c=>c.s===s))s.ctxFixed=true});done+=part.length} // 고칠 곳이 제안된 발언은 「적용」에서 표시 (취소하면 다시 할 수 있게)
  catch(e){fail++;X.ctxErr=e.message}
  prog()}};
 await Promise.all([work(),work()]);save(p).catch(()=>{});
 if(!changes.length){info(fail?'맥락 교정 실패: '+X.ctxErr+' · 다시 누르면 남은 부분만 이어서 합니다.':'고칠 곳이 없었습니다 ('+done+'개 발언 확인).');return}
 // 바뀐 곳 확인 후 적용
 const d=document.createElement('dialog');d.className='ask wide ctxdlg';const lst=make('div',undefined,'ctxlist');
 const mark=(txt,ws,cls)=>{let h=esc(txt);for(const w of ws){const k=esc(cls==='to'?w.to:w.from);if(k)h=h.split(k).join('<mark class="'+cls+'">'+k+'</mark>')}return h};
 for(const c of changes){const r=make('label',undefined,'ctxrow');const cb=document.createElement('input');cb.type='checkbox';cb.checked=true;c.cb=cb;
  const body=make('div',undefined,'ctxbody');body.innerHTML='<span class="ctxt">'+fmt(c.s.start)+' '+esc(spName(p,c.s))+'</span><div class="ctxfrom">'+mark(c.s.text,c.words,'from')+'</div><div class="ctxto">→ '+mark(c.to,c.words,'to')+'</div>';r.append(cb,body);lst.append(r)}
 const memL=make('label',undefined,'ctxmem');const mem=document.createElement('input');mem.type='checkbox';mem.checked=true;memL.append(mem,document.createTextNode(' 바뀐 낱말을 Memory에 등록 (다음부터 자동 교정)'));
 const row=make('div',undefined,'askrow'),no=make('button','취소','askcancel'),ok=make('button','적용','askok');
 const allT=make('button','모두 선택/해제','askcancel');allT.onclick=()=>{const v=!changes.every(c=>c.cb.checked);changes.forEach(c=>c.cb.checked=v)};
 no.onclick=()=>{d.close();d.remove();info('맥락 교정 결과를 적용하지 않았습니다.')};
 ok.onclick=()=>{const sel=changes.filter(c=>c.cb.checked);lastReplace=sel.map(c=>({s:c.s,text:c.s.text}));changes.forEach(c=>c.s.ctxFixed=true);
  for(const c of sel){if(!c.s.original||c.s.original===c.s.text)c.s.original=c.s.text;c.s.text=c.to;c.s.edited=true;c.s.checked=true}
  if(mem.checked&&typeof MEM==='object'){for(const c of sel)for(const w of c.words){if(w.from.length<2)continue;const fx=(MEM.fixes||=[]).find(z=>z.from===w.from);if(fx){fx.to=w.to;fx.ok=true;fx.count=(fx.count||0)+1}else MEM.fixes.push({from:w.from,to:w.to,count:1,ok:true})}saveMem().catch(()=>{})}
  d.close();d.remove();editSave();renderReview();
  const box=$('rvInfo');box.replaceChildren(make('span','맥락 교정 '+sel.length+'개 발언 적용 '));const u=make('button','되돌리기','compact outline');u.type='button';u.onclick=()=>{if(!lastReplace)return;lastReplace.forEach(z=>z.s.text=z.text);lastReplace=null;editSave();renderReview();status('rvInfo','되돌렸습니다.')};box.append(u)};
 row.append(allT,no,ok);d.append(make('p','맥락 교정 결과 '+changes.length+'개 — 적용할 것만 체크하세요.'),lst,memL,row);document.body.append(d);d.showModal();
 info('맥락 교정 결과 '+changes.length+'개를 확인 중입니다.');
}
(()=>{const b=[...reviewBar().querySelectorAll('button')].find(x=>x.textContent.includes('정밀'));if(b){b.onclick=contextFix;b.textContent='🎯 맥락 교정';b.title='[확인 필요] 발언을 앞뒤 문맥과 함께 AI가 회계·감사·경영 용어에 맞게 고칩니다 (글자만 전송, 적용 전 확인)'}})();

/* ---------- 29. 도구 막대 순서: … 확인 | 읽기 · 배속 · 화자명 ---------- */
(()=>{
 const bar=reviewBar(),only=bar.querySelector('.rvonly'),tg=bar.querySelector('.ttsgroup'),who=bar.querySelector('.ttsWho')?.closest('label');
 if(!only||!tg)return;
 const sep=make('span','','rvsep');
 bar.append(only,sep,tg);if(who)tg.append(who);
 bar.querySelector('.chkpair')?.remove();
})();


/* ---------- 30. 「스크립트만」만 누르면: 저장 없이 스크립트만 표시 (라디오·유튜브·웹세미나) ---------- */
X.preview=null;
const isPrev=p=>!!(X.preview&&p&&p.id===X.preview.id);
{const _wo=writeOriginal;writeOriginal=async p=>{if(isPrev(p))return;return _wo(p)}}
{const _ws=writeScript;writeScript=async p=>{if(isPrev(p))return;return _ws(p)}}
{const _em=exportMedia;exportMedia=async(p,b,e)=>{if(isPrev(p))return;return _em(p,b,e)}}
async function startPreview(sec){
 if(rec&&rec.state!=='inactive')return;
 const t0=$('title').value;$('title').value=(sec.querySelector('.viewerTitle')?.textContent||'')+' (스크립트 보기)';
 X.previewing=true;
 try{await $('start').onclick()}finally{X.previewing=false}
 if(rec&&rec.state!=='inactive'&&recP){X.preview={id:recP.id,sec,title:t0};mstatus(sec,'스크립트만 표시 중 · 저장하지 않습니다 · 「스크립트만」을 다시 누르면 끝납니다.');sec.classList.add('previewing')}
 else{sec.querySelector('.optText').checked=false;$('title').value=t0}
}
async function stopPreview(keepCheck){
 const pv=X.preview;if(!pv)return;
 try{if(rec&&rec.state!=='inactive')await $('stop').onclick()}catch(e){}
 try{await store('projects','delete',pv.id);await store('audio','delete',pv.id).catch(()=>{});await store('audio','delete',pv.id+':video').catch(()=>{});await dropChunks(pv.id).catch(()=>{})}catch(e){}
 X.preview=null;pv.sec.classList.remove('previewing');$('title').value=pv.title||'';
 if(!keepCheck)pv.sec.querySelector('.optText').checked=false;
 if(current&&current.id===pv.id)current=null;
 await history().catch(()=>{});mstatus(pv.sec,'스크립트 보기를 끝냈습니다 (저장하지 않음).');
}
for(const sec of document.querySelectorAll('section.media')){
 const t=sec.querySelector('.optText'),lab=t.closest('label');
 lab.title='이것만 누르면: 저장 없이 스크립트만 화면에 표시 · 음성녹음(REC)과 함께: 스크립트만 저장(음성 파일은 저장 안 함)';
 sec.querySelector('.optAudio').closest('label').title='음성녹음(REC)과 함께: 음성 파일만 저장(스크립트 없음)';
 t.addEventListener('change',()=>{if(t.checked&&!(rec&&rec.state!=='inactive'))startPreview(sec)});
 lab.addEventListener('click',e=>{if(X.preview&&X.preview.sec===sec){e.preventDefault();e.stopPropagation();stopPreview(false)}},true);
 sec.addEventListener('click',async e=>{ // 보기 중에 음성녹음/중단을 누르면: 보기를 끝내고 진짜 녹음으로
  const b=e.target.closest('.mStart,.mStop');if(!b||!X.preview||X.preview.sec!==sec)return;
  e.preventDefault();e.stopImmediatePropagation();
  const real=b.classList.contains('mStart');await stopPreview(real);if(real)b.click();
 },true);
}

/* ---------- 31. 아래 꼬리말: 다담노트 로고 글자(청록+오렌지) + 이용 안내 한 줄 ---------- */
(()=>{
 const f=document.querySelector('footer');if(!f)return;
 const ver=(f.textContent.match(/v[\d.]+/)||['v0.3.6'])[0];
 f.replaceChildren();f.className='dfoot';
 const brand=document.createElement('a');brand.className='fbrand';brand.href='https://tojidi-debug.github.io/DADAM/';brand.target='_blank';brand.rel='noopener';brand.title='다담노트 웹판 열기 (새 탭)';brand.append(make('b','다담노트'),make('span',' DADAM Note','fen'));
 const yr=new Date().getFullYear(),cp=make('span','© '+(yr>2026?'2026–'+yr:'2026')+' ','fcopy');const jay=document.createElement('a');const ml=window.DADAM_CONTACT||'';if(ml)jay.href='mailto:'+ml;jay.textContent='Jay';jay.title=ml?ml+' 로 메일 보내기':'';cp.append(jay,document.createTextNode('. All rights reserved.'));
 f.append(brand,make('span',ver,'fver'),cp,make('span','※ 방송·영상의 녹음·스크립트는 개인 이용 목적으로만 쓸 수 있습니다 (사적·영리적 무단 배포 불가)','fwarn'));
})();

/* ---------- 32. 각 화면 맨 아래 카드에 강조선 ---------- */
(()=>{const mark=()=>{document.querySelectorAll('.card.dlast').forEach(c=>c.classList.remove('dlast'));const sec=[...document.querySelectorAll('main > section')].find(s=>!s.hidden);if(!sec)return;
 const cards=[...sec.querySelectorAll('.card')].filter(c=>c.offsetParent!==null&&!c.closest('dialog')&&!c.parentElement.closest('.card'));const last=cards.sort((a,b)=>a.getBoundingClientRect().bottom-b.getBoundingClientRect().bottom).pop();if(last)last.classList.add('dlast')};
 for(const s of document.querySelectorAll('main > section'))new MutationObserver(mark).observe(s,{attributes:true,attributeFilter:['hidden']});setInterval(mark,2000);mark()})();

/* ---------- 33. 라디오 막대 모드: 창 전체를 작은 막대로 (재생 조절 · 자막 한 줄 · 작업 진행) ---------- */
(()=>{
 const bar=$('miniBar');if(!bar)return;
 const B=(t,title,cls)=>{const b=make('button',t,'mbBtn '+(cls||''));b.type='button';b.title=title;return b};
 const pp=B('❚❚','멈춤 / 재생','mbPP'),cap=B('💬','자막 한 줄 보기/숨기기','mbCap'),star=B('⭐','지금 위치 중요 표시','mbStar'),shrink=B('⇲','창을 작은 막대로 줄이기 (항상 위)','mbShrink');
 const tick=make('span','','mbTick'),job=make('span','','mbJob'),jbar=make('i','','mbJbar');job.append(jbar,make('span','','mbJtxt'));
 bar.querySelector('.mbTitle').after(pp);bar.querySelector('.vol').after(cap);bar.querySelector('.mbRecBtn').after(star);bar.querySelector('.mbOpen').before(shrink);bar.append(tick,job);
 let capOn=lsGet('dadamMbCap','1')==='1';cap.classList.toggle('on',capOn);
 cap.onclick=()=>{capOn=!capOn;lsSet('dadamMbCap',capOn?'1':'0');cap.classList.toggle('on',capOn)};
 pp.onclick=()=>{const sec=$(bar.dataset.kind||'');if(!sec)return;const playing=sec.id==='radio'?!!(radioEl&&!radioEl.paused):!pp.classList.contains('paused');mediaPause(sec,!playing);pp.classList.toggle('paused',playing);pp.textContent=playing?'▶':'❚❚'};
 star.onclick=()=>addMark('star');
 const isBar=()=>document.body.classList.contains('barmode');
 const enter=async()=>{document.body.classList.add('barmode');if(isApp)try{await fetch('win?mode=mini')}catch{}};
 const leave=async()=>{document.body.classList.remove('barmode');if(isApp)try{await fetch('win?mode=normal')}catch{}};
 shrink.onclick=()=>isBar()?leave():enter();
 const open=bar.querySelector('.mbOpen'),_open=open.onclick;open.onclick=async e=>{if(isBar())await leave();if(bar.dataset.kind)_open&&_open(e);else show('home')};
 // 맨 위 아이콘: 어디서든 막대로 줄이기
 const q=document.querySelector('.qicons');if(q){const s2=make('button','⇲','frtab mbq');s2.type='button';s2.title='작은 막대로 줄이기 (재생·녹음·변환 진행을 막대로)';s2.onclick=enter;q.append(s2)}
 const jobText=()=>{for(const id of ['jobStatus','fixStatus','rvInfo','recordStatus','liveStatus']){const t=$(id)?.textContent||'';if(/중…|중\.\.\./.test(t))return t}return ''};
 const capText=()=>{if(rec&&rec.state!=='inactive'){const r=$('live').lastElementChild;return r?.querySelector('.livetext')?.textContent||''}
  const c=document.querySelector('#radio .capbox');return c?.lastElementChild?.textContent||''};
 setInterval(()=>{
  const jt=jobText();job.hidden=!jt;if(jt){job.querySelector('.mbJtxt').textContent=jt.replace(/\s*\(.*?\)\s*$/,'').slice(0,80);const m=jt.match(/(\d[\d:]*)\s*\/\s*(\d[\d:]*)/);
   const v=s=>s.includes(':')?s.split(':').reduce((a,x)=>a*60+Number(x),0):Number(s);jbar.style.width=m?Math.min(100,v(m[1])/Math.max(1,v(m[2]))*100)+'%':'0%'}
  const t=capOn?capText():'';tick.hidden=!t;tick.textContent=t?t.slice(-90):'';
  if(isBar()){bar.hidden=false;if(!miniTarget()){bar.dataset.kind='';bar.querySelector('.mbIcon').textContent='🎙';bar.querySelector('.mbTitle').textContent=jt?'다담노트 · 작업 중':(rec&&rec.state!=='inactive'?'다담노트 · 녹음 중':'다담노트')}}
  bar.classList.toggle('nomedia',!bar.dataset.kind||!miniTarget());
  shrink.textContent=isBar()?'⇱':'⇲';shrink.title=isBar()?'원래 크기로':'창을 작은 막대로 줄이기 (항상 위)';
 },600);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isBar())leave()});
})();

/* ---------- 34. 입력 음량 경고: 너무 작거나 찢어지면 바로 알림 ---------- */
(()=>{
 const buf=new Float32Array(128);let quiet=0,clip=0,n=0,shown='';
 setInterval(()=>{
  if(!(rec&&rec.state==='recording')||!analyser){quiet=clip=n=0;if(shown){shown=''}return}
  analyser.getFloatTimeDomainData(buf);let pk=0,ss=0,c=0;for(const v of buf){const a=Math.abs(v);if(a>pk)pk=a;ss+=v*v;if(a>.97)c++}
  n++;if(pk<.02)quiet++;else quiet=Math.max(0,quiet-2);if(c>2)clip++;
  if(n>=40){ // 약 8초마다 판단
   let msg='';if(quiet>=36)msg=activeMedia()?(isApp?'🔈 재생 소리가 들어오지 않습니다 — 재생 중인지, 음량이 0이 아닌지 확인하세요.':'🔈 공유한 탭에서 소리가 들어오지 않습니다 — 중단 후 다시 REC를 누르고 「이 탭(다담노트)」과 「탭 오디오 공유」를 고르세요.'):'🔈 소리가 거의 들어오지 않습니다 — 마이크를 말하는 사람 가까이(테이블 가운데) 두세요.';else if(clip>=4)msg='🔊 소리가 너무 커서 찢어집니다 — 마이크를 조금 떨어뜨리거나 관리에서 마이크 음량을 「낮게」로.';
   if(msg&&msg!==shown){status('recordStatus',msg);const sec=activeMedia();if(sec)mstatus(sec,msg)}
   shown=msg;quiet=clip=n=0;
  }
 },200);
})();

/* ---------- 35. PC판: 녹음 중에는 절전·노트북 덮개 닫기로 멈추지 않게 ---------- */
(()=>{
 if(!isApp)return;
 const power=on=>fetch('power?on='+(on?1:0)).then(r=>r.json()).catch(()=>({}));
 const _s=$('start').onclick;
 $('start').onclick=async e=>{const was=rec&&rec.state!=='inactive';await _s(e);
  if(!was&&rec&&rec.state!=='inactive'){const r=await power(true);if(r.lid)status('recordStatus','녹음 중에는 노트북 덮개를 닫아도 계속 녹음됩니다 (끝나면 원래 설정으로 돌아갑니다 · 덮개를 닫으면 내장 마이크가 막힐 수 있어 외장 마이크 권장).')}};
 const _t=$('stop').onclick;
 $('stop').onclick=async e=>{try{await _t(e)}finally{if(!(rec&&rec.state!=='inactive'))power(false)}};
 addEventListener('beforeunload',()=>{try{navigator.sendBeacon?.('power?on=0')}catch{}});
})();

/* ---------- 36. 신경망 잡음 제거(RNNoise): 녹음 중 실시간, 48kHz에서 처리한 뒤 기존 흐름(16kHz)으로 넘긴다 ---------- */
(()=>{
 const on=()=>lsGet('dadamRn','1')==='1';window.dadamRnOn=on;
 (()=>{const grid=document.querySelector('.setgrid');if(!grid)return;const cell=make('div',undefined,'setcell');cell.append(make('span','신경망 잡음 제거','sl'));
  const l=make('label',undefined,'check');const c=document.createElement('input');c.type='checkbox';c.checked=on();c.onchange=()=>lsSet('dadamRn',c.checked?'1':'0');
  l.title='RNNoise: 에어컨·웅웅거림·주변 소음을 목소리와 구분해 줄입니다 (녹음 중 실시간, 내 기기 안에서 처리)';l.append(c,document.createTextNode(' RNNoise (마이크 녹음)'));cell.append(l);grid.append(cell)})();
 let wasm=null;
 const loadWasm=async()=>{if(wasm)return wasm;const simd=WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
  wasm=await (await fetch(simd?'rnnoise/rnnoise_simd.wasm':'rnnoise/rnnoise.wasm')).arrayBuffer();return wasm};
 window.dadamRnnoise=async ms=>{
  if(!on())return ms;
  try{
   const bin=await loadWasm(),c=new AudioContext({sampleRate:48000});await c.audioWorklet.addModule('rnnoise/workletProcessor.js');
   const node=new AudioWorkletNode(c,'@sapphi-red/web-noise-suppressor/rnnoise',{processorOptions:{maxChannels:1,wasmBinary:bin.slice(0)}});
   const dst=c.createMediaStreamDestination();c.createMediaStreamSource(ms).connect(node);node.connect(dst);
   X.rn={c,node,ms};return dst.stream;
  }catch(e){status('recordStatus','신경망 잡음 제거를 켜지 못해 기본 방식으로 녹음합니다 ('+e.message+')');return ms}
 };
 const _td=teardown;
 teardown=(...a)=>{try{return _td(...a)}finally{const r=X.rn;X.rn=null;if(r){try{r.node.port.postMessage('destroy')}catch{}try{r.ms.getTracks().forEach(t=>t.stop())}catch{}try{r.c.close()}catch{}}}};
})();

/* ---------- 37. 웹판 전용: 주인 계정으로 로그인했을 때만 DADAM2 바로가기(DA2) ---------- */
(()=>{
 if(isApp)return;
 const add=()=>{
  let em='';try{em=String(JSON.parse(localStorage.getItem('dadam-auth-v1')||'{}').email||'').trim().toLowerCase()}catch{}
  const owner=String(window.DADAM_CONTACT||'').trim().toLowerCase();
  if(!em||!owner||em!==owner||$('da2Link'))return;
  const a=document.createElement('a');a.id='da2Link';a.className='da2';a.href='https://tojidi-debug.github.io/DADAM2';a.target='_blank';a.rel='noopener';a.textContent='DA2';a.title='DADAM2 열기 (새 탭)';
  ($('sideDock')||$('nav-admin').parentElement).append(a);
 };
 add();setInterval(add,3000); // 로그인 직후에도 나타나게
})();

/* ---------- 38. 회의실 정확도(PC판): 녹음 후 자동 정밀 변환 + 화자 정리 + 마이크 고르기 ---------- */
(()=>{
 const LS=(k,d)=>lsGet(k,d);
 window.dadamDiarOn=()=>LS('dadamDiar','1')==='1';
 Object.defineProperty(window,'DADAM_FILE_MODEL',{get:()=>LS('dadamFileModel','turbo'),configurable:true});
 const grid=document.querySelector('.setgrid');
 const chk=(label,key,def,title)=>{const l=make('label',undefined,'check');const c=document.createElement('input');c.type='checkbox';c.checked=LS(key,def)==='1';c.onchange=()=>lsSet(key,c.checked?'1':'0');l.title=title;l.append(c,document.createTextNode(' '+label));return l};
 if(grid&&!isApp){const cell=make('div',undefined,'setcell');cell.append(make('span','녹음 후 정리','sl'));cell.append(chk('자동 정밀 변환','dadamAuto','1','녹음을 마치면 전체 원본을 다시 받아써 실시간 초안을 바꿉니다 (이 브라우저에 음성 인식 모델이 준비돼 있을 때만, 이전 초안은 보관)'));grid.append(cell)}
 if(grid&&isApp){
  const cell=make('div',undefined,'setcell');cell.append(make('span','녹음 후 정리','sl'));
  const box=make('div',undefined,'setctl');box.style.gap='10px';
  box.append(chk('자동 정밀 변환','dadamAuto','1','녹음을 마치면 전체 원본을 다시 정밀하게 받아써 실시간 초안을 바꿉니다 (이전 초안은 보관)'),
   chk('화자 정리','dadamDiar','1','전체 음성에서 목소리를 비교해 누가 말했는지 다시 정리합니다'));
  const sel=document.createElement('select');sel.title='정밀 변환 모델';sel.style.maxWidth='110px';
  for(const [v,t] of [['small','빠르게'],['turbo','정확하게(느림)']]){const o=document.createElement('option');o.value=v;o.textContent=t;sel.append(o)}
  sel.value=LS('dadamFileModel','turbo');sel.onchange=()=>lsSet('dadamFileModel',sel.value);box.append(sel);
  cell.append(box);grid.append(cell);
 }
 // 마이크 고르기: 회의실 외장·무선 마이크가 있으면 그것으로 녹음
 if(grid&&navigator.mediaDevices?.enumerateDevices){
  const cell=make('div',undefined,'setcell');const id='micPick';const lb=make('label','마이크','sl');lb.htmlFor=id;cell.append(lb);
  const sel=document.createElement('select');sel.id=id;sel.title='녹음할 마이크 (외장·회의용 마이크가 있으면 고르세요)';
  const fill=async()=>{const cur=LS('dadamMic','');let ds=[];try{ds=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'&&d.deviceId!=='default'&&d.deviceId!=='communications')}catch{}
   sel.textContent='';const o0=document.createElement('option');o0.value='';o0.textContent='기본 마이크';sel.append(o0);
   ds.forEach((d,i)=>{const o=document.createElement('option');o.value=d.deviceId;o.textContent=d.label||('마이크 '+(i+1));sel.append(o)});
   sel.value=ds.some(d=>d.deviceId===cur)?cur:''};
  fill();sel.onfocus=fill;navigator.mediaDevices.addEventListener?.('devicechange',fill);
  sel.onchange=()=>lsSet('dadamMic',sel.value);cell.append(sel);grid.append(cell);
  const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia=c=>{const mic=LS('dadamMic','');
   if(!mic||!c||!c.audio||c.video)return gum(c);
   const c2={...c,audio:{...(typeof c.audio==='object'?c.audio:{}),deviceId:{exact:mic}}};
   return gum(c2).catch(e=>{if(e&&(e.name==='OverconstrainedError'||e.name==='NotFoundError')){status('recordStatus','고른 마이크를 찾지 못해 기본 마이크로 녹음합니다.');return gum(c)}throw e})};
 }
 // 녹음 후 자동 정밀 변환 (PC판 · 로컬 AI · 마이크 회의 녹음)
 const _t=$('stop').onclick;
 $('stop').onclick=async e=>{
  const p=recP;await _t(e);
  try{
   if(!(isApp?nativeAsr?.ready:(typeof whisperReady!=='undefined'&&whisperReady))||!p||p!==current||p.mediaKind||p.textOnly||p.soundOnly||!(p.blob?.size>44)||LS('dadamAuto','1')!=='1'||$('provider').value!=='local'||!p.segments.length)return; // 웹판: 이 브라우저에 음성 인식 모델이 이미 준비된 경우만(새로 내려받지 않음)
   // 녹음 중 손댄 것(문장 수정·✓확인·번역·표시·화자 이름 변경)이 있으면 자동 교체하지 않는다 (v0.4.6 검토 반영)
   const DEF=/^(질의자|답변자|화자|발언자|Q|A|미지정|화자 미지정|확인필요)\s*\d*$/;
   const touched=p.segments.some(s=>s.edited||s.checked||(s.tr&&String(s.tr).trim())||s.mark||s.star)||p.speakers.some(sp=>p.segments.some(s=>s.speaker===sp.id)&&!DEF.test(sp.name));
   if(touched)return status('jobStatus','녹음 중 고친 문장·확인 표시·화자 이름 등이 있어 자동 정밀 변환은 하지 않았습니다. 필요하면 「🎯 원본 기반 AI 재검토」를 누르세요 (교체 전에 묻습니다).');
   window.dadamAutoReplace=true;
   try{await runAI('transcribe',$('convert'),'jobStatus')}finally{window.dadamAutoReplace=false}
   const n=p.diarInfo?.n;status('jobStatus','정밀 변환 완료'+(n?' · 화자 '+n+'명으로 정리':'')+' · 실시간 초안은 이전 초안으로 보관했습니다. 원본과 대조해 주세요.');
  }catch(x){status('jobStatus','정밀 변환 실패: '+x.message+' · 실시간 초안을 유지합니다.')}
 };
})();

/* ---------- 39. 웹판 화자 정리: 받아쓰기 후 브라우저 안(WebAssembly)에서 목소리를 비교 (모델 약 42MB, 최초 1회 내려받아 브라우저가 보관) ---------- */
(()=>{
 if(isApp||!window.Worker)return;
 const grid=document.querySelector('.setgrid');
 window.dadamDiarOn=()=>lsGet('dadamDiar','1')==='1';
 if(grid){const cell=make('div',undefined,'setcell');cell.append(make('span','화자 정리','sl'));const l=make('label',undefined,'check');const c=document.createElement('input');c.type='checkbox';c.checked=window.dadamDiarOn();c.onchange=()=>lsSet('dadamDiar',c.checked?'1':'0');
  l.title='파일 변환·재검토 뒤 전체 음성에서 목소리를 비교해 누가 말했는지 정리합니다 (내 기기 안에서 처리, 최초 1회 약 42MB)';l.append(c,document.createTextNode(' 목소리로 화자 구분'));cell.append(l);grid.append(cell)}
 let w=null;
 window.dadamWebDiar=(pcm,n,th)=>new Promise((res,rej)=>{
  if(!w)w=new Worker('diar/diar-worker.js');
  const f=new Float32Array(pcm.length);for(let i=0;i<pcm.length;i++)f[i]=pcm[i]/32768;
  const done=d=>{w.onmessage=null;w.onerror=null;d&&!d.error?res(d):rej(new Error(d?.error||'화자 정리 실패'))};
  w.onmessage=e=>done(e.data);w.onerror=e=>{done({error:e.message});try{w.terminate()}catch{}w=null};
  w.postMessage({pcm:f,n,th},[f.buffer]);
 });
})();

/* ---------- 40. 금액 표기 통일: 말로 한 금액(삼천구백오십만 원, 12억 3천만 원, 3,950만원)을 숫자로 — 내 기기 안에서 바로 바꾼다(외부 전송 없음) ---------- */
(()=>{
 const HD={영:0,공:0,일:1,이:2,삼:3,사:4,오:5,육:6,륙:6,칠:7,팔:8,구:9},SU={십:10,백:100,천:1000},BU={만:1e4,억:1e8,조:1e12};
 const parse=str=>{let total=0,sec=0,cur=null,any=false;const toks=str.replace(/\s+/g,'').match(/[0-9][0-9,]*(?:\.[0-9]+)?|./g)||[];
  for(const t of toks){if(/^[0-9]/.test(t)){if(cur!==null)return null;cur=parseFloat(t.replace(/,/g,''));any=true}
   else if(t in HD){if(cur!==null)return null;cur=HD[t];any=true}
   else if(t in SU){sec+=(cur===null?1:cur)*SU[t];cur=null;any=true}
   else if(t in BU){const v=sec+(cur===null?0:cur);total+=(v||1)*BU[t];sec=0;cur=null;any=true}
   else return null}
  if(!any)return null;return total+sec+(cur||0)};
 const UNITS={won:[1,'원'],k:[1e3,'천원'],w:[1e4,'만원'],m:[1e6,'백만원'],e:[1e8,'억원']};
 const smart=v=>{ // 알아서: 심사·감리에서 말하는 방식대로 (5억원 · 1,234.56백만원 · 삼백만원 · 12백만원 · 3,950만원 · 897,000원)
  const kd=['','이','삼','사','오','육','칠','팔','구'];
  if(v>=1e8&&v%1e8===0)return (v/1e8).toLocaleString('ko-KR')+'억원';
  if(v>=1e8)return (Math.round(v/1e4)/100).toLocaleString('ko-KR',{maximumFractionDigits:2})+'백만원';
  if(v>=1e6&&v%1e6===0){const x=v/1e6;return (x<=9?kd[x-1]:x.toLocaleString('ko-KR'))+'백만원'}
  if(v>=1e4&&v%1e4===0)return (v/1e4).toLocaleString('ko-KR')+'만원';
  return Math.round(v).toLocaleString('ko-KR')+'원'};
 const spoken=v=>{ // 말한 그대로(억·만 단위 유지, 한글 숫자만 아라비아 숫자로): 삼천구백오십만 원 → 3,950만원, 십이억 삼천사백오십육만 원 → 12억 3,456만원
  v=Math.round(v);const a=Math.floor(v/1e8),b=Math.floor(v%1e8/1e4),c=v%1e4,o=[];
  if(a)o.push(a.toLocaleString('ko-KR')+'억');if(b)o.push(b.toLocaleString('ko-KR')+'만');if(c||!o.length)o.push(c.toLocaleString('ko-KR'));
  return o.join(' ')+'원'};
 const fmt=(v,u)=>{if(u==='spoken')return spoken(v);if(u==='smart')return smart(v);if(u==='auto')u=v>=1e8?'e':'m';const [d,n]=UNITS[u]||UNITS.m;let x=v/d;x=Math.round(x*1000)/1000;if(u==='m'&&v>=1e8&&v%1e8===0)return (v/1e8).toLocaleString('ko-KR')+'억원'; /* 딱 떨어지는 억 단위는 억원으로 */if(u==='m'&&Number.isInteger(x)&&x>=1&&x<=9)return ['','이','삼','사','오','육','칠','팔','구'][x-1]+n; /* 한 자리면 말하듯이: 백만원·이백만원·삼백만원 */return x.toLocaleString('ko-KR',{maximumFractionDigits:3})+n};
 const RE=/(?<![가-힣0-9.,])((?:[0-9][0-9,]*(?:\.[0-9]+)?|[영공일이삼사오육륙칠팔구십백천만억조])(?:\s?(?:[0-9][0-9,]*(?:\.[0-9]+)?|[영공일이삼사오육륙칠팔구십백천만억조]))*)\s?원(?!인|칙|장|래|본|리|고|격|활|형|소|문|어|산|천|주|아|예|반|유|생|탁|조|통|룸|두|피|숙)/g; // 뒤에 '원인·원칙·원장·원래' 같은 낱말이면 금액이 아니다
 const conv=(t,u)=>String(t).replace(RE,(all,num)=>{
  let pre='',body=num;
  for(let k=0;k<3;k++){ // '이 3천만 원'처럼 앞 낱말(이·그 등)이 붙어 잡히면 앞에서 한 글자씩 떼고 다시 읽는다
   if(/[0-9십백천만억조]/.test(body)){const v=parse(body);if(v!==null&&isFinite(v)&&v>=10)return pre+fmt(v,u)}
   const m=body.match(/^([영공일이삼사오육륙칠팔구]\s?)(.+)$/);if(!m)break;pre+=m[1];body=m[2]}
  return all});
 const unit=()=>lsGet('dadamAmt','spoken'); // 기본: 말한 그대로 숫자로 (단위는 바꾸지 않음)
 window.dadamAmtConv=conv;
 window.dadamAmt=t=>unit()==='off'?t:conv(t,unit());
 const grid=document.querySelector('.setgrid');
 if(grid){const cell=make('div',undefined,'setcell');const lb=make('label','금액 표기','sl');lb.htmlFor='amtUnit';cell.append(lb);
  const sel=document.createElement('select');sel.id='amtUnit';sel.title='말로 한 금액을 숫자로 적습니다. 기본은 말한 단위 그대로 (예: 삼천구백오십만 원 → 3,950만원)';
  for(const [v,t] of [['spoken','말한 그대로 (3,950만원)'],['smart','알아서 (억·백만·만원)'],['m','X,XXX백만원'],['e','X,XXX억원'],['w','X,XXX만원'],['k','X,XXX천원'],['won','X,XXX원'],['off','바꾸지 않음']]){const o=document.createElement('option');o.value=v;o.textContent=t;sel.append(o)}
  sel.value=unit();sel.onchange=()=>lsSet('dadamAmt',sel.value);cell.append(sel);grid.append(cell)}
})();

/* ---------- 41. 녹음 중 실시간 스크립트 따라가기: 지금 적히는 줄(맨 아래)이 늘 보이게. 직접 스크롤하면 6초 동안은 따라가지 않는다 ---------- */
(()=>{
 let userAt=0;const mark=()=>{userAt=Date.now()};
 for(const ev of ['wheel','touchmove','keydown','mousedown'])addEventListener(ev,e=>{if(ev==='mousedown'&&!e.target.closest?.('#live,.liveCard,#liveCard'))return;mark()},{passive:true});
 setInterval(()=>{
  try{if(!(rec&&rec.state==='recording'))return;const card=$('liveCard'),box=$('live');if(!card||card.hidden||!box)return;
   if(Date.now()-userAt<6000)return;
   if(box.scrollHeight-box.scrollTop-box.clientHeight>4)box.scrollTop=box.scrollHeight; // 목록 안: 맨 아래로
   const r=card.getBoundingClientRect(),mini=document.querySelector('#miniBar:not([hidden])'),cover=mini?mini.getBoundingClientRect().height+12:0,bottom=innerHeight-cover;
   if(r.bottom>bottom+4&&r.top>-r.height)window.scrollBy({top:Math.min(r.bottom-bottom+8,r.top-70),behavior:'smooth'}); // 화면: 카드 아랫부분(지금 받아쓰는 줄)이 보이게
  }catch(e){}
 },800);
})();

/* ---------- 42. 문답: 제목에 '문답'이 있으면 이미 만든 스크립트도 질의자N→Q, 답변자N→A로 합쳐 적는다 ---------- */
(()=>{
 const qaApply=p=>{if(!p||!qaMode(p)||!p.speakers?.length)return false;let ch=false;
  const pick=(nm,role)=>{let s=p.speakers.find(x=>x.name===nm);if(!s){s={id:uid(),name:nm,role};p.speakers.push(s)}return s};
  for(const seg of p.segments||[]){const sp=p.speakers.find(x=>x.id===seg.speaker);if(!sp)continue;
   const to=/^질의자\s*\d*$/.test(sp.name)?'Q':/^답변자\s*\d*$/.test(sp.name)?'A':null;if(to){seg.speaker=pick(to,to==='Q'?'question':'answer').id;ch=true}}
  if(ch){p.speakers=p.speakers.filter(s=>p.segments.some(g=>g.speaker===s.id));save(p).catch(()=>{})}return ch};
 window.dadamQaApply=qaApply;
 const _rr=renderReview;renderReview=(...a)=>{qaApply(current);return _rr(...a)};
 const _rl=renderLive;renderLive=p=>{if(qaApply(p)){$('live').textContent='';liveRendered=0}return _rl(p)};
})();

/* ---------- 43. PC판 파일 불러오기: 최근에 저장·불러온 폴더(없으면 설치 폴더\RECORDING)부터 열고, 파일은 복사하지 않고 그 자리에서 읽는다 ---------- */
(()=>{
 if(!isApp)return;
 const _lb=linkedBlob;
 linkedBlob=async p=>{if(p?.localPath){try{const r=await fetch('file?path='+encodeURIComponent(p.localPath));if(r.ok)return await r.blob();const j=await r.json().catch(()=>({}));notice(j.error||'원본 파일을 열지 못했습니다.')}catch(e){}return null}return _lb(p)};
 $('importBtn').onclick=async()=>{
  if(audioBusy||saving||(rec&&rec.state!=='inactive'))return;
  let r;try{r=await (await fetch('pick')).json()}catch(e){return status('recordStatus','파일 선택 창을 열지 못했습니다.')}
  if(!r||r.canceled)return;if(r.error)return status('recordStatus',r.error);
  audioBusy=true;buttons(false);let ok=false;
  try{
   const blob=await (await fetch('file?path='+encodeURIComponent(r.path))).blob(),f=new File([blob],r.name);
   if(isScriptFile(f)){audioBusy=false;buttons(false);return importScript(f)}
   current=newProject(f,r.name,0);current.localPath=r.path;current.linked=true;await save();activate();await history();
   status('recordStatus','내 PC의 원본 파일을 그 자리에서 씁니다 (복사하지 않음): '+r.path);ok=true;
  }catch(x){status('recordStatus','불러오기 실패: '+x.message)}
  audioBusy=false;buttons(false);if(ok)await runAI('transcribe',$('convert'),'jobStatus');
 };
 // 안내 문구의 저장 위치를 실제 폴더로
 fetch('recdir').then(r=>r.json()).then(j=>{window.DADAM_REC_DIR=j.path}).catch(()=>{});
})();

/* ---------- 44. 웹판 유튜브: 목록은 새 탭에서 고르고, 고른 영상은 바로보기 화면에서 재생 (링크 복사 후 돌아오면 자동, 끌어다 놓기도 됨) ---------- */
(()=>{
 if(isApp)return;const sec=$('youtube');if(!sec)return;
 let last='';
 const play=u=>{u=String(u||'').trim().split(/\s/)[0];if(!ytEmbed(u)||u===last)return false;last=u;openSite('youtube',u,'');return true};
 const box=sec.querySelector('.viewerbox');
 if(box){box.addEventListener('dragover',e=>{e.preventDefault()});box.addEventListener('drop',e=>{e.preventDefault();play(e.dataTransfer.getData('text/uri-list')||e.dataTransfer.getData('text/plain'))})}
 addEventListener('focus',async()=>{ // 유튜브 탭에서 영상 링크를 복사하고 돌아오면 바로 재생
  if(sec.hidden||!navigator.clipboard?.readText)return;
  try{const t=await navigator.clipboard.readText();if(play(t))mstatus(sec,'복사한 영상을 바로보기 화면에서 재생합니다.')}catch(e){}
 });
})();

/* ---------- 45. v0.4.2: 녹음 MP3 저장 · 여러 파일 한꺼번에 받아쓰기 · DADAM Memory 위치(공통 메모리 폴더) ---------- */
(()=>{
 const grid=document.querySelector('.setgrid');
 // 녹음 파일 형식
 if(grid){const cell=make('div',undefined,'setcell');const lb=make('label','녹음 파일','sl');lb.htmlFor='recFmt';cell.append(lb);
  const sel=document.createElement('select');sel.id='recFmt';sel.title='저장·내려받는 녹음 파일 형식 (받아쓰기 정확도와는 상관없음)';
  for(const [v,t] of [['mp3','MP3 (작게)'],['wav','WAV (원음)']]){const o=document.createElement('option');o.value=v;o.textContent=t;sel.append(o)}
  sel.value=recFmt();sel.onchange=()=>lsSet('dadamRecFmt',sel.value);cell.append(sel);grid.append(cell)}
 // 원본 내려받기: MP3 설정이면 줄여서 (wav 원본인 경우만)
 const _da=downloadAudio;
 downloadAudio=async()=>{if(!current)return notice('음성 원본을 먼저 선택하세요.');
  const b=current.blob;if(recFmt()!=='mp3'||!b||!/\.wav$/i.test(current.name||'')&&b.type!=='audio/wav')return _da();
  try{notice('MP3로 줄이는 중…');const buf=await b.arrayBuffer(),dv=new DataView(buf);let rate=16000,off=44;
   if(String.fromCharCode(...new Uint8Array(buf,0,4))==='RIFF'){rate=dv.getUint32(24,true);for(let i=12;i<Math.min(buf.byteLength,4096)-8;){const id=String.fromCharCode(...new Uint8Array(buf,i,4)),sz=dv.getUint32(i+4,true);if(id==='data'){off=i+8;break}i+=8+sz}}
   const mp3=await toMp3(buf.slice(off,off+((buf.byteLength-off)&~1)),rate);download(mp3,String(current.name).replace(/\.\w+$/,'')+'.mp3');notice('MP3로 내려받았습니다.')}
  catch(e){notice('MP3 변환 실패: '+e.message+' · 원음(wav)으로 내려받습니다.');_da()}};
 // 여러 파일 한꺼번에: 화면에 파일을 끌어다 놓거나, 불러오기 창에서 여러 개 고르면 차례로 받아쓴다
 // v0.4.5: 파일마다 진행 상태(대기·받아쓰는 중·완료·실패)를 보여 주고, 실패한 파일은 「다시」로 다시 받아쓴다
 const queue=[],all=[];let running=false,now=null;
 const qp=make('div',undefined,'qpanel');qp.hidden=true;$('history')?.parentElement?.insertBefore(qp,$('history').previousElementSibling?.classList?.contains('hsearch')?$('history').previousElementSibling:$('history'));
 const ST={wait:['대기','qs-wait'],run:['받아쓰는 중','qs-run'],ok:['완료','qs-ok'],fail:['실패','qs-fail']};
 const paintQ=()=>{qp.hidden=!all.length;qp.replaceChildren();if(!all.length)return;
  const done=all.filter(x=>x.st==='ok').length,head=make('div',undefined,'qhead');head.append(make('strong','여러 파일 받아쓰기 '+done+'/'+all.length));
  const cl=make('button','✕','compact outline');cl.type='button';cl.title='목록 닫기 (진행 중인 파일은 계속)';cl.onclick=()=>{for(let i=all.length-1;i>=0;i--)if(all[i].st==='ok'||all[i].st==='fail')all.splice(i,1);paintQ()};head.append(cl);qp.append(head);
  for(const it of all){const r=make('div',undefined,'qrow');const [t,c]=ST[it.st];const pct=it.st==='run'?(String(it.msg||'').match(/(\d{1,3})\s*%/)||[])[1]:null;
   const ring=make('span','','qring '+c+(it.st==='run'&&!pct?' indet':''));if(pct)ring.style.setProperty('--p',pct);ring.title=t;
   r.append(ring,make('span',it.name,'qname'),make('span',(pct?pct+'% ':'')+t+(it.st!=='wait'&&it.msg&&it.st!=='run'?' · '+it.msg:''),'qmsg '+c));
   if(it.st==='fail'){const b=make('button','다시','compact outline');b.type='button';b.onclick=()=>{it.st='wait';it.msg='';queue.push(it);paintQ();runQueue()};r.append(b)}
   if(it.st==='ok'&&it.pid){const b=make('button','열기','compact outline');b.type='button';b.onclick=async()=>{const p=await store('projects','get',it.pid);if(!p)return;p.blob=await store('audio','get',p.id)||await linkedBlob(p)||new Blob([]);current=p;activate();show('review')};r.append(b)}
   qp.append(r)}};
 new MutationObserver(()=>{if(now){now.msg=$('jobStatus').textContent;paintQ()}}).observe($('jobStatus'),{childList:true,characterData:true,subtree:true});
 async function runQueue(){if(running)return;running=true;
  while(queue.length){const it=queue.shift();if(rec&&rec.state!=='inactive'){queue.unshift(it);break}
   it.st='run';it.msg='';now=it;paintQ();
   try{status('recordStatus','여러 파일 받아쓰기 · 남은 '+(queue.length+1)+'개 · '+it.name);
    if(isScriptFile(it.file)){await importScript(it.file);it.st='ok';it.pid=current?.id;continue}
    if(it.path){current=newProject(it.file,it.name,0);current.localPath=it.path;current.linked=true;await save();activate();await history()}
    else await addAudio(it.file,it.name,0,it.handle||null);
    const p=current;window.dadamAutoReplace=true;try{await runAI('transcribe',$('convert'),'jobStatus')}finally{window.dadamAutoReplace=false}
    it.pid=p?.id;if(p?.segments?.some(s=>s.text?.trim()&&!/^\[/.test(s.text))){it.st='ok';it.msg='발언 '+p.segments.length}else{it.st='fail';it.msg=($('jobStatus').textContent||'받아쓴 내용이 없습니다').slice(0,80)}
   }catch(e){it.st='fail';it.msg=e.message.slice(0,80);status('recordStatus','건너뜀: '+it.name+' — '+e.message)}
   finally{now=null;paintQ()}}
  running=false;const f=all.filter(x=>x.st==='fail').length;status('recordStatus','여러 파일 받아쓰기 끝'+(f?' · 실패 '+f+'개는 목록의 「다시」로 다시 받아쓸 수 있습니다':' · 「최근 회의 기록」에서 하나씩 확인하세요.'))}
 window.dadamQueue=items=>{for(const x of items){x.st='wait';x.msg='';all.push(x);queue.push(x)}paintQ();runQueue()};
 // 휴대폰 등 파일 선택 창이 없는 브라우저: 여러 개 고르면 같은 진행 목록(진행률·실패 시 다시)으로 받아쓴다
 {const fi=$('file');if(fi){fi.multiple=true;const one=fi.onchange;fi.onchange=e=>{const fs=[...(e.target.files||[])];if(fs.length>1){e.target.value='';window.dadamQueue(fs.map(f=>({file:f,name:f.name})))}else return one?.(e)}}}
 const AUD=/\.(mp3|m4a|wav|wma|aac|flac|ogg|amr|webm|mp4|mov|mkv|3gp|json|txt)$/i;
 addEventListener('dragover',e=>{if([...(e.dataTransfer?.types||[])].includes('Files'))e.preventDefault()});
 addEventListener('drop',async e=>{const fs=[...(e.dataTransfer?.files||[])].filter(f=>AUD.test(f.name));if(!fs.length)return;
  if(e.target.closest?.('.viewerbox'))return;e.preventDefault();
  if(audioBusy||saving||(rec&&rec.state!=='inactive'))return notice('녹음·처리 중에는 파일을 넣을 수 없습니다.');
  show('home');window.dadamQueue(fs.map(f=>({file:f,name:f.name})))});
 // 불러오기 창: 여러 개 고르기
 if(isApp){
  const one=$('importBtn').onclick;
  $('importBtn').onclick=async()=>{
   if(audioBusy||saving||(rec&&rec.state!=='inactive'))return;
   let r;try{r=await (await fetch('pick?multi=1')).json()}catch(e){return one()}
   if(!r||r.canceled)return;if(r.error)return status('recordStatus',r.error);
   const list=r.files||(r.path?[r]:[]);const items=[];
   for(const x of list){try{const blob=await (await fetch('file?path='+encodeURIComponent(x.path))).blob();items.push({file:new File([blob],x.name),name:x.name,path:x.path})}catch(e){}}
   if(items.length)window.dadamQueue(items)};
 }else if(window.showOpenFilePicker){
  $('importBtn').onclick=async()=>{
   if(audioBusy||saving||(rec&&rec.state!=='inactive'))return;
   let hs;try{const dir=await store('settings','get','audioDir').catch(()=>null);hs=await showOpenFilePicker({id:'dadam-audio',multiple:true,...(dir?{startIn:dir}:{}),types:[{description:'음성·영상·스크립트 파일',accept:{'audio/*':['.mp3','.m4a','.wav','.wma','.opus','.aac','.flac','.ogg','.oga','.amr','.webm'],'video/*':['.mp4','.mov','.mkv','.3gp','.wmv','.avi'],'application/json':['.json'],'text/plain':['.txt']}}]})}catch(e){return}
   const items=[];for(const h of hs){const f=await h.getFile();items.push({file:f,name:f.name,handle:h})}
   window.dadamQueue(items)};
 }
 // DADAM Memory 위치(PC판): 여러 AI가 함께 보는 공통 메모리 폴더(예: Google Drive 동기화 폴더)로 바꿀 수 있다
 if(isApp&&grid){const cell=make('div',undefined,'setcell');cell.append(make('span','메모리 위치','sl'));
  const btn=make('button','폴더 선택','compact outline');btn.type='button';const info=make('span','','memwhere');info.style.cssText='font-size:11px;color:#667;margin-left:6px;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;vertical-align:middle';
  const show=()=>fetch('memory').then(r=>r.json()).then(j=>{info.textContent=j.path||'';info.title=j.path||''}).catch(()=>{});
  btn.title='DADAM_MEMORY.md(전문용어·교정 이력)를 둘 폴더. 다른 AI와 같이 쓰는 공통 메모리 폴더를 고르면 같은 용어 사전을 함께 씁니다. 조사자료는 넣지 마세요.';
  btn.onclick=async()=>{try{const j=await (await fetch('memdir',{method:'POST'})).json();if(j.path){const m=await (await fetch('memory')).json().catch(()=>({}));if(m.text)await loadMem();else await saveMem();show();notice('메모리 위치: '+j.path+(m.text?' (그 폴더의 메모리를 불러왔습니다)':' (지금 메모리를 그 폴더에 저장했습니다)'))}}catch(e){notice('폴더를 바꾸지 못했습니다.')}};
  cell.append(btn,info);grid.append(cell);show()}
})();

/* ---------- 46. v0.4.3: 회의자료로 용어 힌트 · 무음 건너뛰고 듣기 · (PC) 유튜브 음성 받아 정밀 변환 ---------- */
// 회의자료(문서)에서 회사명·계정과목·약어·자주 나온 말을 뽑아 이번 회의 받아쓰기·교정 힌트로 쓴다. 자료는 이 기기 안에서만 읽는다.
const MT_STOP=new Set('그리고 그러나 하지만 또는 및 등의 대한 관련 경우 해당 다음 이상 이하 기준 내용 사항 여부 현재 당기 전기 합계 소계 기타 금액 단위 원 천원 백만원 억원 주석 참조 위의 아래 각각 따라 위하여 대하여 있는 없는 하는 되는 한다 있다 없다 된다 이다 같은 다른 모든 일부 회사 당사 년도 분기 반기 연도 페이지 별첨 첨부 목차'.split(' '));
const MT_ACC=/(?:채권|채무|부채|자산|충당금|충당부채|손실|이익|비용|수익|차손|차익|사채|자본금|잉여금|원가|매출|대여금|차입금|선급금|미수금|미지급금|보증금|평가손익|처분손익|법인세|감가상각비|상각비|재고자산|투자주식|파생상품|리스부채|사용권자산|영업권|무형자산|유형자산)$/;
function meetTermsFrom(text){
 const t=String(text||'').replace(/\s+/g,' '),cnt=new Map(),pri=new Map(),add=(w,p=1)=>{w=w.trim().replace(/^[\s·,.()\[\]]+|[\s·,.()\[\]]+$/g,'');if(p>=4){const m=w.match(/^(.{2,}?)(와의|과의|에서|으로|의|와|과|은|는|이|가|을|를|에|로|도)$/);if(m&&(m[2].length>1||t.split(m[1]).length>2))w=m[1]} /* 조사는 떼되, '에스케이'처럼 이름 끝 글자는 다른 곳에도 그 이름이 나올 때만 */if(w.length<2||w.length>20||MT_STOP.has(w)||/^\d/.test(w))return;cnt.set(w,(cnt.get(w)||0)+1);pri.set(w,Math.max(pri.get(w)||0,p))};
 for(const m of t.matchAll(/(?:㈜|\(주\)|주식회사)\s?([가-힣A-Za-z0-9&]{2,15})/g))add(m[1],5);
 for(const m of t.matchAll(/([가-힣A-Za-z0-9&]{2,15})\s?(?:㈜|\(주\)|주식회사)/g))add(m[1],5);
 for(const m of t.matchAll(/([가-힣]{2,10}(?:회계법인|법무법인|은행|증권|캐피탈|보험|공사|공단|위원회|감독원|거래소))/g))add(m[1],4);
 for(const m of t.matchAll(/\b([A-Z][A-Za-z0-9&\-]{1,11})\b/g))if(/[A-Z].*[A-Z0-9]/.test(m[1])&&!/^(PAGE|NOTE|TOTAL)$/i.test(m[1]))add(m[1],3);
 for(const m of t.matchAll(/[가-힣]{2,12}/g)){const w=m[0];if(MT_ACC.test(w))add(w,3);else if(w.length>=3)add(w,0)}
 return [...cnt].filter(([w,c])=>(pri.get(w)||0)>0||c>=3).sort((a,b)=>(pri.get(b[0])*3+Math.min(b[1],10))-(pri.get(a[0])*3+Math.min(a[1],10))).map(x=>x[0]).filter((w,i,a)=>!a.some((o,j)=>j<i&&o.includes(w)&&o.length<=w.length+3)).slice(0,40);
}
async function zipTexts(buf,want){ // .docx·.xlsx·.pptx·.hwpx 안의 XML에서 글자만 꺼낸다 (외부 라이브러리 없이)
 const dv=new DataView(buf),u8=new Uint8Array(buf);let e=u8.length-22;while(e>=0&&dv.getUint32(e,true)!==0x06054b50)e--;if(e<0)throw new Error('문서 형식을 읽지 못했습니다');
 const n=dv.getUint16(e+10,true);let off=dv.getUint32(e+16,true);const out=[],td=new TextDecoder();
 for(let i=0;i<n&&dv.getUint32(off,true)===0x02014b50;i++){
  const method=dv.getUint16(off+10,true),csize=dv.getUint32(off+20,true),nl=dv.getUint16(off+28,true),xl=dv.getUint16(off+30,true),cl=dv.getUint16(off+32,true),lho=dv.getUint32(off+42,true),name=td.decode(u8.subarray(off+46,off+46+nl));off+=46+nl+xl+cl;
  if(!want.test(name))continue;const st=lho+30+dv.getUint16(lho+26,true)+dv.getUint16(lho+28,true),data=u8.subarray(st,st+csize);
  let x;if(method===0)x=td.decode(data);else if(method===8)x=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();else continue;
  out.push([...x.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g)].map(m=>m[1]).join(' ').replace(/&#(\d+);/g,(m,d)=>String.fromCodePoint(+d)).replace(/&#x([\da-f]+);/gi,(m,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'"));
 }
 return out.join('\n');
}
let pdfLib=null;
async function pdfText(buf){
 if(!pdfLib){pdfLib=await import('./pdfjs/pdf.min.mjs');pdfLib.GlobalWorkerOptions.workerSrc=new URL('./pdfjs/pdf.worker.min.mjs',location.href).href}
 const doc=await pdfLib.getDocument({data:new Uint8Array(buf),cMapUrl:new URL('./pdfjs/cmaps/',location.href).href,cMapPacked:true,isEvalSupported:false}).promise;let s='';
 for(let i=1;i<=Math.min(doc.numPages,60);i++){const c=await (await doc.getPage(i)).getTextContent();s+=c.items.map(x=>x.str).join(' ')+'\n'}
 return s;
}
async function docText(f){
 const n=f.name.toLowerCase(),buf=await f.arrayBuffer();
 if(/\.(txt|md|csv|tsv|json)$/.test(n))return new TextDecoder().decode(buf);
 if(n.endsWith('.pdf'))return pdfText(buf);
 if(n.endsWith('.docx'))return zipTexts(buf,/^word\/(document|footnotes|endnotes)\.xml$/);
 if(n.endsWith('.xlsx'))return zipTexts(buf,/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/);
 if(n.endsWith('.pptx'))return zipTexts(buf,/^ppt\/slides\/slide\d+\.xml$/);
 if(n.endsWith('.hwpx'))return zipTexts(buf,/^Contents\/section\d+\.xml$/);
 throw new Error(f.name+': 이 형식은 아직 못 읽습니다 (한글은 .hwpx로 저장하면 됩니다)');
}
(()=>{
 // ① 회의자료 → 용어 힌트: 다음에 만드는 회의(녹음·파일 받아쓰기)에 붙고, 그 회의의 재검토·교정에도 계속 쓴다
 let pend=[];try{pend=JSON.parse(lsGet('dadamMeetTerms','[]'))||[]}catch(e){}
 window.dadamMeetTerms=()=>current?.terms?.length?current.terms:pend;
 const _np=newProject;newProject=(...a)=>{const p=_np(...a);if(pend.length)p.terms=[...pend];return p};
 const title=$('title');if(!title)return;
 const box=make('div',undefined,'mtline'),btn=make('button','📎 참고자료 (정확성↑)','compact outline');btn.type='button';btn.title='회의 참고자료(PDF·워드·엑셀·파워포인트·한글 hwpx·txt)를 고르면 회사명·계정과목·약어를 뽑아 받아쓰기 정확도를 높이는 데만 씁니다.\n🔒 파일은 원래 있던 자리에서 이 PC가 읽기만 하고, 복사·업로드·공유하지 않습니다. AI 모델(외부)로도 보내지 않습니다. 남는 것은 뽑은 용어 목록뿐이며 ✕로 지울 수 있습니다.';
 const info=make('span','','mtinfo'),clr=make('button','✕','compact outline');clr.type='button';clr.title='회의자료 용어 지우기';
 const inp=document.createElement('input');inp.type='file';inp.multiple=true;inp.hidden=true;inp.accept='.pdf,.docx,.xlsx,.pptx,.hwpx,.txt,.md,.csv';
 const paint=()=>{info.textContent=pend.length?'용어 '+pend.length+'개':'';info.title=pend.length?'참고자료에서 뽑은 용어 (이 PC 받아쓰기에만 사용): '+pend.join(', '):'';clr.hidden=!pend.length};
 btn.onclick=()=>inp.click();
 clr.onclick=()=>{pend=[];window.dadamMat=[];lsSet('dadamMeetTerms','[]');paint()};
 inp.onchange=async()=>{const fs=[...inp.files];inp.value='';if(!fs.length)return;info.textContent='자료 읽는 중…';let txt='',bad=[];
  window.dadamMat=[]; // 참고자료 본문은 이 화면 메모리에만 (저장·전송 안 함, 새로고침하면 사라짐)
  for(const f of fs){try{const t=await docText(f);txt+='\n'+t;window.dadamMat.push({name:f.name,text:t})}catch(e){bad.push(e.message)}}
  const t=meetTermsFrom(txt);pend=t;lsSet('dadamMeetTerms',JSON.stringify(t));paint();
  if(current&&!(rec&&rec.state!=='inactive')&&current.segments?.length===0)current.terms=[...t];
  if(bad.length)notice(bad.join(' / '));else if(!t.length)notice('자료에서 뽑을 용어를 찾지 못했습니다 (스캔 PDF는 글자가 없어 못 읽습니다).');
 };
 box.append(btn,info,clr,inp);const ib=$('importBtn');if(ib)ib.before(box);else title.after(box);paint();
})();

(()=>{
 // ② 무음 건너뛰고 듣기: 스크립트 검토 재생 중 말이 없는 구간(1.5초 넘게)은 다음 발언 바로 앞으로 넘긴다
 const a=$('reviewAudio'),pl=$('rvPlayer');if(!a||!pl)return;
 const b=make('button','⏭','rvpbtn skipsil');b.type='button';b.title='무음 건너뛰고 듣기 (말 없는 구간을 넘깁니다)';
 let on=lsGet('dadamSkipSil','0')==='1';const paint=()=>{b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on))};paint();
 b.onclick=()=>{on=!on;lsSet('dadamSkipSil',on?'1':'0');paint()};pl.append(b);
 let cache=null,ck='';
 const spans=()=>{const p=current;if(!p)return [];const k=p.id+':'+p.segments.length+':'+(p.diar?.length||0);if(k===ck)return cache;ck=k;
  let S=Array.isArray(p.diar)&&p.diar.length?p.diar.map(d=>[d.start,d.end]):[];
  const segs=p.segments.filter(s=>!/^\[/.test(s.text));
  segs.forEach((s,i)=>{const nx=segs[i+1];S.push([s.start,s.end??Math.min(nx?nx.start:Infinity,s.start+Math.max(2,s.text.replace(/\s/g,'').length*.22))])}); // 끝 시각이 없으면 글자 수로 어림 (초당 약 4.5자)
  S.sort((x,y)=>x[0]-y[0]);cache=S;return S};
 window.dadamSkipGap=t=>{const S=spans();if(!S.length||S.some(([s,e])=>t>=s-.3&&t<e+.4))return null;const nx=S.find(([s])=>s>t);return nx&&nx[0]-t>1.5?Math.max(0,nx[0]-.3):null};
 a.addEventListener('timeupdate',()=>{if(!on||a.paused||a.seeking)return;const to=window.dadamSkipGap(a.currentTime);if(to!==null)a.currentTime=to});
})();

(()=>{
 // ③ PC판 유튜브: 자막이 없거나 더 정확한 스크립트가 필요하면, 영상을 끝까지 틀지 않고 음성만 받아 이 PC에서 정밀 변환(화자 정리 포함)
 if(!isApp||typeof ytPanel==='undefined')return;
 const tools=ytPanel.querySelector('.ytsTools');if(!tools)return;
 const b=make('button','🎧 음성 받아 정밀 변환','compact btn-ai ytsDl');b.type='button';b.title='영상을 재생하지 않고 음성만 받아(RECORDING\\유튜브) 이 PC의 로컬 AI로 받아씁니다. 개인 이용 범위에서만 쓰세요.';
 tools.prepend(b);
 b.onclick=async()=>{
  const vid=yt.vid;if(!vid)return ytInfo('먼저 유튜브 영상을 여세요.');
  if(audioBusy||saving||(rec&&rec.state!=='inactive'))return ytInfo('녹음·변환이 끝난 뒤 다시 누르세요.');
  if(!await mediaNotice())return;
  b.disabled=true;ytInfo('음성 받는 중… (영상 길이에 따라 수십 초~몇 분)');
  try{
   const r=await (await fetch('ytaudio?v='+encodeURIComponent(vid))).json();if(r.error)throw new Error(r.error);
   const blob=await (await fetch('file?path='+encodeURIComponent(r.path))).blob(),f=new File([blob],r.name);
   const t0=(yt.w?.getTitle?.()||'').replace(/ - YouTube$/,'')||r.name.replace(/\s*\[[\w-]{11}\]\.\w+$/,'');
   if(!$('title').value.trim())$('title').value=t0;
   current=newProject(f,r.name,0);current.localPath=r.path;current.linked=true;current.url='https://www.youtube.com/watch?v='+vid;await save();activate();await history();
   ytInfo('받은 음성: '+r.path+' · 정밀 변환을 시작합니다');
   audioBusy=false;await runAI('transcribe',$('convert'),'jobStatus');
  }catch(e){ytInfo(e.message+' · 자막이 있으면 위 목록을 「다담노트에 저장」하거나, 녹음으로 받아쓸 수 있습니다.')}
  finally{b.disabled=false}
 };
})();

/* ---------- 47. v0.4.4 (티로·클로바노트·다글로·하이노터 참고): 회의 맥락 · 요약 템플릿 · 질문하기(근거 시각) · 키워드 · 마인드맵 · 모든 회의 검색/건별 묶기 · 비밀번호 파일 ---------- */
(()=>{
 const esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nm=(p,s)=>p.speakers.find(x=>x.id===s.speaker)?.name||'미지정';
 const segsOf=p=>(p?.segments||[]).filter(s=>s.text?.trim()&&!/^\[/.test(s.text));
 const hasKey=w=>window.dadamUseAI(w);
 const seekTo=t=>{const a=$('reviewAudio');if(!a)return;a.currentTime=Math.max(0,+t||0);a.play().catch(()=>{});const i=current?.segments.findIndex((s,k,arr)=>s.start<=t&&(!arr[k+1]||arr[k+1].start>t));const el=document.querySelectorAll('#segments .seg')[i];el?.scrollIntoView({block:'center',behavior:'smooth'})};
 const tsec=s=>{const m=String(s).match(/(\d+):(\d{2})(?::(\d{2}))?/);if(!m)return null;return m[3]!==undefined?(+m[1])*3600+(+m[2])*60+(+m[3]):(+m[1])*60+(+m[2])};
 const linkTimes=(el,text)=>{el.replaceChildren();String(text).split(/(\[?\(?\d{1,2}:\d{2}(?::\d{2})?\)?\]?)/).forEach(part=>{const t=/^\[?\(?\d{1,2}:\d{2}/.test(part)?tsec(part):null;if(t===null){el.append(document.createTextNode(part));return}const b=make('button',part.replace(/[\[\]()]/g,''),'tlink');b.type='button';b.title='이 부분 듣기';b.onclick=()=>seekTo(t);el.append(b)})};
 window.dadamEsc=esc;

 /* ⑦ 회의 맥락: 참석자·회사·주제를 한 줄로 → 받아쓰기·교정 힌트 맨 앞에 (회의자료 용어와 함께) */
 let ctx=lsGet('dadamMeetCtx','');
 const ctxTerms=c=>String(c||'').split(/[,，·/\n]+/).map(x=>x.trim()).filter(x=>x.length>=2&&x.length<=20);
 const _mt=window.dadamMeetTerms;
 window.dadamMeetTerms=()=>[...ctxTerms(current?.context!==undefined?current.context:ctx),...(_mt?_mt():[])];
 const _np=newProject;newProject=(...a)=>{const p=_np(...a);if(ctx)p.context=ctx;return p};
 const line=document.querySelector('.mtline');
 if(line){const ci=document.createElement('input');ci.className='mtctx';ci.placeholder='참석자·회사·주제';ci.value=ctx;ci.title='예: 김OO 이사, 티에스모스트, 매출인식 대면조사 → 이름·회사·주제를 이 PC 받아쓰기 힌트로만 씁니다 (AI 모델(외부)로 보내지 않음)';
  ci.onchange=()=>{ctx=ci.value.trim();lsSet('dadamMeetCtx',ctx);if(current&&!current.segments?.length){current.context=ctx;save().catch(()=>{})}};line.prepend(ci)}

 /* ② 요약 템플릿 */
 const TPL={
  general:{name:'일반 회의록',heads:['요약 (5줄 이내)','결정사항 (숫자·날짜는 그대로)','할 일 (표: 할 일 | 담당 | 기한)','다음 안건','보류·추가 확인 필요사항']},
  qa:{name:'문답서',heads:['문답(질문→답변 순서대로)','답변이 불명확하거나 추가 확인할 사항']},
  inspect:{name:'대면조사 회의록',heads:['조사 개요(일시·참석자·대상)','확인된 사실관계(금액·날짜 포함)','회사 소명 요지','추가 요청자료','제출기한·후속 일정','검토 의견(쟁점)']},
  custom:{name:'나만의 템플릿',heads:null}
 };
 const customHeads=()=>lsGet('dadamTplCustom','요약\n쟁점\n결론\n할 일').split('\n').map(x=>x.trim()).filter(Boolean);
 const sumBtn=$('summary');
 if(sumBtn){
  const sel=document.createElement('select');sel.id='sumTpl';sel.className='compact';sel.title='AI 요약 형식';
  for(const [k,v] of Object.entries(TPL)){const o=document.createElement('option');o.value=k;o.textContent=v.name;sel.append(o)}
  sel.value=lsGet('dadamTpl','general');
  const ed=make('button','✎','compact outline');ed.type='button';ed.title='나만의 템플릿 항목 고치기';ed.hidden=sel.value!=='custom';
  sel.onchange=()=>{lsSet('dadamTpl',sel.value);ed.hidden=sel.value!=='custom'};
  ed.onclick=()=>{const d=document.createElement('dialog');d.className='ask';const ta=document.createElement('textarea');ta.rows=6;ta.value=customHeads().join('\n');ta.style.width='100%';
   const ok=make('button','저장','primary compact'),no=make('button','닫기','compact outline'),row=make('div',undefined,'askrow');row.append(no,ok);
   d.append(make('p','항목을 한 줄에 하나씩 적으세요.'),ta,row);document.body.append(d);d.showModal();no.onclick=()=>{d.close();d.remove()};ok.onclick=()=>{lsSet('dadamTplCustom',ta.value);d.close();d.remove()}};
  sumBtn.before(sel,ed);
  // 드롭다운 대신 한 줄 선택(칩) — 값은 숨긴 sel에 그대로 둔다
  sel.hidden=true;const chips=make('div',undefined,'tplchips');chips.setAttribute('role','radiogroup');chips.title='AI 요약 형식';
  const paintC=()=>chips.querySelectorAll('button').forEach(x=>{const on=x.dataset.k===sel.value;x.classList.toggle('on',on);x.setAttribute('aria-checked',String(on))});
  for(const [k,v] of Object.entries(TPL)){const c=make('button',v.name,'tplchip');c.type='button';c.dataset.k=k;c.setAttribute('role','radio');c.onclick=()=>{sel.value=k;sel.dispatchEvent(new Event('change'));paintC()};chips.append(c)}
  sel.after(chips);paintC();
  sumBtn.onclick=()=>tplSummary(sel.value);
 }
 function localTpl(p,k){ // Gemini 없이: 스크립트 원문 문장을 항목별로 골라 붙인다 (요약문을 지어내지 않음)
  const S=segsOf(p),L=s=>'- ('+fmt(s.start)+') '+nm(p,s)+': '+(s.text.length>140?s.text.slice(0,140)+'…':s.text)+((s.lp??0)<-0.8?' (?)':'');
  const pick=(re,n)=>S.filter(s=>re.test(s.text)).slice(0,n).map(L);
  const AMT=/\d[\d,.]*\s*(?:억|만|천|백만|원|%)|[일이삼사오육칠팔구십백천]+\s*(?:억|만)\s*원/,DEC=/하기로|결정|합의|확정|결론/,TODO=/제출|요청|보완|확인하겠|드리겠|해\s?주시|바랍니다|부탁|까지\s|기한/,DUE=/\d+\s*월\s*\d+\s*일|\d+일까지|까지|기한|다음\s*주|이번\s*주/;
  const kw=meetTermsFrom(S.map(s=>s.text).join(' ')).slice(0,8);
  const qa=[];for(let i=0;i<S.length&&qa.length<40;i++){if(isQuestion(S[i].text)){qa.push('Q '+L(S[i]).slice(2));const a=S[i+1];if(a&&a.speaker!==S[i].speaker){qa.push('A '+L(a).slice(2));i++}}}
  const out=['['+TPL[k].name+' · 내 PC 자동 정리: 스크립트 원문 문장을 항목별로 골랐습니다. 원음과 대조해 주세요]',''];
  const sec=(h,arr)=>{out.push('■ '+h);out.push(...(arr.length?arr:['- (해당 발언을 찾지 못함)']));out.push('')};
  if(k==='qa'){sec('문답',qa);sec('추가 확인',pick(/모르겠|확인해\s?보|추후|나중에|자료를 보고/,10))}
  else if(k==='inspect'){sec('조사 개요',['- 제목: '+p.title,'- 참석자: '+(p.context||p.speakers.map(x=>x.name).join(', '))]);sec('확인된 사실관계(금액·날짜)',pick(AMT,15));sec('회사 소명 요지',S.filter(s=>!isQuestion(s.text)&&/때문|이유|사실|당시|관행|계약|판단/.test(s.text)).slice(0,10).map(L));sec('추가 요청자료',pick(/자료|증빙|계약서|내역|명세|제출/,12));sec('제출기한·후속 일정',pick(DUE,10));sec('검토 의견(쟁점)',['- 주요 용어: '+kw.join(', ')])}
  else if(k==='custom'){const hs=customHeads();for(const h of hs)sec(h,[]);out.push('※ 나만의 템플릿은 Gemini 키가 있을 때 항목별 문장으로 채웁니다. 지금은 아래 핵심 문장을 참고하세요.','');sec('금액·숫자',pick(AMT,10));sec('결정·요청',pick(new RegExp(DEC.source+'|'+TODO.source),10))}
  else{sec('주요 주제',kw.length?['- '+kw.join(', ')]:[]);sec('결정사항',pick(DEC,10));sec('할 일 (담당·기한은 원문 확인 필요)',pick(TODO,12));sec('다음 안건',pick(/다음\s*(?:회의|번\s|시간에)|차기|다음에\s*(?:다시|논의|보)|추후\s*논의/,8));sec('보류·추가 확인',pick(/추후|나중에|보류|다시\s*논의|확인해\s?보/,8))}
  sec('원음과 대조할 숫자',S.filter(s=>/\d/.test(s.text)||AMT.test(s.text)).slice(0,20).map(L));
  return out.join('\n');
 }
 async function tplSummary(k){
  const p=current;if(!p)return;const st=t=>status('summaryStatus',t);
  if(!segsOf(p).length)return st('요약할 스크립트가 없습니다.');
  const heads=k==='custom'?customHeads():TPL[k].heads;
  const put=async(r,msg)=>{if(current!==p)return;const mm=String(p.notes||'').match(/\n*■ 메모 정리 \([^)]*\)[\s\S]*$/);p.notes=r+(mm?'\n\n'+mm[0].trim():'');$('notes').value=p.notes;await save(p);writeScript(p);st(msg)}; // 메모 정리는 남긴다
  {const u=await hasKey('요약');if(u===null)return st('API 키를 입력한 뒤 「AI 요약」을 다시 누르세요.');if(!u)return put(localTpl(p,k),TPL[k].name+' 완료 (내 PC 자동 정리 · Gemini 키 연결 + 「AI 모델 사용」을 켜면 문장으로 정리합니다)');}
  try{await geminiReady('Google Gemini에 현재 스크립트(글자)를 보내 「'+TPL[k].name+'」 형식으로 정리할까요? 기밀 자료는 보내지 마세요.')}catch(e){return st(e.message)}
  st('「'+TPL[k].name+'」 정리 중…');
  const prompt=tplPrompt(p,k);
  try{const r=await geminiCall([{text:prompt}],{temperature:0.1});await put(r,TPL[k].name+' 완료 (Gemini · 근거 시각을 원음과 대조해 주세요)')}
  catch(e){if(!/오류 (429|5\d\d)|시간 초과|Failed to fetch/.test(e.message))return st('요약 실패: '+e.message);await put(localTpl(p,k),'Gemini 혼잡('+e.message+')으로 내 PC 자동 정리로 만들었습니다.')}
 }
 function tplPrompt(p,k,text){const heads=k==='custom'?customHeads():TPL[k].heads;
  return '다음은 한국어 회의 스크립트입니다. 아래 항목 순서대로 한국어로 정리하세요.\n항목: '+heads.map((h,i)=>(i+1)+'. '+h).join(' / ')
   +'\n규칙: 맨 위에 세 줄 요약을 둘 것. 결정사항에는 확정된 것만 넣고 논의 중인 것은 넣지 말 것(반대 의견이 있었으면 배경에 함께). \'~했음\' 문체로 쓰고 "누가 ~라고 말했다" 식 표현은 쓰지 말 것. 스크립트에 없는 사실은 쓰지 말 것. 받아쓰기가 잘못된 것 같은 낱말은 고치지 말고 그대로 둔 채 옆에 (?)를 붙일 것. 담당자·기한이 스크립트에서 분명하지 않으면 추측하지 말고 "확인 필요"라고 쓸 것. 금액·숫자·날짜는 스크립트 표기 그대로. 각 문장 끝에 근거 발언 시각을 [mm:ss]로 적을 것. 해당 내용이 없으면 "(언급 없음)".'+(k==='qa'?' 문답은 "Q: …" "A: …" 줄로 질문 순서대로 빠짐없이.':'')+'\n각 항목 제목은 "■ 항목명" 한 줄로. 맨 끝에 "■ 원음과 대조할 숫자" 항목을 두고 스크립트에 나온 금액·숫자·날짜를 시각과 함께 빠짐없이 나열할 것.\n\n'+(text||transcript());}

 /* ③ 질문하기 · ④ 키워드 · ⑥ 마인드맵 · ① 건명 (스크립트 검토 화면) */
 const bar=typeof reviewBar==='function'?reviewBar():null;
 const kwl=make('div',undefined,'kwline'),cs=document.createElement('input');cs.className='casein';cs.placeholder='📁회의명 기재';cs.title='이 회의가 어느 회사(심사 건) 것인지 적어 두는 칸입니다.\n예: 티에스모스트 → 같은 이름을 적은 회의끼리 「최근 회의 기록」에서 골라 볼 수 있습니다.';cs.setAttribute('list','caseList');
 const dl=document.createElement('datalist');dl.id='caseList';
 cs.onchange=async()=>{if(!current)return;current.caseName=cs.value.trim();await save().catch(()=>{});history().catch(()=>{})};
 const kws=make('span',undefined,'kwchips');kwl.append(dl,kws); // 건명 칸은 위 도구 줄 끝에 (한 줄로)
 const ask=document.createElement('input');ask.type='search';ask.className='rvask';ask.placeholder='❓ 이 회의에 질문 (AI 활용)';ask.title='예: 제출기한은? 금액 얘기한 곳은? · 답마다 근거 발언 시각을 눌러 들을 수 있습니다';
 const mmBtn=make('button','🧠 마인드맵','compact outline');mmBtn.type='button';mmBtn.title='주제 → 논점 → 근거 발언으로 한눈에 (가지를 누르면 그 부분 재생)';
 const ans=make('div','','rvans');ans.hidden=true;
 if(bar){bar.append(mmBtn);bar.after(kwl);kwl.after(ask);ask.after(ans);setTimeout(()=>bar.append(cs),0)} // 다른 버튼이 다 붙은 뒤 맨 끝에
 const paintKw=()=>{const p=current;kws.replaceChildren();if(!p)return;cs.value=p.caseName||'';
  store('projects','getAll').then(ps=>{dl.replaceChildren(...[...new Set(ps.map(x=>x.caseName).filter(Boolean))].map(v=>{const o=document.createElement('option');o.value=v;return o}))}).catch(()=>{});
  const S=segsOf(p);kwl.hidden=!S.length;if(!S.length)return;
  const words=meetTermsFrom(S.map(s=>s.text).join(' ')).slice(0,12);
  for(const w of words){const b=make('button',w,'kwchip');b.type='button';b.title='「'+w+'」 나온 곳 찾기';b.onclick=()=>{const q=document.querySelector('#rvBar .rvsearch');if(q){q.value=w;q.dispatchEvent(new Event('input'));if(typeof nextHit==='function')nextHit()}};kws.append(b)}
 };
 if(typeof renderReview==='function'){const _rr=renderReview;renderReview=(...a)=>{const r=_rr(...a);try{paintKw();ans.hidden=true}catch(e){}return r}}
 const STOPQ=/^(이|그|저|어떤|무엇|뭐|언제|어디|누구|얼마|있나요|있었나요|했나요|인가요|입니까|회의|얘기|이야기|부분|내용|관련|대해|대한|알려줘|알려|주세요|찾아|어디서|곳|말한|나온|했던|했어|했지)$/;
 function localAnswer(p,q){
  const S=segsOf(p);let re=null;
  if(/금액|얼마|원\b|억|숫자/.test(q))re=/\d[\d,.]*\s*(?:억|만|천|백만|원|%)|[일이삼사오육칠팔구십백천]+\s*(?:억|만)/;
  else if(/기한|언제까지|마감|일정|날짜/.test(q))re=/\d+\s*월\s*\d+\s*일|까지|기한|다음\s*주|이번\s*주/;
  else if(/결정|합의|결론/.test(q))re=/하기로|결정|합의|확정|결론/;
  else if(/요청|제출|자료/.test(q))re=/제출|요청|자료|보완|증빙/;
  const toks=q.replace(/[?？.!,]/g,' ').split(/\s+/).map(w=>w.replace(/(은|는|이|가|을|를|에|에서|의|로|으로|와|과|도|만)$/,'')).filter(w=>w.length>=2&&!STOPQ.test(w));
  const sc=S.map(s=>({s,v:(re&&re.test(s.text)?3:0)+toks.reduce((a,w)=>a+(s.text.includes(w)?2:0),0)})).filter(x=>x.v>0).sort((a,b)=>b.v-a.v||a.s.start-b.s.start).slice(0,6).sort((a,b)=>a.s.start-b.s.start);
  return sc.length?'관련 발언 '+sc.length+'곳 (내 PC에서 찾음 · 원문 그대로):\n'+sc.map(x=>'['+fmt(x.s.start)+'] '+nm(p,x.s)+': '+x.s.text).join('\n'):'관련 발언을 찾지 못했습니다. 다른 낱말로 물어보세요.';
 }
 ask.onkeydown=async e=>{if(e.key!=='Enter')return;e.preventDefault();const q=ask.value.trim(),p=current;if(!q||!p)return;ans.hidden=false;
  {const u=await hasKey('질문');if(u===null){ans.textContent='API 키를 입력한 뒤 다시 질문하세요.';return}if(!u){linkTimes(ans,localAnswer(p,q));return}}
  try{await geminiReady('질문과 현재 스크립트(글자)를 Google Gemini에 보내 답을 받을까요? 기밀 자료는 보내지 마세요.')}catch(x){linkTimes(ans,localAnswer(p,q));return}
  ans.textContent='답 찾는 중…';
  try{const r=await geminiCall([{text:'아래 회의 스크립트만 근거로 질문에 한국어로 짧게 답하세요. 스크립트에 없으면 "스크립트에 없음"이라고 하세요. 근거가 된 발언의 시각을 문장마다 [mm:ss]로 붙이세요. 금액·숫자는 스크립트 표기 그대로.\n질문: '+q+'\n\n'+transcript()}],{temperature:0});if(current===p)linkTimes(ans,'Gemini 답 (근거 시각을 눌러 원음 확인):\n'+r)}
  catch(x){if(current===p)linkTimes(ans,'Gemini 오류('+x.message+') → '+localAnswer(p,q))}
 };
 // ⑥ 마인드맵
 function localTopics(p){const S=segsOf(p),words=meetTermsFrom(S.map(s=>s.text).join(' ')).slice(0,7),used=new Set();
  return words.map(w=>({name:w,points:S.filter(s=>s.text.includes(w)&&!used.has(s.id)).slice(0,4).map(s=>{used.add(s.id);return {text:s.text.length>46?s.text.slice(0,46)+'…':s.text,t:s.start}})})).filter(x=>x.points.length)}
 function drawMap(p,topics){
  const d=document.createElement('dialog');d.className='ask mmdlg';const W=980,rowH=26;let n=topics.reduce((a,t)=>a+Math.max(1,t.points.length),0),H=Math.max(160,n*rowH+30);
  let svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" font-family="sans-serif" font-size="12">';
  const rx=10,ry=H/2;svg+='<rect x="'+rx+'" y="'+(ry-16)+'" width="170" height="32" rx="8" fill="#ac4c37"/><text x="'+(rx+85)+'" y="'+(ry+4)+'" fill="#fff" text-anchor="middle" font-weight="700">'+esc(p.title.slice(0,14))+'</text>';
  let y=15;topics.forEach((tp,i)=>{const k=Math.max(1,tp.points.length),ty=y+k*rowH/2,tx=230;
   svg+='<path d="M180 '+ry+' C205 '+ry+' 205 '+ty+' '+tx+' '+ty+'" stroke="#c9a99f" fill="none"/><rect x="'+tx+'" y="'+(ty-13)+'" width="150" height="26" rx="13" fill="#f4e7e2" stroke="#ac4c37"/><text x="'+(tx+75)+'" y="'+(ty+4)+'" text-anchor="middle" font-weight="700" fill="#6b2d20">'+esc(tp.name.slice(0,12))+'</text>';
   tp.points.forEach((pt,j)=>{const py=y+j*rowH+rowH/2;svg+='<path d="M380 '+ty+' C400 '+ty+' 400 '+py+' 420 '+py+'" stroke="#d8cfca" fill="none"/><g class="mmleaf" data-t="'+(+pt.t||0)+'" style="cursor:pointer"><text x="424" y="'+(py+4)+'" fill="#334"><tspan fill="#ac4c37">'+fmt(+pt.t||0)+'</tspan>  '+esc(pt.text)+'</text></g>'});
   y+=k*rowH});
  svg+='</svg>';
  const box=make('div',undefined,'mmbox');box.innerHTML=svg;
  const row=make('div',undefined,'askrow'),png=make('button','이미지로 저장','compact outline'),cl=make('button','닫기','compact outline');row.append(png,cl);
  d.append(make('p','마인드맵 · 가지(시각)를 누르면 그 부분부터 재생'),box,row);document.body.append(d);d.showModal();
  box.querySelectorAll('.mmleaf').forEach(g=>g.onclick=()=>{d.close();d.remove();seekTo(+g.dataset.t)});
  cl.onclick=()=>{d.close();d.remove()};
  png.onclick=()=>{const img=new Image();img.onload=()=>{const c=document.createElement('canvas');c.width=W*2;c.height=H*2;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.scale(2,2);g.drawImage(img,0,0);c.toBlob(b=>download(b,(p.title||'회의')+'_마인드맵.png'),'image/png')};img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)};
 }
 mmBtn.onclick=async()=>{const p=current;if(!p||!segsOf(p).length)return info('스크립트가 없습니다.');
  {const u=await hasKey('마인드맵');if(u===null)return info('API 키를 입력한 뒤 다시 누르세요.');if(!u)return drawMap(p,localTopics(p))}
  try{await geminiReady('스크립트(글자)를 Google Gemini에 보내 주제별 마인드맵을 만들까요? (키가 없거나 취소하면 내 PC에서 용어 기준으로 만듭니다)','보내기','내 PC로')}catch(e){return drawMap(p,localTopics(p))}
  info('마인드맵 만드는 중…');
  try{const out=JSON.parse(await geminiCall([{text:'회의 스크립트를 주제 3~7개로 묶고, 주제마다 핵심 논점 2~4개를 25자 이내로 쓰고, 논점마다 근거 발언 시각(초, 숫자)을 t로 주세요. 스크립트에 없는 내용 금지.\n\n'+p.segments.map(s=>Math.round(s.start)+'초 '+nm(p,s)+': '+s.text).join('\n')}],{temperature:0,responseMimeType:'application/json',responseSchema:{type:'object',properties:{topics:{type:'array',items:{type:'object',properties:{name:{type:'string'},points:{type:'array',items:{type:'object',properties:{text:{type:'string'},t:{type:'number'}},required:['text','t']}}},required:['name','points']}}},required:['topics']}}));
   info('');drawMap(p,(out.topics||[]).filter(x=>x.points?.length))}
  catch(e){info('Gemini 오류('+e.message+') → 내 PC에서 만든 마인드맵');drawMap(p,localTopics(p))}
 };

 /* ① 모든 회의 검색 + 건명별 묶기 (최근 회의 기록 위) */
 const hist=$('history');
 if(hist){
  const top=make('div',undefined,'hsearch'),q=document.createElement('input');q.type='search';q.placeholder='🔎 모든 회의에서 검색';q.title='모든 회의의 스크립트·제목·메모에서 찾습니다 (Enter)';
  const cf=document.createElement('select');cf.title='회사별 묶기(검토 화면에서 적은 이름)로 골라 보기';const res=make('div',undefined,'hresults');res.hidden=true;
  top.append(q,cf);hist.before(top,res);
  let FILTER='';
  const fillCases=ps=>{const cur=cf.value;cf.replaceChildren();const o0=document.createElement('option');o0.value='';o0.textContent='📁 전체 회사';cf.append(o0);
   for(const v of [...new Set(ps.map(x=>x.caseName).filter(Boolean))].sort()){const o=document.createElement('option');o.value=v;o.textContent=v;cf.append(o)}cf.value=[...cf.options].some(o=>o.value===cur)?cur:'';cf.hidden=cf.options.length<2};
  const _h=history;history=async(...a)=>{const r=await _h(...a);try{const ps=await store('projects','getAll');ps.sort((a,b)=>b.created.localeCompare(a.created));fillCases(ps);
   const rows=[...hist.querySelectorAll('.hrow')];rows.forEach((row,i)=>{const p=ps[i];if(!p)return;row.hidden=!!FILTER&&p.caseName!==FILTER;if(p.caseName&&!row.querySelector('.hcase')){const t=make('span',p.caseName,'hcase');row.querySelector('.htitle')?.before(t)}})}catch(e){}return r};
  cf.onchange=()=>{FILTER=cf.value;history()};
  const openAt=async(p,t)=>{if(audioBusy||saving||(rec&&rec.state!=='inactive'))return notice('현재 작업 완료 후 열어주세요.');p.blob=await store('audio','get',p.id)||await linkedBlob(p)||new Blob([]);current=p;activate();show('review');setTimeout(()=>seekTo(t),300)};
  const run=async()=>{const w=q.value.trim();res.replaceChildren();if(w.length<2){res.hidden=true;return}
   const ps=(await store('projects','getAll')).filter(p=>!FILTER||p.caseName===FILTER).sort((a,b)=>b.created.localeCompare(a.created));let n=0;
   for(const p of ps){const hits=(p.segments||[]).filter(s=>s.text?.includes(w));const inMeta=(p.title||'').includes(w)||(p.notes||'').includes(w);if(!hits.length&&!inMeta)continue;
    const g=make('div',undefined,'hrgroup');g.append(make('strong',(p.caseName?'['+p.caseName+'] ':'')+p.title+' · '+(hits.length?hits.length+'곳':'제목·메모'),'hrtitle'));
    for(const s of hits.slice(0,5)){const i=s.text.indexOf(w),snip=(i>20?'…':'')+s.text.slice(Math.max(0,i-20),i+w.length+30);const b=make('button',undefined,'hrhit');b.type='button';b.append(make('span',fmt(s.start),'time'),document.createTextNode(' '+snip));b.onclick=()=>openAt(p,s.start);g.append(b)}
    if(hits.length>5)g.append(make('small','외 '+(hits.length-5)+'곳 (열어서 검색)'));if(!hits.length){const b=make('button','열기','hrhit');b.type='button';b.onclick=()=>openAt(p,0);g.append(b)}
    res.append(g);if(++n>=30)break}
   if(!n)res.append(make('p','「'+w+'」 결과가 없습니다.','hint'));res.hidden=false};
  q.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();run()}};q.addEventListener('search',()=>{if(!q.value)res.hidden=true});
  history().catch(()=>{});
 }

 /* ⑤ 비밀번호 걸린 회의록 파일 (서버 없이 이 파일 하나로: AES-256-GCM, 비밀번호→PBKDF2 25만 회) */
 const grid=document.querySelector('#saveMenu .savegrid');
 if(grid){const b=make('button','🔒 비밀번호 회의록 (HTML)','outline');b.id='exportLocked';b.title='비밀번호를 아는 사람만 열 수 있는 회의록 파일 한 개로 저장합니다 (인터넷 없이 브라우저로 열림)';grid.append(b);
  b.onclick=()=>{const p=current;if(!p)return status('saveStatus','회의를 먼저 선택하세요.');
   const d=document.createElement('dialog');d.className='ask';const p1=document.createElement('input'),p2=document.createElement('input');p1.type=p2.type='password';p1.placeholder='비밀번호 (8자 이상)';p2.placeholder='비밀번호 확인';p1.autocomplete=p2.autocomplete='new-password';
   const msg=make('p','','status'),ok=make('button','저장','primary compact'),no=make('button','취소','compact outline'),row=make('div',undefined,'askrow');row.append(no,ok);
   d.append(make('p','비밀번호를 정하세요. 잊으면 파일을 열 수 없습니다. 비밀번호는 파일과 따로 전달하세요.'),p1,p2,msg,row);document.body.append(d);d.showModal();p1.focus();
   no.onclick=()=>{d.close();d.remove()};
   ok.onclick=async()=>{if(p1.value.length<8)return msg.textContent='8자 이상으로 정하세요.';if(p1.value!==p2.value)return msg.textContent='두 비밀번호가 다릅니다.';
    try{const blob=await lockedHtml(p,p1.value);download(blob,(p.title||'회의록')+'_잠금.html');status('saveStatus','비밀번호 회의록을 저장했습니다.');d.close();d.remove()}catch(e){msg.textContent='저장 실패: '+e.message}}}}
 async function lockedHtml(p,pw){
  const body='<h1>'+esc(p.title)+'</h1><p class="m">'+esc(new Date(p.created).toLocaleString('ko-KR'))+(p.caseName?' · '+esc(p.caseName):'')+'</p>'
   +(p.notes?'<h2>요약</h2><pre>'+esc(p.notes)+'</pre>':'')+'<h2>스크립트</h2>'+segsOf(p).map(s=>'<p><b>'+fmt(s.start)+' '+esc(nm(p,s))+'</b> '+esc(s.text)+'</p>').join('');
  const enc=new TextEncoder(),salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const base=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:250000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt']);
  const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(body)));
  const b64=u=>{let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode(...u.subarray(i,i+0x8000));return btoa(s)};
  const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>잠긴 회의록</title><style>body{font-family:sans-serif;max-width:820px;margin:30px auto;padding:0 16px;line-height:1.6;color:#223}#g{text-align:center;margin-top:80px}input{padding:8px;width:240px}button{padding:8px 14px}pre{white-space:pre-wrap;background:#f6f3f1;padding:10px;border-radius:6px}.m{color:#778}b{color:#ac4c37}</style></head><body><div id="g"><h2>🔒 다담노트 회의록</h2><p>비밀번호를 넣으세요.</p><input id="pw" type="password" autofocus> <button id="go">열기</button><p id="e" style="color:#b4472f"></p></div><div id="c"></div><script>'
   +'const D={s:"'+b64(salt)+'",i:"'+b64(iv)+'",c:"'+b64(ct)+'"};const u=b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0));'
   +'async function openIt(){try{const k0=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw.value),"PBKDF2",false,["deriveKey"]);const k=await crypto.subtle.deriveKey({name:"PBKDF2",salt:u(D.s),iterations:250000,hash:"SHA-256"},k0,{name:"AES-GCM",length:256},false,["decrypt"]);'
   +'const t=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:u(D.i)},k,u(D.c)));g.remove();c.innerHTML=t}catch(x){e.textContent="비밀번호가 맞지 않습니다."}}'
   +'go.onclick=openIt;pw.onkeydown=x=>{if(x.key==="Enter")openIt()};</'+'script></body></html>';
  return new Blob([html],{type:'text/html;charset=utf-8'});
 }
 window.dadamTplPrompt=tplPrompt;window.dadamTplName=k=>TPL[k]?.name||k;window.dadamLockedHtml=lockedHtml;window.dadamLocalTpl=localTpl;window.dadamLocalAnswer=localAnswer;window.dadamLocalTopics=localTopics;
})();

/* ---------- 48. v0.4.5: 메모 살리기(녹음 중 짧은 메모 → 근거 시각이 붙은 문장) · 외부 AI용 복사 ---------- */
(()=>{
 const nm=(p,s)=>p.speakers.find(x=>x.id===s.speaker)?.name||'미지정';
 const segsOf=p=>(p?.segments||[]).filter(s=>s.text?.trim()&&!/^\[/.test(s.text));
 // 이 회의에 붙은 메모(📝)와 그 메모를 쓴 시각(녹음 기준 초). 예전 메모는 만든 시각으로 어림한다.
 async function memosOf(p){const all=await store('settings','get','memos').catch(()=>[])||[];const t0=Date.parse(p.created)||0;
  return all.filter(m=>m.ctx?.key===p.id&&m.text?.trim()).map(m=>({text:m.text.trim(),at:Number.isFinite(m.at)?m.at:Math.max(0,((m.created||t0)-t0)/1000),est:!Number.isFinite(m.at)})).sort((a,b)=>a.at-b.at)}
 const near=(p,t)=>segsOf(p).filter(s=>s.start>=t-75&&s.start<=t+20); // 메모는 들은 뒤에 적으므로 앞쪽을 넓게
 const line=(p,s)=>'['+fmt(s.start)+'] '+nm(p,s)+': '+s.text;
 async function reviveMemos(){
  const p=current;if(!p)return;const st=t=>status('summaryStatus',t);
  const ms=await memosOf(p);if(!ms.length)return st('이 회의에 붙은 메모가 없습니다. 녹음 중 오른쪽 📝 메모에 짧게 적어 두면 여기서 문장으로 살립니다.');
  const put=async(txt,msg)=>{if(current!==p)return;const head='■ 메모 정리 ('+new Date().toLocaleString('ko-KR')+')';p.notes=(p.notes?p.notes.replace(/\n*■ 메모 정리 \([^)]*\)[\s\S]*$/,'')+'\n\n':'')+head+'\n'+txt;$('notes').value=p.notes;await save(p);writeScript(p);st(msg)};
  const local=()=>ms.map(m=>'- 메모 ['+fmt(m.at)+(m.est?' 어림':'')+'] '+m.text+'\n'+(near(p,m.at).slice(-4).map(s=>'    '+line(p,s)).join('\n')||'    (그 시각 앞뒤 발언 없음)')).join('\n');
 {const u=await window.dadamUseAI('메모 살리기');if(u===null)return st('API 키를 입력한 뒤 다시 누르세요.');if(!u)return put(local(),'메모 '+ms.length+'개 정리 (내 PC: 메모 아래에 그 시각 앞뒤 발언 원문을 붙였습니다)');}
  try{await geminiReady('메모 '+ms.length+'개와 그 시각 앞뒤 스크립트(글자)를 Google Gemini에 보내 완성된 문장으로 바꿀까요? 기밀 자료는 보내지 마세요.','보내기','내 PC로')}catch(e){return put(local(),'메모 '+ms.length+'개 정리 (내 PC)')}
  st('메모 살리는 중…');
  const prompt='회의 중 사람이 짧게 적은 메모를, 그 시각 앞뒤 발언만 근거로 완성된 한국어 문장(1~2문장)으로 바꾸세요.\n규칙: 발언에 없는 내용은 쓰지 말 것. 숫자·금액·날짜·이름은 발언 표기 그대로. 근거가 된 발언 시각을 [mm:ss]로 붙일 것. 근거를 찾지 못하면 메모를 그대로 두고 "(근거 발언 확인 필요)"라고 쓸 것.\n출력: 메모마다 "- 메모: <원래 메모>\\n  → <완성 문장>" 형식.\n\n'
   +ms.map((m,i)=>'#'+(i+1)+' 메모('+fmt(m.at)+'): '+m.text+'\n'+near(p,m.at).map(s=>line(p,s)).join('\n')).join('\n\n');
  try{const r=await geminiCall([{text:prompt}],{temperature:0});await put(r,'메모 '+ms.length+'개를 문장으로 살렸습니다 (Gemini · 근거 시각을 원음과 대조해 주세요)')}
  catch(e){await put(local(),'Gemini 오류('+e.message+') → 내 PC 정리로 대신했습니다')}
 }
 // 외부 AI용 복사: 고른 요약 템플릿 지시문 + 스크립트를 한 번에 복사 → Claude·ChatGPT 등에 붙여 넣기 (Gemini 키 없이)
 async function copyForAI(){
  const p=current;if(!p||!segsOf(p).length)return status('summaryStatus','복사할 스크립트가 없습니다.');
  if(!await ask('스크립트 전체를 복사합니다. 외부 AI(Claude·ChatGPT 등)에 붙여 넣으면 그 회사 서버로 전송됩니다. 기밀·조사자료가 아닌지 확인하셨나요?','복사','취소'))return;
  const k=$('sumTpl')?.value||'general',txt=window.dadamTplPrompt?window.dadamTplPrompt(p,k):transcript();
  let ok=false;try{await navigator.clipboard.writeText(txt);ok=true}catch(e){}
  if(!ok){const ta=document.createElement('textarea');ta.value=txt;ta.style.cssText='position:fixed;left:-9999px';document.body.append(ta);ta.select();try{ok=document.execCommand('copy')}catch(e){}ta.remove()}
  status('summaryStatus',ok?'「'+(window.dadamTplName?.(k)||k)+'」 지시문 + 스크립트를 복사했습니다 ('+txt.length.toLocaleString()+'자). 외부 AI 대화창에 붙여 넣으세요.':'복사하지 못했습니다. 다시 눌러 주세요.');
 }
 const sum=$('summary');if(!sum)return;
 const mb=make('button','📝 메모 살리기','outline');mb.type='button';mb.id='reviveMemo';mb.title='녹음 중 📝 메모에 짧게 적은 것을 그 시각 앞뒤 발언으로 완성된 문장으로 바꿔 요약란 아래에 붙입니다';mb.onclick=reviveMemos;
 const cb=make('button','📋 외부 AI용 복사','outline');cb.type='button';cb.id='copyForAI';cb.title='고른 요약 형식의 지시문과 스크립트를 한 번에 복사합니다 (Claude·ChatGPT에 붙여 넣기)';cb.onclick=copyForAI;
 sum.parentElement.append(mb,cb);
 window.dadamRevive=reviveMemos;window.dadamCopyForAI=copyForAI;
})();

/* ---------- 49. v0.4.6: 👥 화자 다시 나누기 (자동 정리가 한 사람으로 묶었을 때) ---------- */
(()=>{
 const bar=typeof reviewBar==='function'?reviewBar():null;if(!bar)return;
 const b=make('button','👥 화자 나누기/통합','compact outline');b.type='button';b.title='나누기: 여러 사람이 한 사람으로 묶였을 때 원음에서 목소리를 다시 비교해 화자를 새로 붙입니다 · 통합: 한 사람이 여러 화자로 나뉘었을 때 하나로 합칩니다 (이 PC 안에서 처리)';bar.append(b);
 async function pcmOf(blob){const lp=nativeAsr?.ready&&current?.localPath||'';if(!lp&&current&&(!blob||blob===current.blob))blob=await freshBlob(current);return decodePCM(blob||new Blob([]),null,lp)}
 // 발언마다 겹치는 시간이 가장 긴 화자를 붙인다 (끝 시각이 없는 발언은 다음 발언 시작 또는 글자 수로 어림)
 function assign(p,diar){const S=p.segments,out=[];const map={},names=[];
  const nameFor=(k,text)=>{if(map[k])return map[k];const base=isQuestion(text)?'질의자':'답변자';let i=1;while(names.includes(base+i))i++;names.push(base+i);return map[k]=base+i};
  const old=JSON.parse(JSON.stringify({speakers:p.speakers,segments:p.segments}));p.speakers=[];
  S.forEach((s,i)=>{const nx=S[i+1];if(/^\[/.test(s.text||'')){s.speaker=speakerFor(p,'확인필요').id;return}
   const a=s.start,e=s.end??Math.min(nx?nx.start:Infinity,a+Math.max(1.5,String(s.text).replace(/\s/g,'').length*.22));
   const ov=new Map();for(const d of diar){if(d.end<=a)continue;if(d.start>=e)break;ov.set(d.spk,(ov.get(d.spk)||0)+Math.min(e,d.end)-Math.max(a,d.start))}
   let k=null,bo=0;for(const [sp,v] of ov)if(v>bo){bo=v;k=sp}
   const prevName=i&&p.speakers.find(x=>x.id===S[i-1].speaker)?.name;
   s.speaker=speakerFor(p,k===null?(prevName||'답변자1'):nameFor(k,s.text)).id});
  p.previousDraft=old;return new Set(Object.values(map)).size}
 b.onclick=async()=>{const p=current;if(!p||!p.segments?.length)return info('스크립트가 없습니다.');if(!p.blob?.size)return info('원음이 없어 화자를 다시 나눌 수 없습니다.');
  if(!nativeAsr?.ready&&!window.dadamWebDiar)return info('이 기기에서는 화자 정리를 쓸 수 없습니다.');
  const d=document.createElement('dialog');d.className='ask';
  const lv=document.createElement('select');[['0.65','보통'],['0.55','더 잘게 (목소리가 비슷할 때)'],['0.47','아주 잘게']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;lv.append(o)});lv.value='0.65';
  const ns=document.createElement('select');[['-1','사람 수 자동'],['2','2명'],['3','3명'],['4','4명'],['5','5명'],['6','6명']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;ns.append(o)});
  const md=document.createElement('select');const blocks=p.segments.filter(x=>!/^\[/.test(x.text||'')),avg=blocks.length?blocks.reduce((a,x,i)=>a+(((blocks[i+1]?.start)??(x.start+10))-x.start),0)/blocks.length:0;
  [['full','처음부터 정밀 변환 + 화자 정리 (정확 · 오래 걸림)'],['fast','글자는 그대로, 화자만 다시 붙이기 (빠름)']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;md.append(o)});md.value=avg>12?'full':'fast';
  const row=make('div',undefined,'askrow'),no=make('button','취소','compact outline'),ok=make('button','나누기','primary compact');row.append(no,ok);
  // 통합: 같은 사람이 여러 화자로 나뉜 경우 → 고른 화자들을 하나로
  const used=p.speakers.filter(sp=>p.segments.some(x=>x.speaker===sp.id)),mg=make('div',undefined,'mgbox');
  const tgt=document.createElement('select');used.forEach(sp=>{const o=document.createElement('option');o.value=sp.id;o.textContent=sp.name;tgt.append(o)});
  const chk=make('div',undefined,'mgchk');used.forEach(sp=>{const l=document.createElement('label');const c=document.createElement('input');c.type='checkbox';c.value=sp.id;l.append(c,document.createTextNode(' '+sp.name+' ('+p.segments.filter(x=>x.speaker===sp.id).length+')'));chk.append(l)});
  const mgo=make('button','통합','compact outline');mgo.type='button';
  mg.append(make('strong','통합 '),chk,make('span',' → '),tgt,mgo);
  mgo.onclick=async()=>{const from=[...chk.querySelectorAll('input:checked')].map(c=>c.value).filter(id=>id!==tgt.value);if(!from.length)return alert('합칠 화자를 체크하세요.');
   p.previousDraft=JSON.parse(JSON.stringify({speakers:p.speakers,segments:p.segments}));p.segments.forEach(x=>{if(from.includes(x.speaker))x.speaker=tgt.value});p.speakers=p.speakers.filter(sp=>!from.includes(sp.id));p.diarInfo={...(p.diarInfo||{}),manual:{merge:from.length}};
   await save(p);d.close();d.remove();renderReview();info('화자 '+(from.length+1)+'명을 「'+tgt.selectedOptions[0].textContent+'」 한 명으로 합쳤습니다 (되돌리기: ↩)')};
  if(used.length<2)mg.hidden=true;
  d.append(make('strong','나누기'),make('p','원음에서 목소리를 다시 비교합니다. 실시간 초안처럼 한 덩어리에 여러 사람 말이 섞여 있으면 「정밀 변환」을 고르세요. 인원을 알면 고르면 더 정확합니다. (이 기기 안에서 처리)'),md,lv,ns,row,mg);document.body.append(d);d.showModal();
  no.onclick=()=>{d.close();d.remove()};
  ok.onclick=async()=>{const th=+lv.value,n=+ns.value,mode=md.value;d.close();d.remove();b.disabled=true;
   if(mode==='full'){const pv=$('provider'),old=pv.value;pv.value='local'; /* 화자 정리는 이 기기 받아쓰기에서만 되므로 이번 한 번은 로컬로 */
    window.DADAM_DIAR_TH=th;window.DADAM_DIAR_N=n>0?n:0;try{await runAI('recheck',$('recheck'),'summaryStatus')}finally{pv.value=old;delete window.DADAM_DIAR_TH;delete window.DADAM_DIAR_N;b.disabled=false}return}
   try{info('원음 읽는 중…');const pcm=await pcmOf(p.blob);info('목소리 비교 중… (길이에 따라 수십 초~몇 분, 이 기기 안에서 처리)');
    const dz=await diarRun(pcm,n,th);if(current!==p)return;if(!dz?.segments?.length)throw new Error('말소리 구간을 찾지 못했습니다');
    const k=assign(p,dz.segments);window.dadamIntroNames?.(p);p.diarInfo={n:k,sec:dz.sec,manual:{th,n}};await save(p);renderReview();
    info('화자 '+k+'명으로 다시 나눴습니다'+(k<2?' · 그래도 1명이면 「아주 잘게」나 사람 수를 골라 다시 해 보세요':'')+' · 이름은 화자 이름을 눌러 바꿀 수 있습니다. (되돌리기: ↩)')}
   catch(e){info('화자 나누기 실패: '+e.message)}finally{b.disabled=false}};
 };
 const ub=make('button','↩','compact outline');ub.type='button';ub.title='화자 나누기/통합 되돌리기';ub.hidden=true;b.after(ub);
 ub.onclick=async()=>{const p=current;if(!p?.previousDraft)return;if(!await ask('이전 초안으로 되돌릴까요? 지금 스크립트는 사라집니다.','되돌리기','취소'))return;p.speakers=p.previousDraft.speakers;p.segments=p.previousDraft.segments;delete p.previousDraft;if(p.diarInfo)delete p.diarInfo.manual;await save(p);renderReview();info('화자 나누기 전으로 되돌렸습니다.')};
 if(typeof renderReview==='function'){const _r=renderReview;renderReview=(...a)=>{const r=_r(...a);ub.hidden=!current?.previousDraft;ub.title=current?.diarInfo?.manual?'화자 나누기/통합 되돌리기':'이전 초안(정밀 변환 전)으로 되돌리기';return r}}
 window.dadamResplit=(p,diar)=>assign(p,diar);
})();

/* ---------- 50. v0.4.6: 「원본 기반 AI 재검토」를 어느 화면에서나 바로 (실시간 스크립트 줄 · 검토 화면 위쪽) ---------- */
(()=>{const rc=$('recheck');if(!rc)return;
 const mk=()=>{const x=make('button','🎯 원본 기반 AI 재검토','compact btn-ai rcShort');x.type='button';x.title='저장된 원음 전체를 처음부터 다시 정밀하게 받아쓰고 화자를 정리합니다 (실시간 초안보다 정확)';x.onclick=()=>{if(!current)return notice('먼저 녹음하거나 회의를 선택하세요.');if(rec&&rec.state!=='inactive')return notice('녹음을 마친 뒤 누르세요.');if($('review').hidden)show('review');rc.click()};return x}; // 진행 상황이 보이도록 스크립트 검토 화면으로 옮겨 실행
 const ft=$('fixTypos');if(ft)ft.before(mk());
 const bar=typeof reviewBar==='function'?reviewBar():null;if(bar)bar.prepend(mk());
 for(const r of document.querySelectorAll('section.media .radiorec'))r.append(mk()); // 라디오·유튜브·웹세미나 녹음 줄에도
})();

/* ---------- 51. v0.4.6: 키 없이 고치기(AI 활용·맥락 교정 대체) · 참고자료에서 찾기 · 녹음 중 참고자료 자동 찾기 ---------- */
(()=>{
 const segsOf=p=>(p?.segments||[]).filter(s=>s.text?.trim()&&!/^\[/.test(s.text));
 // 키가 없을 때: 용어사전·「모두 바꾸기」 내역(TERMS)과 금액 표기를 다시 적용하고, 핵심 문장을 원문에서 골라 정리 (외부 전송 없음)
 window.dadamLocalFix=async(p,withSummary)=>{let n=0;
  for(const s of segsOf(p)){const t=(window.dadamAmt||(x=>x))(fixTerms(s.text));if(t!==s.text){if(!s.original)s.original=s.text;s.text=t;n++}}
  if(withSummary&&window.dadamLocalTpl){const mm=String(p.notes||'').match(/\n*■ 메모 정리 \([^)]*\)[\s\S]*$/);p.notes=window.dadamLocalTpl(p,'general')+(mm?'\n\n'+mm[0].trim():'');if(current===p)$('notes').value=p.notes}
  await save(p).catch(()=>{});const box=$('live');if(box){box.textContent='';liveRendered=0;renderLive(p)}if(current===p&&typeof renderReview==='function')renderReview();return n};
 // 참고자료 문장 나누기·찾기 (이 PC 메모리 안에서만)
 const sents=()=>{const out=[];for(const m of window.dadamMat||[])for(const x of String(m.text).split(/(?<=[.!?。다요])\s+|\n+/)){const t=x.trim();if(t.length<6)continue;for(let i=0;i<t.length;i+=220)out.push({name:m.name,text:t.slice(i,i+220)})}return out};
 const STOP=/^(이|그|저|것|수|등|및|또는|그리고|있습니다|합니다|입니다|있나요|인가요|무엇|어떻게|얼마|언제|어디|누가|관련|대해|대한|부분|내용|질문|말씀|주시|해주|이번|해당)$/;
 const toks=q=>String(q).replace(/[?？.!,·()\[\]"'“”]/g,' ').split(/\s+/).map(w=>w.replace(/(은|는|이|가|을|를|에|에서|의|로|으로|와|과|도|만|이요|요|입니까|습니까|나요)$/,'')).filter(w=>w.length>=2&&!STOP.test(w));
 window.dadamMatSearch=(q,k=5)=>{const T=[...new Set(toks(q))];if(!T.length)return [];const num=(String(q).match(/\d[\d,.]*/g)||[]);
  return sents().map(x=>({...x,v:T.reduce((a,w)=>a+(x.text.includes(w)?(w.length>=3?3:2):0),0)+num.reduce((a,d)=>a+(x.text.includes(d)?3:0),0)})).filter(x=>x.v>=3).sort((a,b)=>b.v-a.v).slice(0,k)};
 const noMat=()=>!(window.dadamMat||[]).length;
 const NOMAT='📎 참고자료를 먼저 넣으세요 (녹음 화면 「+ 파일」 옆 「참고자료」 · 새로고침하면 다시 넣어야 합니다)';
 const show=(el,list,q)=>{el.hidden=false;el.replaceChildren();if(noMat()){el.textContent=NOMAT;return}
  if(!list.length){el.textContent='「'+String(q).slice(0,30)+'」 관련 문장을 참고자료에서 찾지 못했습니다.';return}
  el.append(make('div','📎 참고자료 관련 문장 '+list.length+'개 (이 PC에서 찾음)','mathead'));for(const x of list){const r=make('div',undefined,'matrow');r.append(make('span',x.name.replace(/\.\w+$/,''),'matname'),document.createTextNode(' '+x.text));el.append(r)}};
 // 검토 화면: 질문칸 옆 절반에 「참고자료에서 찾기」 + 「녹음 중 참고자료 찾기」 켜기
 const ask=document.querySelector('.rvask');
 if(ask){const row=make('div',undefined,'askrow2');ask.before(row);row.append(ask);
  const mq=document.createElement('input');mq.type='search';mq.className='rvmat';mq.placeholder='📎 참고자료에서 찾기 (Enter)';mq.title='넣어 둔 참고자료(PDF·워드·엑셀 등)에서 관련 문장을 찾습니다. 이 PC 메모리 안에서만 찾고 외부로 보내지 않습니다.';
  const auto=make('button','🎙 녹음 중 참고자료 찾기','compact outline matauto');auto.type='button';auto.title='켜 두면 녹음 중 질문이 나올 때마다 참고자료에서 관련 문장을 찾아 실시간 스크립트 아래에 띄웁니다 (이 PC 안에서만)';
  let on=lsGet('dadamMatAuto','0')==='1';const paint=()=>{auto.classList.toggle('on',on);auto.setAttribute('aria-pressed',String(on))};paint();
  auto.onclick=()=>{on=!on;lsSet('dadamMatAuto',on?'1':'0');paint();window.dadamMatAutoOn=on;if(on&&noMat())notice(NOMAT)};window.dadamMatAutoOn=on;
  row.append(mq,auto);const res=make('div','','rvans rvmatres');res.hidden=true;row.after(res);
  mq.onkeydown=e=>{if(e.key!=='Enter')return;e.preventDefault();const q=mq.value.trim();if(!q)return;show(res,window.dadamMatSearch(q),q)}}
 // 녹음 중: 새로 확정된 발언이 질문이면 참고자료에서 찾아 실시간 스크립트 아래에 띄운다
 const live=$('live');if(!live)return;const lp=make('div','','rvans livemat');lp.hidden=true;live.after(lp);let lastId=null;
 const _rl=renderLive;renderLive=(p,...a)=>{const r=_rl(p,...a);try{
  if(window.dadamMatAutoOn&&rec&&rec.state!=='inactive'&&!noMat()){const S=segsOf(p),last=S[S.length-1];
   if(last&&last.id!==lastId){lastId=last.id;const qs=String(last.text).split(/(?<=[?？])\s*/).filter(x=>isQuestion(x)),q=qs[qs.length-1];
    if(q){const L=window.dadamMatSearch(q,3);if(L.length){show(lp,L,q);lp.prepend(make('div','❓ '+fmt(last.start)+' '+q.slice(0,60),'matq'))}}}}
  else if(!(rec&&rec.state!=='inactive'))lp.hidden=true}catch(e){}return r};
})();

/* ---------- 52. v0.4.6: 검토 도구 줄 순서 — 읽기·배속·화자명 읽기 | 👥 화자 나누기/통합 ↩ | 🧠 마인드맵 | 회사명 ---------- */
setTimeout(()=>{const bar=typeof reviewBar==='function'?reviewBar():null;if(!bar)return;
 const who=bar.querySelector('.ttsWho')?.closest('label');
 if(who){for(const n of who.childNodes)if(n.nodeType===3&&/화자명/.test(n.textContent))n.textContent=' 화자명 읽기';who.title='「읽기」로 소리 내어 읽을 때 화자 이름도 함께 읽습니다 (화자 구분과는 관계없음)'}
 const sp=[...bar.querySelectorAll('button')].find(x=>/화자 나누기\/통합/.test(x.textContent)),ub=[...bar.querySelectorAll('button')].find(x=>x.textContent==='↩'),mm=[...bar.querySelectorAll('button')].find(x=>/마인드맵/.test(x.textContent)),cs=bar.querySelector('.casein');
 if(who){const c=who.querySelector('input');if(c&&c.checked){c.checked=false;c.dispatchEvent(new Event('change'))}who.hidden=true;who.style.display='none'} // 화자명 읽기: 사용하지 않음
 const anchor=bar.querySelector('select')||who||null;if(sp&&anchor){anchor.after(sp);if(ub)sp.after(ub);if(mm)(ub||sp).after(mm)}if(cs)bar.append(cs);
},50);

/* ---------- 53. v0.4.6: 마우스를 올렸을 때 나오는 설명을 심플한 말풍선으로 (브라우저 기본 노란 상자 대신) ---------- */
(()=>{if(matchMedia('(hover:none)').matches)return; // 터치 기기는 기본 동작
 const tip=document.createElement('div');tip.className='dtip';document.body.append(tip);let cur=null,tm=0;
 const hide=()=>{clearTimeout(tm);tip.classList.remove('on');if(cur&&cur.dataset.tip!==undefined&&!cur.title)cur.title=cur.dataset.tip;cur=null};
 document.addEventListener('mouseover',e=>{const el=e.target.closest?.('[title]');if(!el||el===cur)return;if(el.closest('dialog')&&!el.closest('dialog[open]'))return;
  hide();const t=el.getAttribute('title');if(!t||!t.trim())return;cur=el;el.dataset.tip=t;el.removeAttribute('title'); // 기본 상자가 겹치지 않게 잠시 뺐다가 나갈 때 되돌린다
  tm=setTimeout(()=>{if(cur!==el)return;tip.textContent=t;const r=el.getBoundingClientRect();tip.style.left='0px';tip.style.top='0px';tip.classList.add('on');
   const w=tip.offsetWidth,h=tip.offsetHeight;let x=r.left+r.width/2-w/2,y=r.bottom+6;if(y+h>innerHeight-4)y=r.top-h-6;x=Math.max(6,Math.min(x,innerWidth-w-6));tip.style.left=x+'px';tip.style.top=y+'px'},350)},true);
 document.addEventListener('mouseout',e=>{if(cur&&(!e.relatedTarget||!cur.contains(e.relatedTarget)))hide()},true);
 addEventListener('scroll',hide,true);addEventListener('mousedown',hide,true);
})();

/* ---------- 54. v0.4.6: wma 등 브라우저가 재생 못 하는 원본 — 이 PC 안에서 wav로 바꿔 재생 ---------- */
(()=>{const done=new Map();
 const fix=async el=>{const p=current;if(!p||!el.error)return;let blob=p.blob;if((!blob||!blob.size)&&p.linked&&typeof linkedBlob==='function')blob=await linkedBlob(p);if(!blob||!blob.size)return;
  if(done.has(p.id)){const u=done.get(p.id);if(u&&el.src!==u)el.src=u;return}done.set(p.id,'');
  try{status('recordStatus','이 형식은 브라우저가 바로 재생하지 못해 이 PC 안에서 변환 중…');if(!blob.name&&p.name)try{blob=new File([blob],p.name)}catch{}
   const pcm=await decodeFallback(blob,m=>status('recordStatus',m));const u=URL.createObjectURL(wavBlob([pcm],16000));done.set(p.id,u);
   if(current===p)for(const id of ['audio','reviewAudio'])$(id).src=u;if(!p.duration)p.duration=pcm.length/16000;status('recordStatus','재생할 수 있게 변환했습니다 (원본 파일은 그대로).')}
  catch(e){done.delete(p.id);status('recordStatus','재생 변환 실패: '+e.message)}};
 for(const id of ['audio','reviewAudio'])$(id)?.addEventListener('error',e=>fix(e.target));
})();

/* ---------- 55. v0.4.6: REC 옆 「스크립트만 생성」 — 녹음 없이 음성·영상 파일로 스크립트만 만든다 ---------- */
(()=>{const st=$('start');if(!st||$('scriptOnly'))return;
 const b=document.createElement('button');b.type='button';b.id='scriptOnly';b.className='outline two scriptonly';
 b.append(make('span','스크립트만'),make('small','생성'));
 b.title='녹음하지 않고, 불러온 음성·영상 파일(mp4·m4a·mp3·wav·wma·opus 등)로 스크립트만 만듭니다. 파일을 불러온 상태면 그 파일로 바로 시작합니다.';
 st.after(b);
 b.onclick=async()=>{
  if(audioBusy||saving||(rec&&rec.state!=='inactive'))return;
  const p=current,has=p&&!p.segments?.length&&((p.blob&&p.blob.size)||p.linked||p.localPath);
  if(has){status('recordStatus','불러온 파일로 스크립트를 만듭니다: '+(p.name||p.title));return runAI('transcribe',$('convert'),'jobStatus')}
  $('importBtn').click()}; // 파일 선택 → 불러오면 바로 스크립트 생성
 const sync=()=>{b.disabled=!!(rec&&rec.state!=='inactive')||audioBusy||saving};setInterval(sync,700);
})();

/* ---------- 56. v0.4.6: 참고자료 칸과 「+ 파일」을 한 묶음으로 (좁으면 둘이 함께 다음 줄로) ---------- */
setTimeout(()=>{const ib=$('importBtn'),mt=document.querySelector('.recrow .mtline');if(!ib||!mt||ib.parentElement.classList.contains('rgrp'))return;
 const g=document.createElement('div');g.className='rgrp';mt.before(g);g.append(mt,ib)},80);

/* ---------- 57. v0.4.6: 자기소개(이름을 말하면) → 그 이름을 화자명으로 ----------
   "MBN 이혁춘 기자인데요", "청사관리본부장 김학윤입니다", "저는 홍길동입니다" 같은 첫머리 소개를 찾는다.
   · 그 발언의 화자가 아직 기본 이름(질의자1·답변자1·화자1 등)이면 → 화자 이름을 바꾼다
   · 이미 다른 이름(장관, 다른 소개 이름)이면 → 목소리가 비슷해 묶인 것으로 보고 새 화자를 만들어,
     그 발언부터 같은 화자로 이어지는 발언까지 옮긴다 (다른 화자가 끼면 거기서 멈춤) */
(()=>{
 const TITLE='기자|특파원|앵커|위원장|위원|의원|교수|박사|변호사|회계사|대변인|장관|차관|청장|차장|본부장|국장|실장|부장|과장|팀장|센터장|원장|이사장|이사|대표|사무관|주무관|기획관|정책관|조사관|감독관|담당관|기장|단장|소장|총장|처장|선임|책임|대리|주임|사원';
 const STOP=/^(질문|답변|이번|오늘|지금|여기|저희|우리|그래서|그러니까|네|예|아니|관련|다음|제가|저는|정부|기관|발표|소속|이름|말씀|부탁|감사|안녕)/;
 const DEF=/^(질의자|답변자|화자|발언자|Q|A|미지정|화자 미지정|확인필요)\s*\d*$/;
 const nm=x=>x&&/^[가-힣]{2,4}$/.test(x)&&!STOP.test(x);
 function intro(text){const t=String(text||'').replace(/^(네|예|안녕하세요|안녕하십니까)[.,!\s]*/,'').slice(0,70);let m;
  // 이름 + 직함 + 입니다/인데요 (예: 이혁춘 기자인데요)
  if((m=t.match(new RegExp('([가-힣]{2,4})\\s?('+TITLE+')(?:입니다|이에요|예요|인데요|이고요|이구요)')))&&nm(m[1]))return m[1]+' '+m[2];
  // 직함 + 이름 + 입니다 (예: 청사관리본부장 김학윤입니다, 기장 김학윤입니다)
  if((m=t.match(new RegExp('[가-힣]*?('+TITLE+')\\s([가-힣]{2,4})(?:입니다|이에요|예요|인데요|이고요)')))&&nm(m[2]))return m[2]+' '+m[1];
  // 저는 홍길동입니다 / 홍길동이라고 합니다
  if((m=t.match(/(?:저는|제 이름은)\s?([가-힣]{2,4})(?:입니다|이에요|예요|이라고 합니다|라고 합니다)/))&&nm(m[1]))return m[1];
  return ''}
 window.dadamIntro=intro;
 window.dadamIntroNames=p=>{if(!p?.segments?.length)return 0;let n=0;const S=p.segments;
  for(let i=0;i<S.length;i++){const label=intro(S[i].text);if(!label)continue;
   const sp=p.speakers.find(x=>x.id===S[i].speaker);if(!sp)continue;
   if(sp.name===label)continue;
   const same=p.speakers.find(x=>x.name===label);
   if(DEF.test(sp.name)&&!same){sp.name=label;sp.intro=true;n++;continue}
   // 다른 사람 이름이 이미 붙은 화자 → 새(또는 같은 이름의 기존) 화자로 옮김
   const ns=same||{id:uid(),name:label,role:sp.role||'other',intro:true};if(!same)p.speakers.push(ns);
   const from=S[i].speaker;for(let j=i;j<S.length&&S[j].speaker===from;j++)S[j].speaker=ns.id;n++}
  return n};
})();

/* ---------- 58. v0.4.6: TV·유튜브·라디오·웹세미나 녹음 중 — 화면은 위에 고정, 아래에 실시간 스크립트가 함께 보이게 ---------- */
(()=>{let was=null;
 const tick=()=>{const on=rec&&rec.state!=='inactive'&&recP?.mediaKind?$(recP.mediaKind):null,sec=on&&!on.hidden&&on.classList.contains('media')?on:null;
  for(const s of document.querySelectorAll('section.media'))if(s!==sec)s.classList.remove('recmode');
  if(!sec){was=null;return}
  sec.classList.add('recmode');const mc=sec.querySelector('.mediacard');document.documentElement.style.setProperty('--mh',(mc?.offsetHeight||480)+'px');
  if(was!==sec){was=sec;setTimeout(()=>{const y=sec.getBoundingClientRect().top+scrollY-6;scrollTo({top:y,behavior:'smooth'})},150)}};
 setInterval(tick,600);
 // 새 문장이 들어오면 스크립트 칸을 맨 아래로 (사용자가 위로 올려 읽는 중이면 그대로)
 const lv=$('live');if(lv){let stick=true;lv.addEventListener('scroll',()=>{stick=lv.scrollHeight-lv.scrollTop-lv.clientHeight<60});new MutationObserver(()=>{if(stick&&document.querySelector('section.media.recmode'))lv.scrollTop=lv.scrollHeight}).observe(lv,{childList:true,subtree:true,characterData:true})}
})();

/* ---------- 59. 다운로드: 내용은 dl.js (웹판 다운로드 화면·download.html·PC판 공용) ---------- */
(()=>{if(location.protocol!=='app:')return; // PC판: 웹의 다운로드 페이지(download.html) 내용을 불러와 그대로 표시하고, 최신 dl.js로 버전 목록을 그린다 (인터넷이 없으면 설치본 내용 그대로)
 const W='https://tojidi-debug.github.io/DADAM/',t=Math.floor(Date.now()/600000);
 const load=async()=>{try{const h=await (await fetch(W+'download.html?t='+t,{cache:'no-cache'})).text();const d=new DOMParser().parseFromString(h,'text/html').querySelector('.dlcard');const c=document.querySelector('#download .dlcard');if(d&&c){c.innerHTML=d.innerHTML;c.querySelectorAll('a[href^="./"]').forEach(a=>a.href=W+a.getAttribute('href').slice(2))}}catch(e){}
  const sc=document.createElement('script');sc.src=W+'dl.js?t='+t;document.body.append(sc)};
 let done=false;const go=()=>{if(done||$('download').hidden)return;done=true;load()};new MutationObserver(go).observe($('download'),{attributes:true,attributeFilter:['hidden']})})();

/* ---------- 60. 소스 보기 막기 (웹·PC·앱 공통): 오른쪽 클릭 메뉴, F12·Ctrl+U·Ctrl+Shift+I/J/C·Ctrl+S 막기
   ※ 웹 브라우저는 구조상 완전히 숨길 수 없어 '쉽게 보지 못하게' 하는 수준. 글자 입력칸에서는 오른쪽 클릭(붙여넣기 등) 허용 ---------- */
(()=>{const typing=t=>t&&(t.closest?.('input,textarea,[contenteditable="true"],select'));
 document.addEventListener('contextmenu',e=>{if(!typing(e.target))e.preventDefault()},true);
 document.addEventListener('keydown',e=>{const k=(e.key||'').toLowerCase(),c=e.ctrlKey||e.metaKey;
  if(k==='f12'||(c&&k==='u')||(c&&k==='s'&&!e.shiftKey)||(c&&e.shiftKey&&['i','j','c','k'].includes(k))||(e.metaKey&&e.altKey&&['i','j','c','u'].includes(k))){e.preventDefault();e.stopPropagation()}},true);
})();

/* ---------- 61. 떠 있는 막대 위치: 상단 메뉴의 마지막 버튼(다운로드) 바로 오른쪽, 같은 높이에서 시작 (휴대폰은 아래쪽) ---------- */
(()=>{const place=()=>{const d=$('sideDock');if(!d)return;if(innerWidth<=640){d.style.left=d.style.top='';return}
  const btns=[...document.querySelectorAll('.topnav button')].filter(b=>b.offsetParent);const last=btns[btns.length-1];if(!last)return;
  const r=last.getBoundingClientRect(),w=d.offsetWidth||44;if(innerWidth>=1265){const hh=document.querySelector('header')?.offsetHeight||72;d.style.left=(innerWidth-w-12)+'px';d.style.right='auto';d.style.top=(hh+12)+'px';return} /* 넓은 화면: 헤더 아래 맨 오른쪽 끝 */let x=r.right+10;if(x+w>innerWidth-4)x=innerWidth-w-6;d.style.left=x+'px';d.style.right='auto';d.style.top=Math.max(6,r.top-5)+'px'};
 addEventListener('resize',place);setInterval(place,1500);setTimeout(place,300);})();

/* ---------- 62. 맨 위로(↑) 동그란 버튼을 떠 있는 막대 맨 아래로 (스크롤하면 나타남) ---------- */
(()=>{const mv=()=>{const d=$('sideDock'),t=document.querySelector('.totop');if(!d||!t)return;if(d.lastElementChild!==t)d.append(t);t.classList.add('indock')};setTimeout(mv,400);setInterval(mv,2000)})();

/* ---------- 63. 설치형 앱(PWA): github.io 웹판에서만 서비스워커 등록 · 앱으로 열리면 표시 ---------- */
(()=>{if(location.hostname==='tojidi-debug.github.io'&&'serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
 if(matchMedia('(display-mode: standalone)').matches||navigator.standalone)document.body.classList.add('isapp');
 if(/[?&]install=1/.test(location.search))setTimeout(()=>{try{show('download')}catch{}},600)})();

/* 소개 영상 목록·파일은 항상 웹 홈페이지(github.io)에서 불러옴 — PC판도 따로 저장하지 않고 최신 목록 사용 */
const INTRO={base:location.hostname==='tojidi-debug.github.io'?'':'https://tojidi-debug.github.io/DADAM/',list:['studio','seminar','cafe','briefing']};
fetch(INTRO.base+'img/intro.json?t='+Date.now()).then(r=>r.ok?r.json():null).then(j=>{if(Array.isArray(j)&&j.length)INTRO.list=j.filter(x=>/^[a-z0-9_-]+$/.test(x))}).catch(()=>{});
/* ---------- 64. 바로보기 첫 화면: 소개 영상 첫 장면 + ▶ — 누르면 한 번 재생 → 끝나면 마스코트 화면 ---------- */
(()=>{for(const sec of document.querySelectorAll('section.media')){const box=sec.querySelector('.viewerbox');if(!box)continue;
 const busy=()=>!!box.querySelector('canvas,webview,iframe,video:not(.introvid)');
 const drop=()=>{box.querySelectorAll('.introvid').forEach(v=>{v.pause();v.remove()});box.querySelector('.introplay')?.remove()};
 const play=()=>{if(sec.hidden||busy()||box.querySelector('.introvid'))return;
  const v=document.createElement('video');v.className='introvid';const L=INTRO.list,nm=L[Math.floor(Math.random()*L.length)];v.src=INTRO.base+'img/intro_'+nm+'.mp4';v.poster=INTRO.base+'img/intro_'+nm+'.jpg';v.preload='none';v.playsInline=true;v.setAttribute('playsinline','');v.title='누르면 소개 영상 재생';
  const pb=document.createElement('button');pb.type='button';pb.className='introplay';pb.textContent='▶';pb.title='소개 영상 재생';
  const go=()=>{pb.remove();v.play().catch(drop)};pb.onclick=go;v.onclick=()=>{if(v.paused&&!v.currentTime)go()};
  v.onended=v.onerror=drop;box.prepend(v,pb)};
 new MutationObserver(()=>{if(sec.hidden)drop();else play()}).observe(sec,{attributes:true,attributeFilter:['hidden']});
 new MutationObserver(()=>{if(busy())drop()}).observe(box,{childList:true,subtree:true});
 if(!sec.hidden)setTimeout(play,500)}})();

/* ---------- 65. ESC: 플로팅 메뉴에서 펼쳐진 창(최근 사용·메모 등) 닫기 ---------- */
addEventListener('keydown',e=>{if(e.key!=='Escape')return;let n=0;
 for(const p of document.querySelectorAll('.frpanel,.fmpanel,.qpanel')){if(p.hidden||!p.offsetParent)continue;
  const c=[...p.querySelectorAll('button')].find(b=>/^닫기/.test(b.textContent.trim())||b.classList.contains('frclose'));if(c){c.click();n++}}
 if(n)e.preventDefault()});

/* ---------- 66. v0.4.7 회의록 도구(노트북 자료 반영): 받는 사람별 3종 · 지난 회의와 비교 · 4대 항목 검수 · 유튜브 챕터 ---------- */
(()=>{
 const sumBtn=$('summary');if(!sumBtn)return;
 const segsOf=p=>(p?.segments||[]).filter(s=>s.text?.trim()&&!/^\[/.test(s.text));
 const T=s=>{s=Math.max(0,Math.floor(s||0));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60,P=n=>String(n).padStart(2,'0');return (h?h+':'+P(m):P(m))+':'+P(x)};
 const st=t=>{const e=$('summaryStatus');if(e)e.textContent=t};
 const rows=n=>String(n||'').split('\n').filter(l=>/^\s*\|/.test(l)&&!/^\s*\|[\s:|-]+\|\s*$/.test(l)).map(l=>l.split('|').slice(1,-1).map(c=>c.trim())).filter(c=>c.length>=2&&!/^할\s?일$|^업무$|^내용$/.test(c[0]));
 const todoOf=n=>{const r=rows(n);if(r.length)return r.map(c=>({t:c[0],who:c[1]||'',due:c[2]||''}));
  const L=String(n||'').split('\n'),o=[];let on=false;for(const l of L){if(/할\s?일|액션|후속/.test(l)&&l.length<40){on=true;continue}if(on&&/^\s*(■|#|\d+[.)]\s)/.test(l))on=false;if(on&&/^\s*[-•·]/.test(l))o.push({t:l.replace(/^\s*[-•·]\s*/,''),who:'',due:''})}return o};
 const show=(title,text,p)=>{const d=document.createElement('dialog');d.className='ask';d.style.maxWidth='640px';d.style.width='92vw';
  const h=make('p',title);h.style.fontWeight='700';const ta=document.createElement('textarea');ta.value=text;ta.rows=16;ta.style.width='100%';ta.style.fontSize='13px';
  const row=make('div',undefined,'askrow'),cp=make('button','복사','compact outline'),add=make('button','메모에 추가','compact outline'),x=make('button','닫기','primary compact');
  cp.onclick=()=>{navigator.clipboard?.writeText(ta.value).then(()=>cp.textContent='복사됨').catch(()=>{ta.select();document.execCommand('copy')})};
  add.onclick=async()=>{if(!p)return;p.notes=(p.notes?p.notes.trim()+'\n\n':'')+'■ '+title+'\n'+ta.value.trim();$('notes').value=p.notes;await save(p).catch(()=>{});add.textContent='추가됨'};
  x.onclick=()=>{d.close();d.remove()};row.append(cp,add,x);d.append(h,ta,row);document.body.append(d);d.showModal()};
 const useGem=async(w,msg)=>{const u=await window.dadamUseAI(w);if(!u)return false;try{await geminiReady(msg);return true}catch{return false}};
 const scriptTxt=(p,max=60000)=>segsOf(p).map(s=>'['+T(s.start)+'] '+(p.speakers.find(x=>x.id===s.speaker)?.name||'')+': '+s.text).join('\n').slice(0,max);

 // ① 받는 사람별 3종
 async function audience(){const p=current;if(!p)return;const n=(p.notes||'').trim();if(!n&&!segsOf(p).length)return st('먼저 「AI 요약」으로 회의록을 만들어 주세요.');
  if(await useGem('받는 사람별 정리','회의록(글자)을 Google Gemini로 보내 받는 사람별 3가지로 바꿀까요? 기밀 자료는 보내지 마세요.')){st('받는 사람별 정리 중…');
   try{const r=await geminiCall([{text:'아래 회의록으로 세 가지를 만드세요. ① 참석자용 전체 회의록 ② 불참자용 다섯 줄 요약 ③ 담당자별로 자기 할 일만 담은 짧은 메일(담당자마다 제목·본문). 규칙: 회의록에 없는 내용은 쓰지 말 것, 담당자·기한이 없으면 "미정", 애매하면 "확인 필요". \'~했음\' 문체.\n\n'+(n||scriptTxt(p))}],{temperature:0.1});st('');return show('받는 사람별 회의록',r,p)}catch(e){st('Gemini 실패('+e.message+') · 내 PC 정리로 만듭니다')}}
  const lines=n.split('\n').map(l=>l.trim()).filter(l=>/^[-•·]|^\d+[.)]/.test(l)&&!/^\|/.test(l));
  const td=todoOf(n),by={};for(const x of td){const w=x.who&&!/^-$/.test(x.who)?x.who:'미정';(by[w]=by[w]||[]).push(x)}
  const out=['① 참석자용 전체 회의록','',n||'(회의록 없음 — 「AI 요약」을 먼저 눌러 주세요)','','② 불참자용 다섯 줄 요약','',...(lines.slice(0,5).length?lines.slice(0,5):['(요약 문장을 찾지 못함)']),'','③ 담당자별 할 일 메일'];
  if(!td.length)out.push('','(회의록에서 할 일 표를 찾지 못함 — 일반 회의록 템플릿으로 요약하면 표가 생깁니다)');
  for(const [w,a] of Object.entries(by))out.push('','받는 사람: '+w,'제목: ['+(p.title||'회의')+'] 담당 업무 안내','본문: 회의에서 아래 업무를 맡으셨습니다.',...a.map(x=>'- '+x.t+' (기한: '+(x.due||'미정')+')'),'확인 부탁드립니다.');
  show('받는 사람별 회의록 (내 PC 정리)',out.join('\n'),p)}

 // ② 지난 회의와 비교
 async function compare(){const p=current;if(!p)return;const all=(await store('projects','getAll')).filter(x=>x.id!==p.id&&x.created<p.created).sort((a,b)=>b.created.localeCompare(a.created));
  const prev=all.find(x=>p.caseName&&x.caseName===p.caseName)||all.find(x=>(x.notes||'').trim());if(!prev)return st('비교할 지난 회의가 없습니다 (회의명을 같게 적으면 그 회의끼리 비교합니다).');
  const pt=todoOf(prev.notes),ct=todoOf(p.notes);
  if(await useGem('지난 회의 비교','지난 회의 할 일과 이번 회의록(글자)을 Google Gemini로 보내 비교할까요? 기밀 자료는 보내지 마세요.')){st('비교 중…');
   try{const r=await geminiCall([{text:'지난 회의 할 일과 이번 회의 내용을 비교해 "끝난 일 / 남은 일 / 새로 생긴 일" 세 묶음으로 나누세요. 근거가 된 이번 회의 발언 시각을 [mm:ss]로 붙이고, 판단이 어려우면 "확인 필요". 없는 내용은 쓰지 말 것.\n\n[지난 회의: '+prev.title+']\n'+((prev.notes||'').slice(0,15000))+'\n\n[이번 회의 회의록]\n'+((p.notes||'').slice(0,15000))+'\n\n[이번 회의 스크립트]\n'+scriptTxt(p,30000)}],{temperature:0.1});st('');return show('지난 회의와 비교 ('+prev.title+')',r,p)}catch(e){st('Gemini 실패('+e.message+') · 내 PC 정리로 만듭니다')}}
  const S=segsOf(p),words=t=>(t.match(/[가-힣A-Za-z0-9]{2,}/g)||[]).filter(w=>!/^(제출|요청|확인|검토|자료|관련|진행|부분|해서|합니다|하기)$/.test(w));
  const done=[],left=[];for(const x of pt){const ws=words(x.t).slice(0,4);const hit=S.find(s=>ws.filter(w=>s.text.includes(w)).length>=Math.min(2,ws.length));
   if(hit&&/했습니다|완료|드렸|제출했|끝났|마쳤/.test(hit.text))done.push('- '+x.t+' ['+T(hit.start)+'] '+hit.text.slice(0,60));else left.push('- '+x.t+(x.who?' ('+x.who+')':'')+(hit?' — 이번에 언급 ['+T(hit.start)+']':''))}
  const nw=ct.filter(c=>!pt.some(x=>words(x.t).slice(0,3).some(w=>c.t.includes(w)))).map(c=>'- '+c.t+(c.who?' ('+c.who+')':''));
  show('지난 회의와 비교 ('+prev.title+')',['[내 PC 정리: 낱말이 겹치는 발언으로 추정했습니다. 원문을 확인해 주세요]','','■ 끝난 일',...(done.length?done:['- (찾지 못함)']),'','■ 남은 일',...(left.length?left:['- (지난 회의 할 일 표가 없음)']),'','■ 새로 생긴 일',...(nw.length?nw:['- (이번 회의록에 할 일 표가 없음)'])].join('\n'),p)}

 // ③ 4대 항목 검수 (숫자·결정·담당·기한) — 내 PC에서만
 function check(){const p=current;if(!p)return;const n=p.notes||'';if(!n.trim())return st('검수할 회의록이 없습니다. 「AI 요약」을 먼저 눌러 주세요.');
  const scr=segsOf(p).map(s=>s.text).join(' ').replace(/[\s,]/g,''),nums=[...new Set((n.match(/\d[\d,.]*\s*(?:억|만|천|백만)?\s*원?|\d+\s*%/g)||[]).map(x=>x.trim()).filter(x=>/\d{2,}|[억만원%]/.test(x)))];
  const bad=nums.filter(x=>!scr.includes(x.replace(/[\s,]/g,'')));
  const td=todoOf(n),noWho=td.filter(x=>!x.who||/미정|확인/.test(x.who)),noDue=td.filter(x=>!x.due||/미정|확인/.test(x.due));
  const dec=(n.match(/결정|합의|확정/g)||[]).length;
  const o=['✅ 4대 항목 검수 (내 PC · 회의록 ↔ 스크립트 대조)','','① 숫자·금액: 회의록 '+nums.length+'개 중 스크립트와 글자가 다른 것 '+bad.length+'개',...bad.slice(0,15).map(x=>'   - '+x+' → 원음 확인'),
   '② 결정사항: '+(dec?'있음':'⚠ 회의록에 결정사항 항목이 안 보여요'),'③ 담당자: 할 일 '+td.length+'개 중 미정 '+noWho.length+'개',...noWho.slice(0,10).map(x=>'   - '+x.t),'④ 기한: 할 일 '+td.length+'개 중 미정 '+noDue.length+'개',...noDue.slice(0,10).map(x=>'   - '+x.t),
   '',td.length?'':'※ 할 일 표를 찾지 못했어요. 일반 회의록 템플릿으로 요약하면 표(할 일 | 담당 | 기한)가 만들어집니다.'];
  show('4대 항목 검수',o.join('\n'),null)}

 // ④ 유튜브 챕터 (00:00 시작 · 3개 이상 · 각 10초 이상) — 내 PC에서만
 function chapters(){const p=current;const S=segsOf(p);if(!S.length)return st('챕터를 만들 스크립트가 없습니다.');
  const end=(S.at(-1).end||S.at(-1).start)+1,N=Math.max(3,Math.min(10,Math.round(end/150)));if(end<30)return st('영상이 너무 짧아 챕터를 만들 수 없어요 (최소 30초).');
  const stop=/^(그래서|그리고|이제|근데|그런데|저희|우리|이거|그거|이것|그것|여기|거기|지금|오늘|정말|진짜|약간|그냥|합니다|있습니다|했습니다|하는|있는|되는|것을|것이|그런|이런|때문|어떻게|아니|네네|예예)$/;
  const out=[];for(let i=0;i<N;i++){const a=i?end*i/N:0,b=end*(i+1)/N;const seg=S.filter(s=>s.start>=a&&s.start<b);if(!seg.length)continue;
   const cnt={};for(const s of seg)for(const w of (s.text.match(/[가-힣A-Za-z0-9]{2,}/g)||[]).map(w=>w.replace(/(은|는|이|가|을|를|에|의|도|로|으로|에서|입니다|이에요|예요)$/,'')).filter(w=>w.length>=2&&!stop.test(w)))cnt[w]=(cnt[w]||0)+1;
   const kw=Object.entries(cnt).sort((x,y)=>y[1]-x[1]).slice(0,2).map(x=>x[0]);const t0=i?seg[0].start:0;
   if(out.length&&t0-out.at(-1).t<10)continue;out.push({t:t0,title:kw.length?kw.join(' · '):seg[0].text.slice(0,20)})}
  if(out.length<3)return st('챕터를 3개 이상 나눌 만큼 발언이 없어요.');
  show('유튜브 챕터 (설명란에 붙여 넣기)',['※ 첫 줄은 00:00, 각 10초 이상, 3개 이상 — 유튜브 챕터 규칙에 맞췄어요. 제목은 많이 나온 낱말이라 다듬어 주세요.','',...out.map(c=>T(c.t)+' '+c.title)].join('\n'),p)}

 const bar=make('div',undefined,'tplchips');bar.style.marginTop='4px';
 for(const [t,tip,f] of [['📨 받는 사람별','참석자용 전체 · 불참자용 5줄 · 담당자별 할 일 메일',audience],['🔁 지난 회의 비교','지난 회의 할 일 → 끝난 일·남은 일·새로 생긴 일',compare],['✅ 검수','숫자·결정·담당·기한 4대 항목을 스크립트와 대조',check],['🎬 챕터','유튜브 설명란용 타임스탬프(00:00~)',chapters]]){
  const b=make('button',t,'tplchip');b.type='button';b.title=tip;b.onclick=()=>Promise.resolve().then(f).catch(e=>st(e.message));bar.append(b)}
 sumBtn.after(bar);
})();

/* ---------- 67. v0.4.7 보존 기간 지난 녹음 정리: 기간(일)을 정해 두면 지난 회의를 목록으로 띄워 골라 지운다 ---------- */
(()=>{
 const hist=$('history');if(!hist)return;const h2=hist.previousElementSibling;
 const days=()=>Math.max(7,+lsGet('dadamKeepDays','90')||90);
 const btn=make('button','🗂 오래된 녹음 정리','compact outline');btn.type='button';btn.style.cssText='margin-left:8px;font-size:12px;padding:2px 8px;vertical-align:middle';
 const bar=make('div',undefined,'keepbar');bar.hidden=true;bar.style.cssText='font-size:12px;background:#fff7e6;border:1px solid #f3d9a4;border-radius:8px;padding:5px 9px;margin:4px 0;display:flex;gap:8px;align-items:center';
 h2?.append(btn);hist.before(bar);
 const old=async()=>{const lim=Date.now()-days()*864e5;return (await store('projects','getAll')).filter(p=>new Date(p.created).getTime()<lim).sort((a,b)=>a.created.localeCompare(b.created))};
 const MB=p=>p.noAudio?0:(p.size||0)/1048576;
 async function refresh(){const o=await old();btn.textContent='🗂 오래된 녹음 정리'+(o.length?' ('+o.length+')':'');
  const snooze=+lsGet('dadamKeepSnooze','0');bar.hidden=!o.length||Date.now()<snooze;bar.replaceChildren();
  if(o.length){const s=make('span','보존 기간('+days()+'일)이 지난 녹음 '+o.length+'개 · '+o.reduce((t,p)=>t+MB(p),0).toFixed(0)+'MB');const g=make('button','정리하기','compact primary'),l=make('button','일주일 뒤에','compact outline');g.type=l.type='button';
   g.onclick=openList;l.onclick=()=>{lsSet('dadamKeepSnooze',String(Date.now()+7*864e5));bar.hidden=true};bar.append(s,g,l)}}
 async function openList(){const busy=()=>audioBusy||saving||(rec&&rec.state!=='inactive');const d=document.createElement('dialog');d.className='ask';d.style.cssText='max-width:640px;width:92vw';
  const top=make('div');top.style.cssText='display:flex;gap:6px;align-items:center;font-size:13px';const inp=document.createElement('input');inp.type='number';inp.min='7';inp.value=days();inp.style.width='70px';
  top.append(make('b','보존 기간'),inp,make('span','일 지난 회의'));const box=make('div');box.style.cssText='max-height:52vh;overflow:auto;margin:8px 0;font-size:13px';
  const info=make('p','','muted');info.style.fontSize='11.5px';info.textContent='녹음 원본·스크립트·요약을 이 앱에서 함께 지웁니다. RECORDING·문서\\DADAM NOTE 폴더에 따로 저장된 파일은 지우지 않습니다.';
  const row=make('div',undefined,'askrow'),all=make('button','전체 선택','compact outline'),del=make('button','선택 삭제','compact primary'),x=make('button','닫기','compact outline');all.type=del.type=x.type='button';row.append(all,x,del);
  let list=[];const paint=async()=>{list=await old();box.replaceChildren();if(!list.length)box.append(make('p','보존 기간이 지난 회의가 없습니다.'));
   for(const p of list){const l=make('label',undefined,'check');l.style.cssText='display:flex;gap:8px;align-items:center;padding:3px 0;border-bottom:1px solid #eee';const c=document.createElement('input');c.type='checkbox';c.dataset.id=p.id;
    const dt=new Date(p.created);l.append(c,make('span',dt.getFullYear()+'.'+(dt.getMonth()+1)+'.'+dt.getDate()),make('span',p.title),make('span',(p.noAudio?'스크립트만':MB(p).toFixed(1)+'MB')+(p.notes?' · 요약 있음':''),'muted'));box.append(l)}};
  inp.onchange=()=>{lsSet('dadamKeepDays',String(Math.max(7,+inp.value||90)));paint().then(refresh)};
  all.onclick=()=>{const cs=[...box.querySelectorAll('input[type=checkbox]')],on=cs.some(c=>!c.checked);cs.forEach(c=>c.checked=on)};
  del.onclick=async()=>{const ids=[...box.querySelectorAll('input:checked')].map(c=>c.dataset.id);if(!ids.length)return;if(busy())return notice('현재 작업 완료 후 삭제해 주세요.');
   if(!await ask('선택한 회의 '+ids.length+'개의 녹음 원본·스크립트·요약을 이 앱에서 지울까요? 되돌릴 수 없습니다.','삭제','취소'))return;
   for(const id of ids){await store('projects','delete',id).catch(()=>{});await store('audio','delete',id).catch(()=>{});await store('audio','delete',id+':video').catch(()=>{});if(current?.id===id){current=null;$('live').textContent='';liveRendered=0}}
   await paint();await refresh();history().catch(()=>{})};
  x.onclick=()=>{d.close();d.remove()};d.append(make('h3','🗂 보존 기간 지난 녹음 정리'),top,box,info,row);document.body.append(d);d.showModal();paint()}
 btn.onclick=openList;
 (async()=>{for(let i=0;i<30&&!db;i++)await new Promise(r=>setTimeout(r,300));refresh().catch(()=>{})})();
})();

/* ---------- 52. 복습 퀴즈 (Alt 참고): 회의 내용을 문제로 다시 보기 · 기본은 이 PC에서 스크립트 원문으로, 「AI 모델 사용」을 켜면 Gemini ---------- */
(()=>{
 const segs=p=>(p?.segments||[]).filter(s=>s.text?.trim()&&!/^\[/.test(s.text));
 const AMT=/\d[\d,.]*\s*(?:억|만|천|백만)?\s*(?:원|%|개월|년|명|건|개|주|일)|[일이삼사오육칠팔구십백천]+\s*(?:억|만)\s*원/;
 const DATE=/\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}일까지|다음\s*주\s*[월화수목금]요일/;
 const seek=t=>{const a=$('reviewAudio');if(a&&!a.hidden){a.currentTime=Math.max(0,+t||0);a.play().catch(()=>{})}const i=current?.segments.findIndex((s,k,arr)=>s.start<=t&&(!arr[k+1]||arr[k+1].start>t));document.querySelectorAll('#segments .seg')[i]?.scrollIntoView({block:'center',behavior:'smooth'})};
 // 내 PC: 금액·날짜·핵심 용어가 든 발언에서 그 낱말을 빈칸으로 (문장을 지어내지 않음)
 function localQuiz(p,n=8){
  const S=segs(p),terms=(typeof meetTermsFrom==='function'?meetTermsFrom(S.map(s=>s.text).join(' ')):[]).slice(0,20),used=new Set(),out=[];
  const cand=[];for(const s of S){const t=s.text.length>160?s.text.slice(0,160)+'…':s.text;
   let m=t.match(DATE)||t.match(AMT),kind=m?(DATE.test(m[0])?'날짜':'숫자'):'';let a=m?.[0].trim();
   if(!a){const w=terms.find(w=>t.includes(w)&&!used.has(w));if(w){a=w;kind='용어'}}
   if(a&&a.length>=2&&!used.has(a))cand.push({q:t.replace(a,'＿＿＿'),a,t:s.start,kind,w:kind==='용어'?1:2})}
  // 숫자·날짜 문제를 먼저, 회의 앞뒤로 고르게
  const step=Math.max(1,Math.floor(cand.length/n));
  for(const x of [...cand.filter(c=>c.w===2),...cand.filter(c=>c.w===1)]){if(out.length>=n)break;if(used.has(x.a))continue;used.add(x.a);out.push(x)}
  return out.sort((a,b)=>a.t-b.t).slice(0,n);
 }
 function parseAI(r){const out=[];for(const ln of String(r).split('\n')){const m=ln.match(/Q\s*[:：]\s*(.+?)\s*\|\s*A\s*[:：]\s*(.+?)\s*\|\s*T\s*[:：]\s*\[?(\d{1,2}):(\d{2})(?::(\d{2}))?/i);if(m){const t=m[5]!==undefined?(+m[3])*3600+(+m[4])*60+(+m[5]):(+m[3])*60+(+m[4]);out.push({q:m[1],a:m[2],t,kind:'AI'})}}return out}
 function showQuiz(p,list,how){
  const d=document.createElement('dialog');d.className='ask quizdlg';
  const head=make('p','📝 복습 퀴즈 · '+list.length+'문제 ('+how+')'),box=make('div',undefined,'quizbox');
  let shown=0;const cnt=make('span','','quizcnt');const paint=()=>cnt.textContent='정답 확인 '+shown+'/'+list.length;
  list.forEach((x,i)=>{const r=make('div',undefined,'quizrow');
   const q=make('div',(i+1)+'. '+x.q,'quizq'),a=make('div','정답: '+x.a,'quiza');a.hidden=true;
   const bs=make('div',undefined,'quizbtns'),see=make('button','정답 보기','compact outline'),go=make('button','▶ '+fmt(x.t),'compact outline');see.type=go.type='button';
   see.onclick=()=>{if(a.hidden){a.hidden=false;shown++;paint()}see.disabled=true};go.title='이 발언부터 듣기';go.onclick=()=>{d.close();d.remove();seek(x.t)};
   bs.append(see,go);r.append(q,a,bs);box.append(r)});
  const row=make('div',undefined,'askrow'),all=make('button','정답 모두 보기','compact outline'),cl=make('button','닫기','compact outline');all.type=cl.type='button';
  all.onclick=()=>{box.querySelectorAll('.quiza').forEach(a=>a.hidden=false);box.querySelectorAll('.quizbtns button:first-child').forEach(b=>b.disabled=true);shown=list.length;paint()};
  cl.onclick=()=>{d.close();d.remove()};row.append(cnt,all,cl);paint();
  d.append(head,box,row);document.body.append(d);d.showModal();
 }
 async function run(){
  const p=current;if(!p)return;const S=segs(p);if(S.length<3)return notice('퀴즈를 만들 스크립트가 부족합니다.');
  let u=false;try{u=await window.dadamUseAI('복습 퀴즈')}catch(e){}
  if(u){try{await geminiReady('현재 스크립트(글자)를 Google Gemini에 보내 복습 퀴즈를 만들까요? 기밀 자료는 보내지 마세요.');
    const r=await geminiCall([{text:'아래 회의 스크립트로 복습 퀴즈 6문제를 만드세요. 스크립트에 있는 사실만, 금액·날짜·결정사항·할 일 위주로. 한 줄에 한 문제, 형식은 정확히 "Q: 질문 | A: 짧은 정답 | T: mm:ss(근거 발언 시각)". 다른 말은 쓰지 마세요.\n\n'+transcript()}],{temperature:0.2});
    const l=parseAI(r);if(l.length&&current===p)return showQuiz(p,l,'Gemini · 정답은 원음과 대조하세요')}catch(e){}}
  const l=localQuiz(p);if(!l.length)return notice('빈칸으로 만들 금액·날짜·용어를 찾지 못했습니다.');
  showQuiz(p,l,'내 PC · 스크립트 원문 빈칸');
 }
 const add=()=>{const bar=typeof reviewBar==='function'?reviewBar():$('rvBar');if(!bar||bar.querySelector('.quizbtn'))return;
  const b=make('button','📝 퀴즈','compact outline quizbtn');b.type='button';b.title='회의 내용을 빈칸 문제로 복습 (금액·날짜·용어 · 시각을 누르면 그 부분 재생)';b.onclick=run;bar.append(b)};
 setTimeout(add,0);
 const st=document.createElement('style');st.textContent='.quizdlg{max-width:min(640px,94vw)}.quizbox{max-height:62vh;overflow:auto;display:grid;gap:8px;margin:6px 0}.quizrow{border:1px solid #eee3dd;border-radius:8px;padding:7px 9px}.quizq{font-size:13px;line-height:1.5}.quiza{font-size:13px;color:#ac4c37;font-weight:700;margin-top:3px}.quizbtns{display:flex;gap:6px;margin-top:5px}.quizcnt{font-size:12px;color:#777;margin-right:auto;align-self:center}';
 document.head.append(st);
})();
