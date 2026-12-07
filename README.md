# pfGRID

A React + TypeScript app powered by Vite with three pages:

- `/display` displays the grid at its actual pixel dimensions (1280 × 720 by
  default). Smaller screens can scroll the grid without resizing it. The grid
  is centered horizontally and vertically in the viewport when it fits. It
  displays the server's active display session and receives live updates as
  saved data or the active session changes. It reconnects automatically if the
  server connection is interrupted.
- `/dm` is a responsive editor layout with an item list, a canvas preview, and
  properties. The preview fits the available space while preserving the grid's
  aspect ratio. Column numbers and row letters appear on this view only. Panels
  stack on smaller screens. Selecting an object adds its ID to the `objectId`
  query parameter; reopening that URL restores the selection in the currently
  selected session.
- `/` is the Players page. Its list contains all visible objects, but only
  Player and Item objects can be selected and moved; NPCs are shown but locked.
  Objects can be edited here, but visibility and object types are controlled
  only in the DM view.
- `/controller` is a mobile-friendly Controller page without the main navigation
  bar. It follows the active display session and lists only Player and Item
  objects, including hidden ones. A 3 × 3 pad moves the selected object one cell
  up, left, right, or down; the center button shows or hides it on the display;
  the top corners decrease or increase its area-of-effect distance by 5; and the
  bottom corners rotate Cone and Line areas or step a Burst's or Torch's corner
  clockwise or counterclockwise. A readout on the left shows the area-of-effect
  type, distance, and Burst or Torch corner, with a button below it to cycle the
  type. For Player objects the cycle also includes the **Reach** type. Open it
  from the Controller link in the DM and Players navigation bar.

Cell height and width default to **40px** (32 columns × 18 rows). The DM view starts
with a `Grid` item; select it to view grid settings. Use `+` to add `object`
items, which receive a random color and show editable name and color properties
when selected. Click the name to edit it, then press Enter or click away to save;
use the 37-color hexagonal palette to change its color. Grid properties allow
separate whole-pixel cell widths and heights from 10 to 70 and maximum width and height from 1
to 8192 whole pixels. Each dimension is rounded down to a whole number of cells:
for example, a 103 × 81 maximum with 20px cells produces a 100 × 80 grid.
If either maximum is smaller than one cell, no grid is shown until it is adjusted.
Sessions saved or exported with the former single cell size are converted to
matching cell widths and heights. Existing sessions with the former 8px or 80px
sizes keep those values until changed. Press Enter or leave a numeric field to apply it; invalid
values are reported without changing the grid. Cell width and height apply to
`/display` only; the DM and Players previews always show square cells using the
same column and row counts. New object placements must fit
entirely in the visible grid. Existing positions are retained and clipped when
the grid shrinks, and can be moved back or restored by enlarging it. In the
editor, the preview scales and its grid lines remain white and 1px wide.

The **Display only** section of Grid properties offers **Horizontal edge stretch**
(0 to 100%, 0 by default) to compensate for projectors that shrink cells toward
the left and right edges. Display cell widths grow with distance from the
horizontal center of the maximum width: the cell width setting applies at the
center, and cells at the edges are that percentage wider. **Horizontal stretch curve**
(0.1 to 3, 1 by default) shapes how the stretch grows: 1 is linear, values below
1 add stretch quickly near the center and level off toward the edges, and values
above 1 keep the center nearly uniform and stretch mostly at the edges. A cell
at distance d from the center is cell width × (1 + stretch × (d ÷ half the
maximum width)^curve) wide. **Vertical edge stretch** and **Vertical stretch
curve** work the same way for cell heights from the vertical center of the
maximum height, and are set independently of the horizontal values. Because
outer cells are larger, fewer columns or rows fit, and the counts in every view
are reduced to match. The section also controls the display grid's
color, line width (1 to 10 whole pixels), and appearance:
Full grid, outside Outline, Corners (the outside edges of the four corner
cells), or Off. It also
offers **Show grid coordinates**, which places column numbers in the first
row and row letters in the first column on the display. Labels are centered
and share a size that fits every cell; A1 has an extra pixel of padding. They
are off by default.
The section also
controls **Objects on display**: Fill (the default), 75%, 50%, 25%, or Outline.
Percentages control footprint fill opacity while object outlines remain solid.
Burst and Torch objects remain corner markers in every mode. **Area effects on display** offers Fill, 75%, 50%, 25%, and
Outline (the default). Outline line width controls object and area outlines
on the display, from 1 to 10 whole pixels (3px by default). Percentages control area fill opacity; area outlines
remain fully opaque regardless of the setting or grid appearance. Area fills
are beneath objects and grid lines and show through translucent objects. Overlapping areas share cells in equal
vertical color bands. An emanation does not fill its own object's footprint;
other overlapping effects can still cover it.
**Reach line width** sets the diagonal hatch width of Reach areas on `/display`
from 1 to 10 whole pixels (1px by default). These display
settings are saved with the session. Older sessions default to a full white
grid with 1px lines, filled objects, outline-only areas, and 1px reach hatching
on the display. Existing grid line widths above 10px are reduced to 10px.
**Show red X on selected object** adds a red X over the selected visible, placed
object on the display. It is off by default and covers the object's footprint,
including Burst objects; selecting Grid, hiding the object, or removing its
position hides the X. Selection follows the most recent editor selection for
that session, remains available while the server is running, and resets when
the server restarts. Multiple editors share the most recent selection.

Grid settings and item data are saved in server-side sessions. Use the session
selector in the editor navigation to switch sessions, or press **Create Session**
to create a new one. **Export** downloads the selected session as JSON;
**Import** adds a JSON session as a new session and selects it for editing
without changing the active display session. In Grid properties, click the session name to edit it. Changes save
automatically. The DM, Players, and Controller pages update live when the same
session is changed from another page or device; changes arriving while a page
has unsaved edits are skipped, and the last save wins. Use the monitor icon in Grid properties to make that session
active on all displays; selecting a session for editing alone does not change
the display. A purple dot in the session selector marks the active display session.
Hold the trash icon in Grid properties for 3 seconds to delete
the current session and all its items. The editor switches to another session;
deleting the active display session selects another for display, and deleting
the last session creates a fresh default session.
Drag object items to reorder them, or focus an object in the item list and use
Alt+Left/Right. Grid stays first. The order is saved with the session and also
determines the order of colors when objects or areas overlap.
The full-screen icon in Grid properties opens the active display session in
Chromium kiosk mode on the hosting Raspberry Pi; it does not change which
session is active. The editor remains open on the device used to click it.
The Display navigation link opens the display in a new tab after saving.
Object properties are grouped into Object and Area of effect sections.
Object items store their name, color, optional grid position, area-of-effect
distance and type: Item, Player, or NPC. The DM controls visibility for
all types; hidden objects do not appear on the Players page or display. Only
visible Player and Item objects can be selected on the Players page. Area-of-effect distance
defaults to 5 and accepts multiples of 5 starting at 5, with no upper limit.
Area of effect defaults to Off and can be set to Emanation, Burst, Torch, Cone,
or Line. Player and NPC objects can also use **Reach**, which shows the
area-of-effect distance as a diagonally hatched emanation around the object's
footprint. Size defaults to S/M and can be set to L, XL, or XXL.
Older objects without these properties show the same defaults; the former Code
area-of-effect value is treated as Cone. Older Player and NPC objects with
reach enabled and no other area effect are converted to the Reach type using
their reach distance; objects with both an area effect and reach keep the area
effect.
With an object selected, click a cell to set its position (for example, `1A`).
Use the arrow keys to move a placed object one cell at a time; Page Up and Page
Down cycle through the item list, including Grid. Insert cycles the selected
object's area effect through Off, Emanation, Burst, Torch, Cone, and Line, plus
Reach for Player and NPC objects. For Cone
and Line, Home rotates counterclockwise and End rotates clockwise by one step.
Keyboard shortcuts do not
interfere with form controls. Objects cannot be moved beyond the grid, although
an already clipped object can be moved back into it. On very dense grids, focus
the canvas and use the arrow keys and Enter to place an unplaced object.
The selected cell is the top-left corner of the footprint: S/M occupies 1 cell,
L occupies 2 × 2, XL occupies 3 × 3, and XXL occupies 4 × 4. Burst and Torch objects show
a colored circle at their selected footprint corner instead of a footprint.
Other objects fill their footprints; Emanation, Cone, and Line also outline theirs.
Cells that would place any part of the object outside the grid cannot be selected.
Existing placements remain clipped if a later size or grid change extends them
beyond the grid. Where filled objects overlap, each cell shows their colors in equal
vertical bands. Use the eye icon in its properties to show
or hide it on the display grid; it remains visible in the editor. Existing
objects are shown by default; new objects are hidden until enabled in the DM
view. Emanation, Burst, Torch, Cone, and Line draw their outer edges in
the object's color on both grids. Emanation is measured from the object's full
footprint; Burst originates at the selected corner of that footprint (top left
by default). Torch works like Burst but draws two outlines, one at its distance
and one at twice its distance; when areas are filled, the ring between them is
filled at half the inner area's opacity. Cone starts at a corner of the footprint. Its direction buttons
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
dependencies and Chromium, builds pfGRID, and enables a systemd service that starts at boot.
It supports 32-bit armhf and 64-bit arm64. Running it again rebuilds the same
installation, briefly stopping its service. `npm ci` replaces `node_modules`;
existing session data is retained. If a rebuild fails, the service stays
stopped; fix the reported error and rerun the script.

After pulling new code, update the existing installation from the same directory:

```sh
git pull --ff-only
bash update-pi.sh
```

The update script does not pull code itself. It reinstalls dependencies, rebuilds
the app, updates the service configuration and restarts the service; it skips
the system package installation. It rebuilds even if the code has not changed.
The display is briefly unavailable during the update, and session data is retained.

The full-screen button requires Raspberry Pi OS with a graphical desktop and
the installation user logged in. Setup installs a desktop autostart helper;
log out and back in after installing or updating to start the current helper.
The Pi's Chromium uses a separate pfGRID profile and opens the active display
at `https://127.0.0.1/display` in kiosk mode. The helper pins the installation's
self-signed certificate public key for Chromium and uses a basic password store
to avoid keyring unlock prompts. The dedicated kiosk profile should not be used
to store passwords. If the certificate is unavailable, the
editor reports an error instead of opening a display locally. To exit kiosk
mode on the Pi, use Alt+F4.

The service listens on HTTPS port 443 on all interfaces; port 80 is no longer
used. Run `hostname -I` on the Pi to find its IPv4 address, then open
`https://PI_IP/display` for the display or `https://PI_IP/dm` for the DM view from
a device on the same network. Port 443 must be available and allowed through any
firewall. Run the update script to update an existing service.

The installer creates a self-signed certificate for the Pi's current IP
addresses and hostname, valid for one year. Browsers will warn that it is not
trusted; verify its SHA-256 fingerprint on the Pi with
`openssl x509 -in data/https-cert.pem -noout -fingerprint -sha256` before
proceeding through a browser warning. Use a reserved IP address: if the IP changes or the certificate
expires, move both `data/https-key.pem` and `data/https-cert.pem` to a secure
backup and rerun `bash update-pi.sh` to generate a replacement. Existing
certificates are otherwise retained across updates. Protect the private key.

HTTPS encrypts traffic but does not add authentication: anyone who can reach
the app can view and change sessions and launch the Pi display. Use it only on a trusted network; do not
expose it directly to the internet. View service logs with
`journalctl -u pfgrid -n 50`.

The server stores sessions in `data/sessions.json`, creating that file and a
default session on first start. Keep the `data` directory writable and persistent
when deploying; static-only hosting is not sufficient. Set `HOST` and `PORT` to
configure the server address (defaults are `127.0.0.1:5173` for development and
`127.0.0.1:4173` for preview).
Set both `TLS_KEY_PATH` and `TLS_CERT_PATH` to PEM files to enable HTTPS;
without them the normal development and preview commands continue to use HTTP.
