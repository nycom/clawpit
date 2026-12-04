import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// A dry run of the release job: a throwaway repo, a local bare "origin" and a fake gh that only logs.
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '.github/scripts/versions.sh')
// No global or system git config (signing, hooks, templates) and no inherited repo location: the run sees only its own repo.
const ENV = Object.fromEntries(Object.entries({ ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })
  .filter(([k]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'].includes(k)))
const dirs = []
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

const setup = ({ released = false } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'versions-')), work = join(dir, 'work'), bin = join(dir, 'bin')
  dirs.push(dir)
  const git = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8', env: ENV }).trim()
  execFileSync('git', ['init', '-q', '--bare', join(dir, 'origin.git')], { env: ENV })
  execFileSync('git', ['init', '-q', '-b', 'main', work], { env: ENV })
  git('remote', 'add', 'origin', join(dir, 'origin.git'))
  git('config', 'user.name', 'test'); git('config', 'user.email', '')
  const bump = v => {
    for (const [d, name] of [['plugin', 'clawpit'], ['gauges', 'clawpit-gauges']]) {
      mkdirSync(join(work, d, '.claude-plugin'), { recursive: true })
      writeFileSync(join(work, d, '.claude-plugin/plugin.json'), JSON.stringify({ name, version: v }))
      writeFileSync(join(work, d, 'code.js'), `// ${v}\n`)
    }
    git('add', '-A'); git('commit', '-qm', v); git('push', '-q', 'origin', 'main')
  }
  mkdirSync(bin)
  // gh: logs every call; `release view` answers "released" or "not released".
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> "${join(dir, 'gh.log')}"\n[ "$1 $2" = "release view" ] && exit ${released ? 0 : 1}\nexit 0\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  const release = () => execFileSync('bash', [SCRIPT, 'release'], {
    cwd: work, encoding: 'utf8', env: { ...ENV, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r' },
  })
  const remote = () => execFileSync('git', ['ls-remote', '--tags', 'origin'], { cwd: work, encoding: 'utf8', env: ENV })
    .trim().split('\n').filter(Boolean).map(l => l.split('\t')).reduce((m, [sha, ref]) => ({ ...m, [ref.replace('refs/tags/', '')]: sha }), {})
  const gh = () => { try { return readFileSync(join(dir, 'gh.log'), 'utf8') } catch { return '' } }
  return { git, bump, release, remote, gh }
}

test('release: each new number gets its -v tag and a --v tag on the same commit', () => {
  const r = setup()
  r.bump('0.2.0'); r.release()
  const t = r.remote(), head = r.git('rev-parse', 'HEAD')
  for (const n of ['clawpit-v0.2.0', 'clawpit--v0.2.0', 'clawpit-gauges-v0.2.0', 'clawpit-gauges--v0.2.0']) assert.equal(t[n], head, n)
  // Releases stay on the -v tags only.
  assert.match(r.gh(), /release create clawpit-v0\.2\.0 /)
  assert.match(r.gh(), /release create clawpit-gauges-v0\.2\.0 /)
  assert.doesNotMatch(r.gh(), /--v0\.2\.0/)
})

test('release: an already released number gets its missing --v tag on the -v tag\'s commit', () => {
  const r = setup({ released: true })
  r.bump('0.2.0')
  const at = r.git('rev-parse', 'HEAD')
  r.git('tag', 'clawpit-v0.2.0'); r.git('tag', 'clawpit-gauges-v0.2.0'); r.git('push', '-q', 'origin', '--tags')
  r.git('commit', '-q', '--allow-empty', '-m', 'docs only'); r.git('push', '-q', 'origin', 'main')
  r.release()
  const t = r.remote()
  assert.equal(t['clawpit--v0.2.0'], at)
  assert.equal(t['clawpit-gauges--v0.2.0'], at)
  assert.equal(r.gh().match(/release create/g), null, 'no new release')
})

test('release: a --v tag already there is never moved', () => {
  const r = setup({ released: true })
  r.bump('0.2.0')
  r.git('tag', 'clawpit-v0.2.0'); r.git('tag', 'clawpit-gauges-v0.2.0')
  r.git('commit', '-q', '--allow-empty', '-m', 'elsewhere')
  r.git('tag', 'clawpit--v0.2.0'); r.git('push', '-q', 'origin', 'main', '--tags')
  const before = r.remote()['clawpit--v0.2.0']
  r.release()
  assert.equal(r.remote()['clawpit--v0.2.0'], before)
})

test('release: the notes start from the last -v tag, never a --v or beta tag', () => {
  const r = setup()
  r.bump('0.1.0'); r.release()
  r.git('tag', 'beta-pr9-r1.1'); r.git('push', '-q', 'origin', '--tags')
  r.bump('0.2.0'); r.release()
  assert.match(r.gh(), /release create clawpit-v0\.2\.0 .*--notes-start-tag clawpit-v0\.1\.0$/m)
  assert.match(r.gh(), /release create clawpit-gauges-v0\.2\.0 .*--notes-start-tag clawpit-gauges-v0\.1\.0$/m)
  assert.ok(r.remote()['beta-pr9-r1.1'], 'beta tags untouched')
})

test('release: a -v tag whose release was never made gets its release and its --v tag', () => {
  const r = setup()
  r.bump('0.2.0')
  const at = r.git('rev-parse', 'HEAD')
  r.git('tag', 'clawpit-v0.2.0'); r.git('push', '-q', 'origin', '--tags')
  r.release()
  assert.equal(r.remote()['clawpit--v0.2.0'], at)
  assert.match(r.gh(), /release create clawpit-v0\.2\.0 /)
})
