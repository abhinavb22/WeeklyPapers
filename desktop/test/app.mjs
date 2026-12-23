// Drives the built app: node test/app.mjs <marks|close|scroll> <pdf> <output folder>. Changes the PDF.
// node test/app.mjs weekly [executable] checks the weekly window with saved papers, without the network.
// node test/app.mjs library [executable] does the same for the folder, Collections, labels and reading list.
// node test/app.mjs people [executable] follows people and filters their papers, with pretend answers from the network.
// node test/app.mjs imports [executable] searches, imports PDFs and adds a paper by hand, with pretend answers from the network.
// node test/app.mjs browser [executable] is sent papers by the browser button, with pretend answers from the network.
// node test/app.mjs reader [executable] signs in to a pretend library, then finds, marks, undoes and saves.
// node test/app.mjs notes [executable] writes notes in the reader and on the Notes page.
// node test/app.mjs sync [executable] joins a folder a Mac syncs through, and shares changes both ways.
// node test/app.mjs files [executable] drops files on papers, manages them and reads a supplementary PDF.
// node test/app.mjs panes [executable] arranges copies of a PDF and the notes, and gives them windows of their own.
// node test/app.mjs issue [executable] takes a full issue of Cell from Downloads and reads papers from it.
// node test/app.mjs widgets <executable> feeds the Mac's widgets and takes in ticks made there. Needs an app packaged with them.
// node test/app.mjs smoke [executable] makes its own PDF and can test the packaged app.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'
import { BACKUP } from './backup.ts'
import { makePdf } from './makePdf.ts'

const scenario = process.argv[2]
/** Gives a dying app time to say how it ended before the test does. */
process.once('uncaughtException', (error) => { console.error(error); setTimeout(() => process.exit(1), 3000) })
const smoke = ['smoke', 'weekly', 'people', 'imports', 'browser', 'library', 'reader', 'notes', 'sync', 'widgets', 'files', 'panes', 'issue'].includes(scenario)
const executablePath = smoke ? process.argv[3] : undefined
const shots = smoke ? mkdtempSync(join(tmpdir(), 'weekly-papers-')) : process.argv[4]
const pdf = smoke ? join(shots, 'smoke.pdf') : process.argv[3]
if (scenario === 'smoke' || scenario === 'issue') writeFileSync(pdf, makePdf())
const launch = async () => {
  const start = Date.now()
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${shots}/profile-${scenario}`, pdf] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('console', (m) => console.log('  console:', m.text()))
  page.on('pageerror', (e) => console.log('  page error:', e.message))
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.width !== 300), null, { timeout: 20000 })
  console.log(`first page drawn ${Date.now() - start} ms after launch`)
  await page.waitForTimeout(800)
  return { app, page }
}
const saved = (page) => page.waitForFunction(() => document.querySelector('#status').textContent === 'Saved', null, { timeout: 15000 })
const drag = async (page, x1, y1, x2, y2) => {
  const box = await page.locator('.page').first().boundingBox()
  const at = (x, y) => [box.x + x * box.width, box.y + y * box.height]
  await page.mouse.move(...at(x1, y1)); await page.mouse.down()
  await page.mouse.move(...at((x1 + x2) / 2, (y1 + y2) / 2)); await page.mouse.move(...at(x2, y2)); await page.waitForTimeout(150)
  await page.mouse.up(); await page.waitForTimeout(150)
}

const clickMarkup = (app, index) => app.evaluate(({ Menu }, i) =>
  Menu.getApplicationMenu().items.find((m) => m.label === '&Markup').submenu.items[i].click(), index)
/** By keyboard, except on a Mac, where the menu bar owns the keys and Playwright can't reach it. */
const markup = (app, page, key) => process.platform === 'darwin' ? clickMarkup(app, 'hu'.indexOf(key)) : page.keyboard.press(`Control+Alt+${key}`)

if (scenario === 'marks') {
  const { app, page } = await launch()
  console.log('opens at:', await page.evaluate(() => document.querySelector('#scroller').scrollTop))
  await drag(page, 0.4, 0.43, 0.8, 0.45)
  await page.screenshot({ path: `${shots}/2-selected.png` })
  await markup(app, page, 'h')
  await page.click('#underline')
  await drag(page, 0.4, 0.50, 0.8, 0.50)
  await page.keyboard.press('Escape')
  await drag(page, 0.1, 0.57, 0.4, 0.59)
  await page.click('#comment')
  await page.fill('#comment-text', 'Linux comment: é 重要')
  await page.click('dialog button[value=ok]')
  await saved(page)
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${shots}/3-marked.png` })
  console.log('page/zoom:', await page.textContent('#page'), await page.textContent('#zoom'))

  const box = await page.locator('.page').first().boundingBox()
  await page.mouse.move(box.x + 0.5 * box.width, box.y + 0.575 * box.height)
  console.log('hover shows:', await page.getAttribute('#pages', 'title'))
  await page.dblclick('.card')
  await page.waitForSelector('dialog[open]')
  console.log('clicked mark shows:', await page.inputValue('#comment-text'))
  await page.fill('#comment-text', 'Edited on Linux')
  await page.click('dialog button[value=ok]')
  await page.waitForTimeout(100)   // until the status says Edited
  await saved(page)
  await page.mouse.dblclick(box.x + 0.5 * box.width, box.y + 0.47 * box.height)
  await page.waitForTimeout(300)
  const selected = () => page.locator('.page rect').count()
  const afterDouble = await selected()
  await page.waitForTimeout(600)
  await page.mouse.click(box.x + 0.2 * box.width, box.y + 0.47 * box.height)
  await page.waitForTimeout(300)
  console.log('lines selected after double-click, then click:', afterDouble, await selected())

  // Another app touches the file; the next save must be refused.
  await page.waitForTimeout(100)
  utimesSync(pdf, new Date(), new Date())
  await drag(page, 0.4, 0.47, 0.7, 0.47)
  await markup(app, page, 'h')
  await page.waitForSelector('#error', { timeout: 10000 })
  console.log('conflict:', await page.textContent('#error span'))
  await page.click('#error-discard')
  await app.waitForEvent('close', { timeout: 5000 }).catch(() => app.close())
}
if (scenario === 'close') {
  // Closing straight after a mark must still save it.
  const { app, page } = await launch()
  await drag(page, 0.4, 0.50, 0.7, 0.50)
  await markup(app, page, 'u')
  const closed = app.waitForEvent('close', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
  console.log('closed after saving')
}
if (scenario === 'scroll') {
  const { app, page } = await launch()
  const result = await page.evaluate(async () => {
    const s = document.querySelector('#scroller')
    const frames = []
    let blank = 0, last = performance.now()
    const end = last + 8000
    while (last < end) {
      s.scrollTop += 60
      const now = await new Promise(requestAnimationFrame)
      frames.push(now - last); last = now
      const mid = s.getBoundingClientRect().top + s.clientHeight / 2
      const c = document.elementsFromPoint(innerWidth / 2, mid).find((e) => e.tagName === 'CANVAS')
      if (c && c.width === 300) blank++
    }
    frames.sort((a, b) => a - b)
    return { frames: frames.length, median: frames[frames.length >> 1], p99: frames[Math.floor(frames.length * 0.99)], max: frames.at(-1), blank }
  })
  console.log('scrolling 60 px a frame:', result, await page.textContent('#page'))
  await page.locator('#scroller').hover()
  for (let i = 0; i < 4; i++) { await page.keyboard.down('Control'); await page.mouse.wheel(0, -60); await page.keyboard.up('Control') }
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `${shots}/4-zoomed.png` })
  console.log('after Ctrl+wheel:', await page.textContent('#zoom'), await page.textContent('#page'))
  await app.close()
}

/** Settings is a window of its own. */
const openSettings = async (app, page, tab) => {
  const opening = app.waitForEvent('window')
  await page.click('nav .settings:not(.update)')
  const settings = await opening
  settings.setDefaultTimeout(8000)
  settings.on('pageerror', (e) => { throw e })
  await settings.click(`[role=tab]:has-text("${tab}")`)
  return settings
}

if (scenario === 'smoke') {
  const { app, page } = await launch()
  await drag(page, 0.1, 0.31, 0.6, 0.31)
  const before = await app.evaluate(({ clipboard }) => clipboard.readText())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.copy())
  await page.waitForTimeout(200)
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'Hello brave world')
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), before)
  await clickMarkup(app, 0)
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Edited')
  // Zoomed in, a wavering swipe doesn't move the page sideways.
  await page.locator('#scroller').hover()
  for (let i = 0; i < 6; i++) { await page.keyboard.down('Control'); await page.mouse.wheel(0, -60); await page.keyboard.up('Control') }
  const at = () => page.evaluate(() => { const s = document.querySelector('#scroller'); return { left: s.scrollLeft, top: s.scrollTop, wide: s.scrollWidth > s.clientWidth } })
  await page.waitForTimeout(400)
  const from = await at()
  assert(from.wide)
  for (const [x, y] of [[1, 9], [-6, 21], [9, 33], [12, 27], [-4, 13]]) await page.mouse.wheel(x, y)
  await page.waitForTimeout(300)
  const to = await at()
  assert.equal(to.left, from.left)
  assert(Math.abs(to.top - from.top - 103) < 2, `scrolled ${to.top - from.top}`)
  const closed = app.waitForEvent('close', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
  assert.match(readFileSync(pdf, 'latin1'), /\(wp-[0-9a-f]{8}-0\)/)
  console.log('opened, copied, marked, saved and closed')
}
if (scenario === 'weekly') {
  const now = Date.now()
  const paper = (id, journal, title, extra = {}) => ({ id, journal, title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: true, ...extra })
  const profile = join(shots, 'profile')
  mkdirSync(profile)
  const save = (name, value) => writeFileSync(join(profile, name), JSON.stringify(value))
  const read = (name) => JSON.parse(readFileSync(join(profile, name), 'utf8'))
  save('settings.json', {
    enabledJournals: ['science'], topics: [{ id: 'T1', name: 'Copper', keywords: 'copper' }],
    biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false, fromANewerVersion: 1,
  })
  // Everything was just fetched, so nothing is due.
  save('weekly.json', {
    issues: { science: { journal: 'science', volume: '1', number: '2', dateText: '1 January 2026', papers: [
      paper('science.a', 'science', 'Copper in cells', { feedType: 'Research Article' }), paper('science.b', 'science', 'Budget news', { feedType: 'In Depth' })] } },
    topicPapers: { pubmed: { T1: [paper('pmid-1', 'pubmed', 'A PubMed paper', { storedDOI: '10.1/x', journalName: 'Mol Cell' })] }, biorxiv: {}, medrxiv: {}, arxiv: {} },
    log: { fetched: { science: now, pubmed: now }, attempted: {} },
  })
  const open = async () => {
    const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => { throw e })
    await page.waitForSelector('article')
    return { app, page }
  }
  const titles = (page, section) => page.locator(`section[aria-label="${section}"] h3`).allTextContents()
  const shows = (page, section, count) => page.waitForFunction(([s, n]) => document.querySelectorAll(`section[aria-label="${s}"] article`).length === n, [section, count])
  let { app, page } = await open()
  assert.deepEqual(await titles(page, 'Research articles'), ['Copper in cells', 'A PubMed paper'])
  assert.deepEqual(await titles(page, 'News'), ['Budget news'])
  await page.click('.chip:has-text("Copper")')
  await shows(page, 'News', 0)
  await page.click('.chip:has-text("Copper")')
  await page.fill('input[type=search]', 'budget')
  await shows(page, 'Research articles', 0)
  await page.fill('input[type=search]', '')
  await page.click('[data-id="science.b"] [aria-label=Dismiss]')
  await shows(page, 'Dismissed', 1)
  await page.click('[data-id="science.a"] [aria-label="Come back later"]')
  await shows(page, 'Come back later', 1)
  const settings = await openSettings(app, page, 'Filters')
  await settings.fill('[aria-label="Filter name"]', 'Metals')
  await settings.screenshot({ path: `${shots}/settings-topics.png` })
  await settings.click('[role=tab]:has-text("Data")')
  const science = settings.locator('[aria-label="Update times for Science"]')
  await science.locator('[aria-label="Add another check time"]').click()
  await science.locator('[aria-label=Day]').nth(2).selectOption('2')
  await science.locator('button:has-text("Default")').waitFor()
  await science.scrollIntoViewIfNeeded()
  await settings.screenshot({ path: `${shots}/settings-times.png` })
  await settings.click('[role=tab]:has-text("Email")')
  await settings.fill('#email-body', 'Look: {title}')
  await settings.selectOption('[aria-label="Insert a field in the body"]', 'journal')
  await settings.waitForFunction(() => document.querySelector('#email-preview')?.textContent === 'Look: Copper in cells\nScience')
  await settings.screenshot({ path: `${shots}/settings-email.png` })
  await settings.click('[role=tab]:has-text("Downloads")')
  await settings.click('label:has-text("Everything this week") input')
  await settings.click('label:has-text("Metals") input')
  await settings.waitForSelector('label:has-text("Metals") input:checked')
  await settings.screenshot({ path: `${shots}/settings-downloads.png` })
  await settings.close()
  await page.waitForSelector('.chip:has-text("Metals")')
  const quit = async () => {
    const main = app.process()
    const exited = new Promise((resolve) => { main.once('exit', resolve) })
    await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close()) })
    assert.notEqual(await Promise.race([exited, new Promise((resolve) => { setTimeout(resolve, 8000, 'still running') })]), 'still running')
  }
  await quit()
  assert.deepEqual(read('triage.json').dismissed, ['science.b'])
  assert.equal(read('triage.json').later[0].title, 'Copper in cells')
  const kept = read('settings.json')
  assert.equal(kept.fromANewerVersion, 1)
  assert.deepEqual(kept.updateSchedules, { science: [{ weekday: 5, hour: 12 }, { weekday: 5, hour: 18 }, { weekday: 2, hour: 18 }] })
  assert.equal(kept.emailBody, 'Look: {title}\n{journal}')
  assert.deepEqual(kept.downloadSelection, { allThisWeek: false, topicIDs: ['T1'] })
  console.log(`  pictures in ${shots}`)
  ;({ app, page } = await open())
  await shows(page, 'Dismissed', 1)
  await page.click('[data-id="science.b"] [aria-label="Bring back"]')
  await shows(page, 'News', 1)
  await quit()
  console.log('filtered, searched, set aside, renamed a topic, quit and remembered')
}
if (scenario === 'people') {
  const now = Date.now()
  const profile = join(shots, 'profile')
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: ['science'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({
    issues: { science: { journal: 'science', volume: '1', number: '2', dateText: '1 January 2026', papers: [
      { id: 'science.a', journal: 'science', title: 'In this issue', authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: true, feedType: 'Report' }] } },
    log: { fetched: { science: now }, attempted: {} },
  }))
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  await page.waitForSelector('article')
  assert.equal(await page.locator('nav button:has-text("People")').count(), 0)
  // One paper was listed in the week before the last Sunday 9:00, when People is checked.
  await app.evaluate(({ net }) => {
    const { fetch } = net
    const listed = new Date()
    listed.setHours(listed.getHours() - 9)
    listed.setDate(listed.getDate() - listed.getDay() - 3)
    const day = `${listed.getFullYear()}-${String(listed.getMonth() + 1).padStart(2, '0')}-${String(listed.getDate()).padStart(2, '0')}`
    const paper = (pmid, first, last, extra) => ({ pmid, title: `By ${first} ${pmid}`, firstPublicationDate: '2025-05-05', authorList: { author: [{ firstName: first, lastName: last }] }, journalInfo: { journal: { medlineAbbreviation: 'Mol Cell' } }, ...extra })
    const papers = { 1: paper('1', 'Ada', 'Lovelace', { firstIndexDate: day }), 2: paper('2', 'Ada', 'Lovelace', { firstIndexDate: '2025-05-05' }), 3: paper('3', 'Charles', 'Babbage', { firstIndexDate: '2025-05-05' }) }
    net.fetch = async (url, init) => {
      if (!url.startsWith('http')) return fetch(url, init)
      if (url.includes('esearch')) return Response.json({ esearchresult: { idlist: ['1', '2'] } })
      if (url.includes('expanded-search')) return Response.json({ 'num-found': 1, 'expanded-result': [{ 'orcid-id': '0000-0002-1825-0097', 'given-names': 'Charles', 'family-names': 'Babbage' }] })
      if (url.includes('employments')) return Response.json({ 'affiliation-group': [{ summaries: [{ 'employment-summary': { organization: { name: 'Cambridge' } } }] }] })
      if (url.includes('europepmc')) return Response.json({ resultList: { result: url.includes('AUTHORID') ? [papers[3]].map((p) => ({ ...p, authorList: { author: [{ firstName: 'Charles', lastName: 'Babbage', authorId: { type: 'ORCID', value: '0000-0002-1825-0097' } }] } })) : [papers[1], papers[2]] } })
      return new Response('{}', { status: 404 })
    }
  })
  const settings = await openSettings(app, page, 'People')
  await settings.fill('#person-lastName', 'Lovelace')
  assert(await settings.isDisabled('button:has-text("Add person")'))
  await settings.fill('#person-firstName', 'Ada')
  await settings.fill('#person-orcid', '1234')
  assert(await settings.isDisabled('button:has-text("Add person")'))
  await settings.fill('#person-orcid', '')
  await settings.click('button:has-text("Add person")')
  await settings.waitForSelector('.person:has-text("Ada Lovelace"):has-text("matched by name")')
  await settings.fill('#person-lastName', 'Babbage')
  await settings.fill('#person-firstName', 'Charles')
  await settings.click('button:has-text("Find ORCID")')
  await settings.waitForSelector('text=One ORCID record found and selected.')
  await settings.screenshot({ path: `${shots}/people-settings.png` })
  await settings.click('button:has-text("Add person")')
  await settings.waitForSelector('.person:has-text("Charles Babbage"):has-text("Cambridge")')
  await settings.close()
  const shows = (titles) => page.waitForFunction((t) => JSON.stringify([...document.querySelectorAll('article h3')].map((h) => h.textContent).sort()) === t, JSON.stringify(titles))
  // In Weekly: this week's issue, and what was listed last week. Older papers are only on the People page.
  await shows(['By Ada 1', 'In this issue'])
  await page.click('nav .sub:has-text("People")')
  await shows(['By Ada 1'])
  await page.click('nav .top:has-text("People")')
  await shows(['By Ada 1', 'By Ada 2', 'By Charles 3', 'In this issue'])
  await page.click('#filter-people')
  await page.click('.choices label:has-text("Charles")')
  await page.screenshot({ path: `${shots}/people-filter.png` })
  await page.click('dialog button:has-text("Done")')
  await shows(['By Charles 3'])
  await page.click('button:has-text("Show all")')
  await page.click('[data-id="pmid-2"] [aria-label=Collect]')
  await page.click('[data-id="pmid-3"] [aria-label=Dismiss]')
  await page.waitForSelector('section[aria-label=Dismissed] [data-id="pmid-3"]')
  await page.screenshot({ path: `${shots}/people.png` })
  const again = await openSettings(app, page, 'People')
  await again.click('[aria-label="Stop following Charles Babbage"]')
  await again.waitForSelector('.person:has-text("Charles Babbage")', { state: 'detached' })
  await again.close()
  await shows(['By Ada 1', 'By Ada 2', 'In this issue'])
  await page.click('nav button:has-text("Collections")')
  await shows(['By Ada 2'])
  await app.close()
  console.log('followed two people, filtered, collected, dismissed and stopped following', shots)
}
if (scenario === 'imports') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder')
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: [], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  const file = (name, ...makes) => { const path = join(shots, name); writeFileSync(path, makePdf(undefined, 1, ...makes)); return path }
  const known = file('known.pdf', ['Copper drives', 'mitochondrial respiration', 'doi:10.1000/x'])
  const report = file('report.pdf', ['A report'], '/Title (Annual report on copper mining) /Author (Ada Lovelace) /CreationDate (D:20230405)')
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  await app.evaluate(({ net, dialog }, chosen) => {
    const { fetch } = net
    const record = (pmid, title) => ({ pmid, title, doi: `10.1/${pmid}`, firstPublicationDate: '2025-05-05', isOpenAccess: 'Y', authorList: { author: [{ firstName: 'Ada', lastName: 'Lovelace' }] }, journalInfo: { journal: { medlineAbbreviation: 'Mol Cell' } } })
    net.fetch = async (url, init) => {
      if (!url.startsWith('http')) return fetch(url, init)
      if (url.includes('esearch')) return Response.json({ esearchresult: { idlist: String(init.body).includes('10.1000%2Fx') ? ['7'] : ['1', '2'] } })
      if (url.includes('efetch')) return new Response('<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>7</PMID><Article><ArticleTitle>Copper drives mitochondrial respiration</ArticleTitle></Article><MedlineJournalInfo><MedlineTA>Mol Cell</MedlineTA></MedlineJournalInfo></MedlineCitation></PubmedArticle></PubmedArticleSet>')
      if (url.includes('arxiv')) return new Response('<feed><entry><id>http://arxiv.org/abs/2401.12345v1</id><published>2024-01-03T00:00:00Z</published><title>Copper on arXiv</title><author><name>Bob Babbage</name></author></entry></feed>')
      if (url.includes('europepmc')) return Response.json({ resultList: { result: url.includes('PPR') ? [] : [record('1', 'Copper one'), record('2', 'Copper two')] } })
      return new Response('{}', { status: 404 })
    }
    // The folder for papers, or the PDF to import.
    dialog.showOpenDialog = async (...args) => ({ filePaths: [args.at(-1).properties.includes('openDirectory') ? chosen.folder : chosen.known] })
  }, { folder, known })
  mkdirSync(folder)

  await page.click('nav button:has-text("Imports")')
  await page.waitForSelector('text=Find a paper')
  assert(await page.isDisabled('#imports button:has-text("Search")'))
  await page.fill('#imports [name=title]', 'copper')
  await page.keyboard.press('Enter')
  await page.waitForSelector('section[aria-label="arXiv preprints"] article')
  assert.deepEqual(await page.locator('section[aria-label="PubMed"] h3').allTextContents(), ['Copper one', 'Copper two'])
  await page.click('article:has-text("Copper two") button:has-text("Add to Collections")')
  await page.waitForSelector('article:has-text("Copper two"):has-text("Added")')
  await page.click('button:has-text("Import PDFs…")')
  await page.waitForSelector('section[aria-label="From your PDFs"] article:has-text("Copper drives mitochondrial respiration")')
  // Dropped on the page.
  await page.evaluate(() => { const input = document.createElement('input'); input.type = 'file'; input.id = 'test-file'; document.body.append(input) })
  await page.setInputFiles('#test-file', report)
  await page.evaluate(() => {
    const input = document.querySelector('#test-file'), dataTransfer = new DataTransfer()
    dataTransfer.items.add(input.files[0])
    document.querySelector('#list').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    input.remove()
  })
  await page.waitForSelector('article:has-text("report.pdf"):has-text("Not imported")')
  await page.screenshot({ path: `${shots}/imports.png` })
  await page.click('button:has-text("Add all (1)")')
  await page.waitForSelector('section[aria-label="From your PDFs"] article:has-text("Already in Collections")')
  await page.click('article:has-text("report.pdf") button:has-text("Add Manually…")')
  await page.waitForFunction(() => document.querySelector('#manual-title').value === 'Annual report on copper mining')
  assert.equal(await page.inputValue('#manual-date'), '2023')
  await page.fill('#manual-date', '2023-15')
  assert(await page.isDisabled('#manual button.main'))
  await page.fill('#manual-date', '2023-04')
  await page.screenshot({ path: `${shots}/imports-manual.png` })
  await page.click('#manual button:has-text("Add and Save PDF")')
  await page.waitForSelector('#manual', { state: 'detached' })
  await page.waitForFunction(() => !document.querySelector('#imports').textContent.includes('report.pdf'))
  assert.deepEqual(readdirSync(join(folder, 'Papers')).sort(), ['Anon_n.d._Mol-Cell_Copper-drives-mitochondrial-respiration.pdf', 'Lovelace_2023_Technical-report_Annual-report-on-copper-mining.pdf'])
  await page.click('nav button:has-text("Collections")')
  await page.waitForFunction(() => document.querySelectorAll('article').length === 3)
  await app.close()
  console.log('searched, added, imported a chosen and a dropped PDF, and added one by hand', shots)
}
if (scenario === 'browser') {
  const profile = join(shots, 'profile')
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: [], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  const link = (fields) => `weeklypapers://add?${new URLSearchParams(fields)}`
  // Starting with a link that ends in .pdf mustn't open a reader.
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`, link({ title: 'A report', url: 'http://localhost/report.pdf' })] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  const sheet = '#from-browser[open]'
  await page.waitForSelector(`${sheet}:has-text("doesn’t say which paper")`)
  await page.screenshot({ path: `${shots}/browser-problem.png` })
  await page.click(`${sheet} button:has-text("Add the Page as a Link")`)
  await page.waitForSelector(`${sheet} h4:has-text("A report")`)
  await page.click(`${sheet} button:has-text("Done")`)
  await page.waitForSelector(sheet, { state: 'detached' })
  await app.evaluate(({ net }) => {
    const { fetch } = net
    net.fetch = async (url, init) => {
      if (!url.startsWith('http')) return fetch(url, init)
      if (url.includes('efetch')) {
        await new Promise((r) => setTimeout(r, 700))
        return new Response('<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>7</PMID><Article><ArticleTitle>Copper drives mitochondrial respiration</ArticleTitle><AuthorList><Author><LastName>Lovelace</LastName><ForeName>Ada</ForeName></Author></AuthorList></Article><MedlineJournalInfo><MedlineTA>Mol Cell</MedlineTA></MedlineJournalInfo></MedlineCitation></PubmedArticle></PubmedArticleSet>')
      }
      return new Response('{}', { status: 404 })
    }
  })
  /** As the system does it: an event on a Mac, a second start elsewhere. */
  const send = (fields) => app.evaluate(({ app: a }, sent) => process.platform === 'darwin' ? a.emit('open-url', { preventDefault() {} }, sent) : a.emit('second-instance', {}, ['app', sent]), link(fields))
  await send({ pmid: '7' })
  await page.waitForSelector(`${sheet}:has-text("Looking up PMID 7")`)
  await page.waitForSelector(`${sheet}:has-text("Added to Collections") h4:has-text("Copper drives")`)
  await page.click(`${sheet} .add-label`)
  await page.fill('.picker input[aria-label="Type a label"]', 'Copper')
  await page.keyboard.press('Enter')
  await page.waitForSelector(`${sheet} .tag.label:has-text("Copper")`)
  // Closing the label list leaves the sheet open.
  await page.click('.picker button:has-text("Done")')
  await page.waitForSelector('.picker', { state: 'detached' })
  await page.screenshot({ path: `${shots}/browser-added.png` })
  await send({ pmid: '7' })
  await page.waitForSelector(`${sheet}:has-text("Already in Collections")`)
  await page.keyboard.press('Escape')
  await page.waitForSelector(sheet, { state: 'detached' })
  await page.click('nav button:has-text("Collections")')
  await page.waitForFunction(() => document.querySelectorAll('article').length === 2)
  const settings = await openSettings(app, page, 'Browser')
  await settings.waitForSelector('#settings:has-text("Developer mode")')
  await settings.screenshot({ path: `${shots}/browser-settings.png` })
  await app.close()
  console.log('added a page and a paper sent from the browser, and labelled it', shots)
}
if (scenario === 'library') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder'), download = join(shots, 'download.pdf')
  for (const d of [profile, join(folder, '.weeklypapers'), join(folder, 'Papers')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(folder, '.weeklypapers', 'backup.plist'), BACKUP)
  writeFileSync(join(folder, 'Papers', 'Lovelace_2026_Nature-Methods_Boltz-test.pdf'), makePdf())
  writeFileSync(download, makePdf())
  const now = Date.now()
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: ['science'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({
    issues: { science: { journal: 'science', volume: '1', number: '2', dateText: '1 January 2026', papers: [
      { id: 'science.a', journal: 'science', title: 'Weekly paper', authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: true, pmid: '1', feedType: 'Report' }] } },
    log: { fetched: { science: now, pubmed: now, biorxiv: now, medrxiv: now }, attempted: {} },
  }))
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  await page.waitForSelector('article')
  /** Answers the next file dialog and every question with its first button. */
  const answer = (path) => app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
    dialog.showMessageBox = async (...args) => { globalThis.asked = args.at(-1).message; return { response: 0, checkboxChecked: false } }
  }, path)
  const read = (name) => JSON.parse(readFileSync(join(profile, name), 'utf8'))
  const go = (name) => page.click(`nav button:has-text("${name}")`)
  const row = '[data-id="manual-1"]'

  await answer(folder)
  let settings = await openSettings(app, page, 'Downloads')
  await settings.click('#choose-folder')
  await settings.waitForSelector('button:has-text("Show Papers"):enabled')
  assert.match(await app.evaluate(() => globalThis.asked), /Bring in/)
  await settings.close()
  await go('Collections')
  await page.waitForSelector(`${row} [aria-label="Saved"]`)
  assert.equal(await page.locator('article').count(), 2)
  assert.equal(await page.locator(`${row} .label`).textContent(), 'AI:Biology')

  // A group shows what's inside it.
  await page.click('#filter-labels')
  await page.click('.choices label:has-text("AI")')
  await page.click('.picker button:has-text("Done")')
  await page.waitForFunction(() => document.querySelectorAll('article').length === 1)
  await page.click('button:has-text("Clear")')

  await page.click(`${row} .add-label`)
  await page.fill('.picker input', 'To cite')
  await page.keyboard.press('Enter')
  await page.waitForSelector(`${row} .label:has-text("To cite")`)
  await page.click('.picker button:has-text("Done")')

  // Copied with italics for word processors, and exported.
  await page.click(`${row} .cite`)
  await page.waitForSelector(`${row} .cite.copied`)
  const copied = await app.evaluate(async ({ clipboard }) => {
    const [item] = await clipboard.read()
    return { text: await clipboard.readText(), html: await (await item.getType('text/html')).text(), types: item.types }
  })
  assert.match(copied.text, /^Lovelace, A\. .*\(2026\)\.$/)
  assert.match(copied.html, /<i>/)
  assert(copied.types.some((t) => t.includes('rtf')), `no rich text among ${copied.types}`)
  const ris = join(shots, 'out.ris')
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }) }, ris)
  // This list as a ZIP. The menu is the system's, so its item is clicked from inside.
  const zip = join(shots, 'list.zip')
  await app.evaluate(({ dialog, Menu, shell }, path) => {
    const { showSaveDialog } = dialog, { buildFromTemplate } = Menu
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    shell.showItemInFolder = (shown) => { globalThis.shown = shown }
    Menu.buildFromTemplate = (items) => {
      Menu.buildFromTemplate = buildFromTemplate
      globalThis.offered = items.map((i) => i.label ?? '-')
      setTimeout(() => { items[0].click(); setTimeout(() => { dialog.showSaveDialog = showSaveDialog }, 500) })
      return { popup() {} }
    }
  }, zip)
  await page.click('#export-zip')
  for (let i = 0; !await app.evaluate(() => globalThis.shown); i++) { assert(i < 80, 'no ZIP was made'); await page.waitForTimeout(100) }
  assert.equal(await app.evaluate(() => globalThis.shown), zip)
  assert.match((await app.evaluate(() => globalThis.offered)).join('|'), /^This List: 1 PDF…\|Everything…\|-\|One Label\|AI: 1 PDF…/)
  assert(readFileSync(zip).includes('Collections/Lovelace_2026_Nature-Methods_Boltz-test.pdf'))
  await page.waitForTimeout(600)
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }) }, ris)
  await page.click('#export-citations')
  await page.screenshot({ path: `${shots}/citations.png` })
  await page.click('#citations button:has-text("Save…")')
  await page.waitForSelector('#citations [role=status]:has-text("Saved 2 citations")')
  assert.equal(readFileSync(ris, 'utf8').match(/^TY {2}- /gm).length, 2)
  await page.click('#citations button:has-text("Close")')
  for (let i = 0; !existsSync(join(folder, 'Citations', 'citations.json')); i++) { assert(i < 80, 'no citations.json'); await page.waitForTimeout(100) }

  await go('My reading list')
  await page.click(`${row} input[type=checkbox]`)
  await page.waitForSelector('section[aria-label="Read"] article')

  // Collect a weekly paper, give it a PDF, and take it out again.
  await go('Weekly')
  await page.click('[data-id="science.a"] [aria-label=Collect]')
  await page.waitForSelector('[data-id="science.a"] [aria-label=Collect][aria-pressed=true]')
  await answer(download)
  await app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { globalThis.menu = this } })
  await page.click('[data-id="science.a"] .paper', { button: 'right' })
  await page.waitForTimeout(200)
  await app.evaluate(({ BrowserWindow }) => { globalThis.menu.items.find((i) => i.label.startsWith('Save a Downloaded')).click(null, BrowserWindow.getAllWindows()[0]) })
  const pdfs = () => readdirSync(join(folder, 'Papers')).sort()
  await page.waitForFunction(() => document.querySelector('[data-id="science.a"] h3 button').title === 'Open the saved PDF')
  assert.deepEqual(pdfs(), ['Lovelace_2026_Nature-Methods_Boltz-test.pdf', 'Lovelace_2026_Science_Weekly-paper.pdf'])
  const reader = app.waitForEvent('window')
  await page.click('[data-id="science.a"] h3 button')
  await (await reader).waitForSelector('#page')
  await (await reader).close()
  await app.evaluate(({ shell }) => { shell.trashItem = async (path) => { process.getBuiltinModule('node:fs').rmSync(path) } })
  await page.click('[data-id="science.a"] [aria-label=Collect]')
  await page.waitForSelector('[data-id="science.a"] [aria-label=Collect][aria-pressed=false]')
  assert.deepEqual(pdfs(), ['Lovelace_2026_Nature-Methods_Boltz-test.pdf'])

  // An earlier day's backup brings a deleted label back.
  const kept = join(folder, '.weeklypapers', 'backups')
  const latest = () => { try { return readFileSync(join(kept, readdirSync(kept)[0], 'latest.json'), 'utf8') } catch { return '' } }   // the folder comes before the file
  for (let i = 0; !latest().includes('m|To cite|manual-1'); i++) { assert(i < 120, 'nothing was backed up'); await page.waitForTimeout(100) }
  const mine = join(kept, readdirSync(kept)[0])
  const older = JSON.parse(readFileSync(join(mine, 'latest.json'), 'utf8'))
  writeFileSync(join(mine, '2026-01-02 090000.json'), JSON.stringify({ ...older, savedAt: new Date(2026, 0, 2, 9).getTime() }))
  await page.evaluate(() => window.api.weekly.deleteLabel('To cite'))
  await page.waitForFunction(async () => !(await window.api.weekly.view()).labels.includes('To cite'))
  settings = await openSettings(app, page, 'Backup')
  const item = await settings.locator('#backup option:has-text("2026"):has-text("2 papers")').last().getAttribute('value')
  await settings.selectOption('#backup', item)
  await settings.screenshot({ path: `${shots}/backup.png` })
  await settings.click('#settings button:has-text("Restore…")')
  await page.waitForFunction(async () => (await window.api.weekly.view()).labels.includes('To cite'))
  assert.match(await app.evaluate(() => globalThis.asked), /^Go back to /)
  await settings.close()
  console.log(`  pictures in ${shots}`)

  await page.waitForTimeout(300)
  await app.close()
  assert.deepEqual(read('collection.json').members, { 'AI:Biology': ['manual-1'], 'To cite': ['manual-1'] })
  assert.equal(read('reading-list.json').items[0].read, true)
  assert.equal(read('settings.json').topics[0].name, 'Folding')
  assert.deepEqual(readFileSync(join(folder, '.weeklypapers', 'backup.plist')), BACKUP)
  assert.equal(existsSync(join(folder, 'Collections')), false)
  console.log('chose a folder, brought in its Collections, labelled, read, saved and removed a paper')
}
if (scenario === 'reader') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder'), downloads = join(shots, 'Downloads')
  for (const d of [profile, join(folder, 'Papers'), downloads]) mkdirSync(d, { recursive: true })
  // A library that asks for a sign-in, then gives the PDF. Its cookie would be forgotten by a browser that quits.
  const server = createServer((request, response) => {
    const signedIn = request.headers.cookie?.includes('school=secret-session')
    if (request.url === '/enter') response.writeHead(302, { 'Set-Cookie': 'school=secret-session; Path=/; HttpOnly', Location: '/login?url=x' }).end()
    else if (signedIn) response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(makePdf(undefined, 3))
    else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<a href="/enter">Sign in</a>')
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const now = Date.now()
  const paper = (id, journal, title, extra = {}) => ({ id, journal, title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, pmid: id, ...extra })
  writeFileSync(join(profile, 'folder.json'), JSON.stringify({ path: folder }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({
    enabledJournals: ['science', 'naturephysics'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false,
    proxyPrefix: `http://127.0.0.1:${server.address().port}/login?url=`,
  }))
  const issue = (journal, papers) => ({ journal, volume: '1', number: '2', dateText: '1 January 2026', papers })
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({
    issues: { science: issue('science', [paper('science.abc1234', 'science', 'Browser paper', { feedType: 'Report' })]),
      naturephysics: issue('naturephysics', ['one', 'two', 'three'].map((n) => paper(`s41567-${n}`, 'naturephysics', `Library ${n}`, { crossrefAbstract: 'x' }))) },
    log: { fetched: { science: now, naturephysics: now, pubmed: now, biorxiv: now, medrxiv: now, arxiv: now }, attempted: {} },
  }))
  const open = async () => {
    const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--use-mock-keychain', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
    // If the app dies, say how.
    app.process().stderr.on('data', (data) => process.stderr.write(`  app: ${data}`))
    app.process().once('exit', (code, signal) => console.log(`the app ended with ${signal ?? code}`))
    await app.evaluate(({ app: a }) => {
      for (const event of ['render-process-gone', 'child-process-gone']) a.on(event, (...args) => process.stderr.write(`${event} ${JSON.stringify(args.at(-1))}\n`))
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    await page.waitForSelector('article')
    await app.evaluate(({ app: a, shell }, path) => {
      a.setPath('downloads', path)
      shell.openExternal = async (url) => { globalThis.opened = url }
    }, downloads)
    return { app, page }
  }
  const read = async ({ app, page }, id) => {
    const before = new Set(app.windows())
    await page.click(`[data-id="${id}"] h3 button`)
    // The sign-in page counts as a window too, and may be reported first.
    const fresh = () => app.windows().filter((w) => !before.has(w))
    let reader
    for (let i = 0; !(reader = fresh().find((w) => w.url().endsWith('?reader'))); i++) { assert(i < 80, 'the reader didn’t open'); await page.waitForTimeout(100) }
    reader.setDefaultTimeout(8000)
    reader.on('pageerror', (e) => { throw e })
    return reader
  }
  const drawn = (reader) => reader.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.width !== 300))
  const text = (reader, selector, wanted) => reader.waitForFunction(([s, w]) => document.querySelector(s)?.textContent === w, [selector, wanted])
  /** The way a user does. */
  const close = async ({ app }, reader) => {
    const closed = reader.waitForEvent('close')
    const title = await reader.title()
    await app.evaluate(({ BrowserWindow }, name) => { BrowserWindow.getAllWindows().find((w) => w.getTitle() === name).close() }, title)
    await closed
  }
  const quit = async ({ app }) => {
    const exited = new Promise((resolve) => { app.process().once('exit', resolve) })
    await app.evaluate(({ BrowserWindow }) => { setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.close() }) })
    await exited
  }

  let running = await open()
  // Signing in can be done beforehand. The window names the site it's on.
  await running.page.evaluate(() => window.api.weekly.signIn('library'))
  const signIn = () => running.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('Sign In: 127.0.0.1'))?.webContents.getURL())
  for (let i = 0; !await signIn(); i++) { assert(i < 40, 'the sign-in window didn’t load'); await running.page.waitForTimeout(100) }
  assert.match(await signIn(), /login\?url=https:\/\/www\.nature\.com\/nature$/)
  await running.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('Sign In')).close() })
  let reader = await read(running, 's41567-one')
  await reader.waitForSelector('#site')
  const site = (script) => running.app.evaluate(({ webContents }, js) => webContents.getAllWebContents().find((c) => c.getURL().includes('127.0.0.1'))?.executeJavaScript(js), script)
  for (let i = 0; await site('document.links.length').catch(() => 0) !== 1; i++) { assert(i < 40, 'the sign-in page didn’t load'); await reader.waitForTimeout(200) }
  // The page is a view of its own, over the space left for it.
  const placed = () => running.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).find((v) => v.webContents?.getURL().includes('127.0.0.1')).getBounds())
  // It may load before the window has said where it goes.
  for (let i = 0; !(await placed()).width; i++) { assert(i < 40, 'the sign-in page was never placed'); await reader.waitForTimeout(100) }
  const space = await reader.locator('#site').boundingBox()
  assert.deepEqual(await placed(), { x: Math.round(space.x), y: Math.round(space.y), width: Math.round(space.width), height: Math.round(space.height) })
  // Closing the window takes the page with it.
  await close(running, reader)
  const pages = () => running.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((c) => c.getURL().includes('127.0.0.1')).length)
  for (let i = 0; await pages(); i++) { assert(i < 40, 'the sign-in page is still there'); await running.page.waitForTimeout(100) }
  reader = await read(running, 's41567-one')
  for (let i = 0; await site('document.links.length').catch(() => 0) !== 1; i++) { assert(i < 40, 'the sign-in page didn’t load'); await reader.waitForTimeout(200) }
  await site('document.links[0].click()')
  await drawn(reader)
  await text(reader, '#page', 'Page 1 of 3')

  await reader.click('#find')
  await reader.fill('#find-bar input', 'BRÀVE world second')
  await text(reader, '#found', '1 of 3')
  await reader.keyboard.press('Enter')
  await text(reader, '#found', '2 of 3')
  await reader.keyboard.press('Shift+Enter')
  await text(reader, '#found', '1 of 3')
  await reader.screenshot({ path: `${shots}/found.png` })
  await reader.keyboard.press('Escape')
  await reader.waitForSelector('#find-bar', { state: 'detached' })

  // Highlight, comment on another line, erase the highlight, undo that, then undo and redo the comment.
  const marks = (n) => reader.waitForSelector(`#marks[aria-label="Comments and highlights (${n})"]`)
  await drag(reader, 0.1, 0.31, 0.6, 0.31)
  await reader.click('#highlight')
  await marks(1)
  await drag(reader, 0.1, 0.44, 0.6, 0.44)
  await reader.click('#comment')
  await reader.fill('#comment-text', 'Check this')
  await reader.click('dialog button[value=ok]')
  await marks(2)
  assert.equal(await reader.textContent('.card p'), 'Check this')
  assert.equal(await reader.textContent('.card q'), 'Second line here')
  await reader.click('#erase')
  const box = await reader.locator('.page').first().boundingBox()
  await reader.mouse.click(box.x + 0.2 * box.width, box.y + 0.31 * box.height)
  await marks(1)
  await reader.keyboard.press('Escape')
  await reader.click('#undo')
  await marks(2)
  await reader.click('#undo')
  await marks(1)
  await running.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('?reader')).webContents.send('command', 'redo') })
  await marks(2)
  await reader.click('[role=tab]:has-text("All Marks")')
  assert.equal(await reader.locator('#mark-list li').count(), 2)
  await reader.screenshot({ path: `${shots}/marks.png` })
  await reader.click('#columns')
  await reader.waitForTimeout(300)
  await reader.screenshot({ path: `${shots}/column.png` })
  await reader.click('#columns')

  await reader.click('#saveFile')
  await text(reader, '#saveFile', 'Saved')
  await reader.screenshot({ path: `${shots}/saved.png` })
  const [saved] = readdirSync(join(folder, 'Papers'))
  assert.equal(saved, 'Lovelace_2026_Nat-Phys_Library-one.pdf')
  const inFile = () => readFileSync(join(folder, 'Papers', saved), 'latin1').match(/\(wp-[0-9a-f]{8}-0\)/g)?.length
  assert.equal(inFile(), 2)
  // The next change goes into the saved copy, and the last page is remembered.
  await reader.click('#undo')
  await reader.evaluate(() => { const s = document.querySelector('#scroller'); s.scrollTop = s.scrollHeight })
  await text(reader, '#page', 'Page 3 of 3')
  await close(running, reader)
  assert.equal(inFile(), 1)

  // Signed in now, so the next one comes straight away.
  reader = await read(running, 's41567-two')
  await drawn(reader)
  await close(running, reader)

  // Science opens in the user's browser, and the PDF is picked up from Downloads.
  writeFileSync(join(downloads, 'science.abc1234-old.pdf'), makePdf())
  utimesSync(join(downloads, 'science.abc1234-old.pdf'), new Date(0), new Date(0))
  reader = await read(running, 'science.abc1234')
  await reader.waitForSelector('text=Opened in your browser')
  assert.match(await running.app.evaluate(() => globalThis.opened), /science\.org%?.*science\.abc1234/)
  writeFileSync(join(downloads, 'something else.pdf'), makePdf())
  await reader.waitForSelector('button:has-text("something else.pdf")')
  await reader.screenshot({ path: `${shots}/browser.png` })
  writeFileSync(join(downloads, 'science.abc1234.pdf'), makePdf())
  await drawn(reader)
  assert.equal(readdirSync(downloads).length, 3)
  await quit(running)
  assert.doesNotMatch(readFileSync(join(profile, 'sign-in.json'), 'utf8'), /secret-session/)

  // The sign-in and the page are still there after a restart, except on Linux without a keyring.
  running = await open()
  reader = await read(running, 's41567-one')
  await text(reader, '#page', 'Page 3 of 3')
  // Out of Papers, reading goes on in a copy with the marks.
  await running.app.evaluate(({ dialog, shell }) => {
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
    shell.trashItem = async (path) => { process.getBuiltinModule('node:fs').rmSync(path) }
  })
  await reader.evaluate(() => window.api.reader.unsave())
  await text(reader, '#saveFile', 'Save File')
  await reader.waitForSelector('#collect[aria-pressed=true]')
  assert.deepEqual(readdirSync(join(folder, 'Papers')), [])
  assert.match(readFileSync(join(profile, 'Fetched PDFs', saved), 'latin1'), /\(wp-[0-9a-f]{8}-0\)/)
  await close(running, reader)
  reader = await read(running, 's41567-three')
  if (process.platform === 'linux') await reader.waitForSelector('#site, canvas')
  else {
    await drawn(reader)
    await close(running, reader)
    // Save File in a paper's menu fetches the PDF and saves it, without opening the reader.
    rmSync(join(profile, 'Fetched PDFs', 'Lovelace_2026_Nat-Phys_Library-two.pdf'))
    await running.app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { globalThis.menu = this } })
    await running.page.evaluate(() => window.api.weekly.menu('s41567-two'))
    const windows = running.app.windows().length
    await running.app.evaluate(() => { globalThis.menu.items.find((i) => i.label === 'Save File').click() })
    for (let i = 0; !readdirSync(join(folder, 'Papers')).length; i++) { assert(i < 40, 'the PDF wasn’t saved'); await running.page.waitForTimeout(100) }
    assert.deepEqual(readdirSync(join(folder, 'Papers')), ['Lovelace_2026_Nat-Phys_Library-two.pdf'])
    assert.equal(running.app.windows().length, windows)
  }
  await quit(running)
  server.close()
  console.log(`signed in, found, marked, undid, saved, picked up a download and remembered (${shots})`)
}
if (scenario === 'notes') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder'), attachments = join(folder, 'Notes', 'attachments')
  for (const d of [profile, join(folder, 'Papers'), attachments]) mkdirSync(d, { recursive: true })
  const paper = { id: 'manual-1', journal: 'manual', title: 'Copper paper', authors: ['Ada Lovelace', 'B C'], date: '2026-01-02', isOpenAccess: false, pmid: '1', journalName: 'Cell' }
  const name = 'Lovelace_2026_Cell_Copper-paper'
  const note = join(folder, 'Notes', `${name}.md`)
  writeFileSync(join(folder, 'Papers', `${name}.pdf`), makePdf())
  // As Obsidian on Windows might have left it.
  const original = '---\r\ntitle: "Copper paper"\r\ndate: 2026-01-02\r\ndoi: "10.1/x"\r\n---\r\n\r\n# Copper paper\r\n\r\n## My summary\r\nCopper **matters**.\r\n\r\n## Notes\r\n- [ ] read it\r\n![[dot.png]]\r\n| a | b |\r\n| --- | --- |\r\n| 1 | 2 |\r\n\r\nEnd'
  writeFileSync(note, original)
  writeFileSync(join(attachments, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  writeFileSync(join(profile, 'folder.json'), JSON.stringify({ path: folder }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: ['science'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  writeFileSync(join(profile, 'collection.json'), JSON.stringify({ papers: [paper], labels: [], members: {}, added: { 'manual-1': 1 }, removing: {} }))
  const now = Date.now()
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({ issues: { science: { journal: 'science', volume: '1', number: '1', dateText: '1 January 2026', papers: [] } }, log: { fetched: { science: now }, attempted: {} } }))
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  page.on('console', (m) => console.log('  console:', m.text()))
  const until = async (what, check) => { for (let i = 0; !await check(); i++) { assert(i < 60, `timed out: ${what}`); await page.waitForTimeout(100) } }
  const content = () => readFileSync(note, 'utf8')

  // The summary shows in Collections. Opening and reading a note changes nothing.
  await page.click('nav button:has-text("Collections")')
  assert.equal(await page.textContent('.mine'), 'Copper matters.')
  await page.click('nav button:has-text("Notes")')
  await page.click('#notes-list .open-note')
  await page.waitForSelector('.note-text .cm-line.h1:has-text("Copper paper")')
  await page.waitForFunction(() => document.querySelector('.note-text').shadowRoot.querySelector('.picture img')?.naturalWidth === 1)
  assert.equal(await page.locator('.note-text table td').count(), 2)
  assert.equal(await page.locator('.note-text .bold').textContent(), 'matters')
  await page.screenshot({ path: `${shots}/live.png` })
  await page.click('[role=radio]:has-text("Reading")')
  await page.waitForSelector('.note-reading h1:has-text("Copper paper")')
  await page.screenshot({ path: `${shots}/reading.png` })
  await page.click('[role=radio]:has-text("Source")')
  await page.waitForSelector('.note-text .cm-line:has-text("# Copper paper")')
  await page.click('[role=radio]:has-text("Live")')
  await page.waitForTimeout(900)
  assert.equal(content(), original)

  // Ticking a box changes one character.
  await page.click('.note-text input.task')
  await until('the box is ticked', () => content() === original.replace('[ ]', '[x]'))

  // In the reader: the same note, a quote, and both editors stay together.
  const windows = new Set(app.windows())
  await page.click('#notes-list .pdf')
  let reader
  await until('the reader opens', () => (reader = app.windows().find((w) => !windows.has(w) && w.url().endsWith('?reader'))))
  reader.on('pageerror', (e) => { throw e })
  await reader.waitForSelector('.page canvas')
  await reader.waitForTimeout(500)
  await reader.click('#notes')
  await reader.waitForSelector('#notes-pane .cm-content')
  await drag(reader, 0.1, 0.31, 0.7, 0.31)
  await reader.click('[aria-label=Quote]')
  await until('the quote is saved', () => content().endsWith('End\r\n\r\n> Hello brave world (p. 1)\r\n\r\n'))
  await page.waitForSelector('.note-text .cm-line.quote:has-text("Hello brave world")')
  await reader.screenshot({ path: `${shots}/reader-notes.png` })

  // The note as a PDF, then at the end of the paper's: added, updated and taken out, with the marks kept.
  const share = async (where, item) => {
    await app.evaluate(({ Menu }, label) => {
      const { buildFromTemplate } = Menu
      Menu.buildFromTemplate = (items) => { Menu.buildFromTemplate = buildFromTemplate; setTimeout(() => items.find((i) => i.label === label).click()); return { popup() {} } }
    }, item)
    await where.click('[aria-label=Export]')
    await where.waitForSelector('.note .banner', { timeout: 20000 })
    return where.textContent('.note .banner')
  }
  // The app's code leaves out ".ts", which Node needs.
  registerHooks({ resolve: (what, about, next) => next(/^\.\.?\/.*\/?[^.]+$/.test(what) && about.parentURL?.endsWith('.ts') ? `${what}.ts` : what, about) })
  const { newEngine } = await import('./fixture.ts')
  const engine = await newEngine(), exported = join(shots, 'note.pdf'), paperFile = join(folder, 'Papers', `${name}.pdf`)
  const words = (i) => engine.text(i).chars.join('')
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }) }, exported)
  assert.equal(await share(reader, 'Export as PDF…'), 'Saved “note.pdf”.')
  assert(engine.open(readFileSync(exported)).every((s) => Math.round(s.width) === 400 && Math.round(s.height) === 300))
  assert.deepEqual(Array.from(engine.render(0, 400, 300).slice(0, 3)), [255, 255, 255])   // white margins, in dark mode too
  assert.match(words(0), /Weekly Papers notes\s+·\s+Copper paper\s+·\s+page 1 of \d/)
  await drag(reader, 0.1, 0.44, 0.7, 0.44)
  await reader.click('#highlight')   // the menu's only for the app in front
  assert.match(await share(reader, 'Add Notes to Paper'), /^Added \d pages? of notes/)
  const pages = engine.open(readFileSync(paperFile)).length
  assert(pages > 1)
  assert.equal(engine.marks().length, 1)
  assert.match(words(1), /Copper paper/)
  await reader.waitForFunction((n) => document.querySelectorAll('.page').length === n, pages)
  await reader.waitForFunction(() => [...document.querySelectorAll('.page canvas')].some((c) => c.width !== 300 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v < 128)))
  await reader.screenshot({ path: `${shots}/notes-in-paper.png` })
  // From the Notes page the open reader does it.
  assert.match(await share(page, 'Add Notes to Paper'), /is open/)
  await reader.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Updated the notes'), null, { timeout: 20000 })
  assert.equal(engine.open(readFileSync(paperFile)).length, pages)
  await reader.waitForFunction(() => !document.querySelector('.note .banner'), null, { timeout: 12000 })
  assert.match(await share(reader, 'Remove Notes from Paper'), /^Removed/)
  assert.equal(engine.open(readFileSync(paperFile)).length, 1)
  assert.equal(engine.marks().length, 1)

  // A standalone note, with a list that goes on, a paper, and a quote with its source.
  await reader.click('[role=radio]:has-text("Standalone")')
  await reader.click('button:has-text("New Standalone Note…")')
  await reader.fill('.note-dialog input', 'Copper: a theme')
  await reader.click('.note-dialog button.main')
  await reader.click('#notes-pane .cm-content')
  await reader.keyboard.type('- one')
  await reader.keyboard.press('Enter')
  await reader.keyboard.type('two')
  await reader.click('[aria-label="Add a paper"]')
  await reader.click('.note-dialog .choices button')
  await drag(reader, 0.1, 0.44, 0.7, 0.44)
  await reader.click('[aria-label=Quote]')
  const theme = join(folder, 'Notes', 'Copper- a theme.md')
  await until('the standalone note is saved', () => readFileSync(theme, 'utf8').endsWith('# Copper: a theme\n\n- one\n- two\n- **Lovelace et al. 2026, Cell**: Copper paper\n> Second line here\n> — Lovelace et al. 2026, Cell, p. 1\n\n'))
  await page.waitForSelector('#notes-list li:has-text("Copper: a theme")')

  // Someone else changes the note while there's typing here.
  await page.click('#notes-list .note-title:text-is("Copper paper")')
  await page.click('.note-text .cm-content')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('mine')
  writeFileSync(note, 'theirs')
  await page.click('.note .banner button:has-text("The Other")')
  await page.waitForSelector('.note-text .cm-line:has-text("theirs")')
  assert.equal(content(), 'theirs')

  // With no reader open, the PDF on disk is changed.
  await reader.close()
  assert.match(await share(page, 'Add Notes to Paper'), /^Added 1 page of notes/)
  assert.equal(engine.open(readFileSync(paperFile)).length, 2)
  assert.match(words(1), /theirs/)

  // Closing straight after typing still saves.
  await page.click('.note-text .cm-content')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' and mine')
  const exited = new Promise((resolve) => { app.process().once('exit', resolve) })
  await app.evaluate(({ BrowserWindow }) => { setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.close() }) })
  await exited
  assert.equal(content(), 'theirs and mine')
  assert.deepEqual(readdirSync(join(folder, 'Notes')).filter((f) => !f.startsWith('.')).sort(), ['Copper- a theme.md', `${name}.md`, 'attachments'].sort())
  console.log(`read, ticked, quoted, kept in step, made a standalone note and saved on closing (${shots})`)
}
if (scenario === 'sync') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Dropbox', 'Weekly Papers'), shared = join(folder, '.weeklypapers', 'sync')
  for (const d of [profile, shared]) mkdirSync(d, { recursive: true })
  writeFileSync(join(folder, '.weeklypapers', 'backup.plist'), BACKUP)   // not offered: syncing brings everything
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: [], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  const paper = (id, title) => ({ id, journal: 'manual', title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, journalName: 'Report' })
  const mac = (entries) => writeFileSync(join(shared, 'MAC.json'), JSON.stringify({ format: 1, device: 'MAC', name: 'Test Mac', updated: Date.now() / 1000, entries }))
  const widget = { v: 'j:{"allThisWeek":true}', t: 1, d: 'MAC' }
  const entries = { 'c|manual-1': { v: JSON.stringify({ paper: paper('manual-1', 'From the Mac'), added: 5 }), t: 0, d: 'MAC' }, 'l|AI': { v: '1', t: 0, d: 'MAC' }, 'm|AI|manual-1': { v: '1', t: 0, d: 'MAC' }, 's|widgetSelection': widget }
  mac(entries)
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => { throw e })
  await app.evaluate(({ dialog }, path) => {
    globalThis.asked = []
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    dialog.showMessageBox = async (...args) => { globalThis.asked.push(args.at(-1).message); return { response: 0, checkboxChecked: false } }
  }, folder)
  const settings = await openSettings(app, page, 'Downloads')
  await settings.click('#choose-folder')
  await settings.click('[role=tab]:has-text("Sync")')
  await settings.waitForSelector('#settings:has-text("Test Mac"):has-text("Last checked")')
  assert.deepEqual(await app.evaluate(() => globalThis.asked), ['Sync with Test Mac?'])
  await settings.waitForSelector('#settings:has-text("In Dropbox")')
  await settings.screenshot({ path: `${shots}/sync.png` })
  await settings.close()
  await page.click('nav button:has-text("Collections")')
  await page.waitForSelector('[data-id="manual-1"]:has-text("AI")')
  // A change here reaches the shared file, and the Mac's own setting is still there.
  const own = () => { const [name] = readdirSync(shared).filter((n) => n !== 'MAC.json' && n.endsWith('.json')); return JSON.parse(readFileSync(join(shared, name), 'utf8')).entries }
  await page.evaluate(() => window.api.weekly.toggleListed('manual-1'))
  for (let i = 0; !own()['r|manual-1']; i++) { assert(i < 100, 'the change wasn’t shared'); await page.waitForTimeout(100) }
  assert.deepEqual(own()['s|widgetSelection'], widget)
  // A change on the Mac comes by itself.
  mac({ ...entries, 'c|manual-2': { v: JSON.stringify({ paper: paper('manual-2', 'Later from the Mac'), added: 6 }), t: Date.now() / 1000, d: 'MAC' } })
  await page.waitForSelector('[data-id="manual-2"]')
  // Quitting straight after a change still shares it.
  await page.evaluate(() => window.api.weekly.setLabel('manual-2', 'Last', true))
  const exited = new Promise((resolve) => { app.process().once('exit', resolve) })
  await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close()) })
  await exited
  assert.equal(own()['m|Last|manual-2'].v, '1')
  console.log(`joined a Mac, shared changes both ways and on quitting (${shots})`)
}
if (scenario === 'widgets') {
  const profile = join(shots, 'profile'), store = join(shots, 'store')
  for (const d of [profile, store]) mkdirSync(d)
  const save = (name, value) => writeFileSync(join(profile, name), JSON.stringify(value))
  const paper = (id, title, extra = {}) => ({ id, journal: 'science', title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, crossrefAbstract: 'What happened.', ...extra })
  save('settings.json', { enabledJournals: ['science'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false })
  save('weekly.json', { issues: { science: { journal: 'science', volume: '1', number: '2', dateText: '1 January 2026', papers: [paper('n1', 'Some news', { feedType: 'In Depth' }), paper('r1', 'Research', { feedType: 'Report' })] } },
    log: { fetched: { science: Date.now() }, attempted: {} } })
  save('collection.json', { papers: [paper('a', 'First'), paper('b', 'Second')], labels: ['AI'], members: { AI: ['a'] }, removing: {}, added: {} })
  save('reading-list.json', { items: ['a', 'b'].map((id) => ({ id, title: id, journal: 'Science', date: '2026-01-02', read: false, added: 1 })) })
  const open = async () => {
    const app = await _electron.launch({ executablePath, args: ['--use-mock-keychain', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`], env: { ...process.env, WEEKLY_PAPERS_WIDGET_TEST: store } })
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => { throw e })
    await page.waitForSelector('nav')
    return { app, page }
  }
  const list = () => { try { return JSON.parse(readFileSync(join(store, 'reading-list.json'), 'utf8')) } catch { return [] } }
  const until = async (page, what, ready) => { for (let i = 0; !await ready(); i++) { assert(i < 80, what); await page.waitForTimeout(100) } }
  /** As ReadingList.toggleRead in the widget does. */
  const tick = (id) => {
    writeFileSync(join(shots, 'ticked.json'), JSON.stringify(list().map((i) => i.id === id ? { ...i, read: !i.read } : i)))
    renameSync(join(shots, 'ticked.json'), join(store, 'reading-list.json'))   // replaced, as Swift's atomic writing does
  }
  const read = (page) => page.evaluate(async () => { const v = await window.api.weekly.view(); return v.collection.filter((r) => r.reading === 'read').map((r) => r.id) })
  const quit = async (app) => {
    const exited = new Promise((resolve) => { app.process().once('exit', resolve) })
    await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close()) })
    await exited
  }
  let { app, page } = await open()
  await until(page, 'the widget got no list', () => list().length === 2)
  assert.deepEqual(list().map((i) => i.labels), [['AI'], []])
  const shown = JSON.parse(readFileSync(join(store, 'widget-snapshot.json'), 'utf8'))
  assert.deepEqual(shown.papers.map((p) => [p.id, p.typeLabel, p.summary, p.issueDate]), [['n1', 'In Depth', 'What happened.', '1 Jan 2026']])
  tick('a')
  await until(page, 'the tick didn’t reach the app', async () => (await read(page)).includes('a'))
  await until(page, 'the list wasn’t sent again', () => list().map((i) => i.id).join() === 'b,a')
  const settings = await openSettings(app, page, 'Widget')
  await settings.screenshot({ path: `${shots}/widgets.png` })
  await settings.close()
  // A change just before quitting still gets there.
  await page.evaluate(() => window.api.weekly.toggleListed('b'))
  await quit(app)
  assert.deepEqual(list().map((i) => [i.id, i.read]), [['a', true]])
  tick('a')   // while the app is closed
  ;({ app, page } = await open())
  await until(page, 'the tick made while closed was lost', async () => (await read(page)).length === 0)
  // The widget's empty space opens the reading list.
  await app.evaluate(({ app: a }) => { a.emit('open-url', { preventDefault() {} }, 'weeklypapers://reading-list') })
  await page.waitForSelector('nav [aria-current=page]:has-text("My reading list")')
  await quit(app)
  assert.equal(list()[0].read, false)
  console.log(`fed the widgets, and took in ticks made while open and closed (${shots})`)
}
if (scenario === 'issue') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder'), downloads = join(shots, 'Downloads')
  for (const d of [profile, join(folder, 'Papers'), downloads]) mkdirSync(d, { recursive: true })
  const paper = (id, title) => ({ id, journal: 'cell', title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, pmid: id, feedType: 'Article', pii: `S0092-8674(26)0000${id.at(-1)}-1` })
  writeFileSync(join(profile, 'folder.json'), JSON.stringify({ path: folder }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: ['cell'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({
    issues: { cell: { journal: 'cell', volume: '1', number: '2', dateText: '1 January 2026', tocPageURL: 'https://www.cell.com/cell/issue?pii=X', papers: [paper('j.cell.1', 'Mitochondrial ATP promotes T cell differentiation and memory'), paper('j.cell.2', 'Something the download left out')] } },
    log: { fetched: { cell: Date.now() }, attempted: {} } }))
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  await app.evaluate(({ app: a, shell, dialog }, path) => {
    a.setPath('downloads', path)
    globalThis.opened = []
    shell.openExternal = async (url) => { globalThis.opened.push(url) }
    shell.trashItem = async (item) => { process.getBuiltinModule('node:fs').rmSync(item, { recursive: true }) }
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
  }, downloads)
  const read = async (id) => {
    const before = new Set(app.windows())
    await page.click(`[data-id="${id}"] h3 button`)
    let reader
    for (let i = 0; !(reader = app.windows().find((w) => !before.has(w) && w.url().endsWith('?reader'))); i++) { assert(i < 80, 'the reader didn’t open'); await page.waitForTimeout(100) }
    reader.setDefaultTimeout(12000)
    reader.on('pageerror', (e) => { throw e })
    return reader
  }
  await page.click('nav .sub:has-text("Cell")')
  await page.waitForSelector('#full-issue:has-text("Download the whole issue once")')
  await page.screenshot({ path: `${shots}/before.png` })

  // Asked for from a paper that's waiting. The issue's ZIP brings its PDF.
  const reader = await read('j.cell.1')
  await reader.click('button:has-text("Get the Full Issue")')
  await reader.waitForSelector('text=Watching Downloads')
  await reader.screenshot({ path: `${shots}/waiting.png` })
  await page.waitForSelector('#full-issue button:has-text("Stop")')
  assert.equal((await app.evaluate(() => globalThis.opened)).at(-1), 'https://www.cell.com/cell/issue?pii=X')
  const { writeZip } = await import('../src/main/zip.ts')
  await writeZip(join(downloads, 'Cell Press_20261127.zip'), [{ name: 'Cell Press_20261127/Mitochondrial-ATP-promotes-T-cell-differentiation-.pdf', from: pdf }])
  await reader.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.width !== 300))
  await page.waitForSelector('#full-issue:has-text("1 of 2 papers open directly")')
  assert.deepEqual(readdirSync(downloads), [])
  await page.screenshot({ path: `${shots}/after.png` })
  // Marks go into a copy, not into the issue.
  assert.deepEqual(readdirSync(join(profile, 'Fetched PDFs')), ['Lovelace_2026_Cell_Mitochondrial-ATP-promotes-T-cell-differentiation-and-memory.pdf'])

  const other = await read('j.cell.2')
  await other.waitForSelector('text=isn’t in a full issue you’ve downloaded')

  const settings = await openSettings(app, page, 'Downloads')
  await settings.locator('h2:has-text("Full issue")').scrollIntoViewIfNeeded()
  await settings.screenshot({ path: `${shots}/settings.png` })
  await settings.click('button:has-text("Delete now")')
  await settings.waitForSelector('text=No full issues saved.')
  assert.deepEqual(readdirSync(join(profile, 'Full issues')), [])
  await app.close()
  console.log(`took a full issue from Downloads and read from it (${shots})`)
}
if (scenario === 'files') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder'), papers = join(folder, 'Papers'), from = join(shots, 'From')
  for (const d of [profile, papers, join(from, 'Data')]) mkdirSync(d, { recursive: true })
  const paper = (id, title) => ({ id, journal: 'science', title, authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, feedType: 'Report', pmid: id })
  writeFileSync(join(profile, 'folder.json'), JSON.stringify({ path: folder }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: ['science'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({ issues: { science: { journal: 'science', volume: '1', number: '2', dateText: '1 January 2026', papers: [paper('science.a', 'Hello brave world'), paper('science.b', 'Something else entirely different')] } },
    log: { fetched: { science: Date.now() }, attempted: {} } }))
  // makePdf's pages say "Hello brave world".
  for (const name of ['main.pdf', 'extra.pdf']) writeFileSync(join(from, name), makePdf(undefined, 2))
  writeFileSync(join(from, 'data.csv'), 'a,b'); writeFileSync(join(from, 'Data', 'inside.txt'), 'x')
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { throw e })
  await page.waitForSelector('article')
  await app.evaluate(({ shell, Menu }) => {
    shell.trashItem = async (path) => { process.getBuiltinModule('node:fs').rmSync(path, { recursive: true }) }
    shell.openPath = async (path) => { globalThis.opened = path; return '' }
    Menu.prototype.popup = function () { globalThis.menu = this }
  })
  /** Files keep where they came from only when chosen or dropped, so they're chosen first. */
  const drop = async (id, names) => {
    await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = 'test-files'; document.body.append(i) })
    await page.setInputFiles('#test-files', names.map((n) => join(from, n)))
    await page.evaluate((row) => {
      const input = document.querySelector('#test-files'), dataTransfer = new DataTransfer()
      for (const f of input.files) dataTransfer.items.add(f)
      const target = document.querySelector(`[data-id="${row}"]`)
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
      input.remove()
    }, id)
  }
  const a = '[data-id="science.a"]', b = '[data-id="science.b"]', name = 'Lovelace_2026_Science_Hello-brave-world'
  const inPapers = () => readdirSync(papers).sort(), extras = () => readdirSync(join(papers, `${name}_Supplementary`)).sort()

  // One PDF that is the paper becomes its PDF, without asking.
  await drop('science.a', ['main.pdf'])
  await page.waitForSelector(`${a} [aria-label="Saved"]`)
  assert.deepEqual(inPapers(), [`${name}.pdf`])
  // With that there, a single file is supplementary.
  await drop('science.a', ['extra.pdf'])
  await page.waitForSelector(`${a} .supplements:has-text("Supplementary PDF")`)
  await drop('science.a', ['data.csv', 'extra.pdf'])
  await page.waitForSelector('.files-sheet:has-text("Dropped files (2)")')
  await page.screenshot({ path: `${shots}/dropped.png` })
  await page.click('.files-sheet button:has-text("Add as Supplementary")')
  await page.waitForSelector(`${a} .supplements:has-text("3 files")`)
  assert.deepEqual(extras(), ['data.csv', 'extra 2.pdf', 'extra.pdf'])

  // A PDF that isn't the paper: asks, and can be left out.
  await drop('science.b', ['main.pdf'])
  await page.waitForSelector('.files-sheet:has-text("doesn’t seem to be the main text")')
  await page.click('.files-sheet button:has-text("Cancel")')
  await page.waitForSelector('.files-sheet', { state: 'detached' })
  await drop('science.b', ['main.pdf', 'data.csv'])
  await page.click('.files-sheet button:has-text("Save as Supplementary Only")')
  await page.waitForSelector(`${b} .supplements:has-text("No main PDF saved")`)

  // Other kinds open in their own apps, PDFs in the reader, where quotes say they're supplementary.
  await page.click(`${a} .supplement`)
  await page.waitForSelector('.popover .file >> nth=2')
  await page.screenshot({ path: `${shots}/choose.png` })
  await page.click('.popover .file:has-text("data.csv")')
  await page.waitForTimeout(300)
  assert.match(await app.evaluate(() => globalThis.opened), /data\.csv$/)
  await page.click(`${a} .supplement`)
  const opening = app.waitForEvent('window')
  await page.click('.popover .file:has-text("extra 2.pdf")')
  const reader = await opening
  reader.setDefaultTimeout(8000)
  reader.on('pageerror', (e) => { throw e })
  await reader.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.width !== 300))
  assert.equal(await reader.textContent('h1'), 'extra 2.pdf')
  assert.equal(await reader.locator('#saveFile, #collect').count(), 0)
  await reader.click('#notes')
  await reader.waitForSelector('#notes-pane [aria-label="Quote"]')
  await drag(reader, 0.1, 0.31, 0.6, 0.31)
  await reader.click('#highlight')
  await reader.waitForSelector('#marks[aria-label="Comments and highlights (1)"]')
  await drag(reader, 0.1, 0.31, 0.6, 0.31)
  await reader.click('#notes-pane [aria-label="Quote"]')
  await reader.waitForFunction(() => document.querySelector('#notes-pane').textContent.length > 0)
  await reader.screenshot({ path: `${shots}/reader.png` })
  await reader.waitForFunction(() => document.querySelector('#status').textContent === 'Saved')

  // Made the main text while it's open: the two change places, and the reader goes along.
  await page.click(`${a} .paper`, { button: 'right' })
  await page.waitForTimeout(200)
  await app.evaluate(() => { globalThis.menu.items.find((i) => i.label.startsWith('Manage Files')).click() })
  await page.waitForSelector('.files-sheet li >> nth=3')
  await page.screenshot({ path: `${shots}/manage.png` })
  await page.selectOption('[aria-label="What extra 2.pdf is"]', 'main')
  await page.waitForFunction((n) => document.querySelector('.files-sheet').textContent.includes(n), `${name}.pdf`)
  await reader.waitForSelector('#saveFile:has-text("Saved")')
  assert.deepEqual(extras(), [`${name}.pdf`, 'data.csv', 'extra.pdf'].sort())
  assert.match(readFileSync(join(papers, `${name}.pdf`), 'latin1'), /\(wp-[0-9a-f]{8}-0\)/)
  await reader.click('#undo')
  await reader.waitForFunction(() => document.querySelector('#status').textContent === 'Saved' && document.querySelector('#marks').getAttribute('aria-label').endsWith('(0)'))
  assert.doesNotMatch(readFileSync(join(papers, `${name}.pdf`), 'latin1'), /\(wp-[0-9a-f]{8}-0\)/)
  for (const f of extras()) { await page.click(`[aria-label^="Move ${f} to the"] >> nth=${f.startsWith('Lovelace') ? 1 : 0}`); await page.waitForTimeout(300) }
  await page.waitForFunction(() => document.querySelectorAll('.files-sheet li').length === 1)
  assert.deepEqual(inPapers(), [`${name}.pdf`, 'Lovelace_2026_Science_Something-else-entirely-different_Supplementary'])
  const note = readFileSync(join(folder, 'Notes', `${name}.md`), 'utf8')
  assert.match(note, /> .*\(Suppl\. extra 2 p\. 1\)/)
  await reader.close()
  await page.waitForTimeout(300)
  await app.close()
  console.log(`dropped, chose, read, swapped and removed files (${shots})`)
}
if (scenario === 'panes') {
  const profile = join(shots, 'profile'), folder = join(shots, 'Folder'), papers = join(folder, 'Papers')
  for (const d of [profile, papers]) mkdirSync(d, { recursive: true })
  const file = join(papers, 'Lovelace_2026_Science_Hello.pdf')
  writeFileSync(file, makePdf(undefined, 6))
  writeFileSync(join(profile, 'folder.json'), JSON.stringify({ path: folder }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ enabledJournals: ['science'], topics: [], pubmedEnabled: false, biorxivEnabled: false, medrxivEnabled: false, arxivEnabled: false }))
  writeFileSync(join(profile, 'weekly.json'), JSON.stringify({ issues: { science: { journal: 'science', volume: '1', number: '2', dateText: '1 January 2026', papers: [{ id: 'science.a', journal: 'science', title: 'Hello', authors: ['Ada Lovelace'], date: '2026-01-02', isOpenAccess: false, feedType: 'Report' }] } },
    log: { fetched: { science: Date.now() }, attempted: {} } }))
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${profile}`] })
  app.process().stderr.on('data', (d) => { if (/error/i.test(d) && !/deprecat/i.test(d)) process.stderr.write(`  app: ${d}`) })
  const main = await app.firstWindow()
  main.setDefaultTimeout(8000)
  await main.waitForSelector('article')
  const opened = async (action) => {
    const waiting = app.waitForEvent('window')
    await action()
    const page = await waiting
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => { throw e })
    page.on('console', (m) => { if (m.type() === 'error') console.log('  console:', m.text()) })
    return page
  }
  const reader = await opened(() => main.click('article h3 button'))
  const drawn = (page, count) => page.waitForFunction((n) => [...document.querySelectorAll('.scroller')].filter((s) => [...s.querySelectorAll('canvas')].some((c) => c.width !== 300)).length === n, count)
  const marks = (n) => reader.waitForSelector(`#marks[aria-label="Comments and highlights (${n})"]`)
  await drawn(reader, 1)
  /** Over a line of the first page in a pane. */
  const select = async (page, pane) => {
    const box = await page.locator(`${pane} .page`).first().boundingBox()
    const at = (x) => [box.x + x * box.width, box.y + 0.31 * box.height]
    await page.mouse.move(...at(0.1)); await page.mouse.down(); await page.mouse.move(...at(0.3)); await page.mouse.move(...at(0.6)); await page.waitForTimeout(150); await page.mouse.up(); await page.waitForTimeout(150)
  }

  // A second pane has a page and zoom of its own, and shows the same marks.
  await reader.click('#add-pane')
  await drawn(reader, 2)
  await select(reader, '.copy')
  await reader.click('#highlight')
  await marks(1)
  await reader.click('#zoomIn')
  await reader.waitForTimeout(300)
  const widths = () => reader.evaluate(() => [...document.querySelectorAll('.scroller')].map((s) => Math.round(s.querySelector('.page').getBoundingClientRect().width)))
  const [first, second] = await widths()
  assert(second > first * 1.1, `the copy didn’t zoom alone: ${first} ${second}`)
  await reader.evaluate(() => { document.querySelector('.copy .scroller').scrollTop = 1200 })
  assert.equal(await reader.evaluate(() => document.querySelector('#scroller').scrollTop) < 100, true)

  // Notes make three. Changing the layout, resizing and rotating leave the PDFs where they are.
  await reader.click('#notes')
  await reader.waitForSelector('.pane #notes-pane .cm-content')
  assert.equal(await reader.locator('.pane').count(), 3)
  assert(await reader.locator('#add-pane').isDisabled())
  await reader.screenshot({ path: `${shots}/three.png` })
  await reader.click('#layout')
  await reader.screenshot({ path: `${shots}/layouts.png` })
  await reader.click('#layouts button:has-text("Three columns")')
  const boxes = () => reader.evaluate(() => [...document.querySelectorAll('.pane')].map((p) => { const b = p.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)] }))
  const columns = await boxes()
  assert(columns[0][0] < columns[1][0] && columns[1][0] < columns[2][0] && columns.every((b) => b[1] === columns[0][1]), JSON.stringify(columns))
  const divider = await reader.locator('.divider').first().boundingBox()
  await reader.mouse.move(divider.x + 4, divider.y + 200); await reader.mouse.down(); await reader.mouse.move(divider.x + 60, divider.y + 200); await reader.mouse.move(divider.x + 104, divider.y + 200); await reader.mouse.up()
  await reader.waitForTimeout(300)
  const resized = await boxes()
  assert(Math.abs(resized[0][2] - columns[0][2] - 100) < 4, `${columns[0]} ${resized[0]}`)
  await reader.locator('.divider').first().dblclick()
  assert.deepEqual(await boxes(), columns)
  await reader.click('#layout')
  await reader.click('#layouts button:has-text("Rotate Panes")')
  const rotated = await boxes()
  assert.notDeepEqual(rotated, columns)
  assert(await reader.evaluate(() => document.querySelector('.copy .scroller').scrollTop) > 800)

  // The copy in a window of its own: the same document, tools and place.
  const down = await reader.evaluate(() => { const s = document.querySelector('.copy .scroller'), p = [...s.querySelectorAll('.page')].findLast((e) => e.offsetTop <= s.scrollTop + 12); return p.dataset.page })
  await reader.hover('.copy .scroller')
  const copy = await opened(() => reader.click('[aria-label="Open this copy in its own window"]'))
  await drawn(copy, 1)
  assert.equal(await reader.locator('.pane').count(), 2)
  assert.equal(await copy.title(), 'Hello')
  assert.equal(await copy.evaluate(() => { const s = document.querySelector('.scroller'), p = [...s.querySelectorAll('.page')].findLast((e) => e.offsetTop <= s.scrollTop + 12); return p.dataset.page }), down)
  assert.notEqual(await copy.textContent('.zoom-level'), 'Fit')
  assert.equal(await copy.evaluate(() => getComputedStyle(document.querySelector('.toolbar')).display), 'flex')   // styled
  await copy.evaluate(() => { document.querySelector('.scroller').scrollTop = 0 })
  await copy.waitForTimeout(400)
  await copy.click('[aria-label="Fit page"], .zoom-level')
  await copy.waitForTimeout(400)
  await select(copy, '')
  await copy.click('[aria-label="Comment"]')
  await copy.fill('#comment-text', 'From the other window')
  await copy.screenshot({ path: `${shots}/copy.png` })
  await copy.click('dialog button[value=ok]')
  await marks(2)
  await reader.waitForFunction(() => document.querySelector('#status').textContent === 'Saved')
  assert.equal(readFileSync(file, 'latin1').match(/\(wp-[0-9a-f]{8}-0\)/g).length, 2)

  // Notes in a window of their own take quotes from the PDF, and go back by closing it.
  const notes = await opened(() => reader.click('[aria-label="Open the notes in their own window"]'))
  await notes.waitForSelector('.cm-content')
  assert.equal(await reader.locator('.pane').count(), 1)
  await select(reader, '#scroller')
  await notes.click('[aria-label="Quote"]')
  await notes.waitForFunction(() => document.querySelector('.note-text').shadowRoot.textContent.includes('Hello brave world'))
  await notes.click('.cm-content')
  await notes.keyboard.press('ControlOrMeta+End')
  await notes.keyboard.type('Typed outside')
  await notes.screenshot({ path: `${shots}/notes.png` })
  await notes.evaluate(() => window.close())
  await reader.waitForSelector('.pane #notes-pane .cm-content')
  await reader.waitForFunction(() => document.querySelector('.note-text').shadowRoot.textContent.includes('Typed outside'))
  const note = readFileSync(join(folder, 'Notes', 'Lovelace_2026_Science_Hello.md'), 'utf8')
  assert.match(note, /> .*Hello brave world.* \(p\. 1\)[^]*Typed outside/)
  assert.deepEqual(readdirSync(join(folder, 'Notes')), ['Lovelace_2026_Science_Hello.md'])   // one version

  // Or by dragging it onto the reader and holding it there. (A drag that starts there doesn't count.)
  const dragged = async (from) => {
    await opened(() => reader.click('[aria-label="Open the notes in their own window"]'))
    // It's found by its title, which comes a moment later.
    for (let i = 0; !await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.getTitle().startsWith('Notes: '))); i++) { assert(i < 80, 'the notes’ window has no title'); await main.waitForTimeout(100) }
    await app.evaluate(({ BrowserWindow, screen }, start) => {
      const windows = BrowserWindow.getAllWindows(), own = windows.find((w) => w.getTitle().startsWith('Notes: ')), b = windows.find((w) => w.webContents.getURL().endsWith('?reader')).getBounds()
      const inside = { x: b.x + 50, y: b.y + 50 }
      screen.getCursorScreenPoint = () => start === 'outside' ? { x: b.x - 50, y: b.y - 50 } : inside
      own.emit('will-move', {}, own.getBounds())
      screen.getCursorScreenPoint = () => inside
      own.emit('move')
    }, from)
  }
  await dragged('outside')
  await reader.waitForSelector('#put-back')
  await reader.waitForSelector('.pane #notes-pane .cm-content')
  await reader.waitForSelector('#put-back', { state: 'detached' })
  await dragged('inside')
  await reader.waitForTimeout(900)
  assert.equal(await reader.locator('.pane #notes-pane, #put-back').count(), 0)
  await reader.click('#notes')   // off: the window goes too
  for (let i = 0; app.windows().length > 3; i++) { assert(i < 50, 'the notes’ window stayed'); await main.waitForTimeout(100) }
  await reader.click('#notes')
  await reader.waitForSelector('.pane #notes-pane .cm-content')

  // The toolbar fits the smallest window.
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('?reader')).setSize(760, 700) })
  await reader.waitForTimeout(400)
  await reader.screenshot({ path: `${shots}/small.png` })
  const right = await reader.evaluate(() => [document.querySelector('.toolbar').lastElementChild.getBoundingClientRect().right, innerWidth])
  assert(right[0] <= right[1], `the toolbar is ${right[0]} wide in ${right[1]}`)

  // Everything closes with the reader.
  await opened(() => reader.click('[aria-label="Open the notes in their own window"]'))
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('?reader')).close() })
  for (let i = 0; app.windows().length > 1; i++) { assert(i < 50, `${app.windows().length} windows are left`); await main.waitForTimeout(100) }
  await app.close()
  console.log(`arranged panes, and gave a copy and the notes windows of their own (${shots})`)
}
