import { randomUUID } from 'node:crypto'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { createConnection } from 'node:net'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const dataDirectory = join(root, 'data')
const storePath = join(dataDirectory, 'sessions.json')
const temporaryStorePath = join(dataDirectory, 'sessions.json.tmp')
const distDirectory = join(root, 'dist')
const isProduction = process.argv.includes('--production')
const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || (isProduction ? 4173 : 5173))
const tlsKeyPath = process.env.TLS_KEY_PATH
const tlsCertPath = process.env.TLS_CERT_PATH
const kioskSocketPath = process.env.PFGRID_KIOSK_SOCKET
const displayFillStyles = new Set(['fill', '75', '50', '25', 'outline'])
const displayGridStyles = new Set(['full', 'outline', 'corners', 'off'])
const areaEffects = new Set(['Off', 'Emanation', 'Burst', 'Torch', 'Cone', 'Line', 'Reach'])
const objectTypes = new Set(['item', 'player', 'npc'])
const objectSizes = new Set(['S/M', 'L', 'XL', 'XXL'])
const burstCorners = new Set(['top-left', 'top-right', 'bottom-left', 'bottom-right'])
const directions = new Set(['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'])
const coneDirectionCorners = {
  north: ['top-left', 'top-right'],
  'north-east': ['top-right'],
  east: ['top-right', 'bottom-right'],
  'south-east': ['bottom-right'],
  south: ['bottom-right', 'bottom-left'],
  'south-west': ['bottom-left'],
  west: ['bottom-left', 'top-left'],
  'north-west': ['top-left'],
}
const maxRequestBytes = 1024 * 1024
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
])

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT: ${process.env.PORT}`)
}

if ((tlsKeyPath !== undefined || tlsCertPath !== undefined) && (!tlsKeyPath || !tlsCertPath)) {
  throw new Error('Both TLS_KEY_PATH and TLS_CERT_PATH are required for HTTPS')
}
const tlsOptions = tlsKeyPath && tlsCertPath
  ? { key: await readFile(tlsKeyPath), cert: await readFile(tlsCertPath) }
  : undefined

function createSession(name) {
  return {
    id: randomUUID(),
    name,
    cellWidth: 40,
    cellHeight: 40,
    items: [{ id: 'grid', name: 'Grid', type: 'grid' }],
    updatedAt: new Date().toISOString(),
  }
}

// Converts the former single square cellSize into separate width and height.
function normalizeCellSize(state) {
  if (!state || typeof state !== 'object' || state.cellSize === undefined) return state
  const { cellSize, ...rest } = state
  return { ...rest, cellWidth: rest.cellWidth ?? cellSize, cellHeight: rest.cellHeight ?? cellSize }
}

// Must match gridColumnCount in src/main.tsx.
function gridColumnCount(maxWidth, cellWidth, stretch, curve = 1) {
  if (stretch === 0) return Math.floor(maxWidth / cellWidth)
  const k = stretch / 100
  if (curve === 1) return Math.floor(maxWidth * Math.log1p(k) / (cellWidth * k))
  const steps = 2000
  let sum = 0
  for (let index = 0; index <= steps; index += 1) {
    const weight = index === 0 || index === steps ? 1 : index % 2 ? 4 : 2
    sum += weight / (1 + k * Math.pow(index / steps, curve))
  }
  return Math.floor(maxWidth * (sum / (3 * steps)) / cellWidth)
}

function isStretchCurve(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.1 && value <= 3
}

function isValidDistance(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 5 && value % 5 === 0
}

function normalizeItems(items) {
  const normalized = items.map((item) => {
    if (!item || item.type !== 'object') return item
    const next = { ...item }
    if (item.areaEffect === 'Code') next.areaEffect = 'Cone'
    if (typeof item.player === 'boolean') {
      if (next.objectType === undefined) next.objectType = item.player ? 'player' : 'item'
      delete next.player
    }
    // Legacy reach settings become the Reach area effect when no other area effect is set.
    const legacyReachValid = (item.reach === undefined || typeof item.reach === 'boolean')
      && (item.reachDistance === undefined || isValidDistance(item.reachDistance))
    if (legacyReachValid && (item.reach !== undefined || item.reachDistance !== undefined)) {
      if (item.reach === true && (next.objectType === 'player' || next.objectType === 'npc')
        && (next.areaEffect ?? 'Off') === 'Off') {
        next.areaEffect = 'Reach'
        next.distance = item.reachDistance ?? 5
      }
      delete next.reach
      delete next.reachDistance
    }
    return next
  })
  const gridIndex = normalized.findIndex((item) => item && item.type === 'grid' && item.id === 'grid')
  if (gridIndex > 0) normalized.unshift(...normalized.splice(gridIndex, 1))
  return normalized
}

function httpError(statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

async function loadStore() {
  try {
    const stored = JSON.parse(await readFile(storePath, 'utf8'))
    if (Array.isArray(stored)) {
      return { sessions: stored, displaySessionId: stored[0]?.id ?? null }
    }
    if (
      !stored || !Array.isArray(stored.sessions)
      || (stored.sessions.length > 0 && !stored.sessions.some((session) => session.id === stored.displaySessionId))
    ) throw new Error('Session store has an invalid display session')
    return stored
  } catch (error) {
    if (error.code === 'ENOENT') return { sessions: [], displaySessionId: null }
    throw error
  }
}

let { sessions, displaySessionId } = await loadStore()
let writeQueue = Promise.resolve()
const displayClients = new Set()
const sessionClients = new Map()
const selectedObjects = new Map()

function displaySession() {
  const session = sessions.find((entry) => entry.id === displaySessionId)
  if (!session) throw httpError(500, 'Display session not found')
  return session
}

function sendDisplaySession(response, session) {
  response.write(`data: ${JSON.stringify({ ...session, selectedObjectId: selectedObjects.get(session.id) ?? null })}\n\n`)
}

async function persistSessions(nextSessions, nextDisplaySessionId) {
  await mkdir(dataDirectory, { recursive: true })
  await writeFile(temporaryStorePath, JSON.stringify({ sessions: nextSessions, displaySessionId: nextDisplaySessionId }, null, 2), 'utf8')
  await rename(temporaryStorePath, storePath)
}

function updateSessions(update) {
  const operation = writeQueue.then(async () => {
    const { nextSessions, nextDisplaySessionId = displaySessionId, result } = update(sessions, displaySessionId)
    await persistSessions(nextSessions, nextDisplaySessionId)
    const previousDisplay = displaySession()
    const previousSessions = sessions
    sessions = nextSessions
    displaySessionId = nextDisplaySessionId
    const activeSession = displaySession()
    if (activeSession !== previousDisplay) {
      for (const client of displayClients) sendDisplaySession(client, activeSession)
    }
    for (const session of nextSessions) {
      const clients = sessionClients.get(session.id)
      if (!clients || previousSessions.includes(session)) continue
      for (const client of clients) client.write(`data: ${JSON.stringify(session)}\n\n`)
    }
    return result
  })
  writeQueue = operation.then(() => undefined, () => undefined)
  return operation
}

if (sessions.length === 0) {
  sessions = [createSession('Default session')]
  displaySessionId = sessions[0].id
  await persistSessions(sessions, displaySessionId)
} else if (sessions.some((session) => Array.isArray(session.items)
  && (session.items.some((item) => item && item.type === 'object'
    && (item.areaEffect === 'Code'
      || item.player !== undefined
      || item.reach !== undefined || item.reachDistance !== undefined))
    || session.items.findIndex((item) => item && item.type === 'grid' && item.id === 'grid') > 0))) {
  sessions = sessions.map((session) => Array.isArray(session.items)
    ? { ...session, items: normalizeItems(session.items) }
    : session)
  await persistSessions(sessions, displaySessionId)
}

if (sessions.some((session) => session.cellSize !== undefined)) {
  sessions = sessions.map(normalizeCellSize)
  await persistSessions(sessions, displaySessionId)
  console.log('Converted existing cell sizes to separate cell widths and heights.')
}

if (sessions.some((session) => Number.isInteger(session.displayGridLineWidth) && session.displayGridLineWidth > 10 && session.displayGridLineWidth <= 100)) {
  sessions = sessions.map((session) => Number.isInteger(session.displayGridLineWidth) && session.displayGridLineWidth > 10 && session.displayGridLineWidth <= 100
    ? { ...session, displayGridLineWidth: 10 }
    : session)
  await persistSessions(sessions, displaySessionId)
  console.log('Reduced existing display grid line widths above 10px to 10px.')
}

async function readJsonBody(request) {
  const chunks = []
  let totalBytes = 0
  for await (const chunk of request) {
    totalBytes += chunk.length
    if (totalBytes > maxRequestBytes) throw httpError(413, 'Request body is too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw httpError(400, 'Request body must be valid JSON')
  }
}

function launchPiDisplay() {
  if (!kioskSocketPath) throw httpError(503, 'Pi display launcher is not configured')
  return new Promise((resolve, reject) => {
    const socket = createConnection(kioskSocketPath)
    let response = ''
    socket.setEncoding('utf8')
    socket.setTimeout(5000, () => socket.destroy(new Error('Pi display launcher timed out')))
    socket.on('connect', () => socket.write('launch\n'))
    socket.on('data', (chunk) => {
      response += chunk
      if (response.length > 4096) socket.destroy(new Error('Invalid response from Pi display launcher'))
      else if (response.includes('\n')) socket.end()
    })
    socket.on('error', (error) => reject(httpError(503, `Pi display launcher unavailable: ${error.message}`)))
    socket.on('end', () => {
      let result
      try {
        result = JSON.parse(response.trim())
      } catch {
        reject(httpError(502, 'Invalid response from Pi display launcher'))
        return
      }
      if (result?.ok === true) resolve()
      else reject(httpError(503, typeof result?.error === 'string' ? result.error : 'Pi display launch failed'))
    })
  })
}

function isValidCellDimension(value, previousValue) {
  return Number.isInteger(value)
    && ((value >= 10 && value <= 70) || (value === previousValue && (value === 8 || value === 80)))
}

function isValidSessionState(value, previous) {
  const width = value?.gridWidth ?? 1280
  const height = value?.gridHeight ?? 720
  const stretch = value?.displayCellStretch ?? 0
  const curve = isStretchCurve(value?.displayCellStretchCurve) ? value.displayCellStretchCurve : 1
  const columns = gridColumnCount(width, value?.cellWidth, stretch, curve)
  const verticalStretch = value?.displayVerticalStretch ?? 0
  const verticalCurve = isStretchCurve(value?.displayVerticalStretchCurve) ? value.displayVerticalStretchCurve : 1
  const rows = gridColumnCount(height, value?.cellHeight, verticalStretch, verticalCurve)
  if (
    !value
    || typeof value.name !== 'string'
    || value.name.trim().length === 0
    || value.name.length > 80
    || (value.gridWidth !== undefined && (!Number.isInteger(value.gridWidth) || value.gridWidth < 1 || value.gridWidth > 8192))
    || (value.gridHeight !== undefined && (!Number.isInteger(value.gridHeight) || value.gridHeight < 1 || value.gridHeight > 8192))
    || !isValidCellDimension(value.cellWidth, previous?.cellWidth)
    || !isValidCellDimension(value.cellHeight, previous?.cellHeight)
    || (value.displayCellStretch !== undefined && (
      !Number.isInteger(value.displayCellStretch)
      || value.displayCellStretch < 0 || value.displayCellStretch > 100
    ))
    || (value.displayCellStretchCurve !== undefined && !isStretchCurve(value.displayCellStretchCurve))
    || (value.displayVerticalStretch !== undefined && (
      !Number.isInteger(value.displayVerticalStretch)
      || value.displayVerticalStretch < 0 || value.displayVerticalStretch > 100
    ))
    || (value.displayVerticalStretchCurve !== undefined && !isStretchCurve(value.displayVerticalStretchCurve))
    || !Number.isSafeInteger(columns) || !Number.isSafeInteger(rows)
    || (value.displayObjectStyle !== undefined && !displayFillStyles.has(value.displayObjectStyle))
    || (value.displayAreaStyle !== undefined && !displayFillStyles.has(value.displayAreaStyle))
    || (value.displayGridStyle !== undefined && !displayGridStyles.has(value.displayGridStyle))
    || (value.displayGridLabels !== undefined && typeof value.displayGridLabels !== 'boolean')
    || (value.displaySelectedObject !== undefined && typeof value.displaySelectedObject !== 'boolean')
    // Legacy setting: accepted for older sessions but no longer stored.
    || (value.displayReach !== undefined && typeof value.displayReach !== 'boolean')
    || (value.displayGridColor !== undefined && (typeof value.displayGridColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.displayGridColor)))
    || (value.displayGridLineWidth !== undefined && (
      !Number.isInteger(value.displayGridLineWidth)
      || value.displayGridLineWidth <= 0 || value.displayGridLineWidth > 10
    ))
    || (value.displayOutlineLineWidth !== undefined && (
      !Number.isInteger(value.displayOutlineLineWidth)
      || value.displayOutlineLineWidth <= 0 || value.displayOutlineLineWidth > 10
    ))
    || (value.displayReachLineWidth !== undefined && (
      !Number.isInteger(value.displayReachLineWidth)
      || value.displayReachLineWidth <= 0 || value.displayReachLineWidth > 10
    ))
    || !Array.isArray(value.items)
  ) return false
  const ids = new Set()
  let gridCount = 0

  for (const item of value.items) {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') return false
    if (item.name.length === 0 || item.name.length > 80 || ids.has(item.id)) return false
    ids.add(item.id)

    if (item.type === 'grid') {
      if (item.id !== 'grid' || item.name !== 'Grid') return false
      gridCount += 1
      continue
    }

    if (
      item.type !== 'object'
      || !/^#[0-9a-f]{6}$/i.test(item.color)
      || (item.player !== undefined && typeof item.player !== 'boolean')
      || (item.objectType !== undefined && !objectTypes.has(item.objectType))
      || item.reach !== undefined || item.reachDistance !== undefined
      || (item.areaEffect === 'Reach' && item.objectType !== 'player' && item.objectType !== 'npc')
      || (item.visible !== undefined && typeof item.visible !== 'boolean')
      || (item.distance !== undefined && !isValidDistance(item.distance))
      || (item.areaEffect !== undefined && !areaEffects.has(item.areaEffect))
      || (item.size !== undefined && !objectSizes.has(item.size))
      || (item.burstCorner !== undefined && !burstCorners.has(item.burstCorner))
      || (item.coneDirection !== undefined && !directions.has(item.coneDirection))
      || (item.lineDirection !== undefined && !directions.has(item.lineDirection))
      || (item.lineAngle !== undefined && (
        typeof item.lineAngle !== 'number'
        || !Number.isFinite(item.lineAngle)
        || item.lineAngle < 0
        || item.lineAngle >= 360
      ))
      || (item.coneCorner !== undefined && (
        !burstCorners.has(item.coneCorner)
        || !coneDirectionCorners[item.coneDirection ?? 'north']?.includes(item.coneCorner)
      ))
    ) return false
    if (item.position !== null) {
      if (!item.position || !Number.isSafeInteger(item.position.column) || !Number.isSafeInteger(item.position.row)
        || item.position.column < 0 || item.position.row < 0) return false
      if (item.position.column >= columns || item.position.row >= rows) {
        const oldPosition = previous?.items?.find((old) => old.id === item.id && old.type === 'object')?.position
        if (!oldPosition
          || (item.position.column >= columns && (oldPosition.column < columns || item.position.column > oldPosition.column))
          || (item.position.row >= rows && (oldPosition.row < rows || item.position.row > oldPosition.row))) return false
      }
    }
  }

  return gridCount === 1
}

function sessionFields(state) {
  return {
    name: state.name.trim(),
    cellWidth: state.cellWidth,
    cellHeight: state.cellHeight,
    gridWidth: state.gridWidth,
    gridHeight: state.gridHeight,
    displayCellStretch: state.displayCellStretch,
    displayCellStretchCurve: state.displayCellStretchCurve,
    displayVerticalStretch: state.displayVerticalStretch,
    displayVerticalStretchCurve: state.displayVerticalStretchCurve,
    displayObjectStyle: state.displayObjectStyle,
    displayAreaStyle: state.displayAreaStyle,
    displayGridStyle: state.displayGridStyle,
    displayGridLabels: state.displayGridLabels,
    displaySelectedObject: state.displaySelectedObject,
    displayGridColor: state.displayGridColor,
    displayGridLineWidth: state.displayGridLineWidth,
    displayOutlineLineWidth: state.displayOutlineLineWidth,
    displayReachLineWidth: state.displayReachLineWidth,
    items: state.items,
  }
}

async function handleApiRequest(request, response, url) {
  if (url.pathname === '/api/pi-display-launch') {
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST')
      sendJson(response, 405, { error: 'Method not allowed' })
      return
    }
    const origin = `${tlsOptions ? 'https' : 'http'}://${request.headers.host}`
    if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
      throw httpError(403, 'Display launch requires a same-origin request')
    }
    await launchPiDisplay()
    sendJson(response, 200, { ok: true })
    return
  }

  if (url.pathname === '/api/display-events') {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET')
      sendJson(response, 405, { error: 'Method not allowed' })
      return
    }
    const session = displaySession()
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    displayClients.add(response)
    sendDisplaySession(response, session)
    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 20000)
    response.on('close', () => {
      clearInterval(heartbeat)
      displayClients.delete(response)
    })
    return
  }

  if (url.pathname === '/api/display-session') {
    if (request.method === 'GET') {
      sendJson(response, 200, displaySession())
      return
    }
    if (request.method === 'PUT') {
      const body = await readJsonBody(request)
      if (!body || typeof body.id !== 'string') throw httpError(400, 'Session ID is required')
      const session = await updateSessions((currentSessions) => {
        const selected = currentSessions.find((entry) => entry.id === body.id)
        if (!selected) throw httpError(404, 'Session not found')
        return { nextSessions: currentSessions, nextDisplaySessionId: selected.id, result: selected }
      })
      sendJson(response, 200, session)
      return
    }
    response.setHeader('Allow', 'GET, PUT')
    sendJson(response, 405, { error: 'Method not allowed' })
    return
  }

  if (url.pathname === '/api/sessions' && request.method === 'GET') {
    sendJson(response, 200, sessions.map(({ id, name, updatedAt }) => ({ id, name, updatedAt })))
    return
  }

  if (url.pathname === '/api/sessions' && request.method === 'POST') {
    const session = await updateSessions((currentSessions) => {
      let number = currentSessions.length + 1
      let name = `Session ${number}`
      while (currentSessions.some((entry) => entry.name === name)) {
        number += 1
        name = `Session ${number}`
      }
      const created = createSession(name)
      return { nextSessions: [...currentSessions, created], result: created }
    })
    sendJson(response, 201, session)
    return
  }

  if (url.pathname === '/api/sessions/import') {
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST')
      sendJson(response, 405, { error: 'Method not allowed' })
      return
    }
    const state = normalizeCellSize(await readJsonBody(request))
    if (state && Array.isArray(state.items)) state.items = normalizeItems(state.items)
    if (!isValidSessionState(state, state)) throw httpError(400, 'Session data is invalid')
    const session = await updateSessions((currentSessions) => {
      const imported = { id: randomUUID(), ...sessionFields(state), updatedAt: new Date().toISOString() }
      return { nextSessions: [...currentSessions, imported], result: imported }
    })
    sendJson(response, 201, session)
    return
  }

  const eventsMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/events$/)
  if (eventsMatch) {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET')
      sendJson(response, 405, { error: 'Method not allowed' })
      return
    }
    const sessionId = decodeURIComponent(eventsMatch[1])
    if (!sessions.some((session) => session.id === sessionId)) throw httpError(404, 'Session not found')
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    if (!sessionClients.has(sessionId)) sessionClients.set(sessionId, new Set())
    sessionClients.get(sessionId).add(response)
    response.write(': connected\n\n')
    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 20000)
    response.on('close', () => {
      clearInterval(heartbeat)
      const clients = sessionClients.get(sessionId)
      clients?.delete(response)
      if (clients?.size === 0) sessionClients.delete(sessionId)
    })
    return
  }

  const selectionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/selection$/)
  if (selectionMatch) {
    if (request.method !== 'PUT') {
      response.setHeader('Allow', 'PUT')
      sendJson(response, 405, { error: 'Method not allowed' })
      return
    }
    const sessionId = decodeURIComponent(selectionMatch[1])
    const body = await readJsonBody(request)
    if (!body || (body.id !== null && (typeof body.id !== 'string' || body.id.length === 0 || body.id.length > 200))) {
      throw httpError(400, 'Selected object ID must be a non-empty string or null')
    }
    if (!sessions.some((session) => session.id === sessionId)) throw httpError(404, 'Session not found')
    if (body.id === null) selectedObjects.delete(sessionId)
    else selectedObjects.set(sessionId, body.id)
    if (sessionId === displaySessionId) {
      for (const client of displayClients) sendDisplaySession(client, displaySession())
    }
    sendJson(response, 200, { id: body.id })
    return
  }

  const match = url.pathname.match(/^\/api\/sessions\/([^/]+)$/)
  if (!match) {
    sendJson(response, 404, { error: 'Session endpoint not found' })
    return
  }

  const sessionId = decodeURIComponent(match[1])
  if (request.method === 'GET') {
    const session = sessions.find((entry) => entry.id === sessionId)
    if (!session) throw httpError(404, 'Session not found')
    sendJson(response, 200, session)
    return
  }

  if (request.method === 'PUT') {
    const state = normalizeCellSize(await readJsonBody(request))
    if (state && Array.isArray(state.items)) state.items = normalizeItems(state.items)
    const session = await updateSessions((currentSessions) => {
      const sessionIndex = currentSessions.findIndex((entry) => entry.id === sessionId)
      if (sessionIndex === -1) throw httpError(404, 'Session not found')
      const current = currentSessions[sessionIndex]
      const merged = state && {
        ...current, ...state, name: state.name, cellWidth: state.cellWidth, cellHeight: state.cellHeight, items: state.items,
      }
      if (!isValidSessionState(merged, current)) throw httpError(400, 'Session data is invalid')
      const updated = {
        ...current,
        ...sessionFields(merged),
        updatedAt: new Date().toISOString(),
      }
      const nextSessions = currentSessions.slice()
      nextSessions[sessionIndex] = updated
      return { nextSessions, result: updated }
    })
    sendJson(response, 200, session)
    return
  }

  if (request.method === 'DELETE') {
    const result = await updateSessions((currentSessions, currentDisplaySessionId) => {
      if (!currentSessions.some((entry) => entry.id === sessionId)) throw httpError(404, 'Session not found')
      const nextSessions = currentSessions.filter((entry) => entry.id !== sessionId)
      if (nextSessions.length === 0) nextSessions.push(createSession('Default session'))
      const nextDisplaySessionId = currentDisplaySessionId === sessionId ? nextSessions[0].id : currentDisplaySessionId
      return {
        nextSessions,
        nextDisplaySessionId,
        result: {
          sessions: nextSessions.map(({ id, name, updatedAt }) => ({ id, name, updatedAt })),
          session: nextSessions[0],
          displaySessionId: nextDisplaySessionId,
        },
      }
    })
    selectedObjects.delete(sessionId)
    sendJson(response, 200, result)
    return
  }

  response.setHeader('Allow', 'GET, PUT, DELETE')
  sendJson(response, 405, { error: 'Method not allowed' })
}

async function serveProductionFile(request, response, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'Method not allowed' })
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    sendJson(response, 400, { error: 'Invalid URL path' })
    return
  }

  const filePath = resolve(distDirectory, `.${pathname}`)
  const relativePath = relative(distDirectory, filePath)
  if (relativePath.startsWith(`..${sep}`) || relativePath === '..') {
    sendJson(response, 403, { error: 'Invalid file path' })
    return
  }

  let content
  let servedPath = filePath
  try {
    const fileStat = await stat(servedPath)
    if (fileStat.isDirectory()) servedPath = join(servedPath, 'index.html')
    content = await readFile(servedPath)
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    if (extname(pathname)) {
      sendJson(response, 404, { error: 'File not found' })
      return
    }
    servedPath = join(distDirectory, 'index.html')
    content = await readFile(servedPath)
  }

  response.writeHead(200, {
    'Content-Type': contentTypes.get(extname(servedPath)) || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  })
  response.end(request.method === 'HEAD' ? undefined : content)
}

let vite
const handleRequest = (request, response) => {
  let url
  try {
    url = new URL(request.url || '/', `${tlsOptions ? 'https' : 'http'}://${request.headers.host || host}`)
  } catch {
    sendJson(response, 400, { error: 'Invalid request URL' })
    return
  }

  if (url.pathname.startsWith('/api/')) {
    void handleApiRequest(request, response, url).catch((error) => {
      if (!response.headersSent) {
        sendJson(response, error.statusCode || 500, { error: error.message || 'Internal server error' })
      }
      if (!error.statusCode || error.statusCode >= 500) console.error(error)
    })
    return
  }

  if (vite) {
    vite.middlewares(request, response)
    return
  }

  void serveProductionFile(request, response, url).catch((error) => {
    console.error(error)
    if (!response.headersSent) sendJson(response, 500, { error: 'Unable to serve requested file' })
  })
}
const server = tlsOptions ? createHttpsServer(tlsOptions, handleRequest) : createHttpServer(handleRequest)

if (!isProduction) {
  vite = await createViteServer({
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  })
}

server.listen(port, host, () => {
  console.log(`pfGRID ${isProduction ? 'preview' : 'development'} server: ${tlsOptions ? 'https' : 'http'}://${host}:${port}`)
})
