// Admin temporal para probar la pantalla de Ciclos en local.
//   node scripts/tmp-admin-ciclos.mjs crear|borrar
import fs from 'node:fs';

const env = fs.readFileSync('.env', 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const S = val('SUPABASE_SERVICE_ROLE_KEY');
const H = { apikey: S, Authorization: `Bearer ${S}`, 'Content-Type': 'application/json' };

const USERNAME = 'zz_ciclo_temp';
const EMAIL = `${USERNAME}@portalagro.local`;
const PASS = 'PruebaCiclo2026!';

if (process.argv[2] === 'crear') {
  let userId = null;
  const r = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ email: EMAIL, password: PASS, email_confirm: true })
  });
  const body = await r.json();
  if (r.status >= 300) {
    const list = await (await fetch(`${URL_}/auth/v1/admin/users?per_page=200`, { headers: H })).json();
    const found = (list.users || []).find(u => u.email === EMAIL);
    if (!found) throw new Error('auth: ' + r.status + ' ' + JSON.stringify(body).slice(0, 200));
    userId = found.id;
  } else {
    userId = body.id;
  }

  await fetch(`${URL_}/rest/v1/users?id=eq.${userId}`, { method: 'DELETE', headers: H });
  const ins = await fetch(`${URL_}/rest/v1/users`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: `zz-ciclo-${Date.now()}`,
      auth_id: userId,
      username: USERNAME,
      name: 'PRUEBA CICLOS',
      role: 'admin',
      password: '',
      assignments: []
    })
  });
  console.log('crear:', ins.status < 300 ? 'ok' : await ins.text());
  console.log('usuario:', USERNAME, '| pass:', PASS, '| auth id:', userId);
}

if (process.argv[2] === 'borrar') {
  const list = await (await fetch(`${URL_}/auth/v1/admin/users?per_page=200`, { headers: H })).json();
  const found = (list.users || []).find(u => u.email === EMAIL);
  if (found) {
    await fetch(`${URL_}/rest/v1/users?auth_id=eq.${found.id}`, { method: 'DELETE', headers: H });
    await fetch(`${URL_}/rest/v1/users?username=eq.${USERNAME}`, { method: 'DELETE', headers: H });
    await fetch(`${URL_}/auth/v1/admin/users/${found.id}`, { method: 'DELETE', headers: H });
  }
  console.log('borrado');
}
