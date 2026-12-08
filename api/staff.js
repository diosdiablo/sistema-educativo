import { createClient } from '@supabase/supabase-js';

// Operaciones de personal que necesitan service_role: crear cuentas de acceso,
// cambiar contraseñas ajenas y borrar cuentas. Nunca se ejecutan en el cliente.
const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const EMAIL_DOMAIN = 'portalagro.local';
const emailForUsername = (username) => `${String(username).trim().toLowerCase()}@${EMAIL_DOMAIN}`;

const normalizeRole = (role) => {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'docente' || value === 'profesor') return 'teacher';
  if (value === 'auxiliar') return 'assistant';
  if (value === 'administrador') return 'admin';
  return value || 'teacher';
};

const MIN_PASSWORD = 6;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
    return res.status(500).json({
      error: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor (Vercel > Environment Variables)'
    });
  }

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Sin sesión' });

  const authClient = createClient(SUPABASE_URL, ANON_KEY);
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData?.user) {
    return res.status(401).json({ error: 'Sesión inválida' });
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  // El que llama tiene que ser administrador, y se resuelve en el servidor.
  const { data: caller, error: callerError } = await admin
    .from('users')
    .select('id, role, username')
    .eq('auth_id', authData.user.id)
    .maybeSingle();

  if (callerError) return res.status(500).json({ error: callerError.message });
  if (!caller) return res.status(403).json({ error: 'Tu usuario no está vinculado a una cuenta de acceso' });
  if (normalizeRole(caller.role) !== 'admin') {
    return res.status(403).json({ error: 'Solo un administrador puede gestionar usuarios' });
  }

  const body = req.body || {};

  try {
    if (body.action === 'create') {
      const name = String(body.name || '').trim();
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const role = normalizeRole(body.role);

      if (!name || !username) return res.status(400).json({ error: 'Nombre y usuario son obligatorios' });
      if (password.length < MIN_PASSWORD) {
        return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres` });
      }

      const { data: existing } = await admin
        .from('users')
        .select('id')
        .ilike('username', username)
        .maybeSingle();
      if (existing) return res.status(409).json({ error: 'Ese nombre de usuario ya existe' });

      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: emailForUsername(username),
        password,
        email_confirm: true,
        user_metadata: { username, name }
      });
      if (createError) return res.status(400).json({ error: createError.message });

      const row = {
        id: crypto.randomUUID(),
        name,
        username,
        password: '',
        role,
        assignments: [],
        auth_id: created.user.id
      };

      const { error: insertError } = await admin.from('users').insert(row);
      if (insertError) {
        await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
        return res.status(500).json({ error: insertError.message });
      }

      return res.json({
        user: {
          id: row.id,
          name: row.name,
          username: row.username,
          role: row.role,
          assignments: row.assignments,
          auth_id: row.auth_id
        }
      });
    }

    if (body.action === 'set-password') {
      const { userId, password } = body;
      if (!userId) return res.status(400).json({ error: 'Falta userId' });
      if (String(password || '').length < MIN_PASSWORD) {
        return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres` });
      }

      const { data: row, error: rowError } = await admin
        .from('users')
        .select('id, username, auth_id')
        .eq('id', userId)
        .maybeSingle();
      if (rowError) return res.status(500).json({ error: rowError.message });
      if (!row) return res.status(404).json({ error: 'Usuario no encontrado' });

      let authId = row.auth_id;
      if (!authId) {
        // Cuenta creada antes de la migración: se crea ahora y queda vinculada.
        const { data: created, error: createError } = await admin.auth.admin.createUser({
          email: emailForUsername(row.username),
          password,
          email_confirm: true,
          user_metadata: { username: row.username }
        });
        if (createError) return res.status(400).json({ error: createError.message });
        authId = created.user.id;
        await admin.from('users').update({ auth_id: authId }).eq('id', row.id);
      } else {
        const { error: updateError } = await admin.auth.admin.updateUserById(authId, { password });
        if (updateError) return res.status(400).json({ error: updateError.message });
      }

      await admin.from('users').update({ force_logout: true }).eq('id', row.id);
      return res.json({ ok: true });
    }

    if (body.action === 'delete') {
      const { userId } = body;
      if (!userId) return res.status(400).json({ error: 'Falta userId' });

      const { data: row, error: rowError } = await admin
        .from('users')
        .select('id, auth_id')
        .eq('id', userId)
        .maybeSingle();
      if (rowError) return res.status(500).json({ error: rowError.message });
      if (!row) return res.status(404).json({ error: 'Usuario no encontrado' });

      if (row.auth_id) {
        const { error: deleteAuthError } = await admin.auth.admin.deleteUser(row.auth_id);
        if (deleteAuthError && !/not found/i.test(deleteAuthError.message)) {
          return res.status(400).json({ error: deleteAuthError.message });
        }
      }

      const { error: deleteRowError } = await admin.from('users').delete().eq('id', row.id);
      if (deleteRowError) return res.status(500).json({ error: deleteRowError.message });

      return res.json({ ok: true });
    }

    if (body.action === 'expel') {
      // Cierra las sesiones abiertas de un usuario y, si se pide, le bloquea el
      // acceso. Antes esto solo se hacía desde el cliente: la sesión abierta
      // seguía funcionando hasta que expiraba el token.
      const { userId } = body;
      if (!userId) return res.status(400).json({ error: 'Falta userId' });
      const block = body.block !== false; // por defecto también bloquea el acceso

      const { data: row, error: rowError } = await admin
        .from('users')
        .select('id, username, auth_id')
        .eq('id', userId)
        .maybeSingle();
      if (rowError) return res.status(500).json({ error: rowError.message });
      if (!row) return res.status(404).json({ error: 'Usuario no encontrado' });

      // 1) Aviso al cliente: en cuanto lo vea cierra su sesión.
      const { error: flagError } = await admin
        .from('users')
        .update({ force_logout: true })
        .eq('id', row.id);
      if (flagError) return res.status(500).json({ error: flagError.message });

      // 2) Sesiones reales: ban impide nuevos ingresos y refrescar el token.
      //    El JWT ya emitido sigue vivo como máximo hasta que vence (política
      //    de "Access token expiry" del proyecto), pero no se renueva.
      if (row.auth_id && block) {
        const { error: banError } = await admin.auth.admin.updateUserById(row.auth_id, {
          ban_duration: '400h'
        });
        if (banError) return res.status(400).json({ error: banError.message });
      }

      return res.json({ ok: true, blocked: !!block });
    }

    if (body.action === 'unban') {
      // Vuelve a permitir el acceso y quita el aviso de expulsión.
      const { userId } = body;
      if (!userId) return res.status(400).json({ error: 'Falta userId' });

      const { data: row, error: rowError } = await admin
        .from('users')
        .select('id, auth_id')
        .eq('id', userId)
        .maybeSingle();
      if (rowError) return res.status(500).json({ error: rowError.message });
      if (!row) return res.status(404).json({ error: 'Usuario no encontrado' });

      if (row.auth_id) {
        const { error: banError } = await admin.auth.admin.updateUserById(row.auth_id, {
          ban_duration: 'none'
        });
        // Si no estaba baneado, GoTrue igual devuelve ok; cualquier otro error es real.
        if (banError) return res.status(400).json({ error: banError.message });
      }

      const { error: flagError } = await admin
        .from('users')
        .update({ force_logout: false })
        .eq('id', row.id);
      if (flagError) return res.status(500).json({ error: flagError.message });

      return res.json({ ok: true });
    }

    return res.status(400).json({ error: 'Acción desconocida' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
