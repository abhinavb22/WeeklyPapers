import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { emptyCollection } from '../src/core/collection'
import { suggestedFileName, type Paper } from '../src/core/papers'
import { Folder } from '../src/main/folder'
import type { Library } from '../src/main/library'
import { writeZip } from '../src/main/zip'
import { everything } from '../src/main/zipExport'
import { makePdf } from './makePdf'

vi.mock('electron', () => ({}))

let top: string
beforeAll(() => { top = mkdtempSync(join(tmpdir(), 'weekly-papers-zip-')) })
afterAll(() => rmSync(top, { recursive: true }))

const put = (path: string, contents: string | Uint8Array) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, contents); return path }

/** With the system's own program. */
function unzip(zip: string): string {
  const to = mkdtempSync(join(top, 'out-'))
  if (process.platform === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', `$ProgressPreference='SilentlyContinue'; Expand-Archive -LiteralPath '${zip}' -DestinationPath '${to}'`])
  else execFileSync('unzip', ['-q', zip, '-d', to])
  return to
}

it('zips packed, plain, empty and oddly named files', async () => {
  const text = 'the same words again and again\n'.repeat(50_000)
  const from = { pdf: put(join(top, 'a.pdf'), makePdf()), csv: put(join(top, 'b.csv'), text), none: put(join(top, 'none'), '') }
  const zip = join(top, 'one.zip')
  let read = 0
  await writeZip(zip, [{ name: 'Top/Müller_2026.pdf', from: from.pdf }, { name: 'Top/In it/b.csv', from: from.csv }, { name: 'Top/none', from: from.none }], { onProgress: (bytes) => { read = bytes } })
  const out = unzip(zip)
  expect(readdirSync(join(out, 'Top')).map((n) => n.normalize()).sort()).toEqual(['In it', 'Müller_2026.pdf', 'none'])
  expect(readFileSync(join(out, 'Top', 'In it', 'b.csv'), 'utf8')).toBe(text)
  expect(readFileSync(zip).length).toBeLessThan(text.length / 10)
  expect(read).toBe(makePdf().length + text.length)
}, 30_000)

it('stops when asked, and says when a file has gone', async () => {
  const stopper = new AbortController()
  stopper.abort()
  await expect(writeZip(join(top, 'no.zip'), [{ name: 'a', from: join(top, 'a.pdf') }], { signal: stopper.signal })).rejects.toThrow()
  await expect(writeZip(join(top, 'no.zip'), [{ name: 'a', from: join(top, 'gone.pdf') }])).rejects.toThrow('ENOENT')
})

it('exports everything, with copies or links in the label folders', async () => {
  const paper = (id: string, title: string): Paper => ({ id, journal: 'manual', title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, journalName: 'Cell' }) as Paper
  const [a, b, c] = [paper('a', 'First'), paper('b', 'Second'), paper('c', 'Not saved')]
  const path = join(top, 'Folder'), papers = join(path, 'Papers')
  for (const p of [a, b]) put(join(papers, suggestedFileName(p)), makePdf())
  put(join(papers, 'Loose.pdf'), makePdf())
  const extra = suggestedFileName(a).replace('.pdf', '_Supplementary')
  put(join(papers, extra, 'Data', 'deep.csv'), '1')
  put(join(papers, extra, '.DS_Store'), '')
  const folder = new Folder(path)
  await folder.look()
  const collection = { ...emptyCollection(), papers: [a, b, c], labels: ['AI', 'AI:Biology?'], members: { 'AI:Biology?': ['a', 'c'] } }
  const library = { folder, collection, isSaved: folder.isSaved } as unknown as Library
  const all = [suggestedFileName(a), suggestedFileName(b), 'Loose.pdf', extra].sort()

  const copies = await everything(library, 'Mine', false)
  expect(copies.map((e) => e.name)).not.toContain(expect.stringContaining('.DS_Store'))
  await writeZip(join(top, 'copies.zip'), copies)
  const out = join(unzip(join(top, 'copies.zip')), 'Mine')
  expect(readdirSync(join(out, 'Papers')).sort()).toEqual(all)
  expect(readdirSync(join(out, 'Papers', extra))).toEqual(['Data'])
  expect(readdirSync(join(out, 'Collections', 'AI', 'Biology-'))).toEqual([suggestedFileName(a)])

  if (process.platform === 'win32') return
  await writeZip(join(top, 'links.zip'), await everything(library, 'Mine', true))
  const link = join(unzip(join(top, 'links.zip')), 'Mine', 'Collections', 'AI', 'Biology-', suggestedFileName(a))
  expect(lstatSync(link).isSymbolicLink()).toBe(true)
  expect(existsSync(link)).toBe(true)
  expect(readFileSync(link).length).toBe(makePdf().length)
}, 30_000)
