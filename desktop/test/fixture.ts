import { readFileSync } from 'node:fs'
import { init } from '@embedpdf/pdfium'
import { PdfEngine } from '../src/pdf/engine'

export async function newEngine() {
  const wasm = readFileSync(new URL('../node_modules/@embedpdf/pdfium/dist/pdfium.wasm', import.meta.url))
  return new PdfEngine(await init({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) as ArrayBuffer }))
}
