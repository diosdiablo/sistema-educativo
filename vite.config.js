import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Solo en desarrollo: ejecuta los handlers de `api/*.js` dentro del server de Vite,
// igual que Vercel en produccion. Asi `npm run dev` sirve /api/staff, /api/groq, etc.
function apiDevServer() {
  return {
    name: 'api-dev-server',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.originalUrl || req.url || ''
        if (!url.startsWith('/api/')) return next()

        const name = url.split('?')[0].replace(/^\/api\//, '').replace(/\.js$/, '')
        const send = (status, body) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(body === undefined ? '' : JSON.stringify(body))
        }

        if (!/^[a-zA-Z0-9_-]+$/.test(name)) return send(404, { error: 'Endpoint no encontrado' })

        const handlerPath = path.join(process.cwd(), 'api', `${name}.js`)
        if (!fs.existsSync(handlerPath)) return send(404, { error: 'Endpoint no encontrado' })

        let raw = ''
        for await (const chunk of req) raw += chunk

        let body = {}
        if (raw) {
          try {
            body = JSON.parse(raw)
          } catch {
            return send(400, { error: 'JSON inválido' })
          }
        }

        const resShim = {
          statusCode: 200,
          status(code) {
            this.statusCode = code
            return this
          },
          json(payload) {
            send(this.statusCode, payload)
          },
          end(payload) {
            send(this.statusCode, payload)
          }
        }

        try {
          const mod = await import(`${pathToFileURL(handlerPath).href}?t=${Date.now()}`)
          await mod.default({ method: req.method, headers: req.headers, body, query: {} }, resShim)
        } catch (err) {
          if (!res.writableEnded) send(500, { error: err.message })
        }
      })
    }
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // Los handlers leen process.env (como en Vercel), no import.meta.env.
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value
  }

  return {
    plugins: [react(), apiDevServer()],
  }
})
