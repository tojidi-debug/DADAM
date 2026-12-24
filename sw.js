/* 다담노트 앱(PWA): 화면 파일만 저장해 두고 항상 최신을 먼저 받는다. 녹음·회의 내용은 여기서 다루지 않는다 */
const C='dadam-shell-1';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const q=e.request,u=new URL(q.url);
 if(q.method!=='GET'||u.origin!==location.origin||u.pathname.includes('/dl/')||!/(\/|\.html|\.js|\.css|\.png|\.ico|\.webmanifest)$/.test(u.pathname))return;
 e.respondWith(fetch(q).then(r=>{if(r.ok&&r.type==='basic'){const c=r.clone();caches.open(C).then(x=>x.put(q,c))}return r}).catch(()=>caches.match(q,{ignoreSearch:true})))});
