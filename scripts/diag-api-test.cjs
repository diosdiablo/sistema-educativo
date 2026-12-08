// Verifica en producción que /api/groq, /api/subscribe y /api/notify exijan sesión.
//   node scripts/diag-api-test.cjs crear|borrar
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const ANON = val('VITE_SUPABASE_ANON_KEY');
const SERVICE = val('SUPABASE_SERVICE_ROLE_KEY');
const WEB = 'https://sistema-educativo-olive.vercel.app';
const H_SRV = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const USER = 'zz_api_temp';
const PASS = 'Api$2026x';

const crear = async () => {
  const u = await (await fetch(`${URL_}/auth/v1/admin/users`, {
    method: 'POST', headers: H_SRV,
    body: JSON.stringify({ email: `${USER}@portalagro.local`, password: PASS, email_confirm: true })
  })).json();
  await fetch(`${URL_}/rest/v1/users`, {
    method: 'POST', headers: H_SRV,
    body: JSON.stringify({ id: u.id, name: 'API TEST', username: USER, password: '', role: 'teacher', assignments: [], auth_id: u.id })
  });
  const tok = await (await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${USER}@portalagro.local`, password: PASS })
  })).json();
  return tok.access_token;
};

const borrar = async () => {
  const rows = await (await fetch(`${URL_}/rest/v1/users?username=eq.${USER}&select=id,auth_id`, { headers: H_SRV })).json();
  if (!rows.length) return console.log('no existía');
  await fetch(`${URL_}/auth/v1/admin/users/${rows[0].auth_id}`, { method: 'DELETE', headers: H_SRV });
  await fetch(`${URL_}/rest/v1/users?id=eq.${rows[0].id}`, { method: 'DELETE', headers: H_SRV });
  console.log('usuario temporal borrado');
};

const probar = async (token) => {
  const endpoints = [
    ['groq (IA)', '/api/groq', { params: { grado: '1°', area: 'Matemática', tema: 'Fracciones', duracion: '90', competencias: 'Resuelve problemas de cantidad' } }],
    ['subscribe', '/api/subscribe', { subscription: { endpoint: 'https://fcm.googleapis.com/prueba', keys: { p256dh: 'x', auth: 'y' } }, userId: 'x' }],
    ['notify', '/api/notify', { title: 'prueba', message: 'hola', url: '/chat' }],
  ];
  for (const [nombre, ruta, body] of endpoints) {
    const sin = await fetch(WEB + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const sinTxt = await sin.text();
    const con = await fetch(WEB + ruta, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
    const conTxt = await con.text();
    console.log(`${nombre.padEnd(9)} sin sesion -> ${sin.status} ${sinTxt.slice(0, 60).replace(/\n/g, ' ')}`);
    console.log(`${''.padEnd(9)} con sesion -> ${con.status} ${conTxt.slice(0, 70).replace(/\n/g, ' ')}`);
  }
};

const main = async () => {
  const modo = process.argv[2];
  if (modo === 'borrar') return borrar().catch(e => console.error(e.message));
  if (modo === 'crear') return console.log('usuario temporal creado');
  // renueva el token del usuario temporal
  const tok = await (await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${USER}@portalagro.local`, password: PASS })
  })).json();
  if (!tok.access_token) return console.log('no se pudo iniciar sesion:', JSON.stringify(tok).slice(0, 120));
  await probar(tok.access_token);
};
main().catch(e => console.error('error:', e.message));