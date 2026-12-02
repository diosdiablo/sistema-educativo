import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { SYSTEM_PROMPT, buildLessonPlanPrompt, sanitizeLessonPlanParams } from './src/lib/lessonPlanPrompt.js'

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions'

// Solo en desarrollo: replica /api/groq para que `npm run dev` funcione sin Vercel.
// La key se lee del .env en el servidor de Vite; nunca entra al bundle.
function groqDevEndpoint(apiKey) {
  return {
    name: 'groq-dev-endpoint',
    configureServer(server) {
      server.middlewares.use('/api/groq', async (req, res) => {
        const send = (status, body) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(body))
        }

        if (req.method !== 'POST') return send(405, { error: 'Método no permitido' })
        if (!apiKey) return send(500, { error: 'Groq no configurado: agrega GROQ_API_KEY en .env' })

        let raw = ''
        for await (const chunk of req) raw += chunk

        let body
        try {
          body = JSON.parse(raw || '{}')
        } catch {
          return send(400, { error: 'JSON inválido' })
        }

        const { params, error } = sanitizeLessonPlanParams(body)
        if (error) return send(400, { error })

        try {
          const groqRes = await fetch(GROQ_API_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`
            },
            body: JSON.stringify({
              model: 'llama-3.1-8b-instant',
              messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: buildLessonPlanPrompt(params) }
              ],
              temperature: 0.7,
              max_tokens: 4096
            })
          })

          const data = await groqRes.json().catch(() => null)
          if (!groqRes.ok) {
            return send(groqRes.status, { error: data?.error?.message || `Groq respondió ${groqRes.status}` })
          }

          const content = data?.choices?.[0]?.message?.content
          if (!content) return send(502, { error: 'Respuesta vacía de Groq' })
          return send(200, { content })
        } catch (err) {
          return send(502, { error: `No se pudo contactar a Groq: ${err.message}` })
        }
      })
    }
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), groqDevEndpoint(env.GROQ_API_KEY || env.VITE_GROQ_API_KEY)],
  }
})
