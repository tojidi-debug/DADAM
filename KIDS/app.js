/* 집사용 — 소리를 듣고 지금 마음을 이모티콘으로 + 우리 아이 맞춤 팁 (재미용 추정, 처리는 이 기기 안에서만, 소리는 저장하지 않음) */
const $=id=>document.getElementById(id);
const LS={get:(k,d)=>{try{const v=localStorage.getItem('jipsa_'+k);return v==null?d:JSON.parse(v)}catch{return d}},set:(k,v)=>{try{localStorage.setItem('jipsa_'+k,JSON.stringify(v))}catch{}}};
const STATES=['hungry','play','annoyed','sleepy','happy','lonely'];
const NAME={hungry:'배고픔',play:'놀고 싶음',annoyed:'귀찮음',sleepy:'졸림',happy:'기분 좋음',lonely:'외로움·불안',unknown:'잘 모름'};
const MOOD={hungry:['보챔','활발'],play:['신남','활발'],annoyed:['언짢음','예민'],sleepy:['편안','나른'],happy:['좋음','편안'],lonely:['불안','예민'],unknown:['?','?']};
const C={dog:69,bark:70,yip:71,howl:72,bowwow:73,growl:74,whimper:75,cat:76,purr:77,meow:78,hiss:79,caterwaul:80,bird:106,birdvoc:107,chirp:108,squawk:109,speech:0};
const KR={bark:'멍멍',yip:'깽깽',howl:'우우~',bowwow:'멍멍',growl:'으르렁',whimper:'낑낑',purr:'그르릉',meow:'야옹',hiss:'하악',caterwaul:'우앵~',birdvoc:'재잘재잘',chirp:'짹짹',squawk:'꽥!',speech:'말소리'};
const MINE={cat:['meow','purr','hiss','caterwaul'],dog:['bark','yip','howl','bowwow','growl','whimper'],bird:['birdvoc','chirp','squawk']};
const TIPT={hungry:'밥 팁',play:'놀이 팁',sleepy:'꿀잠 팁',annoyed:'달래기 팁',lonely:'안심 팁',happy:'행복 팁',unknown:'이렇게 해보세요'};

let lookSel='',pet=LS.get('pet',null),model=null,loading=null,rec=null,recT=0,chunks=[],stream=null,actx=null,an=null,raf=0,last=null,todayI=0;

/* ---------- 이름·조사·나이 ---------- */
const PID=()=>LS.get('cur_'+pet,pet);
const prof=()=>LS.get('prof_'+PID(),{});
const hasB=s=>{const c=String(s||'').trim().slice(-1).charCodeAt(0);return c>=0xac00&&c<=0xd7a3&&(c-0xac00)%28>0};
const J=(s,a,b)=>s+(hasB(s)?a:b);
const ro=s=>{const c=String(s).trim().slice(-1).charCodeAt(0);if(c<0xac00||c>0xd7a3)return '(으)로';const j=(c-0xac00)%28;return j===0||j===8?'로':'으로'};
const nick=()=>prof().name||PETS[pet].name;
const SET=()=>(LOOKS[pet]||[]).find(l=>l.key===(prof().look||''))||PETS[pet];
const stList=s=>{const v=SET().st[s];return v&&v.length?v:PETS[pet].st[s]};
const months=()=>{const m=parseFloat(prof().months);return isNaN(m)?null:m};
function ageText(){const m=months();if(m==null)return '';return m<12?Math.round(m)+'개월':(Math.round(m/12*10)/10)+'살'}
function ageGroup(){const m=months();if(m==null)return '';if(m<12)return 'baby';if((pet==='cat'&&m>=132)||(pet==='dog'&&m>=96))return 'senior';return 'adult'}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
const pick=a=>a[Math.floor(Math.random()*a.length)];

/* ---------- 화면 ---------- */
function show(id){for(const s of document.querySelectorAll('.scr'))s.hidden=s.id!==id;scrollTo(0,0)}
function start(){for(const p of ['cat','dog','bird'])$('pick_'+p).innerHTML=PIC(p,PETS[p].greet);if(pet&&PETS[pet])enter(pet);else show('pick')}
function enter(p){pet=p;LS.set('pet',p);document.body.dataset.pet=p;
 $('bigChar').innerHTML=PIC(p,SET().listen);hello();$('result').hidden=true;$('tipbox').hidden=true;renderDiary();renderToday();renderLog();renderTrait();show('main');loadModel();
 if(!prof().name&&!LS.get('profskip_'+PID(),0))setTimeout(openProf,300)}
function hello(){$('petLogo').src='img/logo_'+pet+'.webp';$('petTitle').textContent=PETS[pet].name+' 집사용';const n=prof().name,a=ageText();
 $('hello').innerHTML=n?`안녕, <b>${esc(J(n,'아','야'))}</b>! 오늘 기분은 어때?${a?` <small>${a}</small>`:''}`:`우리 ${PETS[pet].name} 소리를 들려주세요`;say('눌러서 들려주세요 🎤')}
function say(t){$('hint').textContent=t}

/* ---------- 정보 (이름·나이·좋아하는 것) ---------- */
function openProf(){const p=prof(),m=months();$('fName').value=p.name||'';
 if(m==null){$('fAge').value='';$('fUnit').value='y'}else if(m<24&&m%12){$('fAge').value=Math.round(m);$('fUnit').value='m'}else{$('fAge').value=Math.round(m/12*10)/10;$('fUnit').value='y'}
 $('fFood').value=p.food||'';$('fToy').value=p.toy||'';lookSel=p.look||'';renderLooks();
 $('fFood').placeholder=pet==='bird'?'예: 해바라기씨, 딸기':pet==='dog'?'예: 닭가슴살, 껌':'예: 츄르, 참치';$('fToy').placeholder=pet==='bird'?'예: 그네, 종':pet==='dog'?'예: 공, 터그':'예: 낚싯대, 상자';
 $('profTitle').textContent=PETS[pet].name+' 정보';$('profSheet').hidden=false}
function saveProf(){const v=parseFloat($('fAge').value);LS.set('prof_'+PID(),{name:$('fName').value.trim(),months:isNaN(v)?'':($('fUnit').value==='m'?v:v*12),food:$('fFood').value.trim(),toy:$('fToy').value.trim(),look:lookSel});renderLog();$('bigChar').innerHTML=PIC(pet,SET().listen);
 $('profSheet').hidden=true;hello();renderToday();if(last)showTips(last.st)}

/* ---------- 오늘의 팁 (나이·계절·시간) ---------- */
function todayList(){const out=[],m=months(),mo=new Date().getMonth()+1,h=new Date().getHours();
 if(m!=null){const L=LIFE[pet].find(([a,b])=>m>=a&&m<b);if(L)out.push(...L[2].map(t=>'🎂 '+ageText()+' · '+t))}
 const se=mo>=3&&mo<=5?'spring':mo>=6&&mo<=8?'summer':mo>=9&&mo<=11?'autumn':'winter',S=SEASON[se];
 out.push(...[...(S.all||[]),...(S[pet]||[])].map(t=>({spring:'🌸',summer:'☀️',autumn:'🍂',winter:'❄️'})[se]+' '+t));
 const tb=h>=5&&h<10?'morning':h>=10&&h<17?'day':h>=17&&h<22?'evening':'night';out.push(({morning:'🌅',day:'🌤️',evening:'🌇',night:'🌙'})[tb]+' '+TIMEOF[tb][pet]);
 if(m==null)out.push('✏️ 「정보」에 나이를 적으면 나이에 맞는 팁도 알려줘요.');return out}
function renderToday(){const L=todayList();todayI=Math.floor(Math.random()*L.length);$('todayTxt').textContent=L[todayI];$('today').onclick=()=>{todayI=(todayI+1)%L.length;$('todayTxt').textContent=L[todayI]}}

/* ---------- 모델 (기기 안에서만) ---------- */
function loadModel(){if(loading)return loading;$('mstat').textContent='듣는 귀 준비 중…';
 loading=(async()=>{tflite.setWasmPath('lib/');model=await tflite.loadTFLiteModel('model/yamnet.tflite');$('mstat').textContent='';return model})()
  .catch(e=>{$('mstat').textContent='듣는 귀를 준비하지 못했어요';loading=null;throw e});return loading}

/* ---------- 듣기 (최대 10초, 분석 뒤 소리는 버림) ---------- */
async function toggleRec(){if(rec&&rec.state==='recording')return rec.stop();
 try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:true}})}catch(e){return say(e&&e.name==='NotFoundError'?'마이크를 찾지 못했어요. 「파일로 듣기」를 써 주세요.':'마이크가 허용되지 않았어요. 허용 창에서 「허용」을 누르고, 화면이 다시 열리면 한 번 더 눌러 주세요. 안 되면 「파일로 듣기」를 써 주세요.')}
 chunks=[];const mt=['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(t=>MediaRecorder.isTypeSupported?.(t))||'';
 rec=new MediaRecorder(stream,mt?{mimeType:mt}:undefined);rec.ondataavailable=e=>e.data.size&&chunks.push(e.data);
 rec.onstop=async()=>{cancelAnimationFrame(raf);clearTimeout(recT);stream.getTracks().forEach(t=>t.stop());document.body.classList.remove('rec');say('무슨 말인지 생각 중…');
  const blob=new Blob(chunks,{type:rec.mimeType||'audio/webm'});chunks=[];await analyzeBlob(blob)};
 actx=actx||new AudioContext();if(actx.state==='suspended')await actx.resume();
 const src=actx.createMediaStreamSource(stream);an=actx.createAnalyser();an.fftSize=1024;src.connect(an);
 rec.start();document.body.classList.add('rec');document.body.classList.remove('hasres');say('듣고 있어요… (다시 누르면 끝)');$('result').hidden=true;$('tipbox').hidden=true;
 const t0=Date.now(),buf=new Uint8Array(an.fftSize);
 const loop=()=>{an.getByteTimeDomainData(buf);let s=0;for(const v of buf)s+=(v-128)**2;$('ring').style.setProperty('--lv',Math.min(1,Math.sqrt(s/buf.length)/40).toFixed(2));
  $('timer').textContent=Math.floor((Date.now()-t0)/1000)+'초';raf=requestAnimationFrame(loop)};loop();
 recT=setTimeout(()=>rec?.state==='recording'&&rec.stop(),10000)}

/* ---------- 분석 ---------- */
async function decode(blob){const ab=await blob.arrayBuffer();const a=await (actx||new AudioContext()).decodeAudioData(ab.slice(0));const len=Math.ceil(a.duration*16000);
 const off=new OfflineAudioContext(1,Math.max(len,15600),16000);const s=off.createBufferSource();s.buffer=a;s.connect(off.destination);s.start();return (await off.startRendering()).getChannelData(0)}
async function analyzeBlob(blob){
 try{await loadModel()}catch{return say('듣는 귀가 준비되지 않았어요. 새로고침 후 다시 해 주세요.')}
 let x;try{x=await decode(blob)}catch(e){return say('소리를 읽지 못했어요. 다른 파일로 해 주세요.')}
 const frames=[];
 for(let s=0;s+15600<=x.length;s+=8000){const seg=x.subarray(s,s+15600);let e=0;for(let i=0;i<seg.length;i+=4)e+=seg[i]*seg[i];
  const t=tf.tensor1d(seg),o=model.predict(t),p=await o.data();t.dispose();o.dispose();frames.push({p:Array.from(p),rms:Math.sqrt(e/(seg.length/4)),seg})}
 const r=decide(frames);r.when=Date.now();r.pet=pet;last=r;showResult(r);addLog(r)}
function pitch(seg){const N=2048,o=Math.floor((seg.length-N)/2);let best=0,bl=0;for(let l=8;l<=80;l++){let c=0;for(let i=0;i<N;i+=2)c+=seg[o+i]*seg[o+i+l];if(c>best){best=c;bl=l}}return bl?16000/bl:0}
const PK={cat:['cat',...MINE.cat],dog:['dog',...MINE.dog],bird:['bird',...MINE.bird]};
function decide(frames){
 const mx=a=>a.length?Math.max(...a):0,avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0,of=keys=>frames.map(f=>Math.max(...keys.map(k=>f.p[C[k]])));
 const petS=of(PK[pet]),S={};for(const k of Object.keys(KR))S[k]=mx(frames.map(f=>f.p[C[k]]));
 const act=frames.filter((f,i)=>petS[i]>.2),events=countEvents(petS),loud=avg(act.map(f=>f.rms)),hz=avg(act.map(f=>pitch(f.seg)).filter(v=>v>0)),dur=act.length*.5;
 const sounds=Object.entries(S).filter(([k,v])=>v>.15&&MINE[pet].includes(k)).sort((a,b)=>b[1]-a[1]).map(([k])=>KR[k]).filter((v,i,a)=>a.indexOf(v)===i);
 const why=[];
 if(mx(petS)<.15){let o='';for(const q of ['cat','dog','bird'])if(q!==pet&&mx(of(PK[q]))>.3)o=q;
  return {st:'unknown',p:{},sounds:[],why:[o?`${PETS[o].name} 소리 같아요 — 처음 화면에서 ${PETS[o].name}를 골라 보세요`:'동물 소리가 잘 안 들렸어요'],conf:0}}
 const h=new Date().getHours(),lm=lastOf('meal'),since=lm?(Date.now()-lm)/3600000:null;
 const mealF=since==null?((h>=6&&h<=9)||(h>=17&&h<=20)?.45:.2):Math.min(1,since/6),night=(h>=22||h<6)?1:(h>=13&&h<=15?.6:.2);
 if(since!=null)why.push('마지막 밥 '+(since<1?Math.round(since*60)+'분':Math.round(since)+'시간')+' 전');
 const sPlay=(()=>{const t=Math.max(lastOf('play'),lastOf('walk'),lastOf('out'));return t?(Date.now()-t)/3600000:null})(),sSnack=lastOf('snack')?(Date.now()-lastOf('snack'))/3600000:null;
 const playF=sPlay==null?.5:Math.min(1,sPlay/6),fedRecent=(since!=null&&since<1.5)||(sSnack!=null&&sSnack<1)?.5:1;
 const rep=Math.min(1,events/4),high=hz>0?Math.min(1,Math.max(0,(hz-350)/700)):.4,soft=loud<.02?1:loud<.05?.5:0,sc={};
 if(pet==='cat'){const m=S.meow;
  sc.hungry=m*(.5+.6*mealF)+.25*rep*m;sc.play=m*(.25+.5*high)*(1-.5*night)+.1*rep;sc.lonely=S.caterwaul*1.1+(dur>3&&high<.4?.2:0)*m;
  sc.annoyed=S.hiss*2.2+S.growl*1.5;sc.happy=S.purr*(1.2-.6*night);sc.sleepy=S.purr*(.4+.8*night)+soft*.25*(m+S.purr)}
 else if(pet==='dog'){const b=Math.max(S.bark,S.bowwow);
  sc.hungry=b*(.35+.6*mealF)+S.whimper*.4*mealF;sc.play=b*(.2+.5*high)*(1-.4*night)+S.yip*1.1+.15*rep*b;sc.annoyed=S.growl*2.2+(b>.3&&high<.25?.25:0);
  sc.lonely=S.whimper*1.3+S.howl*1.4;sc.happy=S.yip*.6+b*.25*high;sc.sleepy=soft*.3*(b+S.whimper)+.25*night*S.whimper}
 else{const v=Math.max(S.birdvoc,S.chirp),q=S.squawk,lf=loud>.08?1:loud>.04?.5:0;
  sc.hungry=v*(.25+.6*mealF)*(.6+.4*rep)+q*.3*mealF;sc.play=S.chirp*(.3+.4*high)*(1-.5*night)+.15*rep*v;sc.happy=S.birdvoc*(.5+.3*(dur>3?1:0))*(1-.5*night)+S.speech*.3;
  sc.annoyed=q*(.6+lf);sc.lonely=q*.4*rep+v*.25*rep*(1-.5*mealF);sc.sleepy=soft*.4*v+.5*night*v*(1-lf)}
 /* 자료 기반 보정: 소리 길이·반복·높이 */
 const evLen=events?dur/events:dur;
 if(pet==='cat'){const m=S.meow;
  if(events<=1&&evLen<=1&&m>.3){sc.happy+=.35*m;why.push('짧은 야옹(인사)')}
  if(events>=3&&evLen<1.2)sc.play+=.25*m;
  if(evLen>1.6&&m>.3){sc.lonely+=.35*m;why.push('길게 우는 소리')}
  const hs=act.map(f=>pitch(f.seg)).filter(v=>v>0);if(hs.length>=3&&m>.3){const k=Math.max(1,Math.floor(hs.length/3)),h0=hs.slice(0,k).reduce((s,v)=>s+v,0)/k,h1=hs.slice(-k).reduce((s,v)=>s+v,0)/k;
   if(h1>h0*1.08){sc.hungry+=.2*m;why.push('끝이 올라가는 야옹(조르기)')}else if(h1<h0*.92){sc.lonely+=.15*m;sc.annoyed+=.1*m}}
  if(S.purr>.3&&hz>=200&&hz<=320){sc.hungry+=.4*S.purr;why.push('높은 골골(조르기)')}}
 else if(pet==='dog'){const b=Math.max(S.bark,S.bowwow);
  if(b>.3&&high<.25&&rep>.5){sc.annoyed+=.35*b;why.push('낮고 반복되는 짖음(경계)')}
  if(b>.3&&high>.6&&evLen<.8)sc.play+=.25*b}
 else{if(soft&&S.squawk<.2)sc.sleepy+=.15}
 sc.hungry*=fedRecent;sc.play*=(.6+.6*playF);if(sPlay!=null&&sPlay<1)why.push('방금 놀았어요');
 const feat=featOf(S,hz,loud,events,dur),ex=LS.get('learn_'+PID(),[]),kn=knn(feat,ex);
 if(kn){const w=Math.min(.85,.35+ex.length*.02);for(const k of STATES)sc[k]=(sc[k]||0)*(1-w)+kn[k]*w*2;why.push('우리 아이 기록 '+ex.length+'개 반영')}
 const tot=STATES.reduce((s,k)=>s+Math.max(0,sc[k]||0),0)||1,p={};for(const k of STATES)p[k]=Math.max(0,sc[k]||0)/tot;
 const st=STATES.reduce((a,k)=>p[k]>p[a]?k:a,STATES[0]);
 if(sounds.length)why.unshift(sounds.slice(0,3).join('·')+(events>1?' '+events+'번':''));if(hz)why.push(hz>700?'높은 소리':hz<400?'낮은 소리':'보통 높이');
 const sos=(S.hiss>.5||S.growl>.5||(S.whimper>.5&&dur>3)||(S.caterwaul>.6&&pet==='cat'))?1:0;
 return {st,p,sounds,why,conf:p[st],feat,sos}}
function countEvents(a){let n=0,on=false;for(const v of a){if(!on&&v>.3){n++;on=true}else if(on&&v<.15)on=false}return n}
function featOf(S,hz,loud,ev,dur){return [S.meow,S.purr,S.hiss,S.caterwaul,S.bark,S.yip,S.howl,S.growl,S.whimper,S.birdvoc,S.chirp,S.squawk,Math.min(1,hz/1500),Math.min(1,loud*10),Math.min(1,ev/5),Math.min(1,dur/10)]}
function knn(f,ex){ex=ex.filter(e=>e.f.length===f.length);if(ex.length<3)return null;const d=ex.map(e=>({st:e.st,d:Math.hypot(...f.map((v,i)=>v-e.f[i]))})).sort((a,b)=>a.d-b.d).slice(0,5);
 const o={};for(const k of STATES)o[k]=0;let w=0;for(const e of d){const ww=1/(e.d+.05);o[e.st]+=ww;w+=ww}for(const k of STATES)o[k]/=w;return o}

/* ---------- 결과 ---------- */
function showResult(r){const box=$('result');box.hidden=false;
 if(r.pic==null){const [i,t]=pick(stList(r.st));r.pic=i;r.line=t}
 $('who').textContent=nick()+'의 마음';$('resChar').innerHTML=PIC(pet,r.pic);$('bubble').textContent=r.line;
 const [m,s]=MOOD[r.st];$('chips').innerHTML=r.st==='unknown'?'':`<span>기분 <b>${m}</b></span><span>상태 <b>${s}</b></span><span>확실도 <b>${(()=>{const n=LS.get('learn_'+PID(),[]).length;return n>=10&&r.conf>=.5?'높음':n>=5||r.conf>=.6?'보통':'낮음'})()}</b></span>`;
 $('why').textContent=r.why.join(' · ');$('sos').hidden=!r.sos;$('teach').hidden=r.st==='unknown';$('teachPick').hidden=true;
 say('다시 들려주기 🎤');document.body.classList.add('hasres');box.classList.remove('pop');void box.offsetWidth;box.classList.add('pop');showTips(r.st);
 setTimeout(()=>box.scrollIntoView({behavior:'smooth',block:'center'}),60)}

/* ---------- 상황별 팁 + 별점 (별점이 높은 팁을 더 자주, 낮은 팁은 빼기) ---------- */
const tid=t=>{let h=0;for(const c of t)h=(h*31+c.charCodeAt(0))|0;return 't'+(h>>>0).toString(36)};
const rates=()=>LS.get('rate_'+PID(),{});
const avgR=id=>{const r=rates()[id];return r?r.s/r.n:null};
function showTips(st){const p=prof(),n=nick(),out=[];
 if(p.food&&['hungry','annoyed','lonely'].includes(st))out.push(`${J(n,'이는','는')} ${p.food}${hasB(p.food)?'을':'를'} 좋아하죠? 조금 줘서 기분을 달래보는 건 어떨까요?`);
 if(p.toy&&['play','lonely','happy'].includes(st))out.push(`${J(n,'이가','가')} 좋아하는 ${p.toy}${ro(p.toy)} 같이 놀아보는 건 어때요?`);
 const pool=(PETS[pet].tip[st]||[]).filter(t=>{const r=rates()[tid(t)];return !(r&&r.n>=2&&r.s/r.n<2)})
  .map(t=>({t,k:(avgR(tid(t))??3)+Math.random()*1.6})).sort((a,b)=>b.k-a.k).map(x=>x.t);
 out.push(...pool.slice(0,out.length?0:1));
 const ag=ageGroup();
 if(ag==='baby'&&['hungry','sleepy','play'].includes(st))out.push(pet==='bird'?'아직 어린 친구라 따뜻하게, 먹이를 자주 확인해 주세요.':'아직 아기라 조금씩 자주 먹고 많이 자요. 무리하게 놀지 않게 해주세요.');
 if(ag==='senior'&&st!=='unknown')out.push(st==='play'?'나이가 있는 친구라 짧고 부드럽게 놀아주세요.':st==='hungry'?'나이가 있는 친구라 부드러운 음식과 물을 잘 챙겨 주세요.':'나이가 있는 친구라 편한 자리와 정기 검진을 챙겨 주세요.');
 $('tiptitle').textContent='💡 '+(st==='unknown'?TIPT.unknown:n+' '+TIPT[st]);
 const SL=(SOLS[pet]||{})[prof().look||'']?.[st],rc=(SL&&SL.length?SL:(RECS[pet]?.[st]||[])).slice().sort(()=>Math.random()-.5).slice(0,3);
 $('recs').innerHTML=rc.map(([f,t])=>{const m=/\(([^)]+)\)/.exec(t);return `<span><img src="img/rec/${f}.webp" alt="">${esc(m?m[1]:t)}</span>`}).join('');$('recs').hidden=!rc.length;
 const ul=$('tips');ul.textContent='';
 for(const t of out){const id=tid(t),li=document.createElement('li'),a=avgR(id);li.innerHTML=`<span>${esc(t)}</span><span class="stars" title="해봤더니 어땠나요?"></span>`;
  const sb=li.querySelector('.stars');for(let i=1;i<=5;i++){const b=document.createElement('button');b.type='button';b.textContent='★';b.className=a&&i<=Math.round(a)?'on':'';
   b.onclick=()=>{const R=rates();R[id]=R[id]||{s:0,n:0,t,st};R[id].s+=i;R[id].n++;LS.set('rate_'+PID(),R);[...sb.children].forEach((x,j)=>x.className=j<i?'on':'');sb.classList.add('done');renderTrait()};sb.append(b)}
  ul.append(li)}
 $('tipbox').hidden=!out.length&&!$('recs').innerHTML;$('tipbox').classList.remove('pop');void $('tipbox').offsetWidth;$('tipbox').classList.add('pop')}
function teach(st){if(!last?.feat)return;const ex=LS.get('learn_'+PID(),[]);ex.push({f:last.feat,st,t:Date.now()});while(ex.length>120)ex.shift();LS.set('learn_'+PID(),ex);
 last.st=st;last.pic=null;last.conf=1;showResult(last);const lg=LS.get('log',[]),it=lg.find(x=>x.when===last.when);if(it){Object.assign(it,{st,pic:last.pic,line:last.line,fixed:1});LS.set('log',lg)}
 renderLog();renderTrait();$('why').textContent=`알려줘서 고마워용! 다음엔 더 잘 맞힐게용 (${ex.length}개 배움)`}

/* ---------- 우리 아이 성향 (기록·별점으로 파악) ---------- */
function renderTrait(){const lg=LS.get('log',[]).filter(x=>(x.pid||x.pet)===PID()&&x.st!=='unknown'),R=Object.values(rates()),box=$('trait');
 if(lg.length<3&&!R.length){box.hidden=true;return}
 const cnt={},tb={};for(const x of lg){cnt[x.st]=(cnt[x.st]||0)+1;const h=new Date(x.when).getHours(),b=h>=5&&h<10?'아침':h>=10&&h<17?'낮':h>=17&&h<22?'저녁':'밤';(tb[b]=tb[b]||{})[x.st]=(tb[b][x.st]||0)+1}
 const top=Object.entries(cnt).sort((a,b)=>b[1]-a[1])[0],lines=[];
 if(top)lines.push(`가장 자주: <b>${NAME[top[0]]}</b> (${top[1]}번)`);
 for(const b of ['아침','낮','저녁','밤'])if(tb[b]){const t=Object.entries(tb[b]).sort((a,c)=>c[1]-a[1])[0];if(t[1]>=2)lines.push(`${b}엔 <b>${NAME[t[0]]}</b>`)}
 const good=R.filter(r=>r.n&&r.s/r.n>=4).sort((a,b)=>b.s/b.n-a.s/a.n).slice(0,2);
 for(const g of good)lines.push(`잘 통한 방법 ★${(g.s/g.n).toFixed(1)} · ${esc(g.t.length>34?g.t.slice(0,34)+'…':g.t)}`);
 $('traitTitle').textContent='🐾 '+nick()+' 성향';$('traitList').innerHTML=lines.map(l=>`<li>${l}</li>`).join('');box.hidden=!lines.length}

/* ---------- 밥 기록 ---------- */
function ago(t){const m=Math.round((Date.now()-t)/60000);return m<1?'방금':m<60?m+'분 전':Math.round(m/60)+'시간 전'}

/* ---------- 닮은 친구 고르기 ---------- */
function renderLooks(){const box=$('looks');box.textContent='';
 const all=(LOOKS[pet]||[]).map(l=>[l.key,l.name,l.greet]);
 for(const [k,l,g] of all){const b=document.createElement('button');b.type='button';b.className=k===lookSel?'on':'';b.innerHTML=PIC(pet,g)+'<span>'+esc(l)+'</span>';
  b.onclick=()=>{lookSel=k;renderLooks()};box.append(b)}}

/* ---------- 하루 기록 (먹은 것·한 것) ---------- */
const DKIND=()=>[...DIARY_COMMON.slice(0,4),...DIARY_PET[pet],...DIARY_COMMON.slice(4)];
const diary=()=>LS.get('diary_'+PID(),[]);
const lastOf=k=>{const d=diary().find(x=>x.k===k);if(d)return d.t;return k==='meal'?LS.get('meal_'+PID(),0):0};
const isToday=t=>new Date(t).toDateString()===new Date().toDateString();
let dPend=null;
function renderDiary(){const bar=$('dbar');bar.textContent='';
 for(const [k,ic,nm,needNote] of DKIND()){const b=document.createElement('button');b.type='button';b.innerHTML=`<i>${ic}</i>${nm}`;
  b.onclick=()=>{if(needNote){dPend=k;dChip='';renderChips(k);$('dnote').hidden=false;$('dnoteIn').value='';$('dnoteIn').placeholder=k==='meal'||k==='snack'?'무엇을 먹었나요? (예: 츄르)':k==='med'?'무엇을? (예: 영양제)':k==='vet'?'무엇 때문에? (예: 정기검진)':'메모';$('dnoteLbl').textContent=ic+' '+nm;$('dnoteIn').focus()}else addDiary(k,'')};bar.append(b)}
 const today=diary().filter(x=>isToday(x.t)),ul=$('dtoday');ul.textContent='';
 for(const x of today.slice(0,30)){const K=DKIND().find(d=>d[0]===x.k)||['','📝',x.k];const li=document.createElement('li');const d=new Date(x.t);
  li.innerHTML=`<b>${K[1]}</b> ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')} ${esc(K[2])}${x.n?' · '+esc(x.n):''}<button type="button" title="지우기">×</button>`;
  li.querySelector('button').onclick=()=>{LS.set('diary_'+PID(),diary().filter(y=>y.t!==x.t));renderDiary();renderAdvice()};ul.append(li)}
 $('dempty').hidden=today.length>0;$('dsum').textContent=daySum(today);renderAdvice()}
let dChip='';
function renderChips(k){const C=k==='meal'||k==='snack'?['조금','보통','많이']:['walk','play','out'].includes(k)?['10분','20분','30분','1시간']:[];const box=$('dchips');box.textContent='';
 for(const c of C){const b=document.createElement('button');b.type='button';b.textContent=c;b.onclick=()=>{dChip=dChip===c?'':c;[...box.children].forEach(x=>x.classList.toggle('on',x.textContent===dChip))};box.append(b)}box.hidden=!C.length}
function mins(n){const m=/(\d+)\s*분/.exec(n||'');if(m)return +m[1];if(/1시간/.test(n||''))return 60;return 0}
function daySum(T){const c={},m={};for(const x of T){c[x.k]=(c[x.k]||0)+1;m[x.k]=(m[x.k]||0)+mins(x.n)}
 return DKIND().filter(d=>c[d[0]]).map(d=>`${d[1]} ${d[2]} ${c[d[0]]}번${m[d[0]]?'('+m[d[0]]+'분)':''}`).join(' · ')}
function addDiary(k,n){const d=diary();d.unshift({t:Date.now(),k,n:n.trim()});while(d.length>500)d.pop();LS.set('diary_'+PID(),d);if(k==='meal')LS.set('meal_'+PID(),Date.now());renderDiary()}

/* ---------- 우리 아이 비서: 기록·마음·별점을 보고 추천 (이 기기 안에서만) ---------- */
function adviceList(){const p=prof(),n=nick(),D=diary(),now=Date.now(),h=new Date().getHours(),out=[];
 const since=k=>{const t=lastOf(k);return t?(now-t)/3600000:null},cnt=(k,days)=>D.filter(x=>x.k===k&&now-x.t<days*864e5).length;
 const moods=LS.get('log',[]).filter(x=>(x.pid||x.pet)===PID()&&now-x.when<3*864e5),mc={};for(const m of moods)mc[m.st]=(mc[m.st]||0)+1;
 const sm=since('meal');if(sm==null)out.push(`🍚 밥 준 시간을 기록하면 ${J(n,'이가','가')} 배고픈지 더 잘 맞혀요.`);else if(sm>8)out.push(`🍚 마지막 밥이 ${Math.round(sm)}시간 전이에요. 밥 시간을 확인해 주세요.`);
 if(!cnt('water',1)&&h>=12)out.push('💧 오늘 물 기록이 없어요. 물그릇을 갈아 주고 기록해 보세요.');
 if(!cnt('play',1)&&h>=15)out.push(`🧶 오늘 아직 놀이 기록이 없어요. ${p.toy?p.toy+'(으)로 ':''}10분만 같이 놀아볼까요?`);
 if(pet==='dog'&&!cnt('walk',1)&&h>=16)out.push('🚶 오늘 산책을 아직 안 했어요. 짧게라도 나가 볼까요?');
 if(pet==='bird'&&!cnt('out',1)&&h>=14&&h<21)out.push('🕊️ 오늘 새장 밖 놀이 시간을 가져 보세요(창문·문 닫기!).');
 if(pet==='cat'&&!cnt('litter',2))out.push('🧻 화장실 청소 기록이 이틀째 없어요. 깨끗한 화장실을 좋아해요.');
 if(!cnt('teeth',4))out.push('🪥 양치 기록이 며칠째 없어요. 조금씩 익숙해지게 해주세요.');
 const sn=cnt('snack',1);if(sn>=3)out.push(`🍬 오늘 간식이 ${sn}번이에요. 간식은 조금만 주는 게 좋아요.`);
 const mo=new Date().getMonth()+1;if((mo>=3&&mo<=5||mo>=9&&mo<=11)&&pet!=='bird'&&!cnt('brush',7)&&pet==='cat')out.push('🪮 털갈이 계절이에요. 빗질을 자주 해주세요.');
 if((mc.lonely||0)>=2)out.push(`🥺 요즘 ${J(n,'이가','가')} 외로워하는 마음이 자주 나왔어요. 옆에서 함께하는 시간을 늘려 주세요.`);
 if((mc.annoyed||0)>=2)out.push(`😾 요즘 예민한 마음이 자주 나왔어요. 조용히 쉴 곳을 만들어 주세요.`);
 if((mc.hungry||0)>=3&&sm!=null&&sm<3)out.push('🍚 밥을 먹었는데도 배고프다는 마음이 자주 나왔어요. 놀이로 관심을 돌려 보거나, 계속되면 동물병원에 물어보세요.');
 const foods=D.filter(x=>(x.k==='snack'||x.k==='meal')&&x.n).map(x=>x.n);if(foods.length){const f={};for(const x of foods)f[x]=(f[x]||0)+1;const top=Object.entries(f).sort((a,b)=>b[1]-a[1])[0][0];
  if(!p.food)out.push(`💛 ${top}${hasB(top)?'을':'를'} 자주 먹네요. 「정보」의 좋아하는 간식에 적어 두면 맞춤 팁에 써요.`)}
 const R=Object.values(rates()).filter(r=>r.n&&r.s/r.n>=4);if(R.length)out.push('⭐ 잘 통한 방법: '+R.sort((a,b)=>b.s/b.n-a.s/a.n)[0].t);
 const sv=since('vet'),m=months();if(m!=null&&(sv==null||sv>24*365))out.push(`🩺 ${ageGroup()==='senior'?'나이가 있는 친구라 6개월~1년마다':'1년에 한 번'} 건강검진을 챙겨 주세요.`);
 return out.slice(0,4)}
const ADVI={'🍚':()=>({cat:'c00',dog:'d00',bird:'b00'})[pet],'💧':()=>'j03','🧶':()=>({cat:'c10',dog:'d10',bird:'b05'})[pet],'🚶':()=>'d05','🕊️':()=>'b23','🪥':()=>'i04','🍬':()=>({cat:'c01',dog:'d01',bird:'b01'})[pet],'🪮':()=>'j22','🥺':()=>({cat:'c24',dog:'d24',bird:'b21'})[pet],'😾':()=>({cat:'c09',dog:'d17',bird:'b13'})[pet],'🩺':()=>'j20','🧻':()=>'j12'};
function advLi(x){const em=Object.keys(ADVI).find(k=>x.startsWith(k));if(!em)return `<li>${esc(x)}</li>`;return `<li class="ai"><img src="img/rec/${ADVI[em]()}.webp" alt=""><span>${esc(x.slice(em.length).trim())}</span></li>`}
function renderAdvice(){const L=adviceList();$('advList').innerHTML=L.map(advLi).join('')||'<li>오늘 기록을 남기면 맞춤 추천을 해줘요.</li>';$('advTitle').textContent='🤖 '+nick()+' 비서';
 $('aiBtn').hidden=!('LanguageModel' in self)}
async function aiAdvice(){const out=$('aiOut');out.hidden=false;out.textContent='기기 안의 AI가 생각 중…';
 try{const LM=self.LanguageModel;const av=await LM.availability?.();if(av==='unavailable')throw new Error('이 기기에서는 쓸 수 없어요');
  const s=await LM.create();const p=prof(),D=diary().filter(x=>Date.now()-x.t<3*864e5).map(x=>new Date(x.t).toLocaleString('ko-KR')+' '+x.k+(x.n?' '+x.n:'')).join('\n');
  const moods=LS.get('log',[]).filter(x=>(x.pid||x.pet)===PID()).slice(0,10).map(x=>NAME[x.st]).join(', ');
  const q=`너는 반려동물 돌봄 도우미야. 아래 정보를 보고 집사에게 오늘 해주면 좋을 일을 한국어로 3가지, 짧고 다정하게 추천해줘. 진단이나 약 이름·용량은 말하지 말고, 아파 보이면 동물병원에 물어보라고 해.\n동물: ${PETS[pet].name}, 이름: ${p.name||'모름'}, 나이: ${ageText()||'모름'}, 좋아하는 간식: ${p.food||'모름'}, 좋아하는 놀이: ${p.toy||'모름'}\n최근 마음: ${moods||'없음'}\n최근 3일 기록:\n${D||'없음'}`;
  out.textContent=await s.prompt(q);s.destroy?.()}catch(e){out.textContent='기기 안의 AI를 쓸 수 없어요 ('+(e.message||e)+'). 위 추천을 참고해 주세요.'}}

/* ---------- 마음 기록 (결론만) ---------- */
function addLog(r){setTimeout(renderAdvice,0);const lg=LS.get('log',[]);lg.unshift({when:r.when,pet,pid:PID(),st:r.st,pic:r.pic,line:r.line,sounds:r.sounds});while(lg.length>200)lg.pop();LS.set('log',lg);renderLog();renderTrait()}
function renderLog(){const lg=LS.get('log',[]).filter(x=>(x.pid||x.pet)===PID()),ul=$('log');ul.textContent='';$('logEmpty').hidden=lg.length>0;$('txt').hidden=!lg.length;
 for(const x of lg.slice(0,20)){const li=document.createElement('li'),d=new Date(x.when);
  li.innerHTML=`<span class="li">${PIC(pet,x.pic??0)}</span><span class="lt"><b>${esc(x.line)}</b><small>${d.getMonth()+1}.${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')} · ${esc((x.sounds||[]).join('·')||NAME[x.st])}${x.fixed?' · 집사가 알려줌':''}</small></span>`;ul.append(li)}}
/* ---------- 백업·불러오기: 기기 안 저장(브라우저)을 파일로 옮기기 ---------- */
async function saveFile(name,text,type){try{const d=await window.claude?.use?.('downloads');if(d){await d.save({filename:name,data:text});return true}}catch(e){}
 try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();return true}catch(e){return false}}
async function backup(){const o={app:'jipsa',v:1,at:new Date().toISOString(),data:{}};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k.startsWith('jipsa_'))o.data[k]=localStorage.getItem(k)}
 const ok=await saveFile('집사용_백업_'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(o),'application/json');$('bakMsg').textContent=ok?'백업 파일을 저장했어요.':'이 화면에서는 저장할 수 없어요.'}
function restore(f){const r=new FileReader();r.onload=()=>{try{const o=JSON.parse(r.result);if(o.app!=='jipsa'||!o.data)throw 0;for(const [k,v] of Object.entries(o.data))if(k.startsWith('jipsa_'))localStorage.setItem(k,v);$('bakMsg').textContent='불러왔어요! 다시 여는 중…';setTimeout(()=>location.reload(),600)}catch(e){$('bakMsg').textContent='집사용 백업 파일이 아니에요.'}};r.readAsText(f)}
function saveTxt(){const lg=LS.get('log',[]).filter(x=>(x.pid||x.pet)===PID());if(!lg.length)return;
 const t=lg.map(x=>`${new Date(x.when).toLocaleString('ko-KR')}  ${x.line}  (${(x.sounds||[]).join('·')||'-'} / ${NAME[x.st]})`).join('\n');
 saveFile('집사용_마음기록.txt',`집사용 마음 기록 — ${nick()}\n(재미로 보는 추정이에요)\n\n${t}`,'text/plain')}

/* ---------- 연결 ---------- */
addEventListener('DOMContentLoaded',()=>{
 for(const p of ['cat','dog','bird'])$('pick_'+p).parentElement.onclick=()=>enter(p);
 $('back').onclick=()=>{if(rec?.state==='recording')rec.stop();show('pick')};$('profBtn').onclick=openProf;
 $('profSave').onclick=saveProf;const profX=()=>{$('profSheet').hidden=true;LS.set('profskip_'+PID(),1)};$('profClose').onclick=profX;$('profSheet').onclick=e=>{if(e.target.id==='profSheet')profX()};
 addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(!$('profSheet').hidden)profX();if(!$('bodySheet').hidden)$('bodySheet').hidden=true});
 $('ring').onclick=toggleRec;
 for(const b of document.querySelectorAll('#tabs button'))b.onclick=()=>{for(const x of document.querySelectorAll('#tabs button'))x.classList.toggle('on',x===b);for(const t of document.querySelectorAll('.tab'))t.hidden=t.id!=='t_'+b.dataset.t;if(b.dataset.t==='talk')renderTalk();scrollTo(0,0)};
 $('fileBtn').onclick=()=>$('file').click();$('file').onchange=e=>{const f=e.target.files[0];if(f){$('result').hidden=true;$('tipbox').hidden=true;say('파일 소리를 듣는 중…');analyzeBlob(f)}e.target.value=''};
 $('yes').onclick=()=>{if(last)teach(last.st)};
 $('no').onclick=()=>{const tp=$('teachPick');tp.textContent='';for(const s of STATES){const b=document.createElement('button');b.type='button';b.innerHTML=PIC(pet,stList(s)[0][0])+'<span>'+NAME[s]+'</span>';b.onclick=()=>teach(s);tp.append(b)}tp.hidden=false};
 $('txt').onclick=saveTxt;$('bak').onclick=backup;$('rst').onclick=()=>$('rstFile').click();$('rstFile').onchange=e=>{const f=e.target.files[0];if(f)restore(f);e.target.value=''};
 $('dnoteOk').onclick=()=>{if(dPend)addDiary(dPend,[dChip,$('dnoteIn').value.trim()].filter(Boolean).join(' '));dPend=null;$('dnote').hidden=true};$('dnoteNo').onclick=()=>{dPend=null;$('dnote').hidden=true};
 $('dnoteIn').onkeydown=e=>{if(e.key==='Enter')$('dnoteOk').click()};$('aiBtn').onclick=aiAdvice;
 if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
 start()});
