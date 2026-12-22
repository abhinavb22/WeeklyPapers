import { afterEach, expect, it, vi } from 'vitest'
import { appLink, readPage } from '../extension/page.js'
import { readLink } from '../src/core/browserAdd'

afterEach(() => vi.unstubAllGlobals())
const sent = (...args) => readLink(appLink(...args)).add

it('sends what the page says, so the app reads the same', () => {
  const page = { doi: '10.1016/S0092-8674(23)00123-4', title: 'Copper & “cells” + 50%' }
  expect(sent('https://www.cell.com/x?a=1&b=2#top', page)).toEqual({ ...page, url: 'https://www.cell.com/x?a=1&b=2#top', pmid: undefined, arxiv: undefined })
  expect(appLink('https://x.org', page)).not.toContain('+')
})
it('goes by the address when the page can’t be read', () => {
  expect(sent('https://pubmed.ncbi.nlm.nih.gov/123456/?x')).toMatchObject({ pmid: '123456' })
  for (const [url, arxiv] of [['https://arxiv.org/pdf/2401.12345v2', '2401.12345'], ['https://www.arxiv.org/abs/hep-th/0601001', 'hep-th/0601001']]) expect(sent(url)).toMatchObject({ arxiv })
  expect(sent('https://evil.org/?https://arxiv.org/abs/2401.12345').arxiv).toBeUndefined()
})
it('reads the first tag with a DOI in it', () => {
  const tags = { 'dc.identifier': ['S1', 'doi:10.1000/x'], citation_title: [' Copper '] }
  vi.stubGlobal('document', { title: 'Page', querySelectorAll: (s) => (tags[/name="([^"]+)"/.exec(s)[1]] ?? []).map((content) => ({ content })) })
  expect(readPage()).toEqual({ doi: '10.1000/x', pmid: undefined, arxiv: undefined, title: 'Copper' })
})
