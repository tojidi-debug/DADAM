// 다담노트 웹: 브라우저 안에서 동작하는 한국어 즉시 받아쓰기 (sherpa-onnx WebAssembly + 스트리밍 Zipformer 모델).
// 음성은 이 기기 밖으로 나가지 않는다. 모델 파일(약 126MB)은 처음 한 번 Hugging Face에서 받아 브라우저 저장소에 보관한다.
const MODEL_URL = 'https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m/resolve/main/'
const FILES = [
  ['tokens.txt', 'tokens.txt'],
  ['encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx', 'encoder.onnx'],
  ['decoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx', 'decoder.onnx'],
  ['joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx', 'joiner.onnx']
]
const CACHE = 'dadam-asr-ko-kangkyu-c16'
let rec = null, stream = null

self.Module = {
  locateFile: (p, dir) => dir + p,
  onRuntimeInitialized: () => { init().catch(e => postMessage({ type: 'error', message: String(e && e.message || e) })) }
}
importScripts('sherpa-onnx-online-stream.js', 'sherpa-onnx-asr.js', 'sherpa-onnx-wasm-main-asr.js')

async function getFile (name, done, total) {
  const url = MODEL_URL + name
  let cache = null
  try { cache = await caches.open(CACHE) } catch (e) {}
  let res = cache && await cache.match(url)
  if (!res) {
    res = await fetch(url)
    if (!res.ok) throw new Error('모델 내려받기 실패 (' + res.status + ')')
    const reader = res.body.getReader(), parts = []
    let got = 0
    for (;;) {
      const { done: end, value } = await reader.read()
      if (end) break
      parts.push(value); got += value.length
      postMessage({ type: 'progress', loaded: done + got, total })
    }
    const blob = new Blob(parts)
    if (cache) await cache.put(url, new Response(blob)).catch(() => {})
    return new Uint8Array(await blob.arrayBuffer())
  }
  return new Uint8Array(await res.arrayBuffer())
}

async function init () {
  const total = 126.7 * 1024 * 1024 // 대략적인 전체 크기(진행률 표시용)
  let done = 0
  for (const [src, dst] of FILES) {
    const data = await getFile(src, done, total)
    done += data.length
    Module.FS.writeFile('/' + dst, data)
  }
  postMessage({ type: 'progress', loaded: total, total })
  rec = createOnlineRecognizer(Module, {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: '/encoder.onnx', decoder: '/decoder.onnx', joiner: '/joiner.onnx' },
      paraformer: { encoder: '', decoder: '' },
      zipformer2Ctc: { model: '' },
      nemoCtc: { model: '' },
      toneCtc: { model: '' },
      tokens: '/tokens.txt',
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
      modelType: '',
      modelingUnit: 'cjkchar',
      bpeVocab: ''
    },
    decodingMethod: 'greedy_search',
    maxActivePaths: 4,
    enableEndpoint: 1,
    rule1MinTrailingSilence: 1.6,
    rule2MinTrailingSilence: 0.8,
    rule3MinUtteranceLength: 20,
    hotwordsFile: '',
    hotwordsScore: 1.5,
    ctcFstDecoderConfig: { graph: '', maxActive: 3000 },
    ruleFsts: '',
    ruleFars: ''
  })
  for (const [, dst] of FILES) { try { Module.FS.unlink('/' + dst) } catch (e) {} } // 메모리 절약: 모델은 이미 읽어 들였다
  stream = rec.createStream()
  postMessage({ type: 'ready' })
}

onmessage = ({ data }) => {
  if (!rec) return
  try { handle(data) } catch (e) { // 한 번 실패해도 작업 스레드를 살려 두고 새 스트림으로 이어간다
    postMessage({ type: 'warn', message: String(e && e.message || e) })
    try { stream = rec.createStream() } catch (e2) {}
  }
}
function handle (data) {
  if (data.type === 'reset') { try { stream.free() } catch (e) {} stream = rec.createStream(); return }
  if (data.type !== 'pcm') return
  const t0 = performance.now()
  stream.acceptWaveform(16000, data.samples)
  while (rec.isReady(stream)) rec.decode(stream)
  let text = (rec.getResult(stream).text || '').trim()
  const finals = []
  if (rec.isEndpoint(stream)) {
    if (text) finals.push(text)
    rec.reset(stream)
    text = ''
  }
  postMessage({ type: 'result', gen: data.gen, partial: text, finals, ms: Math.round(performance.now() - t0) })
}
