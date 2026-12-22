import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { blocksOf, cellsOf, imageIn, inlinesOf, noteEntry, noteFileName, noteNameFor, noteProperty, noteSummary, noteTemplate, paperReference, retitled, standaloneNote, wikiName } from '../src/core/notes'
import type { Paper } from '../src/core/papers'
import type { Library } from '../src/main/library'
import { Notes } from '../src/main/notes'

const paper = (extra: Partial<Paper> = {}): Paper => ({
  id: 'pmid-28973536', journal: 'pubmed', journalName: 'Hum Mol Genet', title: 'SCO1 maintains "CTR1"', authors: ['Zakery N Baker', 'Kimberly Jett'],
  firstAuthorFamily: 'Baker', date: '2017-12-01', isOpenAccess: false, storedDOI: '10.1093/hmg/ddx344', ...extra,
})

describe('note files', () => {
  it('start like the Mac’s', () => {
    expect(noteTemplate(paper())).toBe(`---
title: "SCO1 maintains \\"CTR1\\""
authors:
  - "Zakery N Baker"
  - "Kimberly Jett"
journal: "Hum Mol Genet"
date: 2017-12-01
doi: "10.1093/hmg/ddx344"
pmid: "28973536"
url: "https://doi.org/10.1093/hmg/ddx344"
pdf: "[[Papers/Baker_2017_Hum-Mol-Genet_SCO1-maintains-CTR1.pdf]]"
tags:
  - paper
---

# SCO1 maintains "CTR1"

## My summary


## Notes

`)
    expect(noteFileName(paper())).toBe('Baker_2017_Hum-Mol-Genet_SCO1-maintains-CTR1.md')
  })

  it('give their properties, summary and first lines', () => {
    const text = noteTemplate(paper()).replace('## My summary\n', '## My summary\nCopper **matters**.\n<!-- later -->')
    expect(noteProperty('title', text)).toBe('SCO1 maintains "CTR1"')
    expect(noteSummary(text)).toBe('Copper **matters**.')
    expect(noteSummary(noteTemplate(paper()))).toBeUndefined()
    expect(noteEntry('x.md', 0, text)).toMatchObject({ linked: true, summarised: true, snippet: 'Copper matters.', journal: 'Hum Mol Genet', date: '2017-12-01' })
    const own = standaloneNote('Copper: a theme', '2026-12-22') + 'First.\n\n![[a.png]]\nSecond.\n'
    expect(noteEntry('x.md', 0, own)).toMatchObject({ linked: false, title: 'Copper: a theme', snippet: 'First. Second.' })
    expect(noteEntry('My_note.md', 0, 'Just text')).toMatchObject({ linked: false, title: 'My note', snippet: 'Just text' })
  })

  it('can be renamed', () => {
    const text = standaloneNote('Old', '2026-12-22') + 'Old text\n# Old'
    expect(retitled(text, 'New "one"', 'x')).toBe(text.replace('title: "Old"', 'title: "New \\"one\\""').replace('\n# Old\n', '\n# New "one"\n'))
    expect(retitled('# File\ntext', 'New', 'File')).toBe('# New\ntext')
    expect(['a/b: c?', '...', 'CON', 'End. '].map(noteNameFor)).toEqual(['a-b- c', 'Untitled note', 'CON note', 'End'])
  })

  it('refer to papers', () => {
    expect(paperReference(paper())).toBe('- **Baker et al. 2017, Hum Mol Genet**: SCO1 maintains "CTR1" ([doi](https://doi.org/10.1093/hmg/ddx344))')
  })
})

describe('Markdown', () => {
  it('splits into blocks', () => {
    expect(blocksOf(`---
title: "T"
authors:
  - "A"
  - "B"
doi: "10.1/x"
---
# Heading
one
two

three
> quoted
> more
- item
  - [x] done
2. second
\`\`\`
# code
\`\`\`
| a | b |
| --- | --- |
| 1 \\| 2 |  |
![[p.png|300]]
---`)).toEqual([
      { is: 'properties', pairs: [['authors', 'A, B'], ['doi', '10.1/x']] },
      { is: 'heading', level: 1, text: 'Heading' },
      { is: 'paragraph', text: 'one\ntwo' }, { is: 'paragraph', text: 'three' },
      { is: 'quote', text: 'quoted\nmore' },
      { is: 'item', indent: 0, marker: '-', text: 'item' }, { is: 'item', indent: 1, marker: '-', text: 'done', done: true }, { is: 'item', indent: 0, marker: '2.', text: 'second' },
      { is: 'code', text: '# code' },
      { is: 'table', rows: [['a', 'b'], ['1 | 2', '']] },
      { is: 'image', target: 'p.png', width: 300 },
      { is: 'rule' },
    ])
    expect(imageIn('![fig|200](attachments/a b.png)')).toEqual({ target: 'attachments/a b.png', width: 200 })
    expect(cellsOf('| a | b')).toEqual(['a', 'b'])
    expect(wikiName('Papers/Some note.md')).toBe('Some note')
  })

  it('finds styled text', () => {
    const kinds = (line: string) => inlinesOf(line).map((i) => [i.kind, line.slice(i.innerFrom, i.innerTo)])
    expect(kinds('**bold *both*** `**code**` ==m== ~~s~~')).toEqual([['bold', 'bold *both'], ['code', '**code**'], ['mark', 'm'], ['strike', 's']])
    expect(kinds('a **b _c_ d** [x](https://a.b/c_d_e) snake_case_name [[P/a_b_c]]')).toEqual([['bold', 'b _c_ d'], ['italic', 'c'], ['link', 'x'], ['wiki', 'P/a_b_c']])
    expect(inlinesOf('[x](https://a.b)')[0].href).toBe('https://a.b')
  })
})

describe('the Notes folder', () => {
  const p = paper()
  const setUp = () => {
    const top = mkdtempSync(join(tmpdir(), 'weekly-papers-notes-'))
    const library = { folder: { path: top }, collection: { papers: [p] }, copyOf: () => p, onChange: () => {} }
    const notes = new Notes(library as unknown as Library, () => [p], async (path) => rmSync(path))
    return { top, notes, file: noteFileName(p), at: (name: string) => join(top, 'Notes', name) }
  }

  it('saves, lists and summarises', async () => {
    const { notes, file, at } = setUp()
    expect(await notes.read(file)).toBeUndefined()
    const text = notes.forPaper(p).template.replace('## My summary\n', '## My summary\nMine.')
    expect(await notes.write(file, text, undefined, 'a')).toEqual({ ok: true })
    expect(readFileSync(at(file), 'utf8')).toBe(text)
    expect(notes.summary(p)).toBe('Mine.')
    expect(await notes.list()).toMatchObject([{ file, paperId: p.id, snippet: 'Mine.' }])
  })

  it('never overwrites what it hasn’t seen', async () => {
    const { notes, file, at, top } = setUp()
    await notes.write(file, 'one', undefined, 'a')
    // Saved twice before hearing back: still its own.
    expect(await notes.write(file, 'two', undefined, 'a')).toEqual({ ok: true })
    writeFileSync(at(file), 'from Obsidian')
    expect(await notes.write(file, 'three', 'two', 'a')).toMatchObject({ ok: false, theirs: 'from Obsidian' })
    expect(await notes.write(file, 'three', 'two', 'a', true)).toEqual({ ok: true })
    expect(readFileSync(at(file), 'utf8')).toBe('from Obsidian')
    expect(readFileSync(at(`${file.slice(0, -3)} (my version).md`), 'utf8')).toBe('three')
    expect(await notes.write('../outside.md', 'x', undefined, 'a')).toMatchObject({ ok: false })
    expect(existsSync(join(top, 'outside.md'))).toBe(false)
  })

  it('keeps Windows line ends and leaves other encodings alone', async () => {
    const { notes, at } = setUp()
    await notes.create('Theme')
    writeFileSync(at('Theme.md'), 'a\r\nb')
    expect(await notes.read('Theme.md')).toBe('a\nb')
    await notes.write('Theme.md', 'a\nb\nc', 'a\nb', 'a')
    expect(readFileSync(at('Theme.md'), 'utf8')).toBe('a\r\nb\r\nc')
    writeFileSync(at('Theme.md'), Buffer.from([0x63, 0xe9]))
    await expect(notes.read('Theme.md')).rejects.toThrow('left alone')
    expect(await notes.write('Theme.md', 'x', 'a\nb\nc', 'a')).toMatchObject({ ok: false })
    expect(readFileSync(at('Theme.md')).length).toBe(2)
  })

  it('makes and renames standalone notes', async () => {
    const { notes, at } = setUp()
    expect([await notes.create('Copper: a theme'), await notes.create('copper- a theme')]).toEqual(['Copper- a theme.md', 'copper- a theme 2.md'])
    expect(await notes.rename('Copper- a theme.md', 'Iron?')).toBe('Iron.md')
    expect(readFileSync(at('Iron.md'), 'utf8')).toContain('# Iron?')
    expect(existsSync(at('Copper- a theme.md'))).toBe(false)
    expect(await notes.rename('Iron.md', 'iron')).toBe('iron.md')
  })

  it('finds pictures, only inside the folder', async () => {
    const { notes, top, at } = setUp()
    const outside = join(top, '..', `${basename(top)}.png`)
    writeFileSync(outside, 'x')
    expect(await notes.addPicture(outside)).toBe(basename(outside))
    expect(await notes.addPicture(outside)).toBe(basename(outside).replace('.png', ' 2.png'))
    expect(await notes.addPicture(new Uint8Array([1]))).toMatch(/^Pasted image \d{14}\.png$/)
    await expect(notes.addPicture(at('x.md'))).rejects.toThrow('isn’t a picture')
    expect(await notes.picture(basename(outside))).toBe(join(top, 'Notes', 'attachments', basename(outside)))
    expect(await notes.picture('../../nowhere.png')).toBeUndefined()
    rmSync(join(top, 'Notes', 'attachments', basename(outside)))
    expect(await notes.picture(`../../${basename(outside)}`)).toBeUndefined()
    rmSync(outside)
  })
})
