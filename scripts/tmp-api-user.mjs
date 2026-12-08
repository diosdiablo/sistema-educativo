// Crea (o borra) el usuario temporal para probar los endpoints.
//   node scripts/tmp-api-user.mjs crear|borrar
import fs from 'node:fs';
const env = fs.readFileSync('.env', 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const ANON = val('VITE_SUPABASE_ANON_KEY');
const S = val('SUPABASE_SERVICE_ROLE_KEY');
const H = { apikey: S, Authorization: `Bearer ${S}`, 'Content-Type': 'application/json' };
const USER = 'zz_api_temp';
const PASS = 'Api$2026x';

if (process.argv[2] === 'crear') {
  const prev = await (await fetch(`${URL_}/rest/v1/users?username=eq.${USER}&select=id`, { headers: H })).json();
  if (prev.length) console.log('ya existía la fila');
  const r = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ email: `${USER}@portalagro.local`, password: PASS, email_confirm: true })
  });
  const u = await r.json();
  console.log('crear auth:', r.status, u.id ? 'ok' : JSON.stringify(u).slice(0, 160));
  if (u.id) {
    const ins = await fetch(`${URL_}/rest/v1/users`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ id: u.id, name: 'API TEST', username: USER, password: '', role: 'teacher', assignments: [], auth_id: u.id })
    });
    console.log('insert users:', ins.status);
  }
}

if (process.argv[2] === 'login') {
  const t = await (await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${USER}@portalagro.local`, password: PASS })
  })).json();
  console.log('login:', t.access_token ? 'token ok' : JSON.stringify(t).slice(0, 160));
}

if (process.argv[2] === 'borrar') {
  const rows = await (await fetch(`${URL_}/rest/v1/users?username=eq.${USER}&select=id,auth_id`, { headers: H })).json();
  if (!rows.length) console.log('nada que borrar');
  for (const r of rows) {
    if (r.auth_id) await fetch(`${URL_}/auth/v1/admin/users/${r.auth_id}`, { method: 'DELETE', headers: H });
    await fetch(`${URL_}/rest/v1/users?id=eq.${r.id}`, { method: 'DELETE', headers: H });
  }
  console.log('borrado');
}