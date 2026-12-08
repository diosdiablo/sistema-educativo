// Helper comun para los endpoints serverless: valida la sesion de Supabase y
// resuelve la fila de `users` (personal) asociada. Se usa en groq.js,
// subscribe.js y notify.js, que antes no comprobaban nada.
import { createClient } from '@supabase/supabase-js';

const URL_ = () => process.env.VITE_SUPABASE_URL;
const ANON = () => process.env.VITE_SUPABASE_ANON_KEY;
const SERVICE = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const normalizeRole = (role) => {
  const v = String(role || '').trim().toLowerCase();
  if (v === 'docente' || v === 'profesor') return 'teacher';
  if (v === 'auxiliar') return 'assistant';
  if (v === 'administrador') return 'admin';
  return v || 'teacher';
};

// is_admin / is_staff segun el rol de la fila (misma logica que el RLS).
export const isAdmin = (role) => normalizeRole(role) === 'admin';
export const isStaff = (role) => ['admin', 'teacher', 'assistant'].includes(normalizeRole(role));

/**
 * Verifica el token del que llama y devuelve:
 *   { authId, staffId, role, username, admin }
 * `admin` es el cliente con service_role (si esta configurado); sirve para
 * leer/escribir sin depender de las politicas de RLS.
 * Lanza ApiError(401/403/500) con el mensaje listo para responder.
 */
export async function requireStaff(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new ApiError(401, 'Sin sesión');
  if (!URL_() || !ANON()) throw new ApiError(500, 'Falta configurar Supabase en el servidor');

  const asCaller = createClient(URL_(), ANON(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await asCaller.auth.getUser(token);
  if (error || !data?.user) throw new ApiError(401, 'Sesión inválida');

  const serviceKey = SERVICE();
  const admin = serviceKey
    ? createClient(URL_(), serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;
  const client = admin || asCaller;

  const { data: row, error: rowError } = await client
    .from('users')
    .select('id, role, username, name')
    .eq('auth_id', data.user.id)
    .maybeSingle();
  if (rowError) throw new ApiError(500, rowError.message);
  if (!row) throw new ApiError(403, 'Tu usuario no está vinculado a una cuenta de acceso');

  return {
    authId: data.user.id,
    staffId: row.id,
    role: normalizeRole(row.role),
    username: row.username,
    name: row.name,
    admin,
    // Cliente que actua como el que llama (para RLS), por si hace falta.
    asCaller
  };
}

// Envoltura para no repetir try/catch en cada handler.
export function handle(fn) {
  return async (req, res) => {
    try {
      return await fn(req, res);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 500;
      const message = err instanceof ApiError ? err.message : `Error interno: ${err.message}`;
      return res.status(status).json({ error: message });
    }
  };
}