// Verifica en produccion la migracion 006 con un alumno temporal.
//   node scripts/diag-portal-verificar.mjs
// Crea el alumno, prueba los 6 casos y lo borra (alumno, intentos e historial).
import fs from 'node:fs';

const env = fs.readFileSync('.env', 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const ANON = val('VITE_SUPABASE_ANON_KEY');
const S = val('SUPABASE_SERVICE_ROLE_KEY');

const H_SRV = { apikey: S, Authorization: `Bearer ${S}`, 'Content-Type': 'application/json' };
const H_PUB = { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' };

const ID = 'zz_portal_temp';
const DNI = '99990001';
const FECHA_OK = '2011-03-07';
const FECHA_MAL = '2011-03-08';

const rpc = async (fn, body) => {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H_PUB, body: JSON.stringify(body) });
  let data;
  try { data = await r.json(); } catch { data = null; }
  return { status: r.status, data };
};

const limpiar = async () => {
  await fetch(`${URL_}/rest/v1/students?id=eq.${ID}`, { method: 'DELETE', headers: H_SRV });
  await fetch(`${URL_}/rest/v1/parent_login_attempts?dni=eq.${DNI}`, { method: 'DELETE', headers: H_SRV });
  await fetch(`${URL_}/rest/v1/login_history?user_id=eq.${DNI}`, { method: 'DELETE', headers: H_SRV });
};

const ok = (b) => (b ? 'OK  ' : 'FALLA');
let fallos = 0;

try {
  await limpiar();
  const ins = await fetch(`${URL_}/rest/v1/students`, {
    method: 'POST', headers: H_SRV,
    body: JSON.stringify({
      id: ID, name: 'ALUMNO PRUEBA PORTAL', class_id: '1° GRADO A',
      guardian_name: 'APODERADO PRUEBA', guardian_dni: DNI, birth_date: '7/3/2011'
    })
  });
  if (ins.status >= 300) throw new Error('no se pudo crear el alumno: ' + ins.status + ' ' + (await ins.text()));
  console.log(`alumno temporal creado (DNI ${DNI}, nacimiento 07/03/2011 guardado como '7/3/2011')\n`);

  // 1. La puerta vieja: llamar con SOLO el DNI ya no devuelve datos.
  const viejaLogin = await rpc('parent_login', { p_dni: DNI });
  const viejaPortal = await rpc('parent_portal', { p_dni: DNI });
  const viejaOk = !(viejaLogin.data?.ok) && (viejaPortal.data?.students || []).length === 0;
  if (!viejaOk) fallos++;
  console.log(`${ok(viejaOk)} 1. llamada vieja (solo DNI) -> login ${JSON.stringify(viejaLogin.data)}, portal ${(viejaPortal.data?.students || []).length} alumnos`);

  // 2. Login con la fecha correcta.
  const buen = await rpc('parent_login', { p_dni: DNI, p_birth_date: FECHA_OK });
  const buenOk = buen.data?.ok === true && (buen.data?.children || []).length === 1;
  if (!buenOk) fallos++;
  console.log(`${ok(buenOk)} 2. DNI + fecha correcta -> ${JSON.stringify(buen.data)}`);

  // 3. El portal devuelve los datos del hijo.
  const portal = await rpc('parent_portal', { p_dni: DNI, p_birth_date: FECHA_OK });
  const portalOk = portal.data?.ok === true && (portal.data?.students || []).length === 1 &&
    Array.isArray(portal.data?.attendance) && Array.isArray(portal.data?.grades);
  if (!portalOk) fallos++;
  console.log(`${ok(portalOk)} 3. portal con fecha correcta -> ${(portal.data?.students || []).length} alumno, ${(portal.data?.attendance || []).length} filas de asistencia`);

  // 4. Fecha incorrecta: rechazo.
  const mal = await rpc('parent_login', { p_dni: DNI, p_birth_date: FECHA_MAL });
  const malOk = mal.data?.ok === false && mal.data?.error === 'datos';
  if (!malOk) fallos++;
  console.log(`${ok(malOk)} 4. DNI + fecha incorrecta -> ${JSON.stringify(mal.data)}`);

  // 5. Cuatro intentos mas: al quinto cae el bloqueo.
  let bloqueo = null;
  for (let i = 0; i < 4; i++) {
    bloqueo = await rpc('parent_login', { p_dni: DNI, p_birth_date: FECHA_MAL });
  }
  const bloqueoOk = bloqueo.data?.error === 'bloqueado';
  if (!bloqueoOk) fallos++;
  console.log(`${ok(bloqueoOk)} 5. quinto intento fallido -> ${JSON.stringify(bloqueo.data)}`);

  // 6. Ni con la fecha correcta mientras dura el bloqueo.
  const durante = await rpc('parent_login', { p_dni: DNI, p_birth_date: FECHA_OK });
  const duranteOk = durante.data?.error === 'bloqueado';
  if (!duranteOk) fallos++;
  console.log(`${ok(duranteOk)} 6. fecha correcta durante el bloqueo -> ${JSON.stringify(durante.data)}`);
} finally {
  await limpiar();
  console.log('\ntemporal borrado (alumno, intentos e historial)');
}

console.log(fallos === 0 ? '\nTODO BIEN' : `\n${fallos} COMPROBACIONES FALLARON`);
