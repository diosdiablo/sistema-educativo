// Alumno temporal para probar la pantalla del portal en produccion.
//   node scripts/tmp-portal-alumno.mjs crear|borrar
import fs from 'node:fs';

const env = fs.readFileSync('.env', 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const S = val('SUPABASE_SERVICE_ROLE_KEY');
const H = { apikey: S, Authorization: `Bearer ${S}`, 'Content-Type': 'application/json' };

const ID = 'zz_portal_temp';
const DNI = '99990001';

if (process.argv[2] === 'crear') {
  const r = await fetch(`${URL_}/rest/v1/students`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      id: ID, name: 'ALUMNO PRUEBA PORTAL', dni: '99990002', class_id: '1° GRADO A',
      guardian_name: 'APODERADO PRUEBA', guardian_dni: DNI, guardian_phone: '999999999',
      birth_date: '7/3/2011', grade_level: '1° GRADO A'
    })
  });
  console.log('crear:', r.status, r.status < 300 ? 'ok' : (await r.text()).slice(0, 160));
}

if (process.argv[2] === 'borrar') {
  await fetch(`${URL_}/rest/v1/students?id=eq.${ID}`, { method: 'DELETE', headers: H });
  await fetch(`${URL_}/rest/v1/parent_login_attempts?dni=eq.${DNI}`, { method: 'DELETE', headers: H });
  await fetch(`${URL_}/rest/v1/login_history?user_id=eq.${DNI}`, { method: 'DELETE', headers: H });
  console.log('borrado');
}
