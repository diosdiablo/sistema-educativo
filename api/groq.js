import { SYSTEM_PROMPT, buildLessonPlanPrompt, sanitizeLessonPlanParams } from '../src/lib/lessonPlanPrompt.js';

// La API key de Groq vive solo aqui (servidor). Antes viajaba en el bundle
// como VITE_GROQ_API_KEY y cualquiera podia extraerla desde el navegador.
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = 'llama-3.1-8b-instant';

const getApiKey = () => process.env.GROQ_API_KEY || process.env.VITE_GROQ_API_KEY;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    return res.status(500).json({ error: 'Groq no está configurado en el servidor (falta GROQ_API_KEY)' });
  }

  const { params, error } = sanitizeLessonPlanParams(req.body);
  if (error) return res.status(400).json({ error });

  try {
    const groqRes = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildLessonPlanPrompt(params) }
        ],
        temperature: 0.7,
        max_tokens: 4096
      })
    });

    const data = await groqRes.json().catch(() => null);

    if (!groqRes.ok) {
      const message = data?.error?.message || `Groq respondió ${groqRes.status}`;
      return res.status(groqRes.status === 429 ? 429 : 502).json({ error: message });
    }

    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      return res.status(502).json({ error: 'Respuesta vacía de Groq' });
    }

    return res.json({ content });
  } catch (err) {
    return res.status(502).json({ error: `No se pudo contactar a Groq: ${err.message}` });
  }
}
