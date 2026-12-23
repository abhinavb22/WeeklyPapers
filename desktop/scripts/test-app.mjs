// npm run test-copy: builds "Weekly Papers Test" from the code as it is and opens it, for trying a change before it's released.
// It has its own name, logo, settings and library, so it can run beside the installed app and can't change anything of its. The
// first time, or with --fresh, it gets a copy of the installed app's library. It doesn't update itself, and has no widgets.
import { build } from 'electron-builder'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const NAME = 'Weekly Papers Test', ID = 'com.weeklypapers.test'
const root = join(import.meta.dirname, '..'), support = join(homedir(), 'Library/Application Support')
const real = join(support, 'weekly-papers-desktop'), data = join(support, NAME), library = join(homedir(), NAME)
const app = join(root, `dist/test/mac-${process.arch}/${NAME}.app`), program = join(app, 'Contents/MacOS', NAME)
if (process.platform !== 'darwin') throw new Error('Only for a Mac.')

execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' })

const running = () => spawnSync('pgrep', ['-f', `^${program}$`], { encoding: 'utf8' }).stdout.trim()
if (running()) {
  process.kill(Number(running()))   // it saves and quits
  for (let i = 0; i < 40 && running(); i++) spawnSync('sleep', ['0.25'])
  if (running()) throw new Error(`${NAME} is still open. Quit it and try again.`)
}

const { build: config } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { afterPack: _, protocols: __, publish: ___, ...rest } = config
// From a file, as an object would be merged with package.json's: that would bring back the widgets, which share the installed
// app's storage, and its claim to weeklypapers:// links.
const settings = join(root, 'dist/test-copy.json')
mkdirSync(join(root, 'dist'), { recursive: true })
writeFileSync(settings, JSON.stringify({
  ...rest, publish: null, appId: ID, productName: NAME, directories: { output: 'dist/test' },
  // The folder for its data is named after productName.
  extraMetadata: { name: 'weekly-papers-test', productName: NAME },
  mac: { ...rest.mac, appId: ID, icon: 'icons/test.png', target: 'dir' },
}))
await build({ projectDir: root, publish: 'never', mac: ['dir'], config: settings })
const parts = join(app, 'Contents')
if (existsSync(join(parts, 'PlugIns')) || existsSync(join(parts, 'MacOS/weekly-papers-widgets')) || readFileSync(join(parts, 'Info.plist'), 'utf8').includes('weeklypapers</string>')) throw new Error('The test copy has the widgets or links of the real app.')

if (process.argv.includes('--fresh') || !existsSync(data)) {
  // The last test library is kept once, in case something in it was wanted.
  for (const folder of [data, library]) {
    rmSync(`${folder} (previous)`, { recursive: true, force: true })
    if (existsSync(folder)) renameSync(folder, `${folder} (previous)`)
    mkdirSync(folder)
  }
  const from = existsSync(join(real, 'folder.json')) && JSON.parse(readFileSync(join(real, 'folder.json'), 'utf8')).path
  // Not the API key and sign-in, which only the installed app can read, nor what it knows about syncing and widgets.
  for (const name of ['collection', 'reading-list', 'triage', 'settings', 'weekly', 'people'].map((n) => `${n}.json`)) {
    if (!existsSync(join(real, name))) continue
    const text = readFileSync(join(real, name), 'utf8')
    writeFileSync(join(data, name), from ? text.replaceAll(from, library) : text)
  }
  if (existsSync(join(real, 'Fetched PDFs'))) cpSync(join(real, 'Fetched PDFs'), join(data, 'Fetched PDFs'), { recursive: true })
  if (from && existsSync(from)) {
    // Not Collections/, whose aliases lead to the real PDFs, nor hidden folders (sync and backups). -c takes no extra space.
    for (const name of readdirSync(from).filter((n) => !n.startsWith('.') && n !== 'Collections')) execFileSync('cp', ['-cRp', join(from, name), library])
    writeFileSync(join(data, 'folder.json'), JSON.stringify({ path: library }))
  }
  console.log(`Copied the library to ${library}`)
}
execFileSync('open', [app])
console.log(`Opened ${app}`)
