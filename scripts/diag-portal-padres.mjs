// Demuestra el problema del portal de padres: con SOLO la clave publica
// (la que va en el navegador de cualquier visitante) y un DNI, se obtienen
// las notas de esa familia. No imprime nombres ni DNIs: solo conteos.
import fs from 'node:fs';

const env = fs.readFileSync('.env', 'utf8');
const val = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const URL_ = val('VITE_SUPABASE_URL');
const ANON = val('VITE_SUPABASE_ANON_KEY');
const SERVICE = val('SUPABASE_SERVICE_ROLE_KEY');

// El DNI del apoderado NO es secreto en el colegio: esta en la ficha, en la
// libreta, en la lista de asistencia. Aca lo saco de la base solo para probar.
const rows = await (await fetch(`${URL_}/rest/v1/students?select=guardian_dni&guardian_dni=not.is.null&limit=1`, {
  headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` }
})).json();
const dni = String(rows[0].guardian_dni).replace(/\D/g, '');
console.log('DNI usado: ' + dni.slice(0, 2) + '****' + dni.slice(-1) + ' (apoderado real del colegio, oculto)');

// A partir de aca, rol de "cualquiera": la clave publica del navegador.
const r = await fetch(`${URL_}/rest/v1/rpc/parent_portal`, {
  method: 'POST',
  headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_dni: dni })
});
const data = await r.json();
const n = (x) => (Array.isArray(x) ? x.length : 0);
console.log('respuesta HTTP: ' + r.status);
console.log('  alumnos devueltos:      ' + n(data.students));
console.log('  notas devueltas:        ' + n(data.grades));
console.log('  evaluaciones devueltas: ' + n(data.instrument_evaluations));
console.log('  asistencia devuelta:    ' + n(data.attendance));
console.log('  conducta devuelta:      ' + n(data.behavior));
