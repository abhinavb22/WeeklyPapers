import type { PdfEngine } from './engine'

type Async<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never }
export type PdfClient = Async<Omit<PdfEngine, 'close'>>

/** The engine in a worker, so drawing pages never blocks scrolling. */
export function createPdfClient(): PdfClient {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>()
  let next = 0
  worker.onmessage = ({ data: { id, result, error } }) => {
    const { resolve, reject } = waiting.get(id)!
    waiting.delete(id)
    if (error) reject(new Error(error))
    else resolve(result as never)
  }
  return new Proxy({} as PdfClient, {
    get: (_, method: string) => (...args: unknown[]) => new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve, reject })
      worker.postMessage({ id, method, args })
    }),
  })
}
