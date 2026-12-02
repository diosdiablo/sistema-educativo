import { supabase } from './supabase';

// Supabase Auth no permite "usuario" como credencial, solo email.
// Usamos un email sintetico y determinista: nadie lo escribe ni lo ve,
// el formulario sigue pidiendo usuario + contraseña como siempre.
const EMAIL_DOMAIN = 'portalagro.local';

export const emailForUsername = (username) =>
  `${String(username || '').trim().toLowerCase()}@${EMAIL_DOMAIN}`;

// La base tenia roles con distinta capitalizacion ("Docente", "admin"...).
export const normalizeRole = (role) => {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'docente' || value === 'profesor') return 'teacher';
  if (value === 'auxiliar') return 'assistant';
  if (value === 'administrador') return 'admin';
  return value || 'teacher';
};

export const signInWithUsername = async (username, password) => {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: emailForUsername(username),
    password
  });
  if (error) throw error;
  return data.session;
};

export const signOutNow = async () => {
  try {
    await supabase.auth.signOut();
  } catch {
    // Si no hay red, igual limpiamos la sesion local.
  }
};

export const getCurrentSession = async () => {
  const { data } = await supabase.auth.getSession();
  return data.session;
};

export const onAuthChange = (callback) => {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => callback(session));
  return () => data.subscription.unsubscribe();
};

// Fila de `users` ligada al usuario autenticado.
export const loadStaffProfile = async (authId) => {
  if (!authId) return null;
  const { data, error } = await supabase
    .from('users')
    .select('id, username, name, role, assignments, force_logout, created_at, updated_at, auth_id')
    .eq('auth_id', authId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
};

export const changeOwnPassword = async (password) => {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
};

// Operaciones de personal que necesitan service_role (solo servidor).
export const staffRequest = async (payload) => {
  const session = await getCurrentSession();
  if (!session) throw new Error('Sesión expirada');

  const response = await fetch('/api/staff', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`
    },
    body: JSON.stringify(payload)
  });

  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || `Error ${response.status}`);
  return json;
};
