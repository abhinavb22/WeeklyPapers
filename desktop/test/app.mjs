// Drives the built app: node test/app.mjs <marks|close|scroll> <pdf> <output folder>. Changes the PDF.
// node test/app.mjs weekly [executable] checks the weekly window with saved papers, without the network.
// node test/app.mjs library [executable] does the same for the folder, Collections, labels and reading list.
// node test/app.mjs smoke [executable] makes its own PDF and can test the packaged app.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'
import { BACKUP } from './backup.ts'
import { makePdf } from './makePdf.ts'

const scenario = process.argv[2]
const smoke = ['smoke', 'weekly', 'library'].includes(scenario)
const executablePath = smoke ? process.argv[3] : undefined
const shots = smoke ? mkdtempSync(join(tmpdir(), 'weekly-papers-')) : process.argv[4]
const pdf = smoke ? join(shots, 'smoke.pdf') : process.argv[3]
if (scenario === 'smoke') writeFileSync(pdf, makePdf())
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
  await page.mouse.click(box.x + 0.5 * box.width, box.y + 0.575 * box.height, { button: 'right' })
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
  await page.click('nav button:has-text("Settings")')
  await page.click('[role=tab]:has-text("Topics")')
  await page.fill('[aria-label="Topic name"]', 'Metals')
  await page.click('#settings button:has-text("Done")')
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
  assert.equal(read('settings.json').fromANewerVersion, 1)
  ;({ app, page } = await open())
  await shows(page, 'Dismissed', 1)
  await page.click('[data-id="science.b"] [aria-label="Bring back"]')
  await shows(page, 'News', 1)
  await quit()
  console.log('filtered, searched, set aside, renamed a topic, quit and remembered')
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
  await go('Settings')
  await page.click('[role=tab]:has-text("Folder")')
  await page.click('button:has-text("Choose Folder…")')
  await page.waitForSelector('.path')
  assert.match(await app.evaluate(() => globalThis.asked), /Bring in/)
  await page.click('#settings button:has-text("Done")')
  await go('Collections')
  await page.waitForSelector(`${row} .tag:has-text("Saved")`)
  assert.equal(await page.locator('article').count(), 2)
  assert.equal(await page.locator(`${row} .label`).textContent(), 'AI › Biology')

  // A group shows what's inside it.
  await page.click('#filter-labels')
  await page.locator('.choices label').first().click()
  await page.click('.picker button:has-text("Done")')
  await page.waitForFunction(() => document.querySelectorAll('article').length === 1)
  await page.click('button:has-text("Clear")')

  await page.click(`${row} .add-label`)
  await page.fill('.picker input', 'To cite')
  await page.keyboard.press('Enter')
  await page.waitForSelector(`${row} .label:has-text("To cite")`)
  await page.click('.picker button:has-text("Done")')

  await go('My reading list')
  await page.click(`${row} input[type=checkbox]`)
  await page.waitForSelector('section[aria-label="Read"] article')

  // Collect a weekly paper, give it a PDF, and take it out again.
  await go('All papers')
  await page.click('[data-id="science.a"] [aria-label=Collect]')
  await page.waitForSelector('[data-id="science.a"] [aria-label=Collect][aria-pressed=true]')
  await answer(download)
  await app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { globalThis.menu = this } })
  await page.click('[data-id="science.a"] [aria-label=More]')
  await page.waitForTimeout(200)
  await app.evaluate(({ BrowserWindow }) => { globalThis.menu.items.find((i) => i.label.startsWith('Save a Downloaded')).click(null, BrowserWindow.getAllWindows()[0]) })
  const pdfs = () => readdirSync(join(folder, 'Papers')).sort()
  await page.waitForFunction(() => document.querySelector('[data-id="science.a"] h3 button').title === 'Open the PDF')
  assert.deepEqual(pdfs(), ['Lovelace_2026_Nature-Methods_Boltz-test.pdf', 'Lovelace_2026_Science_Weekly-paper.pdf'])
  const reader = app.waitForEvent('window')
  await page.click('[data-id="science.a"] h3 button')
  await (await reader).waitForSelector('#page')
  await (await reader).close()
  await app.evaluate(({ shell }) => { shell.trashItem = async (path) => { process.getBuiltinModule('node:fs').rmSync(path) } })
  await page.click('[data-id="science.a"] [aria-label=Collect]')
  await page.waitForSelector('[data-id="science.a"] [aria-label=Collect][aria-pressed=false]')
  assert.deepEqual(pdfs(), ['Lovelace_2026_Nature-Methods_Boltz-test.pdf'])

  await page.waitForTimeout(300)
  await app.close()
  assert.deepEqual(read('collection.json').members, { 'AI:Biology': ['manual-1'], 'To cite': ['manual-1'] })
  assert.equal(read('reading-list.json').items[0].read, true)
  assert.equal(read('settings.json').topics[0].name, 'Folding')
  assert.deepEqual(readFileSync(join(folder, '.weeklypapers', 'backup.plist')), BACKUP)
  assert.equal(existsSync(join(folder, 'Collections')), false)
  console.log('chose a folder, brought in its Collections, labelled, read, saved and removed a paper')
}
