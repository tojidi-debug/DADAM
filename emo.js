/* 다담노트 이모티콘: 회의 목록에서 제목에 맞는 작은 그림, 최근·메모 아이콘 (화면 구성은 그대로) */
(()=>{const I=(n,c)=>{const e=document.createElement('img');e.src='./img/emo/n'+n+'.webp';e.alt='';e.className=c;e.draggable=false;return e};
 const R=[[/교육|강의|세미나|연수|시험|자격|발표/,'09'],[/공부|스터디|학습|기준서|연구|독서/,'05'],[/일정|계획|주간|월간|연간|스케줄/,'06'],[/할 ?일|체크|업무분장|점검|목록/,'21'],[/메모|아이디어|생각|초안/,'20'],[/조사|문답|면담|대면|심사|감리|인터뷰|상담|계약|서명/,'04']];
 const pick=(t,tag)=>(R.find(([r])=>r.test(t))||[0,/유튜브|웹세미나|라디오|TV/.test(tag)?'08':'02'])[1];
 const paint=()=>{for(const r of document.querySelectorAll('#history .hrow')){const n=r.querySelector('.htitle');if(!n||r.querySelector('.hemo'))continue;n.before(I(pick(n.textContent,r.querySelector('.htag')?.textContent||''),'hemo'))}};
 const st=document.createElement('style');st.textContent='.hemo{width:24px;height:24px;flex:none;object-fit:contain}.frtab .demo,.fmtab .demo{width:21px;height:21px;display:block;margin:auto}';document.head.append(st);
 const go=()=>{const h=document.getElementById('history');if(h){new MutationObserver(paint).observe(h,{childList:true});paint()}
  for(const [s,n] of [['.frtab:not(.mbq)','07'],['.fmtab','20']]){const b=document.querySelector(s);if(b&&!b.querySelector('img')&&b.children.length===0)b.replaceChildren(I(n,'demo'))}};
 document.readyState==='complete'?go():addEventListener('load',go)})();
