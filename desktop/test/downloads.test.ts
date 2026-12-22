import { expect, it } from 'vitest'
import type { Paper } from '../src/core/papers'
import { Downloads } from '../src/main/downloads'

const paper = (id: string): Paper => ({ id, journal: 'nature', title: id, authors: [], date: '2026-01-02', isOpenAccess: true })
const PDF = new Uint8Array([1])

function setUp(answer: (url: string) => Promise<Uint8Array | undefined>, wanted: Paper[] = []) {
  const here = new Map<string, unknown>(), asked: string[] = []
  const fetched = { file: (p: Paper) => p.id, has: (p: Paper) => here.has(p.id), add: async (p: Paper, pdf: unknown) => { here.set(p.id, pdf) } }
  const downloads = new Downloads(fetched, { fetchPdf: (url) => { asked.push(url.split('/').at(-1)!); return answer(url) } }, () => '', () => wanted)
  return { downloads, here, asked }
}

it('fetches a PDF once, however many ask', async () => {
  const { downloads, asked } = setUp(async () => PDF)
  expect(await Promise.all([downloads.fetch(paper('a')), downloads.fetch(paper('a'))])).toEqual([true, true])
  expect(await downloads.fetch(paper('a'))).toBe(true)
  expect(asked).toEqual(['a.pdf'])
})

it('keeps a PDF dropped in meanwhile, which may have marks', async () => {
  let arrive!: (pdf: Uint8Array) => void
  const { downloads, here } = setUp(() => new Promise((resolve) => { arrive = resolve }))
  const fetching = downloads.fetch(paper('a'))
  here.set('a', 'marked')
  arrive(PDF)
  expect(await fetching).toBe(true)
  expect(here.get('a')).toBe('marked')
})

it('goes on after failures, and doesn’t ask again straight away', async () => {
  const { downloads, here, asked } = setUp(async (url) => {
    if (url.includes('broken')) throw new Error('HTTP 500')
    return url.includes('page') ? undefined : PDF
  }, ['broken', 'page', 'fine'].map(paper))
  const shown: (number | undefined)[] = []
  downloads.onChange = () => shown.push(downloads.left)
  await downloads.start()
  await downloads.start()
  expect(asked).toEqual(['broken.pdf', 'page.pdf', 'fine.pdf'])
  expect([...here.keys()]).toEqual(['fine'])
  expect(shown).toEqual([3, 2, 1, undefined])
})
