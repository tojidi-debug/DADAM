(()=>{const BASE=location.hostname==='tojidi-debug.github.io'?'':'https://tojidi-debug.github.io/DADAM/';const $=id=>document.getElementById(id);const make=(t,x,c)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;if(c)e.className=c;return e};
/* 다담노트 다운로드 목록 (웹판 다운로드 화면 · download.html 공용) — 버전별 PC판 zip (GitHub 파일 한도 때문에 조각으로 올려 두고, 받을 때 브라우저에서 이어 붙인다) ----------
   새 기능이 들어간 버전만 여기에 한 줄씩 추가한다 (단순 오류 수정은 같은 버전 파일을 바꾼다) */
const DL_APP=[{v:'v0.4.6',d:'2026-12-24',t:'설치형 앱 공개 (홈 화면 아이콘 · 전체 화면)',app:1},{v:'v0.1',d:'2026-12-20 이전',t:'웹판 홈 화면 바로가기',app:0}];
const DL_VERS=[
 {v:'v0.4.6',d:'2026-12-24',t:'TV 화면 바로보기 및 스크립트 추가',dir:'dl/v0.4.6/'},
 {v:'v0.1',d:'2026-12-20 이전',t:'공개 · 최초 아이디어 구현',dir:''}];
let bip=null;addEventListener('beforeinstallprompt',e=>{e.preventDefault();bip=e});
function appInstall(){const m=$('dlAppMsg'),say=t=>{if(m){m.hidden=false;m.textContent=t}};
 if(matchMedia('(display-mode: standalone)').matches||navigator.standalone)return say('이미 앱으로 실행 중입니다.');
 if(BASE)return void window.open('https://tojidi-debug.github.io/DADAM/?install=1','_blank');
 if(bip){bip.prompt();bip.userChoice.then(c=>{say(c.outcome==='accepted'?'설치됐습니다. 홈 화면의 「다담노트」 아이콘으로 여세요.':'설치를 취소했습니다.');bip=null});return}
 if(/iPhone|iPad|iPod/i.test(navigator.userAgent))return say('Safari 아래쪽 공유 버튼 → 「홈 화면에 추가」를 누르세요.');
 say('Chrome 메뉴 ⋮ → 「앱 설치」(또는 「홈 화면에 추가」)를 누르세요. 휴대폰·PC Chrome·Edge에서 설치할 수 있습니다.')}
{const box=$('dlVers');if(!box)return;box.textContent='';
 const ab=$('dlAppVers');if(ab){ab.textContent='';for(const x of DL_APP){const r=make('div',undefined,'dlv');r.append(make('span',x.v,'dlvv'),make('span',x.d||'—','dlvd'),make('span',x.t,'dlvt'));if(x.app){const a=make('a','📲 설치','dlva');a.href='#';a.onclick=e=>{e.preventDefault();appInstall()};r.append(a)}else r.append(make('span','다운로드 없음','dlvn'));ab.append(r)}}
 const ib=$('dlApp');if(ib)ib.onclick=appInstall;
 for(const x of DL_VERS){const r=make('div',undefined,'dlv');r.append(make('span',x.v,'dlvv'),make('span',x.d,'dlvd'),make('span',x.t,'dlvt'));
  if(x.dir){const a=make('a','⬇ zip 받기','dlva');a.href='#';a.onclick=e=>{e.preventDefault();dlZip(x)};r.append(a)}else r.append(make('span','다운로드 없음','dlvn'));box.append(r)}
 const btn=$('dlPc');if(btn)btn.onclick=()=>dlZip(DL_VERS.find(x=>x.dir));
 async function dlZip(x){const pr=$('dlProg');pr.hidden=false;
  try{const m=await (await fetch(BASE+x.dir+'manifest.json',{cache:'no-cache'})).json();const bufs=[];let got=0;
   for(const [i,n] of m.parts.entries()){const r=await fetch(BASE+x.dir+n);if(!r.ok)throw new Error('조각 '+(i+1)+' 응답 '+r.status);const rd=r.body.getReader();
    for(;;){const {done,value}=await rd.read();if(done)break;bufs.push(value);got+=value.length;pr.textContent=x.v+' 받는 중… '+Math.round(got/m.size*100)+'% ('+(got/1048576).toFixed(0)+' / '+(m.size/1048576).toFixed(0)+'MB)'}}
   if(got!==m.size)throw new Error('크기가 맞지 않습니다');
   const blob=new Blob(bufs,{type:'application/zip'});pr.textContent='확인 중…';
   if(crypto.subtle&&m.sha256){const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(b=>b.toString(16).padStart(2,'0')).join('');if(h!==m.sha256)throw new Error('파일 검증 실패 (다시 받아 주세요)')}
   const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=m.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
   pr.textContent=m.name+' 저장 완료 ('+(m.size/1048576).toFixed(0)+'MB) · 압축을 풀고 DADAM_Note_Setup 파일을 실행하세요.'}
  catch(e){pr.textContent='받기 실패: '+e.message}}
}})();
