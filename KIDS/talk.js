/* 집사용 — 집사→동물 말하기(소리 만들기)·몸짓 읽기·결과 카드 저장 (모두 기기 안에서, 재미용) */
let tctx=null;const AC=()=>{tctx=tctx||new AudioContext();if(tctx.state==='suspended')tctx.resume();return tctx};
function meow(t0,len=.6,f=600,up=1.35){const c=AC(),o=c.createOscillator(),bp=c.createBiquadFilter(),g=c.createGain();o.type='sawtooth';
 o.frequency.setValueAtTime(f*.85,t0);o.frequency.linearRampToValueAtTime(f*up,t0+len*.35);o.frequency.linearRampToValueAtTime(f*.75,t0+len);
 bp.type='bandpass';bp.frequency.setValueAtTime(900,t0);bp.frequency.linearRampToValueAtTime(1800,t0+len*.4);bp.frequency.linearRampToValueAtTime(700,t0+len);bp.Q.value=3;
 g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(.35,t0+.06);g.gain.setValueAtTime(.3,t0+len*.7);g.gain.linearRampToValueAtTime(0,t0+len);
 o.connect(bp).connect(g).connect(c.destination);o.start(t0);o.stop(t0+len+.05)}
function bark(t0,f=320,len=.16){const c=AC(),o=c.createOscillator(),n=c.createBufferSource(),b=c.createBuffer(1,c.sampleRate*len,c.sampleRate),d=b.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*Math.exp(-i/d.length*4);
 n.buffer=b;const lp=c.createBiquadFilter();lp.type='lowpass';lp.frequency.value=1800;const g=c.createGain();o.type='square';o.frequency.setValueAtTime(f*1.4,t0);o.frequency.exponentialRampToValueAtTime(f*.7,t0+len);
 g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(.3,t0+.01);g.gain.exponentialRampToValueAtTime(.001,t0+len);o.connect(lp);n.connect(lp);lp.connect(g).connect(c.destination);o.start(t0);n.start(t0);o.stop(t0+len);n.stop(t0+len)}
function chirp(t0,f=2600,len=.09){const c=AC(),o=c.createOscillator(),g=c.createGain();o.type='sine';o.frequency.setValueAtTime(f,t0);o.frequency.exponentialRampToValueAtTime(f*1.45,t0+len);
 g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(.25,t0+.01);g.gain.exponentialRampToValueAtTime(.001,t0+len);o.connect(g).connect(c.destination);o.start(t0);o.stop(t0+len+.02)}
/* 상황별 소리 모양 */
const SND={hungry:{cat:t=>{meow(t,.7,650,1.45);meow(t+.85,.7,680,1.5)},dog:t=>{bark(t);bark(t+.3);bark(t+.6)},bird:t=>{for(let i=0;i<5;i++)chirp(t+i*.13,2800)}},
 play:{cat:t=>{meow(t,.25,800,1.3);meow(t+.35,.25,850,1.3)},dog:t=>{bark(t,380,.12);bark(t+.18,400,.12);bark(t+.5,420,.12)},bird:t=>{for(let i=0;i<7;i++)chirp(t+i*.09,2400+i*150,.07)}},
 happy:{cat:t=>meow(t,.45,720,1.2),dog:t=>bark(t,360,.1),bird:t=>{chirp(t,2200,.15);chirp(t+.2,2700,.15);chirp(t+.4,3100,.2)}},
 sleepy:{cat:t=>meow(t,1.0,480,1.05),dog:t=>bark(t,220,.25),bird:t=>chirp(t,1800,.25)},
 lonely:{cat:t=>meow(t,1.2,520,1.6),dog:t=>{const c=AC(),o=c.createOscillator(),g=c.createGain();o.frequency.setValueAtTime(700,t);o.frequency.linearRampToValueAtTime(1100,t+.4);o.frequency.linearRampToValueAtTime(600,t+.9);g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.2,t+.1);g.gain.linearRampToValueAtTime(0,t+.9);o.connect(g).connect(c.destination);o.start(t);o.stop(t+.95)},bird:t=>{chirp(t,2000,.3);chirp(t+.5,1900,.3)}},
 call:{cat:t=>meow(t,.5,700,1.3),dog:t=>{bark(t,340);bark(t+.25,340)},bird:t=>{chirp(t,2600);chirp(t+.15,3000)}}};
const TALK=[['call','이리 와~','happy'],['hungry','밥 먹자!','hungry'],['play','같이 놀자!','play'],['happy','사랑해 💕','happy'],['sleepy','잘 자~','sleepy'],['lonely','괜찮아, 옆에 있어','lonely']];
function playTalk(k){(SND[k]||SND.call)[pet](AC().currentTime+.05)}
function renderTalk(){const g=$('talkGrid');g.textContent='';
 for(const [k,t,st] of TALK){const b=document.createElement('button');b.type='button';const [pic]=stList(st)[0];b.innerHTML=PIC(pet,pic)+'<span>'+t+'</span>';
  b.onclick=()=>{playTalk(k);b.classList.remove('pop');void b.offsetWidth;b.classList.add('pop')};g.append(b)}}
/* 내 목소리 → 동물 소리: 말한 마디 수만큼 */
async function voiceToPet(){const btn=$('vtp');let st;try{st=await navigator.mediaDevices.getUserMedia({audio:true})}catch(e){return $('vtpMsg').textContent='마이크를 허용해 주세요'}
 const c=AC(),src=c.createMediaStreamSource(st),an=c.createAnalyser();an.fftSize=1024;src.connect(an);const buf=new Uint8Array(an.fftSize);let n=0,on=false,t0=Date.now();
 btn.classList.add('on');$('vtpMsg').textContent='말해 보세요… (3초)';
 await new Promise(r=>{const loop=()=>{an.getByteTimeDomainData(buf);let s=0;for(const v of buf)s+=(v-128)**2;const lv=Math.sqrt(s/buf.length);if(!on&&lv>14){on=true;n++}else if(on&&lv<7)on=false;if(Date.now()-t0<3000)requestAnimationFrame(loop);else r()};loop()});
 st.getTracks().forEach(x=>x.stop());btn.classList.remove('on');n=Math.max(1,Math.min(6,n));const t=c.currentTime+.1;
 for(let i=0;i<n;i++)({cat:()=>meow(t+i*.55,.45,600+i*40,1.3),dog:()=>bark(t+i*.3,330+i*10),bird:()=>chirp(t+i*.15,2500+i*120)})[pet]();
 $('vtpMsg').textContent=`${n}마디를 ${({cat:'야옹',dog:'멍멍',bird:'짹짹'})[pet]} 소리로 바꿨어요!`}
/* 몸짓 읽기: 꼬리·귀·눈을 고르면 기분 추정 */
const BODY={cat:{tail:[['꼬리 곧게 세우고 다가옴','happy'],['꼬리 크게 좌우로 휘두름','annoyed'],['꼬리 다리 사이로·털 부풀림','lonely'],['꼬리로 몸 감고 웅크림','sleepy']],
  ear:[['귀 위로 쫑긋','play'],['귀 양옆으로(마징가 귀)','annoyed'],['귀 머리에 납작','lonely'],['귀 편안히','sleepy']],
  eye:[['천천히 눈 깜빡','happy'],['동공 크게·엉덩이 실룩','play'],['눈 가늘게 꿈뻑','sleepy'],['빤히 노려봄·수염 앞으로','annoyed']],
  act:[['부비부비·배 보이고 뒹굴','happy'],['밥그릇 앞 서성·졸졸','hungry'],['창밖 새 보며 캭캭','play'],['숨기·과한 그루밍','lonely']]},
 dog:{tail:[['꼬리 높이 빠르게 흔듦','happy'],['꼬리 세우고 멈춤','annoyed'],['꼬리 다리 사이로','lonely'],['꼬리 낮게 천천히','sleepy']],
  ear:[['귀 쫑긋 앞으로','play'],['귀 뒤로 젖힘','lonely'],['귀 편안히','happy'],['귀 납작+이빨 보임','annoyed']],
  eye:[['부드러운 눈','happy'],['밥그릇 보며 침','hungry'],['하품·눈 감김','sleepy'],['흰자 보임','lonely']],
  act:[['앞다리 숙이고 엉덩이 들기','play'],['하품·코 핥기·고개 돌림','annoyed'],['몸 뻣뻣하게 굳음','annoyed'],['배 보이며 구르기','happy']]},
 bird:{tail:[['날개 파닥파닥','play'],['깃털 부풀려 동그램','sleepy'],['목·등 깃털 부풀리고 낮춤','annoyed'],['고개 까딱까딱','happy']],
  ear:[['볏 바짝 세움','play'],['볏 납작','annoyed'],['볏 편안히','happy'],['볏 뒤로 눕힘','lonely']],
  eye:[['동공 커졌다 작아짐','annoyed'],['눈 반쯤 감김','sleepy'],['먹이통 쳐다봄','hungry'],['구석에 숨음','lonely']],
  act:[['휘파람·재잘재잘','happy'],['부리 갈기(뽀득뽀득)','sleepy'],['꼬리깃 흔들며 으르렁','annoyed'],['끽끽 길게 울기','lonely']]}};
const BLAB={cat:['꼬리','귀','눈','행동'],dog:['꼬리','귀','눈','몸짓'],bird:['몸·날개','볏','눈','소리·행동']};
let bodySel={};
function openBody(){bodySel={};const B=BODY[pet],box=$('bodyRows');box.textContent='';
 ['tail','ear','eye','act'].forEach((k,i)=>{const r=document.createElement('div');r.className='brow';r.innerHTML='<b>'+BLAB[pet][i]+'</b>';
  for(const [t,s] of B[k]){const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=()=>{bodySel[k]=s;[...r.querySelectorAll('button')].forEach(x=>x.classList.toggle('on',x===b))};r.append(b)}box.append(r)});
 $('bodySheet').hidden=false}
function bodyResult(){const v=Object.values(bodySel);if(!v.length)return;const c={};for(const s of v)c[s]=(c[s]||0)+1;const st=Object.entries(c).sort((a,b)=>b[1]-a[1])[0][0];
 $('bodySheet').hidden=true;const r={st,p:{},sounds:[],why:['몸짓으로 본 마음 ('+v.length+'가지)'],conf:c[st]/v.length,when:Date.now(),pet};last=r;showResult(r);addLog(r);$('teach').hidden=true}
/* 결과 카드 이미지로 저장 */
async function saveCard(){if(!last)return;const cv=document.createElement('canvas');cv.width=720;cv.height=420;const g=cv.getContext('2d');
 const col=getComputedStyle(document.body);g.fillStyle='#fbf7f3';g.fillRect(0,0,720,420);g.fillStyle='#fff';g.beginPath();g.roundRect(20,20,680,380,36);g.fill();
 const img=document.querySelector('#resChar img');if(img){await img.decode().catch(()=>{});g.drawImage(img,40,60,300,300)}
 g.fillStyle=col.getPropertyValue('--t1')||'#fff4e8';g.strokeStyle=col.getPropertyValue('--t2')||'#f6c48f';g.lineWidth=6;g.beginPath();g.roundRect(360,130,320,120,40);g.fill();g.stroke();
 g.fillStyle=col.getPropertyValue('--t3')||'#c25a2a';g.font='900 36px "Noto Sans KR",sans-serif';g.textAlign='center';g.fillText(last.line||'',520,203);
 g.fillStyle='#8a6e60';g.font='500 22px "Noto Sans KR",sans-serif';g.fillText(nick()+'의 마음 · 집사용',520,300);g.font='400 16px "Noto Sans KR",sans-serif';g.fillStyle='#b3a296';g.fillText('재미로 보는 추정이에요',520,330);
 const blob=await new Promise(r=>cv.toBlob(r,'image/png'));
 try{if(navigator.canShare?.({files:[new File([blob],'card.png',{type:'image/png'})]})){await navigator.share({files:[new File([blob],'집사용_마음카드.png',{type:'image/png'})]});return}}catch(e){}
 const d=await window.claude?.use?.('downloads').catch(()=>null);if(d){const b64=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob)});return d.save({filename:'집사용_마음카드.png',data:b64})}
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='집사용_마음카드.png';a.click()}
/* 연결 */
$('vtp').onclick=voiceToPet;$('bodyBtn').onclick=openBody;$('bodyOk').onclick=bodyResult;$('bodyX').onclick=()=>$('bodySheet').hidden=true;
$('cardBtn').onclick=saveCard;
$('replyBtn').onclick=()=>{if(!last)return;const m={hungry:'hungry',play:'play',annoyed:'happy',sleepy:'sleepy',happy:'happy',lonely:'lonely'};playTalk(m[last.st]||'call')};
