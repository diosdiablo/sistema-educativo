import { SYSTEM_PROMPT, buildLessonPlanPrompt, sanitizeLessonPlanParams } from '../src/lib/lessonPlanPrompt.js';
import { requireStaff, isStaff, ApiError, handle } from './_auth.js';

// La API key de Groq vive solo aqui (servidor). Antes viajaba en el bundle
// como VITE_GROQ_API_KEY y cualquiera podia extraerla desde el navegador.
// Ahora además se exige sesión de personal: sin ella, cualquiera en internet
// podía gastar la cuota de GROQ_API_KEY.
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = 'llama-3.1-8b-instant';

const getApiKey = () => process.env.GROQ_API_KEY || process.env.VITE_GROQ_API_KEY;

const handler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  // 1) Solo personal autenticado (cualquier rol: docente, auxiliar o admin).
  const staff = await requireStaff(req);
  if (!isStaff(staff.role)) throw new ApiError(403, 'Solo el personal del colegio puede usar la planificación con IA');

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
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildLessonPlanPrompt(params) }
        ],
        temperature: 0.7,
        max_tokens: 4000
      })
    });

    const data = await groqRes.json().catch(() => null);

    if (!groqRes.ok) {
      const message = data?.error?.message || `Groq respondió ${groqRes.status}`;
      return res.status(groqRes.status === 429 ? 429 : 502).json({ error: message });
    }

    const content = data?.choices?.[0]?.message?.content;
    if (!content) return res.status(502).json({ error: 'Respuesta vacía de Groq' });

    return res.json({ content, model: MODEL });
  } catch (err) {
    return res.status(502).json({ error: `No se pudo contactar a Groq: ${err.message}` });
  }
};

export default handle(handler);