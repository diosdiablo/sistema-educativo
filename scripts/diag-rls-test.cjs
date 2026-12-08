// Prueba funcional del aislamiento RLS (004) verificando filas realmente afectadas.
//   node scripts/diag-rls-test.cjs
const fs = require('fs');
const path = require('path');

const env = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const ANON = val('VITE_SUPABASE_ANON_KEY');
const SERVICE = val('SUPABASE_SERVICE_ROLE_KEY');
const H_SRV = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const A = 'zz_rls_a';
const B = 'zz_rls_b';
const PASS = 'Rls$2026x';

const crearUsuario = async (username, role) => {
  const prev = await (await fetch(`${URL_}/rest/v1/users?username=eq.${username}&select=id`, { headers: H_SRV })).json();
  if (prev.length) return prev[0].id;
  const u = await (await fetch(`${URL_}/auth/v1/admin/users`, {
    method: 'POST', headers: H_SRV,
    body: JSON.stringify({ email: `${username}@portalagro.local`, password: PASS, email_confirm: true, user_metadata: { username, name: username.toUpperCase() } })
  })).json();
  if (!u.id) throw new Error('no se pudo crear ' + username + ': ' + JSON.stringify(u).slice(0, 120));
  await fetch(`${URL_}/rest/v1/users`, {
    method: 'POST', headers: H_SRV,
    body: JSON.stringify({ id: u.id, name: username.toUpperCase(), username, password: '', role, assignments: [], auth_id: u.id })
  });
  return u.id;
};

const token = async (username) => {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${username}@portalagro.local`, password: PASS })
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('login fallo: ' + JSON.stringify(j).slice(0, 120));
  return j.access_token;
};

// PATCH/DELETE devolviendo las filas realmente afectadas (las ve RLS)
const tocar = async (t, tabla, filtro, body, metodo = 'PATCH') => {
  const r = await fetch(`${URL_}/rest/v1/${tabla}?${filtro}`, {
    method: metodo,
    headers: { apikey: ANON, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined
  });
  const filas = await r.json().catch(() => null);
  return { status: r.status, afectadas: Array.isArray(filas) ? filas.length : JSON.stringify(filas).slice(0, 80) };
};

const run = async () => {
  const idA = await crearUsuario(A, 'teacher');
  const idB = await crearUsuario(B, 'teacher');
  const tA = await token(A);
  const tB = await token(B);

  const base = 'rls-' + Date.now();
  const notaA = { id: base + '-a', instrument_id: 'x', student_id: 'x', user_id: idA, subject_id: 'x', period: '4', score: 10, qualitative: 'A', class_id: 'x' };
  const notaB = { ...notaA, id: base + '-b', user_id: idB };

  await fetch(`${URL_}/rest/v1/instrument_evaluations`, { method: 'POST', headers: { ...H_SRV, Prefer: 'return=representation' }, body: JSON.stringify(notaA) });
  await fetch(`${URL_}/rest/v1/instrument_evaluations`, { method: 'POST', headers: { ...H_SRV, Prefer: 'return=representation' }, body: JSON.stringify(notaB) });

  console.log('A edita SU nota        ->', JSON.stringify(await tocar(tA, 'instrument_evaluations', `id=eq.${notaA.id}`, { score: 15 })));
  console.log('A edita la nota de B   ->', JSON.stringify(await tocar(tA, 'instrument_evaluations', `id=eq.${notaB.id}`, { score: 0 })));
  console.log('A edita nota de jmartel->', JSON.stringify(await tocar(tA, 'instrument_evaluations', `user_id=eq.1774902170559&limit=1`, { score: 0 })));
  console.log('A borra la nota de B   ->', JSON.stringify(await tocar(tA, 'instrument_evaluations', `id=eq.${notaB.id}`, null, 'DELETE')));
  console.log('A borra SU nota        ->', JSON.stringify(await tocar(tA, 'instrument_evaluations', `id=eq.${notaA.id}`, null, 'DELETE')));

  // valores reales al final
  const [ra, rb] = await Promise.all([
    fetch(`${URL_}/rest/v1/instrument_evaluations?id=eq.${notaA.id}&select=score`, { headers: H_SRV }).then(r => r.json()),
    fetch(`${URL_}/rest/v1/instrument_evaluations?id=eq.${notaB.id}&select=score`, { headers: H_SRV }).then(r => r.json())
  ]);
  console.log('estado final -> notaA:', JSON.stringify(ra), '| notaB:', JSON.stringify(rb));

  // chat
  const msg = { id: base + '-msg', sender_id: idA, sender_name: 'A', receiver_id: idB, message: 'prueba' };
  await fetch(`${URL_}/rest/v1/chat_messages`, { method: 'POST', headers: { ...H_SRV, Prefer: 'return=representation' }, body: JSON.stringify(msg) });
  const chatB = await fetch(`${URL_}/rest/v1/chat_messages?select=id&or=(sender_id.eq.${idB},receiver_id.eq.${idB})`, { headers: { apikey: ANON, Authorization: `Bearer ${tB}` } }).then(r => r.json());
  console.log('B ve solo sus chats ->', chatB.length, 'fila(s)');
  const chatAjeno = await fetch(`${URL_}/rest/v1/chat_messages?select=id,sender_name`, { headers: { apikey: ANON, Authorization: `Bearer ${tB}` } }).then(r => r.json());
  console.log('B lista TODO el chat ->', chatAjeno.length, 'fila(s) visibles (debe ser 1: el que le enviaron)');
  console.log('B borra mensaje ajeno->', JSON.stringify(await tocar(tB, 'chat_messages', `id=eq.${msg.id}`, null, 'DELETE')), '(debe fallar: el es receptor, si puede)');
  console.log('A borra su mensaje   ->', JSON.stringify(await tocar(tA, 'chat_messages', `id=eq.${msg.id}`, null, 'DELETE')));

  // limpieza
  await fetch(`${URL_}/rest/v1/chat_messages?id=eq.${msg.id}`, { method: 'DELETE', headers: H_SRV });
  await fetch(`${URL_}/rest/v1/instrument_evaluations?id=eq.${notaA.id}`, { method: 'DELETE', headers: H_SRV });
  await fetch(`${URL_}/rest/v1/instrument_evaluations?id=eq.${notaB.id}`, { method: 'DELETE', headers: H_SRV });
  for (const [u, i] of [[A, idA], [B, idB]]) {
    await fetch(`${URL_}/auth/v1/admin/users/${i}`, { method: 'DELETE', headers: H_SRV });
    await fetch(`${URL_}/rest/v1/users?id=eq.${i}`, { method: 'DELETE', headers: H_SRV });
  }
  console.log('limpieza ok');
};

run().catch(e => console.error('error:', e.message));