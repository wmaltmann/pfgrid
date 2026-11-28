import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

const isEditor = window.location.pathname.replace(/\/+$/, '') === '/editor'
const CANVAS_WIDTH = 1280
const CANVAS_HEIGHT = 720
const CELL_SIZES = [8, 10, 16, 20, 40, 80]
const randomColor = () => `#${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0')}`

function Navigation() {
  return (
    <header className="app-header">
      <a className="brand" href="/" aria-label="pfGRID home">
        <span>pf<span className="brand-light">GRID</span></span>
      </a>
      <nav aria-label="Main navigation">
        <a href="/" aria-current={!isEditor ? 'page' : undefined}>Display</a>
        <a href="/editor" aria-current={isEditor ? 'page' : undefined}>Editor</a>
      </nav>
      <span className="header-note">YOUR SPACE TO CREATE</span>
    </header>
  )
}

function GridCanvas({ cellSize, fixed = false }: { cellSize: number; fixed?: boolean }) {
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
            {Array.from({ length: columns }, (_, column) => <td key={column} />)}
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

type GridItem = {
  id: string
  name: string
  type: 'grid'
}

type ObjectItem = {
  id: string
  name: string
  type: 'object'
  color: string
}

type EditorItem = GridItem | ObjectItem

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
                className="item-icon"
                aria-hidden="true"
                style={item.type === 'object' ? { color: item.color } : undefined}
              >
                {item.type === 'grid' ? '▦' : '◇'}
              </span>
              {item.name}
            </button>
          </li>
        ))}
      </ul>
      <button className="add-item-button" type="button" aria-label="Add item" onClick={onAddItem}>+</button>
    </aside>
  )
}

function GridProperties({ cellSize, onCellSizeChange }: GridSettings) {
  return (
    <>
      <div className="property-group">
        <h3>Canvas</h3>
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
      </div>
      <div className="layers-section">
        <h3>Layers</h3>
        <div className="layer"><div>Square grid<span>White cell lines</span></div><span className="layer-dot" aria-hidden="true" /></div>
      </div>
      <p className="layout-note">The preview scales to fit; cell size is measured on the original 720p canvas. Cell size can be changed, but other editing tools and saving are not enabled yet.</p>
    </>
  )
}

function HoldToDeleteButton({ onDelete }: { onDelete: () => void }) {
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
      aria-label="Hold for 3 seconds to delete this object"
      title="Hold for 3 seconds to delete"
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

function ObjectProperties({
  item,
  onRename,
  onColorChange,
}: {
  item: ObjectItem
  onRename: (id: string, name: string) => void
  onColorChange: (id: string, color: string) => void
}) {
  const [isEditingName, setIsEditingName] = useState(false)
  const [name, setName] = useState(item.name)

  const saveName = () => {
    const updatedName = name.trim() || item.name
    setName(updatedName)
    setIsEditingName(false)
    onRename(item.id, updatedName)
  }

  return (
    <>
      <dl className="property-list item-properties">
        <div>
          <dt>Name</dt>
          <dd>
            {isEditingName ? (
              <input
                className="item-name-input"
                type="text"
                aria-label="Item name"
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                onBlur={saveName}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
              />
            ) : (
              <button
                className="editable-item-name"
                type="button"
                aria-label={`Edit name: ${item.name}`}
                onClick={() => {
                  setName(item.name)
                  setIsEditingName(true)
                }}
              >
                {item.name}
              </button>
            )}
          </dd>
        </div>
      </dl>
      <label className="object-color-control">
        <span>Color</span>
        <input
          type="color"
          aria-label="Object color"
          value={item.color}
          onChange={(event) => onColorChange(item.id, event.currentTarget.value)}
        />
      </label>
    </>
  )
}

function EditorPage({ cellSize, onCellSizeChange }: GridSettings) {
  const [items, setItems] = useState<EditorItem[]>([{ id: 'grid', name: 'Grid', type: 'grid' }])
  const [selectedItemId, setSelectedItemId] = useState('grid')
  const [nextObjectId, setNextObjectId] = useState(1)
  const selectedItem = items.find((item) => item.id === selectedItemId)

  if (!selectedItem) throw new Error('Selected editor item was not found')

  const addObjectItem = () => {
    const item: ObjectItem = { id: `object-${nextObjectId}`, name: 'object', type: 'object', color: randomColor() }
    setItems((currentItems) => [...currentItems, item])
    setSelectedItemId(item.id)
    setNextObjectId((currentId) => currentId + 1)
  }

  const renameItem = (id: string, name: string) => {
    setItems((currentItems) => currentItems.map((item) => item.id === id ? { ...item, name } : item))
  }

  const changeItemColor = (id: string, color: string) => {
    setItems((currentItems) => currentItems.map((item) => (
      item.id === id && item.type === 'object' ? { ...item, color } : item
    )))
  }

  const deleteItem = (id: string) => {
    setItems((currentItems) => currentItems.filter((item) => item.id !== id))
    setSelectedItemId((currentId) => currentId === id ? 'grid' : currentId)
  }

  return (
    <main className="editor-page">
      <div className="editor-layout">
        <ItemsPanel
          items={items}
          selectedItemId={selectedItemId}
          onSelectItem={setSelectedItemId}
          onAddItem={addObjectItem}
        />
        <section className="workspace panel" aria-label="Canvas preview">
          <div className="canvas-stage">
            <div className="responsive-canvas"><GridCanvas cellSize={cellSize} /></div>
          </div>
          <footer className="workspace-footer"><span>1280 × 720 px</span><span>16:9 canvas</span></footer>
        </section>
        <aside className={`properties-panel panel${selectedItem.type === 'object' ? ' has-delete-button' : ''}`} aria-label="Properties">
          {selectedItem.type === 'object' && (
            <HoldToDeleteButton onDelete={() => deleteItem(selectedItem.id)} />
          )}
          {selectedItem.type === 'grid' && (
            <GridProperties cellSize={cellSize} onCellSizeChange={onCellSizeChange} />
          )}
          {selectedItem.type === 'object' && (
            <ObjectProperties
              key={selectedItem.id}
              item={selectedItem}
              onRename={renameItem}
              onColorChange={changeItemColor}
            />
          )}
        </aside>
      </div>
    </main>
  )
}

function App() {
  const [cellSize, setCellSize] = useState(40)
  return isEditor
    ? <><Navigation /><EditorPage cellSize={cellSize} onCellSizeChange={setCellSize} /></>
    : <GridCanvas cellSize={cellSize} fixed />
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root element')
createRoot(root).render(<StrictMode><App /></StrictMode>)
