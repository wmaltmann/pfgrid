# pfGRID

A React + TypeScript app powered by Vite with two pages:

- `/` displays a table of square cells with 1px white lines between cells and
  a visible 1px white outside border at
  exactly **1280 x 720 pixels** (720p, 16:9). Smaller screens can scroll the grid
  without resizing it. Only the table is rendered on this page, centered
  horizontally and vertically in the viewport when it fits. On smaller screens,
  the scrollable area is at least 1280 x 720 so all cells remain accessible. It
  displays the server's active display session and receives live updates as
  saved data or the active session changes. It reconnects automatically if the
  server connection is interrupted.
- `/editor` is a responsive editor layout with an item list, a canvas preview, and
  properties. The preview fits the available space while preserving its 16:9
  aspect ratio. Column letters and row numbers appear on this view only. Panels
  stack on smaller screens. Selecting an object changes the path to
  `/editor/<object-id>`; reopening that path restores the selection in the
  currently selected session. `/display` remains available as an alias for `/`.

Cell height and width are controlled by the `cellSize` React state in
`src/main.tsx`, defaulting to **40px** (32 columns x 18 rows). The editor starts
with a `Grid` item; select it to view grid settings. Use `+` to add `object`
items, which receive a random color and show editable name and color properties
when selected. Click the name to edit it, then press Enter or click away to save;
use the hexagonal preset palette to change its color. The Grid properties include a cell-size
selector. Available sizes
(8, 10, 16, 20, 40, and 80px) divide evenly
into both canvas dimensions, keeping every cell square with no partial cells.
The line thickness is included in each cell's dimensions. In the editor, cells
scale with the preview while grid lines remain 1px. The outside border overlays
the grid edges without changing the canvas dimensions or square cell sizes.

Grid properties also control **Objects on display** for the session. Fill
(the default) fills object footprints; Outline displays them without a fill.
Burst objects remain corner markers in either mode. Area outlines remain
visible. This setting affects the display only, not the editor, and is saved
with the session.

Grid settings and item data are saved in server-side sessions. Use the session
selector in the editor navigation to switch sessions, or press `+` to create a
new one. In Grid properties, click the session name to edit it. Changes save
automatically. Use the monitor icon in Grid properties to make that session
active on all displays; selecting a session for editing alone does not change
the display. Hold the trash icon in Grid properties for 3 seconds to delete
the current session and all its items. The editor switches to another session;
deleting the active display session selects another for display, and deleting
the last session creates a fresh default session.
Object items store their name, color, optional grid position, distance, area of
effect, and size. Distance defaults to 5 and accepts multiples of 5 starting
at 5, with no upper limit. Area of effect defaults to Emanation and can be set
to Off, Burst, Cone, or Line. Size defaults to S/M and can be set to L, XL, or XXL.
Older objects without these properties show the same defaults; the former Code
area-of-effect value is treated as Cone.
With an object selected, click a cell to set its position (for example, `A1`).
Use the arrow keys to move a placed object one cell at a time; Page Up and Page
Down cycle through the item list, including Grid. Keyboard shortcuts do not
interfere with form controls. Objects cannot be moved beyond the grid, although
an already clipped object can be moved back into it.
The selected cell is the top-left corner of the footprint: S/M occupies 1 cell,
L occupies 2 × 2, XL occupies 3 × 3, and XXL occupies 4 × 4. Burst objects show
a colored circle at their selected footprint corner instead of a footprint.
Other objects fill their footprints; Emanation, Cone, and Line also outline theirs.
Cells that would place any part of the object outside the grid cannot be selected.
Existing placements remain clipped if a later size change extends them beyond
the grid. Where filled objects overlap, each cell shows their colors in equal
vertical bands. Use the eye icon in its properties to show
or hide it on the display grid; it remains visible in the editor. Existing and
new objects are shown by default. Emanation, Burst, Cone, and Line draw their outer edges in
the object's color on both grids. Emanation is measured from the object's full
footprint; Burst originates at the selected corner of that footprint (top left
by default). Cone starts at a corner of the footprint. Its direction buttons
cycle through 12 positions: the diagonal and the two outward directions at each
corner. The default is north from the top-left corner. Orthogonal cones start
two cells wide at that corner. Line is one cell wide and rotates through the
possible farthest squares at its distance, defaulting to north. Existing line
directions snap to the nearest available position when the distance changes.
The first affected square counts as 5 feet, and subsequent diagonal steps
alternate 5 and 10 feet; for example, 30- and 60-foot diagonal lines occupy
four and eight squares, respectively. It starts at the footprint's edge or
corner; for a larger footprint, an orthogonal line uses the first central edge square. Areas
use the Distance value in 5-foot cells with diagonals
alternating 5 and 10 feet, following the
[Pathfinder 2e area rules](https://2e.aonprd.com/Rules.aspx?ID=2384).
Outlines stop at the
grid boundary; overlapping outline edges share their colors. Hidden objects'
outlines remain visible only in the editor. Off disables the outline. Hold the trash icon in the Properties box
for 3 seconds to delete the selected object. Freeform drawing and upload are
not implemented.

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

### Raspberry Pi 3B+ (Raspberry Pi OS Trixie)

From your existing clone on the Pi, run as your normal user (not root):

```sh
cd ~/pfgrid
bash setup-pi.sh
```

Use your actual clone path if it differs from `~/pfgrid`. The installer requires
internet access and sudo. It installs a private Node.js runtime, installs
dependencies, builds pfGRID, and enables a systemd service that starts at boot.
It supports 32-bit armhf and 64-bit arm64. Running it again rebuilds the same
installation, briefly stopping its service. `npm ci` replaces `node_modules`;
existing session data is retained. If a rebuild fails, inspect the error and
restart with `sudo systemctl start pfgrid`.

The service listens on HTTP port 80 on all interfaces. Run `hostname -I` on the
Pi to find its address, then open `http://PI_IP/` for the display or
`http://PI_IP/editor` for the editor from a device on the same network.
Port 80 must be available and allowed through any firewall. Re-run the installer
to update an existing pfGRID service to this configuration.

The app has no authentication and HTTP is unencrypted: anyone who can reach it
can view and change sessions. Use it only on a trusted network; do not expose it
directly to the internet. View service logs with `journalctl -u pfgrid -n 50`.

The server stores sessions in `data/sessions.json`, creating that file and a
default session on first start. Keep the `data` directory writable and persistent
when deploying; static-only hosting is not sufficient. Set `HOST` and `PORT` to
configure the server address (defaults are `127.0.0.1:5173` for development and
`127.0.0.1:4173` for preview).
