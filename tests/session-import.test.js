import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('import creates independent validated sessions without changing the display', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pfgrid-import-'))
  let server
  t.after(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill()
      await new Promise((resolveExit) => server.once('exit', resolveExit))
    }
    await rm(directory, { recursive: true, force: true })
  })
  await Promise.all([
    copyFile(join(root, 'server.js'), join(directory, 'server.js')),
    copyFile(join(root, 'package.json'), join(directory, 'package.json')),
    symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction'),
  ])
  const port = await new Promise((resolvePort, reject) => {
    const socket = createServer()
    socket.once('error', reject)
    socket.listen(0, '127.0.0.1', () => {
      const address = socket.address()
      socket.close(() => resolvePort(address.port))
    })
  })
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port) }
  delete env.TLS_KEY_PATH
  delete env.TLS_CERT_PATH
  server = spawn(process.execPath, ['server.js', '--production'], {
    cwd: directory,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  server.stdout.on('data', (data) => { output += data })
  server.stderr.on('data', (data) => { output += data })
  const base = `http://127.0.0.1:${port}`
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fetch(`${base}/api/sessions`)
      break
    } catch (error) {
      if (attempt === 50 || server.exitCode !== null) throw new Error(`Server did not start: ${output}`, { cause: error })
      await new Promise((resolveWait) => setTimeout(resolveWait, 100))
    }
  }
  const displayBefore = await (await fetch(`${base}/api/display-session`)).json()
  const exported = {
    ...displayBefore,
    name: 'Imported',
    cellSize: 80,
    gridWidth: 80,
    gridHeight: 80,
    displayOutlineLineWidth: 7,
    items: [
      { id: 'grid', type: 'grid', name: 'Grid' },
      { id: 'object', type: 'object', name: 'Object', color: '#ff0000', position: { row: 3, column: 3 } },
    ],
    extra: 'not stored',
  }
  const send = (body) => fetch(`${base}/api/sessions/import`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const response = await send(exported)
  assert.equal(response.status, 201)
  const imported = await response.json()
  assert.notEqual(imported.id, exported.id)
  assert.equal(imported.cellSize, 80)
  assert.equal(imported.displayOutlineLineWidth, 7)
  assert.deepEqual(imported.items, exported.items)
  assert.equal(imported.extra, undefined)
  assert.deepEqual(await (await fetch(`${base}/api/sessions/${imported.id}`)).json(), imported)
  assert.equal((await (await fetch(`${base}/api/display-session`)).json()).id, displayBefore.id)
  const stored = JSON.parse(await readFile(join(directory, 'data', 'sessions.json'), 'utf8'))
  assert.deepEqual(stored.sessions.find((session) => session.id === imported.id), imported)
  assert.equal(stored.displaySessionId, displayBefore.id)

  const second = await send(exported)
  assert.equal(second.status, 201)
  assert.notEqual((await second.json()).id, imported.id)
  for (const invalid of [null, {}, { ...exported, items: [] }, { ...exported, displayOutlineLineWidth: 11 }]) {
    assert.equal((await send(invalid)).status, 400)
  }
  assert.equal((await (await fetch(`${base}/api/sessions`)).json()).length, 3)
})
