const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const envFile = path.join(root, '.env');

function readDotEnv() {
  const out = {};
  if (!fs.existsSync(envFile)) return out;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r\n|\r|\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return out;
}

const fromFile = readDotEnv();
const get = (key) => process.env[key] || fromFile[key];

// Sin estas dos la app no arranca. El build falla a proposito para no
// desplegar una version rota: en Vercel tienen que estar como env vars.
const required = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];
const missing = required.filter((key) => !get(key));

if (missing.length > 0) {
  console.error('\n[check-env] Faltan variables de entorno obligatorias:');
  for (const key of missing) console.error(`  - ${key}`);
  console.error('[check-env] Configuralas en Vercel > Settings > Environment Variables (o en tu .env local).\n');
  process.exit(1);
}

// Avisos: la app arranca, pero una funcion queda degradada.
const warnings = [
  ['VITE_VAPID_PUBLIC_KEY', 'los navegadores no van a poder suscribirse a notificaciones push'],
  ['VAPID_PRIVATE_KEY', 'el envio de notificaciones push va a fallar'],
  ['GROQ_API_KEY', 'la generacion de sesiones con IA va a fallar'],
  ['SUPABASE_SERVICE_ROLE_KEY', 'no se van a poder crear usuarios, cambiar contraseñas ni borrarlos desde la app']
];

for (const [key, effect] of warnings) {
  if (!get(key)) console.warn(`[check-env] Aviso: falta ${key} -> ${effect}.`);
}
