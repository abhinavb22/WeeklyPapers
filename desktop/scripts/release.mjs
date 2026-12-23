// npm run release: makes a draft release on GitHub for the version in package.json. The Mac app is built here, as only this
// computer has its certificate; GitHub builds Windows and Linux from the tag (.github/workflows/release.yml) and adds them to
// the draft. Installed apps update once the draft is published.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dirname, '..')
const run = (command, ...args) => execFileSync(command, args, { cwd: folder, encoding: 'utf8' }).trim()
const stop = (why) => { console.error(why); process.exit(1) }

if (process.platform !== 'darwin') stop('Releases are made on the Mac.')
const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
const tag = `v${version}`
if (run('git', 'status', '--porcelain')) stop('Commit the changes first.')
run('git', 'fetch', '--tags')
if (run('git', 'tag', '--list', tag)) stop(`${tag} has been released. Raise the version in package.json.`)
if (!run('git', 'branch', '--remotes', '--contains', 'HEAD')) stop('Push the commits first.')

const env = { ...process.env, GH_TOKEN: run('gh', 'auth', 'token') }
execFileSync('npm', ['run', 'build'], { cwd: folder, stdio: 'inherit' })
// Made first: electron-builder uploads several files at once, and without a draft to find, each would make its own.
run('gh', 'release', 'create', tag, '--draft', '--title', `Weekly Papers ${version}`, '--notes', '')
execFileSync('npx', ['electron-builder', '--publish', 'always'], { cwd: folder, stdio: 'inherit', env })
run('git', 'tag', tag)
run('git', 'push', 'origin', tag)
console.log(`\nThe draft of ${tag} has the Mac app. When the Release workflow has added Windows and Linux, publish it:\n  gh release edit ${tag} --draft=false --latest`)
