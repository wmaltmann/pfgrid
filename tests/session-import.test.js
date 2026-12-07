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
  let reader
  t.after(async () => {
    if (reader) await reader.cancel()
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
    cellWidth: 80,
    cellHeight: 80,
    gridWidth: 80,
    gridHeight: 80,
    displayOutlineLineWidth: 7,
    displayReach: false,
    displayReachLineWidth: 4,
    items: [
      { id: 'grid', type: 'grid', name: 'Grid' },
      {
        id: 'object', type: 'object', name: 'Object', color: '#ff0000', player: true,
        reach: true, reachDistance: 10, position: { row: 3, column: 3 },
      },
      {
        id: 'npc', type: 'object', name: 'NPC', color: '#00ff00', objectType: 'npc',
        visible: false, reach: true, reachDistance: 15, position: null,
      },
      {
        id: 'item', type: 'object', name: 'Item', color: '#0000ff', objectType: 'item',
        reach: true, reachDistance: 10, position: null,
      },
      {
        id: 'caster', type: 'object', name: 'Caster', color: '#00ffff', objectType: 'player',
        areaEffect: 'Emanation', distance: 20, reach: true, reachDistance: 10, position: null,
      },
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
  assert.equal(imported.cellWidth, 80)
  assert.equal(imported.cellHeight, 80)
  assert.equal(imported.cellSize, undefined)
  assert.equal(imported.displayOutlineLineWidth, 7)
  // The former Show reach on display setting is accepted on import but dropped.
  assert.equal(imported.displayReach, undefined)
  assert.equal(imported.displayReachLineWidth, 4)
  // Legacy reach becomes the Reach area effect unless another area effect is already set.
  assert.deepEqual(imported.items, [
    exported.items[0],
    {
      id: 'object', type: 'object', name: 'Object', color: '#ff0000', objectType: 'player',
      areaEffect: 'Reach', distance: 10, position: { row: 3, column: 3 },
    },
    {
      id: 'npc', type: 'object', name: 'NPC', color: '#00ff00', objectType: 'npc',
      visible: false, areaEffect: 'Reach', distance: 15, position: null,
    },
    { id: 'item', type: 'object', name: 'Item', color: '#0000ff', objectType: 'item', position: null },
    {
      id: 'caster', type: 'object', name: 'Caster', color: '#00ffff', objectType: 'player',
      areaEffect: 'Emanation', distance: 20, position: null,
    },
  ])
  assert.equal(imported.extra, undefined)
  assert.deepEqual(await (await fetch(`${base}/api/sessions/${imported.id}`)).json(), imported)
  assert.equal((await (await fetch(`${base}/api/display-session`)).json()).id, displayBefore.id)
  const stored = JSON.parse(await readFile(join(directory, 'data', 'sessions.json'), 'utf8'))
  assert.deepEqual(stored.sessions.find((session) => session.id === imported.id), imported)
  assert.equal(stored.displaySessionId, displayBefore.id)

  const second = await send(exported)
  assert.equal(second.status, 201)
  assert.notEqual((await second.json()).id, imported.id)
  const legacy = await send({ ...exported, cellWidth: undefined, cellHeight: undefined, cellSize: 80 })
  assert.equal(legacy.status, 201)
  const legacyImported = await legacy.json()
  assert.deepEqual([legacyImported.cellWidth, legacyImported.cellHeight, legacyImported.cellSize], [80, 80, undefined])
  for (const invalid of [
    null,
    {},
    { ...exported, items: [] },
    { ...exported, displayOutlineLineWidth: 11 },
    { ...exported, displayReach: 'yes' },
    { ...exported, displayReachLineWidth: 11 },
    { ...exported, displayCellStretch: 101 },
    { ...exported, displayCellStretch: -1 },
    { ...exported, displayCellStretchCurve: 0.05 },
    { ...exported, displayCellStretchCurve: '1' },
    { ...exported, displayVerticalStretch: 101 },
    { ...exported, displayVerticalStretchCurve: 3.5 },
    { ...exported, cellWidth: 40, cellHeight: 71 },
    { ...exported, items: exported.items.map((item) => item.type === 'object' ? { ...item, player: 'yes' } : item) },
    { ...exported, items: exported.items.map((item) => item.id === 'npc' ? { ...item, objectType: 'monster' } : item) },
    { ...exported, items: exported.items.map((item) => item.id === 'object' ? { ...item, reach: 'yes' } : item) },
    { ...exported, items: exported.items.map((item) => item.id === 'object' ? { ...item, reachDistance: 7 } : item) },
    { ...exported, items: exported.items.map((item) => item.id === 'item' ? { ...item, areaEffect: 'Reach' } : item) },
  ]) {
    assert.equal((await send(invalid)).status, 400)
  }
  assert.equal((await (await fetch(`${base}/api/sessions`)).json()).length, 4)

  const events = await fetch(`${base}/api/display-events`, { signal: AbortSignal.timeout(5000) })
  reader = events.body.getReader()
  const decoder = new TextDecoder()
  let eventBuffer = ''
  const nextDisplaySession = async () => {
    while (!eventBuffer.includes('\n\n')) {
      const { value, done } = await reader.read()
      assert.equal(done, false, 'Display event stream ended unexpectedly')
      eventBuffer += decoder.decode(value, { stream: true })
    }
    const end = eventBuffer.indexOf('\n\n')
    const event = eventBuffer.slice(0, end)
    eventBuffer = eventBuffer.slice(end + 2)
    return JSON.parse(event.slice('data: '.length))
  }
  assert.equal((await nextDisplaySession()).id, displayBefore.id)
  for (const displayReachLineWidth of [2, 3]) {
    const update = await fetch(`${base}/api/sessions/${displayBefore.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...displayBefore, displayReachLineWidth }),
    })
    assert.equal(update.status, 200)
    assert.equal((await update.json()).displayReachLineWidth, displayReachLineWidth)
    assert.equal((await nextDisplaySession()).displayReachLineWidth, displayReachLineWidth)
    assert.equal((await (await fetch(`${base}/api/display-session`)).json()).displayReachLineWidth, displayReachLineWidth)
    const saved = JSON.parse(await readFile(join(directory, 'data', 'sessions.json'), 'utf8'))
    assert.equal(saved.sessions.find((session) => session.id === displayBefore.id).displayReachLineWidth, displayReachLineWidth)
  }

  const stretched = {
    ...displayBefore, cellWidth: 40, cellHeight: 30, gridWidth: 400, displayCellStretch: 50,
  }
  const place = (column) => fetch(`${base}/api/sessions/${displayBefore.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...stretched,
      items: [...stretched.items, { id: 'placed', type: 'object', name: 'Placed', color: '#ff0000', position: { row: 0, column } }],
    }),
  })
  // 400px at 40px cells fits 10 columns, but 50% edge stretch leaves room for only 8.
  const placed = await place(7)
  assert.equal(placed.status, 200)
  const placedSession = await placed.json()
  assert.equal(placedSession.cellWidth, 40)
  assert.equal(placedSession.cellHeight, 30)
  assert.equal(placedSession.displayCellStretch, 50)
  assert.equal((await place(9)).status, 400)

  // A 0.5 curve stretches inner cells more than linear, so only 7 columns fit.
  stretched.displayCellStretchCurve = 0.5
  const curved = await place(6)
  assert.equal(curved.status, 200)
  assert.equal((await curved.json()).displayCellStretchCurve, 0.5)
  assert.equal((await place(7)).status, 400)

  // Vertical stretch is independent: rows shrink from 10 to 8 while the 7 horizontal columns stay.
  const placeRow = (row) => fetch(`${base}/api/sessions/${displayBefore.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...stretched, gridHeight: 300, displayVerticalStretch: 50,
      items: [...stretched.items, { id: 'placed', type: 'object', name: 'Placed', color: '#ff0000', position: { row, column: 6 } }],
    }),
  })
  const vertical = await placeRow(7)
  assert.equal(vertical.status, 200)
  const verticalSession = await vertical.json()
  assert.equal(verticalSession.displayVerticalStretch, 50)
  assert.equal(verticalSession.displayCellStretchCurve, 0.5)
  assert.equal(verticalSession.displayVerticalStretchCurve, undefined)
  assert.equal((await placeRow(8)).status, 400)
})
