/* 집사용 앱: 화면·모델 파일을 저장해 두고 최신을 먼저 받음 (녹음은 다루지 않음) */
const C='jipsa-1';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const q=e.request,u=new URL(q.url);if(q.method!=='GET'||u.origin!==location.origin)return;
 e.respondWith(fetch(q).then(r=>{if(r.ok&&r.type==='basic'){const c=r.clone();caches.open(C).then(x=>x.put(q,c))}return r}).catch(()=>caches.match(q,{ignoreSearch:true})))});
