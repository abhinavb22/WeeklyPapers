import { init } from '@embedpdf/pdfium'
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'
import { PdfEngine } from './engine'

type Method = 'open' | 'render' | 'text' | 'marks' | 'addMark' | 'setComment' | 'setRemoved' | 'save' | 'withNotes' | 'about'
export interface Request { id: number; method: Method; args: unknown[] }

const ready = fetch(wasmUrl)
  .then((r) => r.arrayBuffer())
  .then((wasmBinary) => init({ wasmBinary }))
  .then((module) => new PdfEngine(module))

self.onmessage = async ({ data: { id, method, args } }: MessageEvent<Request>) => {
  try {
    const engine = await ready
    const result = (engine[method] as (...a: unknown[]) => unknown)(...args)
    const buffer = ArrayBuffer.isView(result) ? [result.buffer as ArrayBuffer] : []
    self.postMessage({ id, result }, { transfer: buffer })
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message })
  }
}
