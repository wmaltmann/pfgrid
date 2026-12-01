import { createHash, X509Certificate } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmod, lstat, readFile, unlink } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const runtime = process.env.XDG_RUNTIME_DIR
if (process.platform !== 'linux' || !runtime || runtime !== `/run/user/${process.getuid()}`) {
  throw new Error('The Pi display launcher must run in the Pi user graphical session')
}
if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  throw new Error('No graphical display is available')
}
const socketPath = join(runtime, 'pfgrid-display.sock')
const certificatePath = join(root, 'data', 'https-cert.pem')
const profilePath = join(homedir(), '.local', 'share', 'pfgrid', 'chromium')

async function launch() {
  const certificate = new X509Certificate(await readFile(certificatePath))
  const key = certificate.publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(key).digest('base64')
  const child = spawn('chromium', [
    '--kiosk',
    '--no-first-run',
    '--no-default-browser-check',
    '--password-store=basic',
    `--user-data-dir=${profilePath}`,
    `--ignore-certificate-errors-spki-list=${pin}`,
    'https://127.0.0.1/display',
  ], { detached: true, stdio: 'ignore' })
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => {
      const timer = setTimeout(() => {
        child.unref()
        resolve()
      }, 1000)
      child.once('exit', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new Error(`Chromium exited before opening the display (code ${code})`))
      })
    })
  })
}

async function removeStaleSocket() {
  let existing
  try {
    existing = await lstat(socketPath)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  if (!existing.isSocket() || existing.uid !== process.getuid()) {
    throw new Error(`Refusing to replace ${socketPath}`)
  }
  const running = await new Promise((resolve, reject) => {
    const client = createConnection(socketPath)
    client.once('connect', () => { client.destroy(); resolve(true) })
    client.once('error', (error) => {
      if (error.code === 'ECONNREFUSED' || error.code === 'ENOENT') resolve(false)
      else reject(error)
    })
  })
  if (running) throw new Error('The Pi display launcher is already running')
  await unlink(socketPath)
}

await removeStaleSocket()
const server = createServer((socket) => {
  socket.setEncoding('utf8')
  socket.setTimeout(5000, () => socket.destroy())
  socket.on('error', (error) => console.error('Display launcher connection failed:', error))
  let request = ''
  socket.on('data', (chunk) => {
    request += chunk
    if (request.length > 32) { socket.destroy(); return }
    if (!request.includes('\n')) return
    socket.removeAllListeners('data')
    if (request !== 'launch\n') {
      socket.end(`${JSON.stringify({ ok: false, error: 'Invalid display launch request' })}\n`)
      return
    }
    void launch().then(
      () => socket.end(`${JSON.stringify({ ok: true })}\n`),
      (error) => {
        console.error('Unable to launch Chromium:', error)
        socket.end(`${JSON.stringify({ ok: false, error: `Unable to launch Chromium: ${error.message}` })}\n`)
      },
    )
  })
})
server.on('error', (error) => {
  console.error('Pi display launcher failed:', error)
  process.exitCode = 1
})
const previousUmask = process.umask(0o077)
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(socketPath, resolve)
})
process.umask(previousUmask)
await chmod(socketPath, 0o600)
console.log(`Pi display launcher listening on ${socketPath}`)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close()
  })
}
