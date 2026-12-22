// 웹판 화자 정리: sherpa-onnx(Apache-2.0) WebAssembly + pyannote 화자 구분 모델(MIT) + 3D-Speaker CAM++ 목소리 특징 모델(Apache-2.0)
// 브라우저 안에서만 처리하고 음성을 밖으로 보내지 않는다.
let sd=null,ready=null;
self.Module={locateFile:p=>p,onRuntimeInitialized(){try{sd=createOfflineSpeakerDiarization(self.Module,{segmentation:{pyannote:{model:'./segmentation.onnx',windowShiftRatio:0.1},numThreads:1,debug:0},embedding:{model:'./embedding.onnx',numThreads:1,debug:0},clustering:{numClusters:-1,threshold:0.65},minDurationOn:0.3,minDurationOff:0.5});ready(true)}catch(e){ready(e)}}};
const init=new Promise(r=>ready=r);
importScripts('sherpa-onnx-speaker-diarization.js','sherpa-onnx-wasm-main-speaker-diarization.js');
self.onmessage=async({data})=>{
 const ok=await init;if(ok!==true){postMessage({error:String(ok&&ok.message||ok)});return}
 try{const c=sd.config;c.clustering={numClusters:data.n>0?data.n:-1,threshold:data.th||0.65};sd.setConfig(c);
  const t0=performance.now(),segs=sd.process(data.pcm)||[];
  postMessage({segments:segs.map(s=>({start:Math.round(s.start*100)/100,end:Math.round(s.end*100)/100,spk:s.speaker})),sec:Math.round((performance.now()-t0)/100)/10})}
 catch(e){postMessage({error:String(e&&e.message||e)})}
};
