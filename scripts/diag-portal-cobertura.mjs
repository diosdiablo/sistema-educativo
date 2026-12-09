// Cuenta cuantas familias podrian entrar al portal con la regla nueva:
// DNI del apoderado valido + fecha de nacimiento del alumno interpretable.
// No imprime nombres ni DNIs.
import fs from 'node:fs';

const env = fs.readFileSync('.env', 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const S = val('SUPABASE_SERVICE_ROLE_KEY');
const H = { apikey: S, Authorization: `Bearer ${S}` };

const norm = (v) => {
  if (!v) return null;
  const t = String(v).trim();
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const parts = t.split(/\D+/).filter(Boolean);
  if (parts.length !== 3) return null;
  let [d, m, y] = parts;
  if (y.length === 2) y = Number(y) < 30 ? '20' + y : '19' + y;
  if (!/^\d{4}$/.test(y)) return null;
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  if (dt.getFullYear() !== Number(y) || dt.getMonth() !== Number(m) - 1 || dt.getDate() !== Number(d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

const rows = await (await fetch(`${URL_}/rest/v1/students?select=id,name,class_id,guardian_dni,birth_date&limit=2000`, { headers: H })).json();
const okDni = (s) => String(s.guardian_dni || '').replace(/\D/g, '').length === 8;
const okDate = (s) => Boolean(norm(s.birth_date));

const total = rows.length;
const sinDni = rows.filter((s) => !okDni(s));
const conDniSinFecha = rows.filter((s) => okDni(s) && !okDate(s));
const listos = rows.filter((s) => okDni(s) && okDate(s));

const familias = new Set(listos.map((s) => String(s.guardian_dni).replace(/\D/g, '')));
const secciones = {};
rows.forEach((s) => {
  const k = s.class_id || 'sin seccion';
  secciones[k] = secciones[k] || { total: 0, listos: 0 };
  secciones[k].total++;
  if (okDni(s) && okDate(s)) secciones[k].listos++;
});

console.log(`alumnos: ${total}`);
console.log(`  pueden entrar (DNI + fecha ok): ${listos.length}  -> ${familias.size} apoderados`);
console.log(`  sin DNI valido:                 ${sinDni.length}`);
console.log(`  con DNI pero sin fecha valida:  ${conDniSinFecha.length}`);
console.log('\nalumnos que hay que corregir, por seccion:');
Object.entries(secciones)
  .filter(([, v]) => v.listos < v.total)
  .sort((a, b) => a[0].localeCompare(b[0]))
  .forEach(([k, v]) => console.log(`  ${k.padEnd(18)} ${v.total - v.listos} de ${v.total}`));
