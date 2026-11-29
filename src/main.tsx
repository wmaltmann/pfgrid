import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

const isEditor = /^\/editor(?:\/[^/]+)?\/?$/.test(window.location.pathname)
const CANVAS_WIDTH = 1280
const CANVAS_HEIGHT = 720
const ACTIVE_SESSION_KEY = 'pfgrid.activeSessionId'
const CELL_SIZES = [8, 10, 16, 20, 40, 80]
const AREA_EFFECTS = ['Off', 'Emanation', 'Burst', 'Cone', 'Line'] as const
const DISPLAY_OBJECT_STYLES = ['fill', 'outline'] as const
const OBJECT_SIZES = ['S/M', 'L', 'XL', 'XXL'] as const
const OBJECT_SIZE_CELLS: Record<typeof OBJECT_SIZES[number], number> = { 'S/M': 1, L: 2, XL: 3, XXL: 4 }
const BURST_CORNERS = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
] as const
const DIRECTIONS = [
  { value: 'north', label: 'North', dx: 0, dy: -1 },
  { value: 'north-east', label: 'North-east', dx: 1, dy: -1 },
  { value: 'east', label: 'East', dx: 1, dy: 0 },
  { value: 'south-east', label: 'South-east', dx: 1, dy: 1 },
  { value: 'south', label: 'South', dx: 0, dy: 1 },
  { value: 'south-west', label: 'South-west', dx: -1, dy: 1 },
  { value: 'west', label: 'West', dx: -1, dy: 0 },
  { value: 'north-west', label: 'North-west', dx: -1, dy: -1 },
] as const
const CONE_ORIENTATIONS = [
  { direction: 'north-west', corner: 'top-left' },
  { direction: 'north', corner: 'top-left' },
  { direction: 'north', corner: 'top-right' },
  { direction: 'north-east', corner: 'top-right' },
  { direction: 'east', corner: 'top-right' },
  { direction: 'east', corner: 'bottom-right' },
  { direction: 'south-east', corner: 'bottom-right' },
  { direction: 'south', corner: 'bottom-right' },
  { direction: 'south', corner: 'bottom-left' },
  { direction: 'south-west', corner: 'bottom-left' },
  { direction: 'west', corner: 'bottom-left' },
  { direction: 'west', corner: 'top-left' },
] as const
const EDGE_DIRECTIONS = [
  ['top', -1, 0],
  ['right', 0, 1],
  ['bottom', 1, 0],
  ['left', 0, -1],
] as const
const COLOR_PALETTE = [
  ['#ef4444', '#f97316', '#f59e0b'],
  ['#ec4899', '#fb7185', '#fbbf24', '#eab308'],
  ['#a855f7', '#8b5cf6', '#f8fafc', '#84cc16', '#22c55e'],
  ['#6366f1', '#3b82f6', '#14b8a6', '#10b981'],
  ['#1d4ed8', '#06b6d4', '#64748b'],
]
const randomColor = () => `#${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0')}`

function randomObjectId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

type CellEdges = Partial<Record<typeof EDGE_DIRECTIONS[number][0], string[]>>
type BurstMarker = { x: number, y: number, colors: string[] }

function objectIdFromPath() {
  const match = window.location.pathname.match(/^\/editor\/([^/]+)\/?$/)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function setEditorPath(objectId: string | null, replace = false) {
  const path = objectId ? `/editor/${encodeURIComponent(objectId)}` : '/editor'
  if (window.location.pathname === path) return
  window.history[replace ? 'replaceState' : 'pushState'](null, '', `${path}${window.location.search}${window.location.hash}`)
}

function AreaEdges({ edges }: { edges: CellEdges }) {
  return (
    <svg className="area-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {EDGE_DIRECTIONS.flatMap(([side]) => (edges[side] ?? []).map((color, index, colors) => {
        const start = index * 100 / colors.length
        const end = (index + 1) * 100 / colors.length
        const horizontal = side === 'top' || side === 'bottom'
        const edge = side === 'top' || side === 'left' ? 0 : 100
        return (
          <line
            key={`${side}-${index}`}
            x1={horizontal ? start : edge}
            y1={horizontal ? edge : start}
            x2={horizontal ? end : edge}
            y2={horizontal ? edge : end}
            stroke={color}
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        )
      }))}
    </svg>
  )
}

function Navigation({
  sessions,
  activeSessionId,
  isBusy,
  saveStatus,
  onSessionChange,
  onCreateSession,
  onDisplay,
}: {
  sessions: SessionSummary[]
  activeSessionId: string
  isBusy: boolean
  saveStatus: string
  onSessionChange: (sessionId: string) => void
  onCreateSession: () => void
  onDisplay: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  return (
    <header className="app-header">
      <a className="brand" href="/" aria-label="pfGRID home" onClick={onDisplay}>
        <span>pf<span className="brand-light">GRID</span></span>
      </a>
      <nav aria-label="Main navigation">
        <a href="/" aria-current={!isEditor ? 'page' : undefined} onClick={onDisplay}>Display</a>
        <a href="/editor" aria-current={isEditor ? 'page' : undefined}>Editor</a>
      </nav>
      <div className="session-controls">
        <label className="visually-hidden" htmlFor="session-select">Session</label>
        <select
          id="session-select"
          value={activeSessionId}
          aria-label="Session"
          disabled={isBusy || sessions.length === 0}
          onChange={(event) => onSessionChange(event.target.value)}
        >
          {sessions.length === 0 && <option value="">Loading sessions…</option>}
          {sessions.map((session) => <option key={session.id} value={session.id}>{session.name}</option>)}
        </select>
        <button
          className="create-session-button"
          type="button"
          aria-label="Create session"
          title="Create session"
          disabled={isBusy}
          onClick={onCreateSession}
        >
          +
        </button>
        <span className="session-save-status" role="status">{saveStatus}</span>
      </div>
      <span className="header-note">YOUR SPACE TO CREATE</span>
    </header>
  )
}

function GridCanvas({
  cellSize,
  fixed = false,
  cellColors = {},
  cellEdges = {},
  burstMarkers = {},
  onCellClick,
  placementSize = 1,
}: {
  cellSize: number
  fixed?: boolean
  cellColors?: Record<string, string[]>
  cellEdges?: Record<string, CellEdges>
  burstMarkers?: Record<string, BurstMarker[]>
  onCellClick?: (column: number, row: number) => void
  placementSize?: number
}) {
  const columns = CANVAS_WIDTH / cellSize
  const rows = CANVAS_HEIGHT / cellSize

  return (
    <table
      className={fixed ? 'grid-canvas display-table' : 'grid-canvas'}
      aria-label={`${columns} columns by ${rows} rows of square cells, ${cellSize} pixels per cell at original size`}
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
    >
      <tbody>
        {Array.from({ length: rows }, (_, row) => (
          <tr key={row}>
            {Array.from({ length: columns }, (_, column) => {
              const cellPosition = `${row}-${column}`
              const colors = cellColors[cellPosition]
              const edges = cellEdges[cellPosition]
              const markers = burstMarkers[cellPosition]
              const canPlace = column + placementSize <= columns && row + placementSize <= rows
              return (
                <td
                  key={column}
                  className={[
                    onCellClick ? (canPlace ? 'interactive-cell' : 'unavailable-cell') : '',
                    edges || markers ? 'area-edge-cell' : '',
                  ].filter(Boolean).join(' ') || undefined}
                  role={onCellClick ? 'button' : undefined}
                  tabIndex={onCellClick ? (canPlace ? 0 : -1) : undefined}
                  aria-label={onCellClick ? `Cell ${columnLabel(column)}${row + 1}` : undefined}
                  aria-disabled={onCellClick && !canPlace ? true : undefined}
                  title={onCellClick && !canPlace ? 'Object does not fit at this position' : undefined}
                  style={colors?.length === 1
                    ? { backgroundColor: colors[0] }
                    : colors?.length > 1
                      ? { backgroundImage: `linear-gradient(to right, ${colors.map((color, index) => (
                        `${color} ${index * 100 / colors.length}% ${(index + 1) * 100 / colors.length}%`
                      )).join(', ')})` }
                      : undefined}
                  onClick={onCellClick && canPlace ? () => onCellClick(column, row) : undefined}
                  onKeyDown={onCellClick && canPlace ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onCellClick(column, row)
                    }
                  } : undefined}
                >
                  {edges && <AreaEdges edges={edges} />}
                  {markers?.map((marker) => (
                    <span
                      key={`${marker.x}-${marker.y}`}
                      className="burst-marker"
                      aria-hidden="true"
                      style={{
                        left: `${marker.x}%`,
                        top: `${marker.y}%`,
                        background: marker.colors.length === 1 ? marker.colors[0] : `linear-gradient(to right, ${marker.colors.map((color, index) => (
                          `${color} ${index * 100 / marker.colors.length}% ${(index + 1) * 100 / marker.colors.length}%`
                        )).join(', ')})`,
                      }}
                    />
                  ))}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

type GridSettings = {
  cellSize: number
  onCellSizeChange: (size: number) => void
}

type DisplayObjectStyle = typeof DISPLAY_OBJECT_STYLES[number]

type GridItem = {
  id: string
  name: string
  type: 'grid'
}

type GridPosition = {
  column: number
  row: number
}

type ObjectItem = {
  id: string
  name: string
  type: 'object'
  color: string
  position: GridPosition | null
  visible?: boolean
  distance?: number
  areaEffect?: typeof AREA_EFFECTS[number]
  size?: typeof OBJECT_SIZES[number]
  burstCorner?: typeof BURST_CORNERS[number]['value']
  coneDirection?: typeof DIRECTIONS[number]['value']
  coneCorner?: typeof BURST_CORNERS[number]['value']
  lineDirection?: typeof DIRECTIONS[number]['value']
  lineAngle?: number
}

function getConeOrientation(item: ObjectItem) {
  const direction = item.coneDirection ?? 'north'
  const index = CONE_ORIENTATIONS.findIndex((entry) => (
    entry.direction === direction && (item.coneCorner === undefined || entry.corner === item.coneCorner)
  ))
  if (index === -1) throw new Error('Invalid cone orientation')
  return index
}

function getLineAngle(item: ObjectItem) {
  if (item.lineAngle !== undefined) return item.lineAngle
  const index = DIRECTIONS.findIndex((direction) => direction.value === (item.lineDirection ?? 'north'))
  if (index === -1) throw new Error('Invalid line direction')
  return index * 45
}

type LineTemplate = { angle: number, length: number, offset: number }

function getLineTemplates(distance: number, cellSize: number): LineTemplate[] {
  const radius = distance / 5
  const columns = CANVAS_WIDTH / cellSize
  const rows = CANVAS_HEIGHT / cellSize
  const limit = Math.min(radius, Math.max(columns, rows) + Math.floor(Math.min(columns, rows) / 2) + 4)
  const octant: LineTemplate[] = [{ angle: 0, length: limit, offset: -1 }]
  // Count diagonals between affected squares, starting with the first square at 5 feet.
  for (let offset = 0; offset < limit; offset += 1) {
    const length = limit - Math.floor(offset / 2)
    if (offset >= length - 1) break
    octant.push({ angle: Math.atan2(offset + 1, length) * 180 / Math.PI, length, offset })
  }
  const diagonalLength = Math.floor((2 * limit + 2) / 3)
  octant.push({ angle: 45, length: diagonalLength, offset: diagonalLength - 1 })

  const templates = new Map<number, LineTemplate>()
  for (const template of octant) {
    const angle = template.angle
    for (const value of [angle, 90 - angle, 90 + angle, 180 - angle, 180 + angle, 270 - angle, 270 + angle, 360 - angle]) {
      const normalized = value % 360
      templates.set(normalized, { ...template, angle: normalized })
    }
  }
  return [...templates.values()].sort((a, b) => a.angle - b.angle)
}

function getLineTemplate(item: ObjectItem, templates: LineTemplate[]) {
  const angle = getLineAngle(item)
  return templates.reduce((nearest, template) => {
    const difference = (value: number) => Math.min(Math.abs(value - angle), 360 - Math.abs(value - angle))
    return difference(template.angle) < difference(nearest.angle) ? template : nearest
  })
}

function getLineCells(item: ObjectItem, cellSize: number, position: GridPosition, size: number) {
  const template = getLineTemplate(item, getLineTemplates(item.distance ?? 5, cellSize))
  const angle = template.angle * Math.PI / 180
  const x = Math.sin(angle)
  const y = -Math.cos(angle)
  const dx = Math.abs(x) < 1e-10 ? 0 : Math.sign(x)
  const dy = Math.abs(y) < 1e-10 ? 0 : Math.sign(y)
  const horizontal = Math.abs(x) > Math.abs(y)
  const column = position.column + (dx > 0 ? size - 1 : dx < 0 ? 0 : Math.floor((size - 1) / 2))
  const row = position.row + (dy > 0 ? size - 1 : dy < 0 ? 0 : Math.floor((size - 1) / 2))
  const cells = new Set<string>()
  for (let step = 1; step <= template.length; step += 1) {
    const offset = template.offset < 0 ? 0 : 1 + Math.floor((step - 1) * (template.offset + 1) / template.length)
    const targetColumn = column + dx * (horizontal ? step : offset)
    const targetRow = row + dy * (horizontal ? offset : step)
    cells.add(`${targetRow}-${targetColumn}`)
  }
  return cells
}

type EditorItem = GridItem | ObjectItem

type SessionSummary = {
  id: string
  name: string
  updatedAt: string
}

type EditorSession = SessionSummary & {
  cellSize: number
  items: EditorItem[]
  displayObjectStyle?: DisplayObjectStyle
}

type SessionChanges = {
  name?: string
  cellSize?: number
  items?: EditorItem[]
  displayObjectStyle?: DisplayObjectStyle
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'An unexpected error occurred'
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const responseText = await response.text()
  let payload: unknown
  try {
    payload = JSON.parse(responseText)
  } catch {
    if (response.ok) throw new Error('The server returned invalid JSON')
  }

  if (!response.ok) {
    const message = typeof payload === 'object' && payload !== null
      && 'error' in payload && typeof payload.error === 'string'
      ? payload.error
      : `Request failed with status ${response.status}`
    throw new Error(message)
  }
  return payload as T
}

async function loadSelectedSession() {
  const sessions = await apiRequest<SessionSummary[]>('/api/sessions')
  if (sessions.length === 0) throw new Error('The server has no sessions available')
  const selectedId = localStorage.getItem(ACTIVE_SESSION_KEY)
  const selected = sessions.find((session) => session.id === selectedId) ?? sessions[0]
  const session = await apiRequest<EditorSession>(`/api/sessions/${encodeURIComponent(selected.id)}`)
  return { sessions, session }
}

function getCellColors(items: EditorItem[], cellSize: number, displayOnly = false, displayObjectStyle: DisplayObjectStyle = 'fill') {
  const columns = CANVAS_WIDTH / cellSize
  const rows = CANVAS_HEIGHT / cellSize
  if (displayObjectStyle === 'outline') return {}
  return items.reduce<Record<string, string[]>>((colors, item) => {
    if (item.type === 'object' && item.position && item.areaEffect !== 'Burst'
      && (!displayOnly || item.visible !== false)) {
      const size = OBJECT_SIZE_CELLS[item.size ?? 'S/M']
      for (let row = item.position.row; row < Math.min(item.position.row + size, rows); row += 1) {
        for (let column: number = item.position.column; column < Math.min(item.position.column + size, columns); column += 1) {
          const position = `${row}-${column}`
          if (!colors[position]) colors[position] = []
          colors[position].push(item.color)
        }
      }
    }
    return colors
  }, {})
}

function getBurstMarkers(items: EditorItem[], cellSize: number, displayOnly = false) {
  const columns = CANVAS_WIDTH / cellSize
  const rows = CANVAS_HEIGHT / cellSize
  const markers: Record<string, BurstMarker[]> = {}
  for (const item of items) {
    if (item.type !== 'object' || !item.position || item.areaEffect !== 'Burst' || (displayOnly && item.visible === false)) continue
    const size = OBJECT_SIZE_CELLS[item.size ?? 'S/M']
    const corner = item.burstCorner ?? 'top-left'
    const column = item.position.column + (corner.endsWith('right') ? size : 0)
    const row = item.position.row + (corner.startsWith('bottom') ? size : 0)
    if (column > columns || row > rows) continue
    const cellColumn = Math.min(column, columns - 1)
    const cellRow = Math.min(row, rows - 1)
    const key = `${cellRow}-${cellColumn}`
    const x = column === columns ? 100 : 0
    const y = row === rows ? 100 : 0
    if (!markers[key]) markers[key] = []
    let marker = markers[key].find((entry) => entry.x === x && entry.y === y)
    if (!marker) {
      marker = { x, y, colors: [] }
      markers[key].push(marker)
    }
    marker.colors.push(item.color)
  }
  return markers
}

function getAreaEdges(items: EditorItem[], cellSize: number, displayOnly = false, outlineObjects = false) {
  const columns = CANVAS_WIDTH / cellSize
  const rows = CANVAS_HEIGHT / cellSize
  const edges: Record<string, CellEdges> = {}

  const addOutline = (
    firstRow: number, lastRow: number, firstColumn: number, lastColumn: number,
    contains: (row: number, column: number) => boolean, color: string,
    omitNeighbor?: (row: number, column: number) => boolean,
  ) => {
    for (let row = Math.max(0, firstRow); row <= Math.min(rows - 1, lastRow); row += 1) {
      for (let column = Math.max(0, firstColumn); column <= Math.min(columns - 1, lastColumn); column += 1) {
        if (!contains(row, column)) continue
        for (const [side, dr, dc] of EDGE_DIRECTIONS) {
          const nextRow = row + dr
          const nextColumn = column + dc
          if (contains(nextRow, nextColumn) || omitNeighbor?.(nextRow, nextColumn)) continue
          // Use one cell for each shared edge so overlapping outlines share it.
          const useNeighbor = (side === 'bottom' && nextRow < rows) || (side === 'right' && nextColumn < columns)
          const edgeRow = useNeighbor ? nextRow : row
          const edgeColumn = useNeighbor ? nextColumn : column
          const edgeSide = useNeighbor ? (side === 'bottom' ? 'top' : 'left') : side
          const key = `${edgeRow}-${edgeColumn}`
          if (!edges[key]) edges[key] = {}
          const cellEdges = edges[key]
          if (!cellEdges[edgeSide]) cellEdges[edgeSide] = []
          cellEdges[edgeSide].push(color)
        }
      }
    }
  }

  for (const item of items) {
    if (item.type !== 'object' || !item.position || (displayOnly && item.visible === false)) continue
    const areaEffect = item.areaEffect ?? 'Emanation'
    const { column: originColumn, row: originRow } = item.position
    const size = OBJECT_SIZE_CELLS[item.size ?? 'S/M']
    const radius = (item.distance ?? 5) / 5
    const corner = item.burstCorner ?? 'top-left'
    const burstColumn = originColumn + (corner.endsWith('right') ? size : 0)
    const burstRow = originRow + (corner.startsWith('bottom') ? size : 0)
    const inFootprint = (row: number, column: number) => (
      row >= originRow && row < originRow + size && column >= originColumn && column < originColumn + size
    )
    if (areaEffect === 'Off') {
      if (outlineObjects) addOutline(originRow, originRow + size - 1, originColumn, originColumn + size - 1, inFootprint, item.color)
      continue
    }
    const orientation = areaEffect === 'Cone' ? CONE_ORIENTATIONS[getConeOrientation(item)] : null
    const direction = orientation && DIRECTIONS.find((entry) => entry.value === orientation.direction)!
    const coneColumn = originColumn + (orientation?.corner.endsWith('right') ? size : 0)
    const coneRow = originRow + (orientation?.corner.startsWith('bottom') ? size : 0)
    const lineCells = areaEffect === 'Line' ? getLineCells(item, cellSize, item.position, size) : null
    const inArea = (row: number, column: number) => {
      if (lineCells) return lineCells.has(`${row}-${column}`)
      if (direction) {
        const dx = column < coneColumn ? coneColumn - column : column - coneColumn + 1
        const dy = row < coneRow ? coneRow - row : row - coneRow + 1
        if ((direction.dx > 0 && column < coneColumn) || (direction.dx < 0 && column >= coneColumn)
          || (direction.dy > 0 && row < coneRow) || (direction.dy < 0 && row >= coneRow)) return false
        if (direction.dx !== 0 && direction.dy !== 0) {
          return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2) <= radius
        }
        const forward = direction.dx !== 0 ? dx : dy
        const lateral = direction.dx !== 0 ? dy : dx
        return lateral <= forward && forward + Math.floor(lateral / 2) <= radius
      }
      const dx = areaEffect === 'Burst'
        ? (column < burstColumn ? burstColumn - column : column - burstColumn + 1)
        : Math.max(originColumn - column, 0, column - (originColumn + size - 1))
      const dy = areaEffect === 'Burst'
        ? (row < burstRow ? burstRow - row : row - burstRow + 1)
        : Math.max(originRow - row, 0, row - (originRow + size - 1))
      // Every second diagonal costs an extra 5-foot cell.
      return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2) <= radius
    }

    const firstRow = areaEffect === 'Burst' ? burstRow - radius : originRow - radius
    const lastRow = areaEffect === 'Burst' ? burstRow + radius - 1 : originRow + size - 1 + radius
    const firstColumn = areaEffect === 'Burst' ? burstColumn - radius : originColumn - radius
    const lastColumn = areaEffect === 'Burst' ? burstColumn + radius - 1 : originColumn + size - 1 + radius
    addOutline(firstRow, lastRow, firstColumn, lastColumn, inArea, item.color, areaEffect === 'Line' || areaEffect === 'Cone' ? inFootprint : undefined)
    if (areaEffect !== 'Burst') {
      addOutline(originRow, originRow + size - 1, originColumn, originColumn + size - 1, inFootprint, item.color)
    }
  }
  return edges
}

function columnLabel(columnIndex: number) {
  let columnNumber = columnIndex + 1
  let label = ''
  while (columnNumber > 0) {
    const remainder = (columnNumber - 1) % 26
    label = String.fromCharCode(65 + remainder) + label
    columnNumber = Math.floor((columnNumber - 1) / 26)
  }
  return label
}

function CellSizeControl({ cellSize, onCellSizeChange }: GridSettings) {
  return (
    <div className="cell-size-control">
      <label htmlFor="cell-size">Cell size</label>
      <select id="cell-size" value={cellSize} onChange={(event) => onCellSizeChange(Number(event.target.value))}>
        {CELL_SIZES.map((size) => <option key={size} value={size}>{size} px</option>)}
      </select>
    </div>
  )
}

function ItemsPanel({
  items,
  selectedItemId,
  onSelectItem,
  onAddItem,
}: {
  items: EditorItem[]
  selectedItemId: string
  onSelectItem: (id: string) => void
  onAddItem: () => void
}) {
  return (
    <aside className="items-panel panel" aria-label="Items">
      <ul className="item-list" aria-label="Grid items">
        {items.map((item) => (
          <li key={item.id}>
            <button
              className="item-button"
              type="button"
              aria-pressed={item.id === selectedItemId}
              onClick={() => onSelectItem(item.id)}
            >
              <span
                className={`item-icon${item.type === 'object' ? ' object-item-icon' : ''}`}
                aria-hidden="true"
                style={item.type === 'object' ? { color: item.color } : undefined}
              >
                {item.type === 'grid' ? '▦' : '◆'}
              </span>
              <span className="item-name">{item.name}</span>
            </button>
          </li>
        ))}
        <li>
          <button className="add-item-button" type="button" aria-label="Add item" onClick={onAddItem}>+</button>
        </li>
      </ul>
    </aside>
  )
}

function GridProperties({
  sessionName,
  onSessionRename,
  cellSize,
  onCellSizeChange,
  displayObjectStyle,
  onDisplayObjectStyleChange,
}: GridSettings & {
  sessionName: string
  onSessionRename: (name: string) => void
  displayObjectStyle: DisplayObjectStyle
  onDisplayObjectStyleChange: (style: DisplayObjectStyle) => void
}) {
  return (
    <>
      <dl className="property-list session-properties">
        <div>
          <dt>Session</dt>
          <dd>
            <EditableName
              name={sessionName}
              inputLabel="Session name"
              editLabel="Edit session name"
              onSave={onSessionRename}
            />
          </dd>
        </div>
      </dl>
      <div className="property-group">
        <dl className="dimensions">
          <div><dt>Width</dt><dd>1280 <span>px</span></dd></div>
          <div><dt>Height</dt><dd>720 <span>px</span></dd></div>
        </dl>
      </div>
      <dl className="property-list">
        <div><dt>Aspect ratio</dt><dd>16:9</dd></div>
        <div><dt>Resolution</dt><dd>720p HD</dd></div>
      </dl>
      <div className="grid-settings">
        <CellSizeControl cellSize={cellSize} onCellSizeChange={onCellSizeChange} />
        <p className="panel-description">{CANVAS_WIDTH / cellSize} columns × {CANVAS_HEIGHT / cellSize} rows at original size</p>
        <div className="object-property-control">
          <label htmlFor="display-object-style">Objects on display</label>
          <select
            id="display-object-style"
            value={displayObjectStyle}
            onChange={(event) => {
              const style = DISPLAY_OBJECT_STYLES.find((option) => option === event.currentTarget.value)
              if (!style) throw new Error('Invalid display object style')
              onDisplayObjectStyleChange(style)
            }}
          >
            <option value="fill">Fill</option>
            <option value="outline">Outline</option>
          </select>
        </div>
      </div>
    </>
  )
}

function HoldToDeleteButton({ onDelete, kind }: { onDelete: () => void, kind: 'object' | 'session' }) {
  const [isHolding, setIsHolding] = useState(false)
  const holdTimer = useRef<number | null>(null)
  const holdStartedAt = useRef<number | null>(null)

  useEffect(() => () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
  }, [])

  const completeHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
    holdStartedAt.current = null
    setIsHolding(false)
    onDelete()
  }

  const startHold = () => {
    if (holdTimer.current !== null) return
    holdStartedAt.current = performance.now()
    setIsHolding(true)
    holdTimer.current = window.setTimeout(completeHold, 3000)
  }

  const cancelHold = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
    holdStartedAt.current = null
    setIsHolding(false)
  }

  const finishHold = () => {
    const startedAt = holdStartedAt.current
    cancelHold()
    if (startedAt !== null && performance.now() - startedAt >= 3000) onDelete()
  }

  return (
    <button
      className="delete-object-button"
      type="button"
      aria-label={`Hold for 3 seconds to delete this ${kind}`}
      title={`Hold for 3 seconds to delete this ${kind}`}
      data-holding={isHolding}
      onPointerDown={(event) => {
        if (event.button === 0) startHold()
      }}
      onPointerUp={finishHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onKeyDown={(event) => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault()
          if (!event.repeat) startHold()
        }
      }}
      onKeyUp={(event) => {
        if (event.key === ' ' || event.key === 'Enter') finishHold()
      }}
      onBlur={cancelHold}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 7h16M10 11v6m4-6v6M5 7l1 13h12l1-13M9 7V4h6v3" />
      </svg>
      {isHolding && <span className="delete-hold-progress" aria-hidden="true" onAnimationEnd={completeHold} />}
    </button>
  )
}

function EditableName({
  name,
  inputLabel,
  editLabel,
  onSave,
}: {
  name: string
  inputLabel: string
  editLabel: string
  onSave: (name: string) => void
}) {
  const [isEditingName, setIsEditingName] = useState(false)
  const [draftName, setDraftName] = useState(name)

  const saveName = () => {
    const updatedName = draftName.trim() || name
    setDraftName(updatedName)
    setIsEditingName(false)
    onSave(updatedName)
  }

  return (
    isEditingName ? (
      <input
        className="editable-name-input"
        type="text"
        aria-label={inputLabel}
        autoFocus
        maxLength={80}
        value={draftName}
        onChange={(event) => setDraftName(event.target.value)}
        onBlur={saveName}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    ) : (
      <button
        className="editable-name"
        type="button"
        aria-label={`${editLabel}: ${name}`}
        onClick={() => {
          setDraftName(name)
          setIsEditingName(true)
        }}
      >
        {name}
      </button>
    )
  )
}

function RotationControl({ kind, label, onRotate }: {
  kind: 'Cone' | 'Line'
  label: string
  onRotate: (step: number) => void
}) {
  return (
    <div className="rotation-control" role="group" aria-label={`${kind} direction`}>
      <span>{kind} direction</span>
      <div>
        <button type="button" aria-label={`Rotate ${kind.toLowerCase()} counterclockwise`} title="Rotate counterclockwise" onClick={() => onRotate(-1)}>↺</button>
        <button type="button" aria-label={`Rotate ${kind.toLowerCase()} clockwise`} title="Rotate clockwise" onClick={() => onRotate(1)}>↻</button>
      </div>
      <span className="direction-label" aria-live="polite">{label}</span>
    </div>
  )
}

function ObjectProperties({
  item,
  cellSize,
  onRename,
  onColorChange,
  onPropertiesChange,
}: {
  item: ObjectItem
  cellSize: number
  onRename: (id: string, name: string) => void
  onColorChange: (id: string, color: string) => void
  onPropertiesChange: (id: string, changes: Pick<ObjectItem, 'distance' | 'areaEffect' | 'size' | 'burstCorner' | 'coneDirection' | 'coneCorner' | 'lineAngle'>) => void
}) {
  const [isPaletteOpen, setIsPaletteOpen] = useState(false)
  const [distanceInput, setDistanceInput] = useState(String(item.distance ?? 5))
  const [distanceError, setDistanceError] = useState(false)
  const colorButtonRef = useRef<HTMLButtonElement>(null)
  const lineTemplates = useMemo(
    () => item.areaEffect === 'Line' ? getLineTemplates(item.distance ?? 5, cellSize) : [],
    [item.areaEffect, item.distance, cellSize],
  )

  const rotateCone = (step: number) => {
    const index = getConeOrientation(item)
    const orientation = CONE_ORIENTATIONS[(index + step + CONE_ORIENTATIONS.length) % CONE_ORIENTATIONS.length]
    onPropertiesChange(item.id, { coneDirection: orientation.direction, coneCorner: orientation.corner })
  }

  const rotateLine = (step: number) => {
    const current = getLineTemplate(item, lineTemplates)
    const index = lineTemplates.indexOf(current)
    const next = lineTemplates[(index + step + lineTemplates.length) % lineTemplates.length]
    onPropertiesChange(item.id, { lineAngle: next.angle })
  }

  return (
    <>
      <dl className="property-list item-properties">
        <div>
          <dt>Name</dt>
          <dd>
            <EditableName
              name={item.name}
              inputLabel="Item name"
              editLabel="Edit name"
              onSave={(name) => onRename(item.id, name)}
            />
          </dd>
        </div>
        <div>
          <dt>Position</dt>
          <dd>{item.position ? `${columnLabel(item.position.column)}${item.position.row + 1}` : 'Not placed'}</dd>
        </div>
      </dl>
      <div
        className="object-color-control"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setIsPaletteOpen(false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && isPaletteOpen) {
            setIsPaletteOpen(false)
            colorButtonRef.current?.focus()
          }
        }}
      >
        <span>Color</span>
        <button
          ref={colorButtonRef}
          type="button"
          className="color-picker-button"
          aria-label="Object color"
          aria-expanded={isPaletteOpen}
          aria-controls="object-color-palette"
          onClick={() => setIsPaletteOpen((open) => !open)}
        >
          <span style={{ backgroundColor: item.color }} />
        </button>
        {isPaletteOpen && (
          <div id="object-color-palette" className="color-palette" role="group" aria-label="Preset colors">
            {COLOR_PALETTE.map((row) => (
              <div className="color-palette-row" key={row[0]}>
                {row.map((color) => (
                  <button
                    className="color-swatch"
                    key={color}
                    type="button"
                    aria-label={`Color ${color}`}
                    aria-pressed={item.color.toLowerCase() === color}
                    title={color}
                    onClick={() => {
                      onColorChange(item.id, color)
                      setIsPaletteOpen(false)
                      colorButtonRef.current?.focus()
                    }}
                  >
                    <span style={{ backgroundColor: color }} />
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="object-property-control">
        <label htmlFor="object-distance">Distance</label>
        <input
          id="object-distance"
          type="number"
          min={5}
          step={5}
          value={distanceInput}
          aria-invalid={distanceError}
          aria-describedby={distanceError ? 'distance-error' : undefined}
          onChange={(event) => {
            const value = event.currentTarget.value
            const distance = event.currentTarget.valueAsNumber
            const valid = Number.isFinite(distance) && distance >= 5 && distance % 5 === 0
            setDistanceInput(value)
            setDistanceError(!valid)
            if (valid) onPropertiesChange(item.id, { distance })
          }}
        />
        {distanceError && <span id="distance-error" className="property-error" role="alert">Enter a multiple of 5, at least 5.</span>}
      </div>
      <fieldset className="area-effect-control">
        <legend>Area of effect</legend>
        <div className="area-effect-options">
          {AREA_EFFECTS.map((effect) => (
            <label key={effect}>
              <input
                className="visually-hidden"
                type="radio"
                name="area-effect"
                value={effect}
                checked={(item.areaEffect ?? 'Emanation') === effect}
                onChange={() => onPropertiesChange(item.id, { areaEffect: effect })}
              />
              <span>{effect}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {item.areaEffect === 'Burst' && (
        <fieldset className="area-effect-control">
          <legend>Burst corner</legend>
          <div className="area-effect-options burst-corner-options">
            {BURST_CORNERS.map((corner) => (
              <label key={corner.value}>
                <input
                  className="visually-hidden"
                  type="radio"
                  name="burst-corner"
                  value={corner.value}
                  checked={(item.burstCorner ?? 'top-left') === corner.value}
                  onChange={() => onPropertiesChange(item.id, { burstCorner: corner.value })}
                />
                <span>{corner.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {item.areaEffect === 'Cone' && (
        <RotationControl
          kind="Cone"
          label={`${DIRECTIONS.find((direction) => direction.value === CONE_ORIENTATIONS[getConeOrientation(item)].direction)!.label} · ${BURST_CORNERS.find((corner) => corner.value === CONE_ORIENTATIONS[getConeOrientation(item)].corner)!.label}`}
          onRotate={rotateCone}
        />
      )}
      {item.areaEffect === 'Line' && (
        <RotationControl
          kind="Line"
          label={`${Math.round(getLineTemplate(item, lineTemplates).angle * 100) / 100}° clockwise from north`}
          onRotate={rotateLine}
        />
      )}
      <div className="object-property-control">
        <label htmlFor="object-size">Size</label>
        <select
          id="object-size"
          value={item.size ?? 'S/M'}
          onChange={(event) => {
            const size = OBJECT_SIZES.find((option) => option === event.currentTarget.value)
            if (!size) throw new Error('Invalid object size')
            onPropertiesChange(item.id, { size })
          }}
        >
          {OBJECT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
        </select>
      </div>
    </>
  )
}

function EditorPage({
  session,
  isBusy,
  onUpdate,
  onSessionRename,
  onSessionDelete,
  displaySessionId,
  onSetDisplaySession,
}: {
  session: EditorSession
  isBusy: boolean
  onUpdate: (changes: SessionChanges) => void
  onSessionRename: (name: string) => void
  onSessionDelete: () => void
  displaySessionId: string | null
  onSetDisplaySession: () => void
}) {
  const { cellSize, items } = session
  const [selectedItemId, setSelectedItemId] = useState(() => {
    const id = objectIdFromPath()
    return id && items.some((item) => item.type === 'object' && item.id === id) ? id : 'grid'
  })
  const selectedItem = items.find((item) => item.id === selectedItemId)
  const columns = CANVAS_WIDTH / cellSize
  const rows = CANVAS_HEIGHT / cellSize

  const selectItem = useCallback((id: string) => {
    setSelectedItemId(id)
    setEditorPath(id === 'grid' ? null : id)
  }, [])

  useEffect(() => {
    const selectFromPath = () => {
      const id = objectIdFromPath()
      const object = items.find((item) => item.type === 'object' && item.id === id)
      setSelectedItemId(object?.id ?? 'grid')
      if (!object) setEditorPath(null, true)
    }
    selectFromPath()
    window.addEventListener('popstate', selectFromPath)
    return () => window.removeEventListener('popstate', selectFromPath)
  }, [items])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isBusy || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return

      if (event.key === 'PageUp' || event.key === 'PageDown') {
        if (items.length < 2) return
        const index = items.findIndex((item) => item.id === selectedItemId)
        if (index < 0) return
        const step = event.key === 'PageDown' ? 1 : -1
        event.preventDefault()
        selectItem(items[(index + step + items.length) % items.length].id)
        return
      }

      const direction = {
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
      }[event.key]
      if (!direction || selectedItem?.type !== 'object' || !selectedItem.position) return
      event.preventDefault()
      const [dx, dy] = direction
      const { column, row } = selectedItem.position
      const size = OBJECT_SIZE_CELLS[selectedItem.size ?? 'S/M']
      const nextColumn = column + dx
      const nextRow = row + dy
      if (nextColumn < 0 || nextRow < 0
        || (dx !== 0 && nextColumn + size > columns && nextColumn >= column)
        || (dy !== 0 && nextRow + size > rows && nextRow >= row)) return
      onUpdate({ items: items.map((item) => (
        item.id === selectedItem.id && item.type === 'object'
          ? { ...item, position: { column: nextColumn, row: nextRow } }
          : item
      )) })
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [columns, isBusy, items, onUpdate, rows, selectItem, selectedItem, selectedItemId])

  if (!selectedItem) throw new Error('Selected editor item was not found')

  const addObjectItem = () => {
    const item: ObjectItem = {
      id: randomObjectId(),
      name: 'object',
      type: 'object',
      color: randomColor(),
      position: null,
      visible: true,
      distance: 5,
      areaEffect: 'Emanation',
      size: 'S/M',
      burstCorner: 'top-left',
      coneDirection: 'north',
      coneCorner: 'top-left',
      lineDirection: 'north',
    }
    onUpdate({ items: [...items, item] })
    selectItem(item.id)
  }

  const renameItem = (id: string, name: string) => {
    onUpdate({ items: items.map((item) => item.id === id ? { ...item, name } : item) })
  }

  const changeItemColor = (id: string, color: string) => {
    onUpdate({ items: items.map((item) => (
      item.id === id && item.type === 'object' ? { ...item, color } : item
    )) })
  }

  const changeObjectProperties = (id: string, changes: Pick<ObjectItem, 'distance' | 'areaEffect' | 'size' | 'burstCorner' | 'coneDirection' | 'coneCorner' | 'lineAngle'>) => {
    onUpdate({ items: items.map((item) => (
      item.id === id && item.type === 'object' ? { ...item, ...changes } : item
    )) })
  }

  const placeObject = (id: string, column: number, row: number) => {
    onUpdate({ items: items.map((item) => (
      item.id === id && item.type === 'object' ? { ...item, position: { column, row } } : item
    )) })
  }

  const cellColors = getCellColors(items, cellSize)
  const onCellClick = selectedItem.type === 'object'
    ? (column: number, row: number) => placeObject(selectedItem.id, column, row)
    : undefined

  const deleteItem = (id: string) => {
    onUpdate({ items: items.filter((item) => item.id !== id) })
    if (selectedItemId === id) selectItem('grid')
  }

  return (
    <main className="editor-page" aria-busy={isBusy} inert={isBusy}>
      <div className="editor-layout">
        <ItemsPanel
          items={items}
          selectedItemId={selectedItemId}
          onSelectItem={selectItem}
          onAddItem={addObjectItem}
        />
        <section className="workspace panel" aria-label="Canvas preview">
          <div className="canvas-stage">
            <div className="responsive-canvas">
              <div
                className="grid-column-labels"
                aria-hidden="true"
                style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
              >
                {Array.from({ length: columns }, (_, column) => (
                  <span className="grid-coordinate-label" key={column}>{columnLabel(column)}</span>
                ))}
              </div>
              <div
                className="grid-row-labels"
                aria-hidden="true"
                style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
              >
                {Array.from({ length: rows }, (_, row) => (
                  <span className="grid-coordinate-label" key={row}>{row + 1}</span>
                ))}
              </div>
              <GridCanvas
                cellSize={cellSize}
                cellColors={cellColors}
                cellEdges={getAreaEdges(items, cellSize)}
                burstMarkers={getBurstMarkers(items, cellSize)}
                onCellClick={onCellClick}
                placementSize={selectedItem.type === 'object' ? OBJECT_SIZE_CELLS[selectedItem.size ?? 'S/M'] : undefined}
              />
            </div>
          </div>
          <footer className="workspace-footer"><span>1280 × 720 px</span><span>16:9 canvas</span></footer>
        </section>
        <aside className="properties-panel panel has-delete-button has-secondary-button" aria-label="Properties">
          {selectedItem.type === 'object' && (
            <>
              <button
                className="visibility-object-button"
                type="button"
                aria-label="Show object on display"
                aria-pressed={selectedItem.visible !== false}
                title={selectedItem.visible !== false ? 'Hide on display' : 'Show on display'}
                onClick={() => onUpdate({
                  items: items.map((item) => item.id === selectedItem.id && item.type === 'object'
                    ? { ...item, visible: item.visible === false }
                    : item),
                })}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                  {selectedItem.visible === false && <path d="M3 3l18 18" />}
                </svg>
              </button>
              <HoldToDeleteButton kind="object" onDelete={() => deleteItem(selectedItem.id)} />
            </>
          )}
          {selectedItem.type === 'grid' && (
            <>
              <button
                className="display-session-button"
                type="button"
                aria-label="Set session as active display"
                aria-pressed={displaySessionId === session.id}
                disabled={displaySessionId === null}
                title={displaySessionId === session.id ? 'Active display session' : 'Set as active display session'}
                onClick={onSetDisplaySession}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="13" rx="2" />
                  <path d="M8 21h8M12 17v4" />
                </svg>
              </button>
              <HoldToDeleteButton kind="session" onDelete={onSessionDelete} />
              <GridProperties
                sessionName={session.name}
                onSessionRename={onSessionRename}
                cellSize={cellSize}
                onCellSizeChange={(size) => onUpdate({ cellSize: size })}
                displayObjectStyle={session.displayObjectStyle ?? 'fill'}
                onDisplayObjectStyleChange={(style) => onUpdate({ displayObjectStyle: style })}
              />
            </>
          )}
          {selectedItem.type === 'object' && (
            <ObjectProperties
              key={selectedItem.id}
              item={selectedItem}
              cellSize={cellSize}
              onRename={renameItem}
              onColorChange={changeItemColor}
              onPropertiesChange={changeObjectProperties}
            />
          )}
        </aside>
      </div>
    </main>
  )
}

function EditorApp() {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [activeSession, setActiveSession] = useState<EditorSession | null>(null)
  const activeSessionRef = useRef<EditorSession | null>(null)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const saveTimer = useRef<number | null>(null)
  const revisionRef = useRef(0)
  const [revision, setRevision] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isSwitching, setIsSwitching] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [displaySessionId, setDisplaySessionId] = useState<string | null>(null)
  const [displayStatusError, setDisplayStatusError] = useState<string | null>(null)

  const enqueueSave = useCallback((session: EditorSession) => {
    const operation = saveQueue.current.catch(() => undefined).then(async () => {
      await apiRequest<EditorSession>(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: session.name, cellSize: session.cellSize, items: session.items, displayObjectStyle: session.displayObjectStyle }),
      })
    })
    saveQueue.current = operation
    return operation
  }, [])

  useEffect(() => {
    if (isSwitching) return
    let active = true
    let timer: number | undefined
    const refresh = async () => {
      try {
        const session = await apiRequest<EditorSession>('/api/display-session')
        if (active) {
          setDisplaySessionId(session.id)
          setDisplayStatusError(null)
        }
      } catch (error) {
        if (active) setDisplayStatusError(`Unable to load display session: ${getErrorMessage(error)}`)
      } finally {
        if (active) timer = window.setTimeout(refresh, 1000)
      }
    }
    void refresh()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [isSwitching])

  useEffect(() => {
    let isCurrent = true
    const loadInitialSession = async () => {
      try {
        const { sessions: availableSessions, session } = await loadSelectedSession()
        if (!isCurrent) return
        setSessions(availableSessions)
        activeSessionRef.current = session
        setActiveSession(session)
        setSaveStatus('Saved')
      } catch (error) {
        if (isCurrent) setErrorMessage(`Unable to load sessions: ${getErrorMessage(error)}`)
      } finally {
        if (isCurrent) setIsLoading(false)
      }
    }

    void loadInitialSession()
    return () => {
      isCurrent = false
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    }
  }, [])

  const updateActiveSession = (changes: SessionChanges) => {
    const currentSession = activeSessionRef.current
    if (!currentSession) throw new Error('Cannot update without an active session')
    const updatedSession = { ...currentSession, ...changes }
    activeSessionRef.current = updatedSession
    setActiveSession(updatedSession)
    if (changes.name !== undefined) {
      setSessions((currentSessions) => currentSessions.map((session) => (
        session.id === updatedSession.id ? { ...session, name: updatedSession.name } : session
      )))
    }
    revisionRef.current += 1
    setRevision(revisionRef.current)
    setSaveStatus('Unsaved changes')
    setErrorMessage(null)
  }

  useEffect(() => {
    if (!activeSession || isLoading || isSwitching || revision === 0) return
    const sessionSnapshot = activeSession
    const sessionRevision = revision
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      setSaveStatus('Saving…')
      void enqueueSave(sessionSnapshot).then(() => {
        if (activeSessionRef.current?.id === sessionSnapshot.id && revisionRef.current === sessionRevision) {
          setSaveStatus('Saved')
          setErrorMessage(null)
        }
      }).catch((error) => {
        if (activeSessionRef.current?.id === sessionSnapshot.id && revisionRef.current === sessionRevision) {
          setSaveStatus('Save failed')
          setErrorMessage(`Unable to save session: ${getErrorMessage(error)}`)
        }
      })
    }, 300)
    return () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current)
        saveTimer.current = null
      }
    }
  }, [activeSession, enqueueSave, isLoading, isSwitching, revision])

  const flushActiveSession = async () => {
    const currentSession = activeSessionRef.current
    if (!currentSession) return
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    setSaveStatus('Saving…')
    await enqueueSave(currentSession)
    if (activeSessionRef.current?.id === currentSession.id) setSaveStatus('Saved')
  }

  const switchSession = async (sessionId: string) => {
    if (isLoading || isSwitching || sessionId === activeSessionRef.current?.id) return
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      const session = await apiRequest<EditorSession>(`/api/sessions/${encodeURIComponent(sessionId)}`)
      localStorage.setItem(ACTIVE_SESSION_KEY, session.id)
      setEditorPath(null, true)
      activeSessionRef.current = session
      setActiveSession(session)
      revisionRef.current = 0
      setRevision(0)
      setSaveStatus('Saved')
    } catch (error) {
      setSaveStatus('Save failed')
      setErrorMessage(`Unable to switch sessions: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const createSession = async () => {
    if (isLoading || isSwitching) return
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      const session = await apiRequest<EditorSession>('/api/sessions', { method: 'POST' })
      localStorage.setItem(ACTIVE_SESSION_KEY, session.id)
      setEditorPath(null, true)
      setSessions((currentSessions) => [...currentSessions, {
        id: session.id,
        name: session.name,
        updatedAt: session.updatedAt,
      }])
      activeSessionRef.current = session
      setActiveSession(session)
      revisionRef.current = 0
      setRevision(0)
      setSaveStatus('Saved')
    } catch (error) {
      setSaveStatus('Save failed')
      setErrorMessage(`Unable to create session: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const deleteSession = async () => {
    const currentSession = activeSessionRef.current
    if (isLoading || isSwitching || !currentSession) return
    setIsSwitching(true)
    setErrorMessage(null)
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    try {
      try {
        await saveQueue.current
      } catch (error) {
        console.error('Unable to save session before deletion:', error)
      }
      const result = await apiRequest<{ sessions: SessionSummary[], session: EditorSession, displaySessionId: string }>(
        `/api/sessions/${encodeURIComponent(currentSession.id)}`,
        { method: 'DELETE' },
      )
      setSessions(result.sessions)
      setDisplaySessionId(result.displaySessionId)
      setEditorPath(null, true)
      activeSessionRef.current = result.session
      setActiveSession(result.session)
      revisionRef.current = 0
      setRevision(0)
      setSaveStatus('Saved')
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, result.session.id)
      } catch (error) {
        setErrorMessage(`Session deleted, but the selected session could not be remembered: ${getErrorMessage(error)}`)
      }
    } catch (error) {
      setErrorMessage(`Unable to delete session: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const setDisplaySession = async () => {
    const currentSession = activeSessionRef.current
    if (isLoading || isSwitching || !currentSession || currentSession.id === displaySessionId) return
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      const session = await apiRequest<EditorSession>('/api/display-session', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: currentSession.id }),
      })
      setDisplaySessionId(session.id)
      setDisplayStatusError(null)
    } catch (error) {
      setErrorMessage(`Unable to set display session: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const openDisplay = async (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (isLoading || isSwitching || !activeSessionRef.current) return
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionRef.current.id)
      window.location.assign('/')
    } catch (error) {
      setSaveStatus('Save failed')
      setErrorMessage(`Unable to open display: ${getErrorMessage(error)}`)
      setIsSwitching(false)
    }
  }

  const isBusy = isLoading || isSwitching
  return (
    <>
      <Navigation
        sessions={sessions}
        activeSessionId={activeSession?.id || ''}
        isBusy={isBusy}
        saveStatus={saveStatus}
        onSessionChange={switchSession}
        onCreateSession={createSession}
        onDisplay={openDisplay}
      />
      {errorMessage && (
        <p className="session-error" role="alert">{errorMessage}</p>
      )}
      {displayStatusError && (
        <p className="session-error" role="alert">{displayStatusError}</p>
      )}
      {isLoading && <p className="session-message">Loading sessions…</p>}
      {!isLoading && !activeSession && (
        <p className="session-error" role="alert">No session is available.</p>
      )}
      {activeSession && (
        <EditorPage
          key={activeSession.id}
          session={activeSession}
          isBusy={isSwitching}
          onUpdate={updateActiveSession}
          onSessionRename={(name) => updateActiveSession({ name })}
          onSessionDelete={deleteSession}
          displaySessionId={displaySessionId}
          onSetDisplaySession={setDisplaySession}
        />
      )}
    </>
  )
}

function DisplayApp() {
  const [session, setSession] = useState<EditorSession | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    const events = new EventSource('/api/display-events')
    events.onmessage = (event) => {
      let loaded: unknown
      try {
        loaded = JSON.parse(event.data)
      } catch {
        setErrorMessage('Unable to load display: the server sent invalid data')
        return
      }
      if (
        typeof loaded !== 'object' || loaded === null
        || !('id' in loaded) || typeof loaded.id !== 'string'
        || !('cellSize' in loaded) || typeof loaded.cellSize !== 'number'
        || !('items' in loaded) || !Array.isArray(loaded.items)
        || ('displayObjectStyle' in loaded && !DISPLAY_OBJECT_STYLES.some((style) => style === loaded.displayObjectStyle))
      ) {
        setErrorMessage('Unable to load display: the server sent invalid data')
        return
      }
      setSession(loaded as EditorSession)
      setErrorMessage(null)
    }
    events.onerror = () => {
      setErrorMessage('Display connection lost; reconnecting…')
    }
    return () => events.close()
  }, [])

  return (
    <>
      {session && (
        <GridCanvas
          cellSize={session.cellSize}
          cellColors={getCellColors(session.items, session.cellSize, true, session.displayObjectStyle)}
          cellEdges={getAreaEdges(session.items, session.cellSize, true, session.displayObjectStyle === 'outline')}
          burstMarkers={getBurstMarkers(session.items, session.cellSize, true)}
          fixed
        />
      )}
      {errorMessage && <p className="display-error" role="alert">{errorMessage}</p>}
      {!session && !errorMessage && <p className="session-message">Loading display…</p>}
    </>
  )
}

function App() {
  return isEditor
    ? <EditorApp />
    : <DisplayApp />
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root element')
createRoot(root).render(<StrictMode><App /></StrictMode>)
