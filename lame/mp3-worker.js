// 녹음 원음(16비트 모노 PCM)을 MP3로 줄인다. LAME(lamejs, LGPL-3.0, https://lame.sourceforge.io)을 별도 파일로 그대로 사용.
importScripts('lame.min.js');
self.onmessage=({data})=>{
 try{
  const pcm=new Int16Array(data.pcm),enc=new lamejs.Mp3Encoder(1,data.rate||16000,data.kbps||64),out=[],step=1152*16;
  for(let i=0;i<pcm.length;i+=step){const b=enc.encodeBuffer(pcm.subarray(i,i+step));if(b.length)out.push(new Uint8Array(b))}
  const e=enc.flush();if(e.length)out.push(new Uint8Array(e));
  self.postMessage({blob:new Blob(out,{type:'audio/mpeg'})});
 }catch(err){self.postMessage({error:String(err&&err.message||err)})}
};
