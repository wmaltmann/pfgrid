import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

const isDisplay = window.location.pathname === '/display'
const isDm = window.location.pathname === '/dm'
const isController = window.location.pathname === '/controller'
const CANVAS_WIDTH = 1280
const CANVAS_HEIGHT = 720
const ACTIVE_SESSION_KEY = 'pfgrid.activeSessionId'
const AREA_EFFECTS = ['Off', 'Emanation', 'Burst', 'Torch', 'Cone', 'Line', 'Reach'] as const

// Torch originates like Burst, with a second outline at twice its distance.
function isBurstArea(effect: string | undefined) {
  return effect === 'Burst' || effect === 'Torch'
}

// Reach is only available to Player and NPC objects.
function areaEffectsFor(objectType: string | undefined): readonly typeof AREA_EFFECTS[number][] {
  return objectType === 'player' || objectType === 'npc' ? AREA_EFFECTS : AREA_EFFECTS.filter((effect) => effect !== 'Reach')
}
const DISPLAY_AREA_STYLES = ['fill', '75', '50', '25', 'outline'] as const
const DISPLAY_OBJECT_STYLES = DISPLAY_AREA_STYLES
const DISPLAY_GRID_STYLES = ['full', 'outline', 'corners', 'off'] as const
const MAX_GRID_DIMENSION = 8192
const DENSE_GRID_CELLS = 50_000
const OBJECT_TYPES = ['item', 'player', 'npc'] as const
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
function createReachHatchPattern(diagonals: number[]) {
  const lines = diagonals.map((diagonal) => [
    Math.max(0, diagonal - 100),
    Math.min(diagonal, 100),
    Math.min(diagonal, 100),
    Math.max(0, diagonal - 100),
  ] as const)
  return { lines, path: lines.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join('') }
}
const PREVIEW_REACH_HATCH = createReachHatchPattern([40, 80, 120, 160])
const DISPLAY_REACH_HATCH = createReachHatchPattern([50, 150])
const COLOR_PALETTE = [
  ['#8b5cf6', '#a855f7', '#d946ef', '#ec4899'],
  ['#6366f1', '#a78bfa', '#e879f9', '#f472b6', '#fb7185'],
  ['#4f46e5', '#818cf8', '#c084fc', '#f0abfc', '#fda4af', '#ef4444'],
  ['#1d4ed8', '#3b82f6', '#60a5fa', '#c4b5fd', '#fdba74', '#f97316', '#f59e0b'],
  ['#06b6d4', '#67e8f9', '#6ee7b7', '#a3e635', '#fde047', '#fbbf24'],
  ['#0e7490', '#14b8a6', '#34d399', '#84cc16', '#eab308'],
  ['#0f766e', '#10b981', '#22c55e', '#65a30d'],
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
type GridDimensions = {
  width: number
  height: number
  columns: number
  rows: number
  columnEdges: number[]
  rowEdges: number[]
}
type DisplayGridStyle = typeof DISPLAY_GRID_STYLES[number]
type DisplayAreaStyle = typeof DISPLAY_AREA_STYLES[number]
const DISPLAY_FILL_OPACITY: Record<DisplayAreaStyle, number> = { fill: 1, '75': 0.75, '50': 0.5, '25': 0.25, outline: 0 }

function colorBands(colors: string[]) {
  if (colors.length === 1) return `linear-gradient(${colors[0]}, ${colors[0]})`
  return `linear-gradient(to right, ${colors.map((color, index) => (
    `${color} ${index * 100 / colors.length}% ${(index + 1) * 100 / colors.length}%`
  )).join(', ')})`
}

function transparentColor(color: string, opacity: number) {
  const channels = [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16))
  return `rgba(${channels.join(', ')}, ${opacity})`
}

function gridCounts(grid: GridDimensions) {
  return { columns: grid.columns, rows: grid.rows }
}

function cellBox(grid: GridDimensions, column: number, row: number, columnSpan = 1, rowSpan = 1) {
  if (column < 0 || row < 0 || column + columnSpan > grid.columns || row + rowSpan > grid.rows) return null
  const x = grid.columnEdges[column]
  const y = grid.rowEdges[row]
  return { x, y, w: grid.columnEdges[column + columnSpan] - x, h: grid.rowEdges[row + rowSpan] - y }
}

function edgeIndex(edges: number[], value: number) {
  let low = 0
  let high = edges.length - 2
  if (high < 0 || value < edges[0] || value >= edges[edges.length - 1]) return -1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (edges[middle] <= value) low = middle
    else high = middle - 1
  }
  return low
}

function uniformEdges(count: number, size: number) {
  return Array.from({ length: count + 1 }, (_, index) => index * size)
}

function isStretchCurve(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.1 && value <= 3
}

// Cells widen with distance d from the display's horizontal center: a cell's width is
// cellWidth × (1 + stretch% × (d / halfWidth) ^ curve), reaching (100 + stretch)% at the
// maximum width's left and right edges. Curve 1 is linear; below 1 the stretch builds
// faster near the center and levels off toward the edges. Rows use the same functions
// with heights for vertical stretch.
// Must match gridColumnCount in server.js.
function gridColumnCount(maxWidth: number, cellWidth: number, stretch: number, curve = 1) {
  if (stretch === 0) return Math.floor(maxWidth / cellWidth)
  const k = stretch / 100
  if (curve === 1) return Math.floor(maxWidth * Math.log1p(k) / (cellWidth * k))
  // Simpson's rule for the integral of 1 / (1 + k u^curve) over u in [0, 1].
  const steps = 2000
  let sum = 0
  for (let index = 0; index <= steps; index += 1) {
    const weight = index === 0 || index === steps ? 1 : index % 2 ? 4 : 2
    sum += weight / (1 + k * Math.pow(index / steps, curve))
  }
  return Math.floor(maxWidth * (sum / (3 * steps)) / cellWidth)
}

function stretchedColumnEdges(maxWidth: number, cellWidth: number, stretch: number, columns: number, curve = 1) {
  if (stretch === 0) return uniformEdges(columns, cellWidth)
  const k = stretch / 100
  const half = maxWidth / 2
  let offset: (cells: number) => number
  if (curve === 1) {
    offset = (cells) => Math.sign(cells) * half / k * Math.expm1(Math.abs(cells) * cellWidth * k / half)
  } else {
    // Integrate dx/dcell = cellWidth × (1 + k (x / half)^curve) outward from the center with RK4,
    // recording the position at every half cell.
    const width = (x: number) => cellWidth * (1 + k * Math.pow(Math.max(0, x) / half, curve))
    const stepsPerHalfCell = 8
    const step = 0.5 / stepsPerHalfCell
    const halfCellOffsets = [0]
    let x = 0
    for (let halfCell = 1; halfCell <= columns; halfCell += 1) {
      for (let index = 0; index < stepsPerHalfCell; index += 1) {
        const a = width(x)
        const b = width(x + step * a / 2)
        const c = width(x + step * b / 2)
        const d = width(x + step * c)
        x += step * (a + 2 * b + 2 * c + d) / 6
      }
      halfCellOffsets.push(x)
    }
    offset = (cells) => Math.sign(cells) * halfCellOffsets[Math.round(Math.abs(cells) * 2)]
  }
  const center = offset(columns / 2)
  return Array.from({ length: columns + 1 }, (_, index) => Math.round(center + offset(index - columns / 2)))
}

function gridCoordinateLabels(grid: GridDimensions, context: CanvasRenderingContext2D) {
  const { columns, rows } = gridCounts(grid)
  const maxSize = grid.rowEdges[1] - grid.rowEdges[0] - 4
  context.font = `${maxSize}px Arial, sans-serif`
  const labels = [
    { text: 'A1', column: 0, row: 0 },
    ...Array.from({ length: columns - 1 }, (_, index) => ({ text: String(index + 2), column: index + 1, row: 0 })),
    ...Array.from({ length: rows - 1 }, (_, index) => ({ text: rowLabel(index + 1), column: 0, row: index + 1 })),
  ]
  const fontSize = labels.reduce((size, label) => {
    const cellWidth = grid.columnEdges[label.column + 1] - grid.columnEdges[label.column]
    const availableWidth = cellWidth - (label.text === 'A1' ? 4 : 2)
    return Math.min(size, maxSize * availableWidth / context.measureText(label.text).width)
  }, maxSize)
  return labels.map((label) => ({
    ...label,
    fontSize,
    x: (grid.columnEdges[label.column] + grid.columnEdges[label.column + 1]) / 2,
    y: (grid.rowEdges[label.row] + grid.rowEdges[label.row + 1]) / 2,
  }))
}

function displayGrid(session: EditorSession): GridDimensions {
  const { cellWidth, cellHeight } = session
  const maxWidth = session.gridWidth ?? CANVAS_WIDTH
  const stretch = session.displayCellStretch ?? 0
  const curve = session.displayCellStretchCurve ?? 1
  const verticalStretch = session.displayVerticalStretch ?? 0
  const verticalCurve = session.displayVerticalStretchCurve ?? 1
  const maxHeight = session.gridHeight ?? CANVAS_HEIGHT
  const columns = gridColumnCount(maxWidth, cellWidth, stretch, curve)
  const rows = gridColumnCount(maxHeight, cellHeight, verticalStretch, verticalCurve)
  const columnEdges = stretchedColumnEdges(maxWidth, cellWidth, stretch, columns, curve)
  const rowEdges = stretchedColumnEdges(maxHeight, cellHeight, verticalStretch, rows, verticalCurve)
  return { columns, rows, columnEdges, rowEdges, width: columnEdges[columns], height: rowEdges[rows] }
}

// Editor previews use the display's cell counts with square cells.
function previewGrid(session: EditorSession): GridDimensions {
  const { columns, rows } = displayGrid(session)
  const size = Math.min(session.cellWidth, session.cellHeight)
  return { columns, rows, columnEdges: uniformEdges(columns, size), rowEdges: uniformEdges(rows, size), width: columns * size, height: rows * size }
}

function gridTracks(edges: number[]) {
  const sizes = edges.slice(1).map((edge, index) => edge - edges[index])
  if (sizes.every((size) => size === sizes[0])) return `repeat(${sizes.length}, minmax(0, 1fr))`
  return sizes.map((size) => `minmax(0, ${size}fr)`).join(' ')
}

function objectIdFromLocation() {
  return new URLSearchParams(window.location.search).get('objectId')
}

function setEditorPath(objectId: string | null, replace = false) {
  const url = new URL(window.location.href)
  if (objectId) url.searchParams.set('objectId', objectId)
  else url.searchParams.delete('objectId')
  const path = `${url.pathname}${url.search}${url.hash}`
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` === path) return
  window.history[replace ? 'replaceState' : 'pushState'](null, '', path)
}

function AreaEdges({ edges, lineWidth }: { edges: CellEdges, lineWidth: number }) {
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
            strokeWidth={lineWidth}
            vectorEffect="non-scaling-stroke"
          />
        )
      }))}
    </svg>
  )
}

function Navigation({
  isPlayersView,
  sessions,
  activeSessionId,
  displaySessionId,
  isBusy,
  saveStatus,
  onSessionChange,
  onCreateSession,
  onImportSession,
  onExportSession,
  onViewNavigate,
  onDisplay,
}: {
  isPlayersView: boolean
  sessions: SessionSummary[]
  activeSessionId: string
  displaySessionId: string | null
  isBusy: boolean
  saveStatus: string
  onSessionChange: (sessionId: string) => void
  onCreateSession: () => void
  onImportSession: (file: File) => void
  onExportSession: () => void
  onViewNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  onDisplay: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const importInput = useRef<HTMLInputElement>(null)
  return (
    <header className="app-header">
      <a className="brand" href="/" aria-label="pfGRID home" onClick={onViewNavigate}>
        <span>pf<span className="brand-light">GRID</span></span>
      </a>
      <nav aria-label="Main navigation">
        <a href="/display" target="_blank" rel="noopener noreferrer" aria-current={isDisplay ? 'page' : undefined} onClick={onDisplay}>Display</a>
        <a href="/dm" aria-current={!isPlayersView ? 'page' : undefined} onClick={onViewNavigate}>DM</a>
        <a href="/" aria-current={isPlayersView && !isController ? 'page' : undefined} onClick={onViewNavigate}>Players</a>
        <a href="/controller" aria-current={isController ? 'page' : undefined} onClick={onViewNavigate}>Controller</a>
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
          {sessions.map((session) => (
            <option key={session.id} value={session.id}
              aria-label={session.id === displaySessionId ? `${session.name} (active display session)` : session.name}>
              {session.id === displaySessionId ? '🟣 ' : ''}{session.name}
            </option>
          ))}
        </select>
        <button
          className="create-session-button"
          type="button"
          aria-label="Create session"
          title="Create session"
          disabled={isBusy}
          onClick={onCreateSession}
        >
          Create Session
        </button>
        <button className="create-session-button" type="button" disabled={isBusy}
          onClick={() => importInput.current?.click()}>Import</button>
        <input ref={importInput} type="file" accept=".json,application/json" hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) onImportSession(file)
          }} />
        <button className="create-session-button" type="button" disabled={isBusy || !activeSessionId}
          onClick={onExportSession}>Export</button>
        <span className="session-save-status" role="status">{saveStatus}</span>
      </div>
    </header>
  )
}

function GridCanvas({
  grid,
  fixed = false,
  gridStyle = 'full',
  gridColor = '#ffffff',
  gridLineWidth = 1,
  outlineLineWidth = 3,
  showLabels = false,
  cellColors = {},
  objectOpacity = 1,
  areaColors = {},
  areaOpacity = 0,
  cellEdges = {},
  reachCells = {},
  reachLineWidth = 1,
  burstMarkers = {},
  notVisibleCells = [],
  onCellClick,
  placementSize = 1,
  selectedPosition,
}: {
  grid: GridDimensions
  fixed?: boolean
  gridStyle?: DisplayGridStyle
  gridColor?: string
  gridLineWidth?: number
  outlineLineWidth?: number
  showLabels?: boolean
  cellColors?: Record<string, string[]>
  objectOpacity?: number
  areaColors?: Record<string, AreaFill[]>
  areaOpacity?: number
  cellEdges?: Record<string, CellEdges>
  reachCells?: Record<string, string[]>
  reachLineWidth?: number
  burstMarkers?: Record<string, BurstMarker[]>
  notVisibleCells?: string[]
  onCellClick?: (column: number, row: number) => void
  placementSize?: number
  selectedPosition?: GridPosition | null
}) {
  const { width, height } = grid
  const { columns, rows } = gridCounts(grid)
  const appearance = fixed ? gridStyle : 'full'
  if (columns === 0 || rows === 0) return null
  if (columns * rows > DENSE_GRID_CELLS) {
    return <DenseGridCanvas grid={grid} fixed={fixed} gridStyle={appearance} gridColor={fixed ? gridColor : '#ffffff'}
      gridLineWidth={fixed ? gridLineWidth : 1} outlineLineWidth={fixed ? outlineLineWidth : 3}
      showLabels={showLabels} cellColors={cellColors} objectOpacity={objectOpacity}
      areaColors={areaColors} areaOpacity={areaOpacity} cellEdges={cellEdges}
      reachCells={reachCells} reachLineWidth={fixed ? reachLineWidth : 1}
      burstMarkers={burstMarkers} notVisibleCells={notVisibleCells}
      onCellClick={onCellClick} placementSize={placementSize} selectedPosition={selectedPosition} />
  }

  const labelContext = showLabels ? document.createElement('canvas').getContext('2d') : null
  if (showLabels && !labelContext) throw new Error('Unable to render grid labels')
  const labels = labelContext ? gridCoordinateLabels(grid, labelContext) : []
  const notVisibleCellSet = new Set(notVisibleCells)

  return (
    <table
      className={`grid-canvas grid-${appearance}${fixed ? ' display-table' : ''}`}
      aria-label={`${columns} columns by ${rows} rows of cells`}
      style={{
        gridTemplateColumns: gridTracks(grid.columnEdges),
        gridTemplateRows: gridTracks(grid.rowEdges),
        ...(fixed ? { width, height } : {}),
        '--grid-color': fixed ? gridColor : '#ffffff',
        '--grid-line-width': `${fixed ? gridLineWidth : 1}px`,
        '--grid-corner-width': `${grid.columnEdges[1]}px`,
        '--grid-corner-height': `${grid.rowEdges[1]}px`,
      } as CSSProperties}
    >
      {showLabels && (
        <caption className="display-grid-labels" aria-hidden="true">
          {labels.map(({ text, column, row, fontSize, x, y }) => (
            <span key={`${row}-${column}`} style={{ left: x, top: y, fontSize }}>{text}</span>
          ))}
        </caption>
      )}
      <tbody>
        {Array.from({ length: rows }, (_, row) => (
          <tr key={row}>
            {Array.from({ length: columns }, (_, column) => {
              const cellPosition = `${row}-${column}`
              const colors = cellColors[cellPosition]
              const objectFill = objectOpacity < 1 ? colors?.map((color) => transparentColor(color, objectOpacity)) : colors
              const areaFill = areaColors[cellPosition]
              const edges = cellEdges[cellPosition]
              const reaches = reachCells[cellPosition]
              const markers = burstMarkers[cellPosition]
              const isNotVisible = notVisibleCellSet.has(cellPosition)
              const canPlace = column + placementSize <= columns && row + placementSize <= rows
              return (
                <td
                  key={column}
                  className={[
                    onCellClick ? (canPlace ? 'interactive-cell' : 'unavailable-cell') : '',
                    edges || reaches || markers ? 'area-edge-cell' : '',
                    isNotVisible ? 'not-visible-cell' : '',
                  ].filter(Boolean).join(' ') || undefined}
                  role={onCellClick ? 'button' : undefined}
                  tabIndex={onCellClick ? (canPlace ? 0 : -1) : undefined}
                  aria-label={onCellClick ? `Cell ${cellLabel(column, row)}` : undefined}
                  aria-disabled={onCellClick && !canPlace ? true : undefined}
                  title={onCellClick && !canPlace ? 'Object does not fit at this position' : undefined}
                  style={areaFill?.length && areaOpacity > 0
                    ? { backgroundImage: [
                      ...(objectFill?.length ? [colorBands(objectFill)] : []),
                      colorBands(areaFill.map(({ color, opacity }) => transparentColor(color, areaOpacity * opacity))),
                    ].join(', ') }
                    : objectFill?.length === 1
                    ? { backgroundColor: objectFill[0] }
                    : objectFill?.length > 1
                      ? { backgroundImage: colorBands(objectFill) }
                      : undefined}
                  onClick={onCellClick && canPlace ? () => onCellClick(column, row) : undefined}
                  onKeyDown={onCellClick && canPlace ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onCellClick(column, row)
                    }
                  } : undefined}
                >
                  {isNotVisible && (
                    <svg className="not-visible-marker" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
                      <path d="m3 3 18 18" />
                    </svg>
                  )}
                  {reaches && (
                    <svg className="reach-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                      <defs>
                        <linearGradient id={`reach-${fixed ? 'display' : 'preview'}-${row}-${column}`}
                          x1="0" y1="0" x2="100" y2="0" gradientUnits="userSpaceOnUse">
                          {reaches.flatMap((color, index) => [
                            <stop key={`reach-start-${index}`} offset={`${index * 100 / reaches.length}%`} stopColor={color} />,
                            <stop key={`reach-end-${index}`} offset={`${(index + 1) * 100 / reaches.length}%`} stopColor={color} />,
                          ])}
                        </linearGradient>
                      </defs>
                      <path d={(fixed ? DISPLAY_REACH_HATCH : PREVIEW_REACH_HATCH).path} stroke={`url(#reach-${fixed ? 'display' : 'preview'}-${row}-${column})`}
                        strokeWidth={fixed ? reachLineWidth : 1} vectorEffect="non-scaling-stroke" />
                    </svg>
                  )}
                  {edges && <AreaEdges edges={edges} lineWidth={fixed ? outlineLineWidth : 3} />}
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

function DenseGridCanvas({
  grid, fixed, gridStyle, gridColor, gridLineWidth, outlineLineWidth, showLabels, cellColors, objectOpacity, areaColors, areaOpacity, cellEdges, reachCells, reachLineWidth, burstMarkers, notVisibleCells, onCellClick, placementSize, selectedPosition,
}: {
  grid: GridDimensions
  fixed: boolean
  gridStyle: DisplayGridStyle
  gridColor: string
  gridLineWidth: number
  outlineLineWidth: number
  showLabels: boolean
  cellColors: Record<string, string[]>
  objectOpacity: number
  areaColors: Record<string, AreaFill[]>
  areaOpacity: number
  cellEdges: Record<string, CellEdges>
  reachCells: Record<string, string[]>
  reachLineWidth: number
  burstMarkers: Record<string, BurstMarker[]>
  notVisibleCells: string[]
  onCellClick?: (column: number, row: number) => void
  placementSize: number
  selectedPosition?: GridPosition | null
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [cursor, setCursor] = useState({ column: 0, row: 0 })
  const [focused, setFocused] = useState(false)
  const { width, height, columnEdges, rowEdges } = grid
  const { columns, rows } = gridCounts(grid)
  const canPlace = (column: number, row: number) => (
    column >= 0 && row >= 0 && column + placementSize <= columns && row + placementSize <= rows
  )

  useEffect(() => {
    setCursor({ column: selectedPosition?.column ?? 0, row: selectedPosition?.row ?? 0 })
  }, [selectedPosition?.column, selectedPosition?.row])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Unable to render grid canvas')
    const keyBox = (key: string) => {
      const [row, column] = key.split('-').map(Number)
      return cellBox(grid, column, row)
    }
    const minCellSize = Math.min(
      ...columnEdges.slice(1).map((edge, index) => edge - columnEdges[index]),
      ...rowEdges.slice(1).map((edge, index) => edge - rowEdges[index]),
    )
    const draw = () => {
      const displayedWidth = canvas.getBoundingClientRect().width
      if (displayedWidth <= 0) return
      const scale = width / displayedWidth
      context.clearRect(0, 0, width, height)
      context.fillStyle = '#11141c'
      context.fillRect(0, 0, width, height)
      const fillBands = (cells: Record<string, string[]>) => {
        for (const [key, colors] of Object.entries(cells)) {
          const box = keyBox(key)
          if (!box) continue
          colors.forEach((color, index) => {
            context.fillStyle = color
            context.fillRect(box.x + index * box.w / colors.length, box.y, box.w / colors.length, box.h)
          })
        }
      }
      for (const [key, fills] of Object.entries(areaColors)) {
        const box = keyBox(key)
        if (!box) continue
        fills.forEach(({ color, opacity }, index) => {
          context.globalAlpha = areaOpacity * opacity
          context.fillStyle = color
          context.fillRect(box.x + index * box.w / fills.length, box.y, box.w / fills.length, box.h)
        })
      }
      context.globalAlpha = objectOpacity
      fillBands(cellColors)
      context.globalAlpha = 1
      context.lineWidth = reachLineWidth * (fixed ? 1 : scale)
      for (const [key, colors] of Object.entries(reachCells)) {
        const box = keyBox(key)
        if (!box) continue
        const { x, y, w: cellWidth, h: cellHeight } = box
        colors.forEach((color, index) => {
          context.save()
          context.beginPath()
          context.rect(x + index * cellWidth / colors.length, y, cellWidth / colors.length, cellHeight)
          context.clip()
          context.strokeStyle = color
          context.beginPath()
          for (const [x1, y1, x2, y2] of (fixed ? DISPLAY_REACH_HATCH : PREVIEW_REACH_HATCH).lines) {
            context.moveTo(x + x1 * cellWidth / 100, y + y1 * cellHeight / 100)
            context.lineTo(x + x2 * cellWidth / 100, y + y2 * cellHeight / 100)
          }
          context.stroke()
          context.restore()
        })
      }
      const lineWidth = gridLineWidth * (fixed ? 1 : scale)
      context.strokeStyle = gridColor
      context.fillStyle = gridColor
      context.lineWidth = lineWidth
      if (gridStyle === 'full') {
        if (lineWidth >= minCellSize) {
          context.fillRect(0, 0, width, height)
        } else {
          context.beginPath()
          for (const x of columnEdges.slice(1, -1)) { context.moveTo(x, 0); context.lineTo(x, height) }
          for (const y of rowEdges.slice(1, -1)) { context.moveTo(0, y); context.lineTo(width, y) }
          context.stroke()
        }
      } else if (gridStyle === 'corners') {
        const cornerWidths = [columnEdges[1], width - columnEdges[columns - 1]]
        const cornerHeights = [rowEdges[1], height - rowEdges[rows - 1]]
        cornerWidths.forEach((cornerWidth, index) => {
          const x = index === 0 ? 0 : width - cornerWidth
          context.fillRect(x, 0, cornerWidth, lineWidth)
          context.fillRect(x, height - lineWidth, cornerWidth, lineWidth)
        })
        cornerHeights.forEach((cornerHeight, index) => {
          const y = index === 0 ? 0 : height - cornerHeight
          context.fillRect(0, y, lineWidth, cornerHeight)
          context.fillRect(width - lineWidth, y, lineWidth, cornerHeight)
        })
      }
      if (gridStyle === 'full' || gridStyle === 'outline') {
        context.strokeRect(lineWidth / 2, lineWidth / 2, Math.max(0, width - lineWidth), Math.max(0, height - lineWidth))
      }
      context.lineWidth = fixed ? outlineLineWidth : 3 * scale
      for (const [key, edges] of Object.entries(cellEdges)) {
        const box = keyBox(key)
        if (!box) continue
        const { x, y, w, h } = box
        for (const [side] of EDGE_DIRECTIONS) {
          const colors = edges[side] ?? []
          colors.forEach((color, index) => {
            const start = index / colors.length
            const end = (index + 1) / colors.length
            const horizontal = side === 'top' || side === 'bottom'
            context.strokeStyle = color
            context.beginPath()
            context.moveTo(horizontal ? x + w * start : x + (side === 'right' ? w : 0), horizontal ? y + (side === 'bottom' ? h : 0) : y + h * start)
            context.lineTo(horizontal ? x + w * end : x + (side === 'right' ? w : 0), horizontal ? y + (side === 'bottom' ? h : 0) : y + h * end)
            context.stroke()
          })
        }
      }
      for (const [key, markers] of Object.entries(burstMarkers)) {
        const box = keyBox(key)
        if (!box) continue
        for (const marker of markers) {
          const x = box.x + box.w * marker.x / 100
          const y = box.y + box.h * marker.y / 100
          const radiusX = box.w * 0.175
          const radiusY = box.h * 0.175
          context.save()
          context.beginPath()
          context.ellipse(x, y, radiusX, radiusY, 0, 0, 2 * Math.PI)
          context.clip()
          marker.colors.forEach((color, index) => {
            context.fillStyle = color
            context.fillRect(x - radiusX + 2 * radiusX * index / marker.colors.length, y - radiusY, 2 * radiusX / marker.colors.length, 2 * radiusY)
          })
          context.restore()
        }
      }
      context.strokeStyle = '#000000'
      context.lineWidth = 2 * scale
      context.lineCap = 'round'
      context.lineJoin = 'round'
      for (const key of notVisibleCells) {
        const box = keyBox(key)
        if (!box) continue
        const centerX = box.x + box.w / 2
        const centerY = box.y + box.h / 2
        const halfWidth = box.w * 0.3
        const halfHeight = box.h * 0.3
        context.beginPath()
        context.moveTo(centerX - halfWidth, centerY)
        context.quadraticCurveTo(centerX, centerY - halfHeight, centerX + halfWidth, centerY)
        context.quadraticCurveTo(centerX, centerY + halfHeight, centerX - halfWidth, centerY)
        context.moveTo(centerX - halfWidth, centerY - halfHeight)
        context.lineTo(centerX + halfWidth, centerY + halfHeight)
        context.stroke()
      }
      if (showLabels) {
        const labels = gridCoordinateLabels(grid, context)
        context.lineWidth = 1.5
        context.lineJoin = 'round'
        context.strokeStyle = '#000000'
        context.fillStyle = '#ffffff'
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        for (const { text, fontSize, x, y } of labels) {
          context.font = `${fontSize}px Arial, sans-serif`
          context.strokeText(text, x, y)
          context.fillText(text, x, y)
        }
      }
      const cursorBox = focused && onCellClick && canPlace(cursor.column, cursor.row)
        ? cellBox(grid, cursor.column, cursor.row, placementSize, placementSize) : null
      if (cursorBox) {
        context.strokeStyle = '#a99aff'
        context.lineWidth = 2 * scale
        context.strokeRect(cursorBox.x, cursorBox.y, cursorBox.w, cursorBox.h)
      }
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [grid, width, height, columnEdges, rowEdges, columns, rows, fixed, gridStyle, gridColor, gridLineWidth, outlineLineWidth, showLabels, cellColors, objectOpacity, areaColors, areaOpacity, cellEdges, reachCells, reachLineWidth, burstMarkers, notVisibleCells, cursor, focused, onCellClick, placementSize])

  return (
    <canvas
      ref={canvasRef}
      className={`grid-canvas dense-grid${fixed ? ' display-table' : ''}`}
      width={width}
      height={height}
      style={fixed ? { width, height } : undefined}
      aria-label={onCellClick ? `Grid, cell ${cellLabel(cursor.column, cursor.row)}. ${selectedPosition ? 'Use arrow keys to move the object.' : 'Use arrow keys to select a cell and Enter to place the object.'}` : `${columns} columns by ${rows} rows of cells`}
      role={onCellClick ? 'button' : 'img'}
      tabIndex={onCellClick ? 0 : undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onClick={onCellClick ? (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const column = edgeIndex(columnEdges, (event.clientX - rect.left) / rect.width * width)
        const row = edgeIndex(rowEdges, (event.clientY - rect.top) / rect.height * height)
        if (canPlace(column, row)) { setCursor({ column, row }); onCellClick(column, row) }
      } : undefined}
      onKeyDown={onCellClick ? (event) => {
        const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key]
        if (direction) {
          if (selectedPosition) return
          event.preventDefault()
          event.stopPropagation()
          const column = cursor.column + direction[0]
          const row = cursor.row + direction[1]
          if (canPlace(column, row)) setCursor({ column, row })
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (canPlace(cursor.column, cursor.row)) onCellClick(cursor.column, cursor.row)
        }
      } : undefined}
    />
  )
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
  objectType?: typeof OBJECT_TYPES[number]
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

function getLineTemplates(distance: number, grid: GridDimensions): LineTemplate[] {
  const radius = distance / 5
  const { columns, rows } = gridCounts(grid)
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

function rotationChanges(item: ObjectItem, grid: GridDimensions, step: number) {
  if (item.areaEffect === 'Cone') {
    const index = getConeOrientation(item)
    const orientation = CONE_ORIENTATIONS[(index + step + CONE_ORIENTATIONS.length) % CONE_ORIENTATIONS.length]
    return { coneDirection: orientation.direction, coneCorner: orientation.corner }
  }
  const templates = getLineTemplates(item.distance ?? 5, grid)
  const index = templates.indexOf(getLineTemplate(item, templates))
  return { lineAngle: templates[(index + step + templates.length) % templates.length].angle }
}

function getLineCells(item: ObjectItem, grid: GridDimensions, position: GridPosition, size: number) {
  const template = getLineTemplate(item, getLineTemplates(item.distance ?? 5, grid))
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

function isPlayerMovable(item: EditorItem): item is ObjectItem {
  return item.type === 'object' && item.objectType !== 'npc'
}

// Objects already past the far edge may still move back toward the grid.
function stepPosition(item: ObjectItem, dx: number, dy: number, columns: number, rows: number) {
  if (!item.position) return null
  const { column, row } = item.position
  const size = OBJECT_SIZE_CELLS[item.size ?? 'S/M']
  const nextColumn = column + dx
  const nextRow = row + dy
  if (nextColumn < 0 || nextRow < 0
    || (dx !== 0 && nextColumn + size > columns && nextColumn >= column)
    || (dy !== 0 && nextRow + size > rows && nextRow >= row)) return null
  return { column: nextColumn, row: nextRow }
}

type SessionSummary = {
  id: string
  name: string
  updatedAt: string
}

type EditorSession = SessionSummary & {
  cellWidth: number
  cellHeight: number
  items: EditorItem[]
  displayObjectStyle?: DisplayObjectStyle
  displayAreaStyle?: DisplayAreaStyle
  gridWidth?: number
  gridHeight?: number
  displayCellStretch?: number
  displayCellStretchCurve?: number
  displayVerticalStretch?: number
  displayVerticalStretchCurve?: number
  displayGridStyle?: DisplayGridStyle
  displayGridColor?: string
  displayGridLineWidth?: number
  displayOutlineLineWidth?: number
  displayReachLineWidth?: number
  displayGridLabels?: boolean
  displaySelectedObject?: boolean
}

type SessionChanges = {
  name?: string
  cellWidth?: number
  cellHeight?: number
  items?: EditorItem[]
  displayObjectStyle?: DisplayObjectStyle
  displayAreaStyle?: DisplayAreaStyle
  gridWidth?: number
  gridHeight?: number
  displayCellStretch?: number
  displayCellStretchCurve?: number
  displayVerticalStretch?: number
  displayVerticalStretchCurve?: number
  displayGridStyle?: DisplayGridStyle
  displayGridColor?: string
  displayGridLineWidth?: number
  displayOutlineLineWidth?: number
  displayReachLineWidth?: number
  displayGridLabels?: boolean
  displaySelectedObject?: boolean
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

function getCellColors(items: EditorItem[], grid: GridDimensions, displayOnly = false, displayObjectStyle: DisplayObjectStyle = 'fill') {
  const { columns, rows } = gridCounts(grid)
  if (displayObjectStyle === 'outline') return {}
  return items.reduce<Record<string, string[]>>((colors, item) => {
    if (item.type === 'object' && item.position && !isBurstArea(item.areaEffect)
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

function getNotVisibleCells(items: EditorItem[], grid: GridDimensions) {
  const { columns, rows } = gridCounts(grid)
  return items.flatMap((item) => (
    item.type === 'object' && item.visible === false && item.position
      && item.position.column >= 0 && item.position.column < columns
      && item.position.row >= 0 && item.position.row < rows
      ? [`${item.position.row}-${item.position.column}`]
      : []
  ))
}

function getBurstMarkers(items: EditorItem[], grid: GridDimensions, displayOnly = false) {
  const { columns, rows } = gridCounts(grid)
  const markers: Record<string, BurstMarker[]> = {}
  if (columns === 0 || rows === 0) return markers
  for (const item of items) {
    if (item.type !== 'object' || !item.position || !isBurstArea(item.areaEffect) || (displayOnly && item.visible === false)) continue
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

type AreaFill = { color: string, opacity: number }

function getAreaGeometry(items: EditorItem[], grid: GridDimensions, displayOnly = false, outlineObjects = false, fillAreas = false) {
  const { columns, rows } = gridCounts(grid)
  const edges: Record<string, CellEdges> = {}
  const fills: Record<string, AreaFill[]> = {}

  const addOutline = (
    firstRow: number, lastRow: number, firstColumn: number, lastColumn: number,
    contains: (row: number, column: number) => boolean, color: string,
    omitNeighbor?: (row: number, column: number) => boolean,
    addFill?: (row: number, column: number) => void,
  ) => {
    for (let row = Math.max(0, firstRow); row <= Math.min(rows - 1, lastRow); row += 1) {
      for (let column = Math.max(0, firstColumn); column <= Math.min(columns - 1, lastColumn); column += 1) {
        if (!contains(row, column)) continue
        addFill?.(row, column)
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
    const areaEffect = item.areaEffect ?? 'Off'
    const { column: originColumn, row: originRow } = item.position
    const size = OBJECT_SIZE_CELLS[item.size ?? 'S/M']
    const radius = (item.distance ?? 5) / 5
    const corner = item.burstCorner ?? 'top-left'
    const burstColumn = originColumn + (corner.endsWith('right') ? size : 0)
    const burstRow = originRow + (corner.startsWith('bottom') ? size : 0)
    const inFootprint = (row: number, column: number) => (
      row >= originRow && row < originRow + size && column >= originColumn && column < originColumn + size
    )
    // Reach is drawn as hatching by getReachGeometry.
    if (areaEffect === 'Off' || areaEffect === 'Reach') {
      if (outlineObjects) addOutline(originRow, originRow + size - 1, originColumn, originColumn + size - 1, inFootprint, item.color)
      continue
    }
    const orientation = areaEffect === 'Cone' ? CONE_ORIENTATIONS[getConeOrientation(item)] : null
    const direction = orientation && DIRECTIONS.find((entry) => entry.value === orientation.direction)!
    const coneColumn = originColumn + (orientation?.corner.endsWith('right') ? size : 0)
    const coneRow = originRow + (orientation?.corner.startsWith('bottom') ? size : 0)
    const lineCells = areaEffect === 'Line' ? getLineCells(item, grid, item.position, size) : null
    const burst = isBurstArea(areaEffect)
    const inArea = (radius: number) => (row: number, column: number) => {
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
      const dx = burst
        ? (column < burstColumn ? burstColumn - column : column - burstColumn + 1)
        : Math.max(originColumn - column, 0, column - (originColumn + size - 1))
      const dy = burst
        ? (row < burstRow ? burstRow - row : row - burstRow + 1)
        : Math.max(originRow - row, 0, row - (originRow + size - 1))
      // Every second diagonal costs an extra 5-foot cell.
      return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2) <= radius
    }

    const filled = new Set<string>()
    const addFill = (opacity: number) => fillAreas ? (row: number, column: number) => {
      if (!burst && inFootprint(row, column)) return
      const key = `${row}-${column}`
      if (filled.has(key)) return
      filled.add(key)
      if (!fills[key]) fills[key] = []
      fills[key].push({ color: item.color, opacity })
    } : undefined
    // A Torch's outer ring fills at half the inner area's opacity; inner cells are not shaded twice.
    for (const ringRadius of areaEffect === 'Torch' ? [radius, radius * 2] : [radius]) {
      const firstRow = burst ? burstRow - ringRadius : originRow - ringRadius
      const lastRow = burst ? burstRow + ringRadius - 1 : originRow + size - 1 + ringRadius
      const firstColumn = burst ? burstColumn - ringRadius : originColumn - ringRadius
      const lastColumn = burst ? burstColumn + ringRadius - 1 : originColumn + size - 1 + ringRadius
      addOutline(firstRow, lastRow, firstColumn, lastColumn, inArea(ringRadius), item.color,
        areaEffect === 'Line' || areaEffect === 'Cone' ? inFootprint : undefined, addFill(ringRadius === radius ? 1 : 0.5))
    }
    if (!burst) {
      addOutline(originRow, originRow + size - 1, originColumn, originColumn + size - 1, inFootprint, item.color)
    }
  }
  return { edges, fills }
}

function getReachGeometry(items: EditorItem[], grid: GridDimensions, displayOnly = false) {
  const { columns, rows } = gridCounts(grid)
  const reaches: Record<string, string[]> = {}
  for (const item of items) {
    if (item.type !== 'object' || item.areaEffect !== 'Reach' || !item.position || (displayOnly && item.visible === false)) continue
    const { column: originColumn, row: originRow } = item.position
    const size = OBJECT_SIZE_CELLS[item.size ?? 'S/M']
    const radius = (item.distance ?? 5) / 5
    const inFootprint = (row: number, column: number) => (
      row >= originRow && row < originRow + size && column >= originColumn && column < originColumn + size
    )
    for (let row = Math.max(0, originRow - radius); row <= Math.min(rows - 1, originRow + size - 1 + radius); row += 1) {
      for (let column = Math.max(0, originColumn - radius); column <= Math.min(columns - 1, originColumn + size - 1 + radius); column += 1) {
        if (inFootprint(row, column)) continue
        const dx = Math.max(originColumn - column, 0, column - (originColumn + size - 1))
        const dy = Math.max(originRow - row, 0, row - (originRow + size - 1))
        if (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2) > radius) continue
        const key = `${row}-${column}`
        if (!reaches[key]) reaches[key] = []
        reaches[key].push(item.color)
      }
    }
  }
  return reaches
}

function rowLabel(rowIndex: number) {
  let rowNumber = rowIndex + 1
  let label = ''
  while (rowNumber > 0) {
    const remainder = (rowNumber - 1) % 26
    label = String.fromCharCode(65 + remainder) + label
    rowNumber = Math.floor((rowNumber - 1) / 26)
  }
  return label
}

function cellLabel(column: number, row: number) {
  return `${column + 1}${rowLabel(row)}`
}

function NumericGridControl({ id, label, value, validate, onChange, unit = 'px', step = 1 }: {
  id: string
  label: string
  value: number
  validate: (value: number) => string | null
  onChange: (value: number) => void
  unit?: string
  step?: number
}) {
  const [draft, setDraft] = useState(String(value))
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setDraft(String(value)); setError(null) }, [value])
  const commit = () => {
    const number = draft.trim() === '' ? NaN : Number(draft)
    if (number === value) { setError(null); return }
    const message = validate(number)
    setError(message)
    if (!message && number !== value) onChange(number)
  }
  return (
    <div className="object-property-control">
      <label htmlFor={id}>{label}{unit && ` (${unit})`}</label>
      <input id={id} type="number" step={step} value={draft} aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      {error && <span id={`${id}-error`} className="property-error" role="alert">{error}</span>}
    </div>
  )
}

function ItemsPanel({
  items,
  selectedItemId,
  onSelectItem,
  onAddItem,
  onReorder,
  showAddItem = true,
  allowReorder = true,
  isItemSelectable = () => true,
}: {
  items: EditorItem[]
  selectedItemId: string
  onSelectItem: (id: string) => void
  onAddItem: () => void
  onReorder: (sourceId: string, targetId: string | null, after: boolean) => void
  showAddItem?: boolean
  allowReorder?: boolean
  isItemSelectable?: (item: EditorItem) => boolean
}) {
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string | null, after: boolean } | null>(null)
  const dropAfter = (event: DragEvent<HTMLLIElement>, item: EditorItem | null) => {
    if (!item || item.type === 'grid') return true
    const bounds = event.currentTarget.getBoundingClientRect()
    return event.clientX >= bounds.left + bounds.width / 2
  }
  const dragOver = (event: DragEvent<HTMLLIElement>, item: EditorItem | null) => {
    if (!draggedId) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const id = item?.id ?? null
    const after = dropAfter(event, item)
    setDropTarget((current) => current?.id === id && current.after === after ? current : { id, after })
  }
  const drop = (event: DragEvent<HTMLLIElement>, item: EditorItem | null) => {
    if (!draggedId) return
    event.preventDefault()
    onReorder(draggedId, item?.id ?? null, dropAfter(event, item))
    setDraggedId(null)
    setDropTarget(null)
  }
  const dragLeave = (event: DragEvent<HTMLLIElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null)
  }

  return (
    <aside className="items-panel panel" aria-label="Items">
      <ul className="item-list" aria-label="Grid items">
        {items.map((item, index) => (
          <li
            key={item.id}
            draggable={allowReorder && item.type === 'object'}
            className={[
              draggedId === item.id ? 'item-dragging' : '',
              dropTarget?.id === item.id ? (dropTarget.after ? 'item-drop-after' : 'item-drop-before') : '',
            ].filter(Boolean).join(' ') || undefined}
            onDragStart={allowReorder && item.type === 'object' ? (event) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', item.id)
              setDraggedId(item.id)
            } : undefined}
            onDragOver={(event) => dragOver(event, item)}
            onDragLeave={dragLeave}
            onDrop={(event) => drop(event, item)}
            onDragEnd={() => { setDraggedId(null); setDropTarget(null) }}
          >
            <button
              className="item-button"
              type="button"
              disabled={!isItemSelectable(item)}
              aria-pressed={isItemSelectable(item) && item.id === selectedItemId}
              aria-keyshortcuts={allowReorder && item.type === 'object' ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
              title={allowReorder && item.type === 'object' ? 'Drag to reorder, or use Alt+Left/Right' : undefined}
              onClick={() => { if (isItemSelectable(item)) onSelectItem(item.id) }}
              onKeyDown={allowReorder && item.type === 'object' ? (event) => {
                if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                  || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
                event.preventDefault()
                const next = event.key === 'ArrowLeft' ? items[index - 1] : items[index + 1]
                if (next?.type === 'object') onReorder(item.id, next.id, event.key === 'ArrowRight')
              } : undefined}
            >
              <span
                className={`item-icon${item.type === 'object' ? ' object-item-icon' : ''}`}
                aria-hidden="true"
                style={item.type === 'object' ? { color: item.color } : undefined}
              >
                {item.type === 'grid'
                  ? '▦'
                  : item.objectType === 'player'
                    ? <svg viewBox="0 0 16 16"><circle cx="8" cy="4.5" r="2.5" /><path d="M3 14c.2-3.1 1.8-4.7 5-4.7s4.8 1.6 5 4.7z" /></svg>
                    : item.objectType === 'npc'
                      ? <svg viewBox="0 0 16 16"><rect x="1.5" y="2" width="13" height="9.5" rx="1.5" /><path d="M6 14h4M8 11.5V14" /></svg>
                      : <svg viewBox="0 0 16 16"><path d="m2 4.5 6-3 6 3v7l-6 3-6-3z" /><path d="m2 4.5 6 3 6-3M8 7.5v7" /></svg>}
              </span>
              <span className="item-name">{item.name}</span>
              {allowReorder && item.type === 'object' && (
                <span className="item-drag-handle" aria-hidden="true">
                  <svg viewBox="0 0 12 16">
                    <circle cx="3" cy="3" r="1.25" />
                    <circle cx="9" cy="3" r="1.25" />
                    <circle cx="3" cy="8" r="1.25" />
                    <circle cx="9" cy="8" r="1.25" />
                    <circle cx="3" cy="13" r="1.25" />
                    <circle cx="9" cy="13" r="1.25" />
                  </svg>
                </span>
              )}
            </button>
          </li>
        ))}
        {showAddItem && (
          <li
            className={dropTarget && dropTarget.id === null ? 'item-drop-before' : undefined}
            onDragOver={(event) => dragOver(event, null)}
            onDragLeave={dragLeave}
            onDrop={(event) => drop(event, null)}
          >
            <button className="add-item-button" type="button" aria-label="Add item" onClick={onAddItem}>+</button>
          </li>
        )}
      </ul>
    </aside>
  )
}

function GridProperties({
  session,
  grid,
  onSessionRename,
  onUpdate,
}: {
  session: EditorSession
  grid: GridDimensions
  onSessionRename: (name: string) => void
  onUpdate: (changes: SessionChanges) => void
}) {
  const validateDimension = (value: number) => Number.isInteger(value) && value >= 1 && value <= MAX_GRID_DIMENSION
    ? null : `Enter a whole number from 1 to ${MAX_GRID_DIMENSION}.`
  const validateCellSize = (value: number) => Number.isInteger(value) && value >= 10 && value <= 70
    ? null : 'Enter a whole number from 10 to 70.'
  const { columns, rows } = gridCounts(grid)
  return (
    <>
      <dl className="property-list session-properties">
        <div>
          <dt>Session</dt>
          <dd>
            <EditableName
              name={session.name}
              inputLabel="Session name"
              editLabel="Edit session name"
              onSave={onSessionRename}
            />
          </dd>
        </div>
      </dl>
      <div className="grid-settings">
        <NumericGridControl id="grid-width" label="Maximum width" value={session.gridWidth ?? CANVAS_WIDTH}
          validate={validateDimension} onChange={(value) => onUpdate({ gridWidth: value })} />
        <NumericGridControl id="grid-height" label="Maximum height" value={session.gridHeight ?? CANVAS_HEIGHT}
          validate={validateDimension} onChange={(value) => onUpdate({ gridHeight: value })} />
        <NumericGridControl id="cell-width" label="Cell width" value={session.cellWidth}
          validate={validateCellSize} onChange={(value) => onUpdate({ cellWidth: value })} />
        <NumericGridControl id="cell-height" label="Cell height" value={session.cellHeight}
          validate={validateCellSize} onChange={(value) => onUpdate({ cellHeight: value })} />
        <p className="panel-description">{columns} columns × {rows} rows · {grid.width} × {grid.height} px on display
          {(columns === 0 || rows === 0) && ' · No complete cells fit in the maximum dimensions.'}</p>
      </div>
      <fieldset className="display-settings">
        <legend>Display only</legend>
        <NumericGridControl id="display-cell-stretch" label="Horizontal edge stretch" unit="%" value={session.displayCellStretch ?? 0}
          validate={(value) => Number.isInteger(value) && value >= 0 && value <= 100 ? null : 'Enter a whole number from 0 to 100.'}
          onChange={(value) => onUpdate({ displayCellStretch: value })} />
        <NumericGridControl id="display-cell-stretch-curve" label="Horizontal stretch curve" unit="" step={0.05}
          value={session.displayCellStretchCurve ?? 1}
          validate={(value) => isStretchCurve(value) ? null : 'Enter a number from 0.1 to 3 (1 is linear).'}
          onChange={(value) => onUpdate({ displayCellStretchCurve: value })} />
        <NumericGridControl id="display-vertical-stretch" label="Vertical edge stretch" unit="%" value={session.displayVerticalStretch ?? 0}
          validate={(value) => Number.isInteger(value) && value >= 0 && value <= 100 ? null : 'Enter a whole number from 0 to 100.'}
          onChange={(value) => onUpdate({ displayVerticalStretch: value })} />
        <NumericGridControl id="display-vertical-stretch-curve" label="Vertical stretch curve" unit="" step={0.05}
          value={session.displayVerticalStretchCurve ?? 1}
          validate={(value) => isStretchCurve(value) ? null : 'Enter a number from 0.1 to 3 (1 is linear).'}
          onChange={(value) => onUpdate({ displayVerticalStretchCurve: value })} />
        <div className="object-property-control">
          <label htmlFor="display-object-style">Objects on display</label>
          <select
            id="display-object-style"
            value={session.displayObjectStyle ?? 'fill'}
            onChange={(event) => {
              const style = DISPLAY_OBJECT_STYLES.find((option) => option === event.currentTarget.value)
              if (!style) throw new Error('Invalid display object style')
              onUpdate({ displayObjectStyle: style })
            }}
          >
            <option value="fill">Fill</option>
            <option value="75">75%</option>
            <option value="50">50%</option>
            <option value="25">25%</option>
            <option value="outline">Outline</option>
          </select>
        </div>
        <div className="object-property-control">
          <label htmlFor="display-area-style">Area effects on display</label>
          <select id="display-area-style" value={session.displayAreaStyle ?? 'outline'} onChange={(event) => {
            const style = DISPLAY_AREA_STYLES.find((option) => option === event.currentTarget.value)
            if (!style) throw new Error('Invalid display area style')
            onUpdate({ displayAreaStyle: style })
          }}>
            <option value="fill">Fill</option>
            <option value="75">75%</option>
            <option value="50">50%</option>
            <option value="25">25%</option>
            <option value="outline">Outline</option>
          </select>
        </div>
        <NumericGridControl id="display-outline-line-width" label="Outline line width" value={session.displayOutlineLineWidth ?? 3}
          validate={(value) => Number.isInteger(value) && value >= 1 && value <= 10 ? null : 'Enter a whole number from 1 to 10.'}
          onChange={(value) => onUpdate({ displayOutlineLineWidth: value })} />
        <NumericGridControl id="display-reach-line-width" label="Reach line width" value={session.displayReachLineWidth ?? 1}
          validate={(value) => Number.isInteger(value) && value >= 1 && value <= 10 ? null : 'Enter a whole number from 1 to 10.'}
          onChange={(value) => onUpdate({ displayReachLineWidth: value })} />
        <div className="object-property-control">
          <label htmlFor="display-grid-style">Grid display</label>
          <select id="display-grid-style" value={session.displayGridStyle ?? 'full'} onChange={(event) => {
            const style = DISPLAY_GRID_STYLES.find((option) => option === event.currentTarget.value)
            if (!style) throw new Error('Invalid display grid style')
            onUpdate({ displayGridStyle: style })
          }}>
            <option value="full">Full grid</option>
            <option value="outline">Outline</option>
            <option value="corners">Corners</option>
            <option value="off">Off</option>
          </select>
        </div>
        <div className="object-property-control">
          <label htmlFor="display-grid-color">Grid color</label>
          <input id="display-grid-color" className="grid-color-input" type="color"
            value={session.displayGridColor ?? '#ffffff'} onChange={(event) => onUpdate({ displayGridColor: event.currentTarget.value })} />
        </div>
        <NumericGridControl id="display-grid-line-width" label="Grid line width" value={session.displayGridLineWidth ?? 1}
          validate={(value) => Number.isInteger(value) && value >= 1 && value <= 10 ? null : 'Enter a whole number from 1 to 10.'}
          onChange={(value) => onUpdate({ displayGridLineWidth: value })} />
        <label className="display-label-toggle">
          <input type="checkbox" checked={session.displayGridLabels ?? false}
            onChange={(event) => onUpdate({ displayGridLabels: event.currentTarget.checked })} />
          Show grid coordinates
        </label>
        <label className="display-label-toggle">
          <input type="checkbox" checked={session.displaySelectedObject ?? false}
            onChange={(event) => onUpdate({ displaySelectedObject: event.currentTarget.checked })} />
          Show red X on selected object
        </label>
      </fieldset>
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
  grid,
  canChangeObjectType,
  onRename,
  onColorChange,
  onPropertiesChange,
}: {
  item: ObjectItem
  grid: GridDimensions
  canChangeObjectType: boolean
  onRename: (id: string, name: string) => void
  onColorChange: (id: string, color: string) => void
  onPropertiesChange: (id: string, changes: Pick<ObjectItem, 'objectType' | 'distance' | 'areaEffect' | 'size' | 'burstCorner' | 'coneDirection' | 'coneCorner' | 'lineAngle'>) => void
}) {
  const [isPaletteOpen, setIsPaletteOpen] = useState(false)
  const [distanceInput, setDistanceInput] = useState(String(item.distance ?? 5))
  const [distanceError, setDistanceError] = useState(false)
  const colorButtonRef = useRef<HTMLButtonElement>(null)
  const lineTemplates = useMemo(
    () => item.areaEffect === 'Line' ? getLineTemplates(item.distance ?? 5, grid) : [],
    [item.areaEffect, item.distance, grid.columns, grid.rows],
  )

  const rotate = (step: number) => onPropertiesChange(item.id, rotationChanges(item, grid, step))

  return (
    <div className="object-properties-layout">
      <fieldset className="property-section object-properties-section">
        <legend>Object</legend>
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
            <dd>{item.position ? cellLabel(item.position.column, item.position.row) : 'Not placed'}</dd>
          </div>
        </dl>
        {canChangeObjectType && (
          <div className="object-property-control">
            <label htmlFor="object-type">Object type</label>
            <select
              id="object-type"
              value={item.objectType ?? 'item'}
              onChange={(event) => {
                const objectType = OBJECT_TYPES.find((option) => option === event.currentTarget.value)
                if (!objectType) throw new Error('Invalid object type')
                onPropertiesChange(item.id, objectType === 'item' && item.areaEffect === 'Reach'
                  ? { objectType, areaEffect: 'Off' }
                  : { objectType })
              }}
            >
              <option value="item">Item</option>
              <option value="player">Player</option>
              <option value="npc">NPC</option>
            </select>
          </div>
        )}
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
      </fieldset>
      <fieldset className="property-section area-effect-section">
        <legend>Area of effect</legend>
        <div className="object-property-control">
          <label htmlFor="object-distance">Area of effect distance</label>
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
        <div className="area-effect-options" role="group" aria-label="Area of effect type">
          {areaEffectsFor(item.objectType).map((effect) => (
            <label key={effect}>
              <input
                className="visually-hidden"
                type="radio"
                name="area-effect"
                value={effect}
                checked={(item.areaEffect ?? 'Off') === effect}
                onChange={() => onPropertiesChange(item.id, { areaEffect: effect })}
              />
              <span>{effect}</span>
            </label>
          ))}
        </div>
        {isBurstArea(item.areaEffect) && (
          <fieldset className="area-effect-control">
            <legend>{item.areaEffect} corner</legend>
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
            onRotate={rotate}
          />
        )}
        {item.areaEffect === 'Line' && (
          <RotationControl
            kind="Line"
            label={`${Math.round(getLineTemplate(item, lineTemplates).angle * 100) / 100}° clockwise from north`}
            onRotate={rotate}
          />
        )}
      </fieldset>
    </div>
  )
}

function EditorPage({
  playersView,
  session,
  isBusy,
  onUpdate,
  onSessionRename,
  onSessionDelete,
  displaySessionId,
  onSetDisplaySession,
  onLaunchPiDisplay,
}: {
  playersView: boolean
  session: EditorSession
  isBusy: boolean
  onUpdate: (changes: SessionChanges) => void
  onSessionRename: (name: string) => void
  onSessionDelete: () => void
  displaySessionId: string | null
  onSetDisplaySession: () => void
  onLaunchPiDisplay: () => void
}) {
  const { items } = session
  const grid = previewGrid(session)
  const gridOnDisplay = displayGrid(session)
  const pageItems = useMemo(
    () => playersView
      ? items.filter((item): item is ObjectItem => isPlayerMovable(item) && item.visible !== false)
      : items,
    [items, playersView],
  )
  const listItems = useMemo(
    () => playersView
      ? items.filter((item): item is ObjectItem => item.type === 'object' && item.visible !== false)
      : items,
    [items, playersView],
  )
  const [selectedItemId, setSelectedItemId] = useState(() => {
    const id = objectIdFromLocation()
    if (id && pageItems.some((item) => item.type === 'object' && item.id === id)) return id
    return playersView ? pageItems[0]?.id ?? '' : 'grid'
  })
  const selectedItem = pageItems.find((item) => item.id === selectedItemId)
  const { columns, rows } = gridCounts(grid)
  const selectionQueue = useRef<Promise<void>>(Promise.resolve())
  const [selectionError, setSelectionError] = useState<string | null>(null)

  useEffect(() => {
    if (playersView || !selectedItemId) return
    let active = true
    const operation = selectionQueue.current.catch(() => undefined).then(async () => {
      await apiRequest(`/api/sessions/${encodeURIComponent(session.id)}/selection`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: selectedItemId === 'grid' ? null : selectedItemId }),
      })
    })
    selectionQueue.current = operation
    void operation.then(() => {
      if (active) setSelectionError(null)
    }).catch((error) => {
      if (active) setSelectionError(`Unable to update display selection: ${getErrorMessage(error)}`)
    })
    return () => { active = false }
  }, [playersView, session.id, selectedItemId])

  const selectItem = useCallback((id: string) => {
    setSelectedItemId(id)
    setEditorPath(id === 'grid' ? null : id)
  }, [])

  useEffect(() => {
    const selectFromLocation = () => {
      const id = objectIdFromLocation()
      const object = pageItems.find((item) => item.type === 'object' && item.id === id)
      setSelectedItemId(object?.id ?? (playersView ? pageItems[0]?.id ?? '' : 'grid'))
      if (!object && !playersView) setEditorPath(null, true)
    }
    selectFromLocation()
    window.addEventListener('popstate', selectFromLocation)
    return () => window.removeEventListener('popstate', selectFromLocation)
  }, [pageItems, playersView])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isBusy || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return

      if (event.key === 'PageUp' || event.key === 'PageDown') {
        if (pageItems.length < 2) return
        const index = pageItems.findIndex((item) => item.id === selectedItemId)
        if (index < 0) return
        const step = event.key === 'PageDown' ? 1 : -1
        event.preventDefault()
        selectItem(pageItems[(index + step + pageItems.length) % pageItems.length].id)
        return
      }

      if (selectedItem?.type === 'object') {
        if (event.key === 'Insert') {
          event.preventDefault()
          const effects = areaEffectsFor(selectedItem.objectType)
          const index = effects.indexOf(selectedItem.areaEffect ?? 'Off')
          const areaEffect = effects[(index + 1) % effects.length]
          onUpdate({ items: items.map((item) => item.id === selectedItem.id ? { ...selectedItem, areaEffect } : item) })
          return
        }
        if ((event.key === 'Home' || event.key === 'End')
          && (selectedItem.areaEffect === 'Cone' || selectedItem.areaEffect === 'Line')) {
          event.preventDefault()
          const changes = rotationChanges(selectedItem, grid, event.key === 'Home' ? -1 : 1)
          onUpdate({ items: items.map((item) => item.id === selectedItem.id ? { ...selectedItem, ...changes } : item) })
          return
        }
      }

      const direction = {
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
      }[event.key]
      if (!direction || selectedItem?.type !== 'object' || !selectedItem.position) return
      event.preventDefault()
      const position = stepPosition(selectedItem, direction[0], direction[1], columns, rows)
      if (!position) return
      onUpdate({ items: items.map((item) => (
        item.id === selectedItem.id && item.type === 'object' ? { ...item, position } : item
      )) })
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [columns, rows, isBusy, onUpdate, pageItems, selectItem, selectedItem, selectedItemId])

  if (!selectedItem) {
    if (!playersView) throw new Error('Selected editor item was not found')
    return (
      <main className="editor-page">
        <div className="editor-layout">
          <ItemsPanel
            items={listItems}
            selectedItemId=""
            onSelectItem={selectItem}
            onAddItem={() => {}}
            onReorder={() => {}}
            showAddItem={false}
            allowReorder={false}
            isItemSelectable={isPlayerMovable}
          />
          <section className="workspace panel">
            <p className="empty-players-message">No visible players or items yet. Show a Player or Item object in DM.</p>
          </section>
        </div>
      </main>
    )
  }

  const addObjectItem = () => {
    const item: ObjectItem = {
      id: randomObjectId(),
      name: 'object',
      type: 'object',
      color: randomColor(),
      position: null,
      objectType: 'item',
      visible: false,
      distance: 5,
      areaEffect: 'Off',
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

  const changeObjectProperties = (id: string, changes: Pick<ObjectItem, 'objectType' | 'distance' | 'areaEffect' | 'size' | 'burstCorner' | 'coneDirection' | 'coneCorner' | 'lineAngle'>) => {
    onUpdate({ items: items.map((item) => (
      item.id === id && item.type === 'object' ? { ...item, ...changes } : item
    )) })
  }

  const placeObject = (id: string, column: number, row: number) => {
    onUpdate({ items: items.map((item) => (
      item.id === id && item.type === 'object' ? { ...item, position: { column, row } } : item
    )) })
  }

  const canvasItems = playersView
    ? items.filter((item): item is ObjectItem => item.type === 'object' && item.visible !== false)
    : items
  const cellColors = getCellColors(canvasItems, grid)
  const reachCells = getReachGeometry(canvasItems, grid)
  const columnStep = Math.max(1, Math.ceil(columns / 100))
  const rowStep = Math.max(1, Math.ceil(rows / 100))
  const onCellClick = selectedItem.type === 'object'
    ? (column: number, row: number) => placeObject(selectedItem.id, column, row)
    : undefined

  const deleteItem = (id: string) => {
    onUpdate({ items: items.filter((item) => item.id !== id) })
    if (selectedItemId === id) selectItem(playersView ? pageItems.find((item) => item.id !== id)?.id ?? '' : 'grid')
  }

  const reorderItems = (sourceId: string, targetId: string | null, after: boolean) => {
    const sourceIndex = items.findIndex((item) => item.id === sourceId && item.type === 'object')
    if (sourceIndex < 0 || sourceId === targetId) return
    const reordered = items.slice()
    const [source] = reordered.splice(sourceIndex, 1)
    const targetIndex = targetId === null ? reordered.length : reordered.findIndex((item) => item.id === targetId)
    if (targetIndex < 0) return
    const insertionIndex = targetId === null ? targetIndex : Math.max(1, targetIndex + (after ? 1 : 0))
    reordered.splice(insertionIndex, 0, source)
    if (reordered.every((item, index) => item.id === items[index].id)) return
    onUpdate({ items: reordered })
  }

  return (
    <main className="editor-page" aria-busy={isBusy} inert={isBusy}>
      {selectionError && <p className="session-error" role="alert">{selectionError}</p>}
      <div className="editor-layout">
        <ItemsPanel
          items={listItems}
          selectedItemId={selectedItemId}
          onSelectItem={selectItem}
          onAddItem={addObjectItem}
          onReorder={reorderItems}
          showAddItem={!playersView}
          allowReorder={!playersView}
          isItemSelectable={(item) => !playersView || isPlayerMovable(item)}
        />
        <section className="workspace panel" aria-label="Canvas preview">
          <div className="canvas-stage">
            {columns > 0 && rows > 0 ? <div className="responsive-canvas" style={{ aspectRatio: `${grid.width} / ${grid.height}`, '--canvas-ratio': grid.width / grid.height } as CSSProperties}>
              <div
                className="grid-column-labels"
                aria-hidden="true"
              >
                {Array.from({ length: Math.ceil(columns / columnStep) }, (_, index) => {
                  const column = index * columnStep
                  return <span className="grid-coordinate-label" key={column} style={{
                    position: 'absolute', top: 0, bottom: 0, left: `${column / columns * 100}%`,
                    width: `${Math.min(columnStep, columns - column) / columns * 100}%`,
                  }}>{column + 1}</span>
                })}
              </div>
              <div
                className="grid-row-labels"
                aria-hidden="true"
              >
                {Array.from({ length: Math.ceil(rows / rowStep) }, (_, index) => {
                  const row = index * rowStep
                  return <span className="grid-coordinate-label" key={row} style={{
                    position: 'absolute', left: 0, right: 0, top: `${row / rows * 100}%`,
                    height: `${Math.min(rowStep, rows - row) / rows * 100}%`,
                  }}>{rowLabel(row)}</span>
                })}
              </div>
              <GridCanvas
                grid={grid}
                cellColors={cellColors}
                cellEdges={getAreaGeometry(canvasItems, grid).edges}
                reachCells={reachCells}
                burstMarkers={getBurstMarkers(canvasItems, grid)}
                notVisibleCells={getNotVisibleCells(canvasItems, grid)}
                onCellClick={onCellClick}
                placementSize={selectedItem.type === 'object' ? OBJECT_SIZE_CELLS[selectedItem.size ?? 'S/M'] : undefined}
                selectedPosition={selectedItem.type === 'object' ? selectedItem.position : undefined}
              />
            </div> : <p className="panel-description">No complete cells fit in the maximum dimensions.</p>}
          </div>
          <footer className="workspace-footer"><span>{gridOnDisplay.width} × {gridOnDisplay.height} px on display</span><span>{columns} × {rows} cells</span></footer>
        </section>
        <aside className={`properties-panel panel has-delete-button${playersView ? '' : ' has-secondary-button'}${selectedItem.type === 'grid' ? ' has-tertiary-button' : ''}`} aria-label="Properties">
          {selectedItem.type === 'object' && (
            <>
              {!playersView && (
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
              )}
              <HoldToDeleteButton kind="object" onDelete={() => deleteItem(selectedItem.id)} />
            </>
          )}
          {selectedItem.type === 'grid' && (
            <>
              <button
                className="launch-display-button"
                type="button"
                aria-label="Open full-screen display on Pi"
                title="Open full-screen display on Pi"
                disabled={isBusy}
                onClick={onLaunchPiDisplay}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
                </svg>
              </button>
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
                session={session}
                grid={gridOnDisplay}
                onSessionRename={onSessionRename}
                onUpdate={onUpdate}
              />
            </>
          )}
          {selectedItem.type === 'object' && (
            <ObjectProperties
              key={selectedItem.id}
              item={selectedItem}
              grid={grid}
              canChangeObjectType={!playersView}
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

function ControllerPage({ session, isBusy, onUpdate }: { session: EditorSession, isBusy: boolean, onUpdate: (changes: SessionChanges) => void }) {
  // Hidden objects stay listed so they can be shown again from here.
  const selectableItems = useMemo(() => session.items.filter(isPlayerMovable), [session.items])
  const [selectedItemId, setSelectedItemId] = useState(() => {
    const id = objectIdFromLocation()
    return selectableItems.some((item) => item.id === id) ? id ?? '' : selectableItems[0]?.id ?? ''
  })

  useEffect(() => {
    const selectFromLocation = () => {
      const id = objectIdFromLocation()
      setSelectedItemId(selectableItems.some((item) => item.id === id) ? id ?? '' : selectableItems[0]?.id ?? '')
    }
    selectFromLocation()
    window.addEventListener('popstate', selectFromLocation)
    return () => window.removeEventListener('popstate', selectFromLocation)
  }, [selectableItems])

  const selectItem = (id: string) => {
    setSelectedItemId(id)
    setEditorPath(id)
  }

  useEffect(() => {
    document.querySelector('.controller-page .item-button[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [selectedItemId])

  const selectedItem = selectableItems.find((item) => item.id === selectedItemId)
  const grid = previewGrid(session)
  const { columns, rows } = gridCounts(grid)
  const updateSelected = (changes: Partial<ObjectItem>) => {
    if (!selectedItem) return
    onUpdate({ items: session.items.map((item) => item.id === selectedItem.id && item.type === 'object' ? { ...item, ...changes } : item) })
  }
  const areaEffect = selectedItem?.areaEffect ?? 'Off'
  const changeType = () => {
    const effects = areaEffectsFor(selectedItem?.objectType)
    updateSelected({ areaEffect: effects[(effects.indexOf(areaEffect) + 1) % effects.length] })
  }
  const distance = selectedItem?.distance ?? 5
  const setDistance = (value: number) => updateSelected({ distance: value })
  const canRotate = areaEffect === 'Cone' || areaEffect === 'Line' || isBurstArea(areaEffect)
  const burstCorner = selectedItem?.burstCorner ?? 'top-left'
  const rotate = (step: number) => {
    if (!selectedItem) return
    if (!isBurstArea(areaEffect)) return updateSelected(rotationChanges(selectedItem, grid, step))
    const clockwise = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const
    updateSelected({ burstCorner: clockwise[(clockwise.indexOf(burstCorner) + step + clockwise.length) % clockwise.length] })
  }
  const isHidden = selectedItem?.visible === false
  const arrowRef = useRef<HTMLButtonElement | null>(null)
  const [arrowSize, setArrowSize] = useState<number>()
  useEffect(() => {
    const arrow = arrowRef.current
    if (!arrow) return
    const observer = new ResizeObserver(() => setArrowSize(arrow.getBoundingClientRect().width))
    observer.observe(arrow)
    return () => observer.disconnect()
  }, [])
  const icon = (path: string) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
  const directions = [
    { label: 'Up', dx: 0, dy: -1, area: 'up', path: 'M12 5v14M5 12l7-7 7 7' },
    { label: 'Left', dx: -1, dy: 0, area: 'left', path: 'M5 12h14M12 5l-7 7 7 7' },
    { label: 'Right', dx: 1, dy: 0, area: 'right', path: 'M19 12H5M12 5l7 7-7 7' },
    { label: 'Down', dx: 0, dy: 1, area: 'down', path: 'M12 19V5M5 12l7 7 7-7' },
  ]

  return (
    <main className="controller-page" aria-busy={isBusy} inert={isBusy}>
      <ItemsPanel
        items={selectableItems}
        selectedItemId={selectedItemId}
        onSelectItem={selectItem}
        onAddItem={() => {}}
        onReorder={() => {}}
        showAddItem={false}
        allowReorder={false}
      />
      <section className="controller-pad panel" aria-label="Controller">
        <div className="controller-aoe">
          <p className="controller-aoe-readout" aria-live="polite">
            <span className="controller-aoe-label">Area of effect</span>
            <span className="controller-aoe-type">{selectedItem ? areaEffect : '—'}</span>
            {selectedItem && areaEffect !== 'Off' && <span className="controller-aoe-distance">{distance} ft</span>}
            {selectedItem && isBurstArea(areaEffect) && (
              <span className="controller-aoe-distance">{BURST_CORNERS.find((corner) => corner.value === burstCorner)?.label}</span>
            )}
          </p>
          <button className="controller-aoe-button" type="button" disabled={!selectedItem} onClick={changeType}
            style={arrowSize ? { width: arrowSize, height: arrowSize, fontSize: Math.min(22, Math.max(11, arrowSize * 0.2)) } : undefined}>
            Change type
          </button>
        </div>
        <div className="controller-grid-area">
          <div className="controller-grid">
            <button ref={arrowRef} className="controller-button" type="button" style={{ gridArea: 'minus' }} aria-label="Decrease distance" title="Decrease distance"
              disabled={!selectedItem || areaEffect === 'Off' || distance <= 5} onClick={() => setDistance(distance - 5)}>
              {icon('M5 12h14')}
            </button>
            <button className="controller-button" type="button" style={{ gridArea: 'plus' }} aria-label="Increase distance" title="Increase distance"
              disabled={!selectedItem || areaEffect === 'Off'} onClick={() => setDistance(distance + 5)}>
              {icon('M5 12h14M12 5v14')}
            </button>
            {directions.map(({ label, dx, dy, area, path }) => {
              const position = selectedItem ? stepPosition(selectedItem, dx, dy, columns, rows) : null
              return (
                <button key={area} className="controller-button" type="button" style={{ gridArea: area }}
                  aria-label={`Move ${label.toLowerCase()}`} title={label} disabled={!position}
                  onClick={() => { if (position) updateSelected({ position }) }}>
                  {icon(path)}
                </button>
              )
            })}
            <button className="controller-button controller-visibility-button" type="button" style={{ gridArea: 'show' }}
              aria-label="Show object on display" aria-pressed={!!selectedItem && !isHidden} title={isHidden ? 'Show' : 'Hide'}
              disabled={!selectedItem} onClick={() => updateSelected({ visible: isHidden })}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
                {isHidden && <path d="M3 3l18 18" />}
              </svg>
            </button>
            <button className="controller-button" type="button" style={{ gridArea: 'ccw' }} aria-label="Rotate counterclockwise" title="Rotate counterclockwise"
              disabled={!selectedItem || !canRotate} onClick={() => rotate(-1)}>
              {icon('M4 4v5h5M4.6 9A8 8 0 1 1 4 13')}
            </button>
            <button className="controller-button" type="button" style={{ gridArea: 'cw' }} aria-label="Rotate clockwise" title="Rotate clockwise"
              disabled={!selectedItem || !canRotate} onClick={() => rotate(1)}>
              {icon('M20 4v5h-5M19.4 9A8 8 0 1 0 20 13')}
            </button>
          </div>
        </div>
        {!selectedItem && <p className="controller-message">No Player or Item objects yet.</p>}
        {selectedItem && !selectedItem.position && (
          <p className="controller-message">Place {selectedItem.name} on the grid to move it.</p>
        )}
      </section>
    </main>
  )
}

function EditorApp({ playersView }: { playersView: boolean }) {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [activeSession, setActiveSession] = useState<EditorSession | null>(null)
  const activeSessionRef = useRef<EditorSession | null>(null)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const saveTimer = useRef<number | null>(null)
  const revisionRef = useRef(0)
  const savedRevisionRef = useRef(0)
  const [revision, setRevision] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isSwitching, setIsSwitching] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [displaySessionId, setDisplaySessionId] = useState<string | null>(null)
  const [displayStatusError, setDisplayStatusError] = useState<string | null>(null)
  const [piDisplayStatus, setPiDisplayStatus] = useState<string | null>(null)

  const enqueueSave = useCallback((session: EditorSession) => {
    const operation = saveQueue.current.catch(() => undefined).then(async () => {
      await apiRequest<EditorSession>(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: session.name, cellWidth: session.cellWidth, cellHeight: session.cellHeight, items: session.items,
          gridWidth: session.gridWidth, gridHeight: session.gridHeight, displayCellStretch: session.displayCellStretch,
          displayCellStretchCurve: session.displayCellStretchCurve,
          displayVerticalStretch: session.displayVerticalStretch,
          displayVerticalStretchCurve: session.displayVerticalStretchCurve,
          displayObjectStyle: session.displayObjectStyle, displayAreaStyle: session.displayAreaStyle, displayGridStyle: session.displayGridStyle,
          displayGridColor: session.displayGridColor, displayGridLineWidth: session.displayGridLineWidth,
          displayOutlineLineWidth: session.displayOutlineLineWidth,
          displayReachLineWidth: session.displayReachLineWidth,
          displayGridLabels: session.displayGridLabels,
          displaySelectedObject: session.displaySelectedObject,
        }),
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
        const { sessions: availableSessions, session } = isController
          ? { sessions: [], session: await apiRequest<EditorSession>('/api/display-session') }
          : await loadSelectedSession()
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
    if (!activeSession || isLoading || isSwitching || revision === savedRevisionRef.current) return
    const sessionSnapshot = activeSession
    const sessionRevision = revision
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      setSaveStatus('Saving…')
      void enqueueSave(sessionSnapshot).then(() => {
        if (activeSessionRef.current?.id === sessionSnapshot.id) {
          savedRevisionRef.current = Math.max(savedRevisionRef.current, sessionRevision)
        }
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

  const activeSessionId = activeSession?.id
  useEffect(() => {
    if (!activeSessionId || isLoading) return
    // Pick up changes saved from other pages (for example the controller) when there are no local edits pending.
    const events = new EventSource(`/api/sessions/${encodeURIComponent(activeSessionId)}/events`)
    events.onmessage = (event) => {
      let remote: EditorSession
      try {
        remote = JSON.parse(event.data)
      } catch {
        return
      }
      const current = activeSessionRef.current
      if (!current || remote.id !== current.id || remote.updatedAt === current.updatedAt) return
      if (revisionRef.current !== savedRevisionRef.current || saveTimer.current !== null) return
      activeSessionRef.current = remote
      setActiveSession(remote)
      setSessions((currentSessions) => currentSessions.map((session) => (
        session.id === remote.id ? { ...session, name: remote.name, updatedAt: remote.updatedAt } : session
      )))
    }
    return () => events.close()
  }, [activeSessionId, isLoading])

  const flushActiveSession = async () => {
    const currentSession = activeSessionRef.current
    if (!currentSession) return
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    setSaveStatus('Saving…')
    try {
      const flushedRevision = revisionRef.current
      await enqueueSave(currentSession)
      if (activeSessionRef.current?.id === currentSession.id) {
        savedRevisionRef.current = Math.max(savedRevisionRef.current, flushedRevision)
        setSaveStatus('Saved')
      }
    } catch (error) {
      setSaveStatus('Save failed')
      throw error
    }
  }

  const navigateView = async (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (isLoading || isSwitching || !activeSessionRef.current) return
    const path = event.currentTarget.pathname
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      window.location.assign(path)
    } catch (error) {
      setIsSwitching(false)
      setErrorMessage(`Unable to save session before changing views: ${getErrorMessage(error)}`)
    }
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
      savedRevisionRef.current = 0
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
      savedRevisionRef.current = 0
      setRevision(0)
      setSaveStatus('Saved')
    } catch (error) {
      setSaveStatus('Save failed')
      setErrorMessage(`Unable to create session: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const importSession = async (file: File) => {
    if (isLoading || isSwitching) return
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      const contents: unknown = JSON.parse(await file.text())
      await flushActiveSession()
      const session = await apiRequest<EditorSession>('/api/sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(contents),
      })
      setEditorPath(null, true)
      setSessions((currentSessions) => [...currentSessions, {
        id: session.id, name: session.name, updatedAt: session.updatedAt,
      }])
      activeSessionRef.current = session
      setActiveSession(session)
      revisionRef.current = 0
      savedRevisionRef.current = 0
      setRevision(0)
      setSaveStatus('Saved')
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, session.id)
      } catch (error) {
        setErrorMessage(`Session imported, but the selected session could not be remembered: ${getErrorMessage(error)}`)
      }
    } catch (error) {
      setErrorMessage(`Unable to import session: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const exportSession = async () => {
    if (isLoading || isSwitching || !activeSessionRef.current) return
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      const current = activeSessionRef.current
      if (!current) throw new Error('No session is available')
      const session = await apiRequest<EditorSession>(`/api/sessions/${encodeURIComponent(current.id)}`)
      const url = URL.createObjectURL(new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${session.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/g, '') || 'session'}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setErrorMessage(`Unable to export session: ${getErrorMessage(error)}`)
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
      savedRevisionRef.current = 0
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
    const displayWindow = window.open('about:blank', '_blank')
    if (!displayWindow) {
      setErrorMessage('Unable to open display: allow pop-ups for this site.')
      return
    }
    displayWindow.opener = null
    setIsSwitching(true)
    setErrorMessage(null)
    try {
      await flushActiveSession()
      localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionRef.current.id)
      if (displayWindow.closed) throw new Error('The display tab was closed')
      displayWindow.location.replace('/display')
    } catch (error) {
      displayWindow.close()
      setErrorMessage(`Unable to open display: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const launchPiDisplay = async () => {
    if (isLoading || isSwitching || !activeSessionRef.current) return
    setIsSwitching(true)
    setErrorMessage(null)
    setPiDisplayStatus(null)
    try {
      try {
        await flushActiveSession()
      } catch (error) {
        setSaveStatus('Save failed')
        throw error
      }
      await apiRequest('/api/pi-display-launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      setPiDisplayStatus('Full-screen display launched on the Pi.')
    } catch (error) {
      setErrorMessage(`Unable to open full-screen display: ${getErrorMessage(error)}`)
    } finally {
      setIsSwitching(false)
    }
  }

  const isBusy = isLoading || isSwitching
  return (
    <>
      {!isController && <Navigation
        isPlayersView={playersView}
        sessions={sessions}
        activeSessionId={activeSession?.id || ''}
        displaySessionId={displaySessionId}
        isBusy={isBusy}
        saveStatus={saveStatus}
        onSessionChange={switchSession}
        onCreateSession={createSession}
        onImportSession={importSession}
        onExportSession={exportSession}
        onViewNavigate={navigateView}
        onDisplay={openDisplay}
      />}
      {errorMessage && (
        <p className="session-error" role="alert">{errorMessage}</p>
      )}
      {displayStatusError && (
        <p className="session-error" role="alert">{displayStatusError}</p>
      )}
      {piDisplayStatus && <p className="session-message" role="status">{piDisplayStatus}</p>}
      {isLoading && <p className="session-message">Loading sessions…</p>}
      {!isLoading && !activeSession && (
        <p className="session-error" role="alert">No session is available.</p>
      )}
      {activeSession && isController && (
        <ControllerPage key={activeSession.id} session={activeSession} isBusy={isSwitching} onUpdate={updateActiveSession} />
      )}
      {activeSession && !isController && (
        <EditorPage
          key={activeSession.id}
          playersView={playersView}
          session={activeSession}
          isBusy={isSwitching}
          onUpdate={updateActiveSession}
          onSessionRename={(name) => updateActiveSession({ name })}
          onSessionDelete={deleteSession}
          displaySessionId={displaySessionId}
          onSetDisplaySession={setDisplaySession}
          onLaunchPiDisplay={launchPiDisplay}
        />
      )}
    </>
  )
}

function DisplayApp() {
  const isCellSize = (value: unknown) => typeof value === 'number' && Number.isInteger(value)
    && ((value >= 10 && value <= 70) || value === 8 || value === 80)
  const [session, setSession] = useState<(EditorSession & { selectedObjectId?: string | null }) | null>(null)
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
        || !('cellWidth' in loaded) || !isCellSize(loaded.cellWidth)
        || !('cellHeight' in loaded) || !isCellSize(loaded.cellHeight)
        || ('displayCellStretch' in loaded && (typeof loaded.displayCellStretch !== 'number'
          || !Number.isInteger(loaded.displayCellStretch) || loaded.displayCellStretch < 0 || loaded.displayCellStretch > 100))
        || ('displayCellStretchCurve' in loaded && !isStretchCurve(loaded.displayCellStretchCurve))
        || ('displayVerticalStretch' in loaded && (typeof loaded.displayVerticalStretch !== 'number'
          || !Number.isInteger(loaded.displayVerticalStretch) || loaded.displayVerticalStretch < 0 || loaded.displayVerticalStretch > 100))
        || ('displayVerticalStretchCurve' in loaded && !isStretchCurve(loaded.displayVerticalStretchCurve))
        || !('items' in loaded) || !Array.isArray(loaded.items)
        || ('displayObjectStyle' in loaded && !DISPLAY_OBJECT_STYLES.some((style) => style === loaded.displayObjectStyle))
        || ('displayAreaStyle' in loaded && !DISPLAY_AREA_STYLES.some((style) => style === loaded.displayAreaStyle))
        || ('displayGridStyle' in loaded && !DISPLAY_GRID_STYLES.some((style) => style === loaded.displayGridStyle))
        || ('displayGridColor' in loaded && (typeof loaded.displayGridColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(loaded.displayGridColor)))
        || ('displayGridLineWidth' in loaded && (typeof loaded.displayGridLineWidth !== 'number'
          || !Number.isInteger(loaded.displayGridLineWidth) || loaded.displayGridLineWidth <= 0 || loaded.displayGridLineWidth > 10))
        || ('displayOutlineLineWidth' in loaded && (typeof loaded.displayOutlineLineWidth !== 'number'
          || !Number.isInteger(loaded.displayOutlineLineWidth) || loaded.displayOutlineLineWidth <= 0 || loaded.displayOutlineLineWidth > 10))
        || ('displayReachLineWidth' in loaded && (typeof loaded.displayReachLineWidth !== 'number'
          || !Number.isInteger(loaded.displayReachLineWidth) || loaded.displayReachLineWidth <= 0 || loaded.displayReachLineWidth > 10))
        || ('displayGridLabels' in loaded && typeof loaded.displayGridLabels !== 'boolean')
        || ('displaySelectedObject' in loaded && typeof loaded.displaySelectedObject !== 'boolean')
        || ('selectedObjectId' in loaded && loaded.selectedObjectId !== null && typeof loaded.selectedObjectId !== 'string')
        || ('gridWidth' in loaded && (typeof loaded.gridWidth !== 'number' || !Number.isInteger(loaded.gridWidth)
          || loaded.gridWidth < 1 || loaded.gridWidth > MAX_GRID_DIMENSION))
        || ('gridHeight' in loaded && (typeof loaded.gridHeight !== 'number' || !Number.isInteger(loaded.gridHeight)
          || loaded.gridHeight < 1 || loaded.gridHeight > MAX_GRID_DIMENSION))
      ) {
        setErrorMessage('Unable to load display: the server sent invalid data')
        return
      }
      const next = loaded as EditorSession & { selectedObjectId?: string | null }
      setSession(next)
      setErrorMessage(null)
    }
    events.onerror = () => {
      setErrorMessage('Display connection lost; reconnecting…')
    }
    return () => events.close()
  }, [])

  const grid = session && displayGrid(session)
  const objectStyle = session?.displayObjectStyle ?? 'fill'
  const objectOpacity = DISPLAY_FILL_OPACITY[objectStyle]
  const areaOpacity = DISPLAY_FILL_OPACITY[session?.displayAreaStyle ?? 'outline']
  const areas = session && grid && getAreaGeometry(session.items, grid, true, objectStyle !== 'fill', areaOpacity > 0)
  const reachCells = session && grid ? getReachGeometry(session.items, grid, true) : {}
  const selectedObject = session?.displaySelectedObject
    ? session.items.find((item): item is ObjectItem => item.type === 'object'
      && item.id === session.selectedObjectId && item.visible !== false && item.position !== null)
    : undefined
  const selection = selectedObject?.position && grid ? (() => {
    const size = OBJECT_SIZE_CELLS[selectedObject.size ?? 'S/M']
    const { column, row } = selectedObject.position
    if (column >= grid.columns || row >= grid.rows) return null
    return cellBox(grid, column, row, Math.min(size, grid.columns - column), Math.min(size, grid.rows - row))
  })() : null
  return (
    <>
      {session && grid && areas && (
        <div className="display-viewport" style={{ minWidth: grid.width, minHeight: grid.height }}>
          <div className="display-grid-container" style={{ width: grid.width, height: grid.height }}>
            <GridCanvas
              grid={grid}
              gridStyle={session.displayGridStyle}
              gridColor={session.displayGridColor}
              gridLineWidth={session.displayGridLineWidth}
              outlineLineWidth={session.displayOutlineLineWidth}
              showLabels={session.displayGridLabels}
              cellColors={getCellColors(session.items, grid, true, session.displayObjectStyle)}
              objectOpacity={objectOpacity}
              areaColors={areas.fills}
              areaOpacity={areaOpacity}
              cellEdges={areas.edges}
              reachCells={reachCells}
              reachLineWidth={session.displayReachLineWidth ?? 1}
              burstMarkers={getBurstMarkers(session.items, grid, true)}
              fixed
            />
            {selection && (
              <svg className="display-selection" width={grid.width} height={grid.height} aria-hidden="true">
                <g stroke="#ff0000" strokeWidth={Math.max(2, Math.min(session.cellWidth, session.cellHeight) * 0.08)} strokeLinecap="round">
                  <line x1={selection.x + selection.w * 0.1} y1={selection.y + selection.h * 0.1}
                    x2={selection.x + selection.w * 0.9} y2={selection.y + selection.h * 0.9} />
                  <line x1={selection.x + selection.w * 0.9} y1={selection.y + selection.h * 0.1}
                    x2={selection.x + selection.w * 0.1} y2={selection.y + selection.h * 0.9} />
                </g>
              </svg>
            )}
          </div>
        </div>
      )}
      {errorMessage && <p className="display-error" role="alert">{errorMessage}</p>}
      {!session && !errorMessage && <p className="session-message">Loading display…</p>}
    </>
  )
}

function App() {
  return isDisplay ? <DisplayApp /> : <EditorApp playersView={!isDm} />
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root element')
createRoot(root).render(<StrictMode><App /></StrictMode>)
