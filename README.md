# pfGRID

A React + TypeScript app powered by Vite with two pages:

- `/` displays a table of square cells with 1px white lines between cells and
  a visible 1px white outside border at
  exactly **1280 x 720 pixels** (720p, 16:9). Smaller screens can scroll the grid
  without resizing it. Only the table is rendered on this page, centered
  horizontally and vertically in the viewport when it fits. On smaller screens,
  the scrollable area is at least 1280 x 720 so all cells remain accessible.
- `/editor` is a responsive editor layout with an item list, a canvas preview, and
  properties. The preview fits the available space while preserving its 16:9
  aspect ratio. Panels stack on smaller screens. `/display` remains available as
  an alias for `/`.

Cell height and width are controlled by the `cellSize` React state in
`src/main.tsx`, defaulting to **40px** (32 columns x 18 rows). The editor starts
with a `Grid` item; select it to view grid settings. Use `+` to add `object`
items, which receive a random color and show editable name and color properties
when selected. Click the name to edit it, then press Enter or click away to save;
use the color picker to change its color. The Grid properties include a cell-size
selector. Available sizes
(8, 10, 16, 20, 40, and 80px) divide evenly
into both canvas dimensions, keeping every cell square with no partial cells.
The line thickness is included in each cell's dimensions. In the editor, cells
scale with the preview while grid lines remain 1px. The outside border overlays
the grid edges without changing the canvas dimensions or square cell sizes.

Item selection and cell-size state are in memory and reset on refresh or
navigation between pages. Object items store their name and color; hold the
trash icon in the Properties box for 3 seconds to delete the selected object.
Object drawing and placement, upload, and saving are not implemented.

## Development

Requires Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev
```

## Production

```sh
npm run build
npm run preview
```

Deploy the generated `dist` directory. Configure your host to serve `index.html`
for `/editor` and `/display` as well as `/` so that direct links and refreshes work.
