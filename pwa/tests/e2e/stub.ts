import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
}

export type Reply = { status?: number; body?: unknown; delayMs?: number }
export type Api = (method: string, path: string, body: unknown) => Reply | undefined

/**
 * Serves the built app with a stubbed API, so a test can "deploy" a new version: each version gets its own
 * index.html (marked with <meta name="ver">) and therefore its own service worker.
 */
export async function serveApp(api: Api = () => undefined) {
  let version = 1
  const read = (p: string): Buffer => {
    const raw = fs.readFileSync(path.join(dist, p))
    if (p === 'index.html') return Buffer.from(raw.toString().replace('</head>', `<meta name="ver" content="${version}"></head>`))
    if (p === 'sw.js') return Buffer.from(raw.toString().replace(/(url:"index.html",revision:")[^"]*/, `$1v${version}`))
    return raw
  }
  const server = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p.startsWith('/api/')) {
      let text = ''
      req.on('data', (c) => (text += c))
      req.on('end', () => {
        const r = api(req.method ?? 'GET', p.slice(4), text ? JSON.parse(text) : undefined) ?? { status: 503 }
        setTimeout(() => {
          res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json' })
          res.end(r.body === undefined ? '' : JSON.stringify(r.body))
        }, r.delayMs ?? 0)
      })
      return
    }
    try {
      const file = p.slice(1) || 'index.html'
      const body = read(file)
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((done) => server.listen(0, done))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}/`,
    deploy: () => void version++,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

/** Version of the page that is loaded now (not of the service worker). */
export const pageVersion = (page: Page) => page.locator('meta[name=ver]').getAttribute('content')

/** What the app gets when it returns to the foreground: it then looks for a new version. */
export const resume = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

/** Waits until a service worker is active; with `controlled`, reloads so it also controls the page. */
export async function installed(page: Page, controlled: boolean): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  if (controlled) {
    await page.reload()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  }
}

/** Waits until a new service worker has been downloaded and is held back. */
export const updateWaiting = (page: Page) =>
  page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)

/** Puts rows in the app's kv table; reload afterwards. */
export async function putKv(page: Page, rows: { key: string; value: unknown }[]): Promise<void> {
  await page.getByLabel('Gebruikersnaam').waitFor() // the app has opened (and so created) its database
  await page.evaluate(
    (rs) =>
      new Promise<void>((ok, fail) => {
        const open = indexedDB.open('toepen')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const t = open.result.transaction('kv', 'readwrite')
          for (const r of rs) t.objectStore('kv').put(r)
          t.oncomplete = () => {
            open.result.close()
            ok()
          }
        }
      }),
    rows,
  )
}

export const loggedIn = (isAdmin = false) => [
  { key: 'token', value: 't' },
  { key: 'user', value: { id: 1, username: 'tim', is_admin: isAdmin } },
]
