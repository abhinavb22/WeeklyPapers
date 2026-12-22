// Temporary: finds which part of receiving a PDF crashes on Linux. electron test/probe.cjs <way>
const { app, BrowserWindow, WebContentsView, session } = require('electron')
const { createServer } = require('node:http')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const way = process.argv.at(-1)
const has = (w) => way.split(',').includes(w)
const say = (...a) => process.stderr.write(`${way}: ${a.join(' ')}\n`)
const dir = mkdtempSync(join(tmpdir(), 'probe-'))
app.setPath('userData', dir)
app.on('window-all-closed', () => {})
app.whenReady().then(() => {
  const server = createServer((q, r) => q.url === '/pdf'
    ? r.writeHead(200, { 'Content-Type': 'application/pdf', ...(has('server') ? { 'Content-Disposition': 'attachment' } : {}) }).end('%PDF-1.7 x')
    : q.url === '/enter' ? r.writeHead(302, { 'Set-Cookie': 'a=b; Path=/', Location: '/pdf' }).end()
      : r.writeHead(200, { 'Content-Type': 'text/html' }).end('<a href="/enter">x</a>')).listen(0, '127.0.0.1', async () => {
    const s = session.fromPartition('publishers')
    if (!has('server')) s.webRequest.onHeadersReceived(({ resourceType, responseHeaders = {} }, answer) => {
      if (resourceType.endsWith('Frame') && responseHeaders['Content-Type']?.[0]?.includes('pdf')) responseHeaders['content-disposition'] = ['attachment']
      answer({ responseHeaders })
    })
    const address = `http://127.0.0.1:${server.address().port}/`
    const start = async () => {
      const window = new BrowserWindow({ width: 900, height: 700 })
      await window.loadURL('data:text/html,hello')
      const view = new WebContentsView({ webPreferences: { session: s, sandbox: true } })
      window.contentView.addChildView(view)
      view.setBounds({ x: 0, y: 100, width: 900, height: 600 })
      await view.webContents.loadURL(address)
      return { window, view }
    }
    const keeper = new BrowserWindow({ width: 500, height: 400 })
    await keeper.loadURL('data:text/html,keeper')
    if (!has('once')) {
      const first = await start()
      await new Promise((resolve) => { first.window.once('closed', () => { if (!has('leak')) first.view.webContents?.close(); resolve() }); first.window.close() })
      say('closed the first')
    }
    const { window, view } = await start()
    const leave = () => {
      if (!has('attached')) { window.contentView.removeChildView(view); say('removed') }
      if (!has('open')) { view.webContents.close(); say('closed') }
    }
    s.on('will-download', (event, item) => {
      say('will-download', item.getMimeType())
      if (has('prevent')) { event.preventDefault(); return void setTimeout(leave, 20) }
      item.setSavePath(join(dir, 'x.pdf'))
      item.once('done', (_, state) => { say('done', state); setTimeout(leave, has('later') ? 2000 : 20) })
    })
    say('loaded')
    void view.webContents.executeJavaScript('document.links[0].click()')
    setTimeout(() => { say('SURVIVED'); app.exit() }, 2500)
  })
})
