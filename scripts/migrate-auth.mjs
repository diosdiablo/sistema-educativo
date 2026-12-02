// Migra el personal de `users` (contraseña en texto plano) a Supabase Auth.
//
// Uso:
//   1. Correr migrations/001_auth.sql en Supabase -> SQL Editor.
//   2. Agregar SUPABASE_SERVICE_ROLE_KEY=... al .env local (nunca commitear).
//   3. node scripts/migrate-auth.mjs
//
// Es idempotente: si se corre dos veces, no duplica cuentas.
// Al final guarda un backup de las contraseñas viejas y las vacia de la base.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const root = process.cwd();
const envFile = path.join(root, '.env');

const readEnv = () => {
  const out = {};
  if (!fs.existsSync(envFile)) return out;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r\n|\r|\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) out[match[1]] = match[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return out;
};

const env = readEnv();
const url = env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey) {
  console.error('\n[error] Falta VITE_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.');
  console.error('        Agregala al .env local (Supabase > Settings > API > service_role).\n');
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false }
});

const EMAIL_DOMAIN = 'portalagro.local';
const emailFor = (username) => `${String(username).trim().toLowerCase()}@${EMAIL_DOMAIN}`;

const randomPassword = () =>
  `Ag${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}`;

const main = async () => {
  const { data: rows, error } = await supabase
    .from('users')
    .select('id, username, name, role, assignments, password, auth_id')
    .order('username');

  if (error) {
    if (/auth_id/.test(error.message)) {
      console.error('\n[error] La columna users.auth_id no existe.');
      console.error('        Corré primero migrations/001_auth.sql en el SQL Editor de Supabase.\n');
    } else {
      console.error('[error]', error.message);
    }
    process.exit(1);
  }

  console.log(`\nPersonal encontrado: ${rows.length}\n`);

  // Índice de cuentas de Auth ya existentes (por email).
  const existing = new Map();
  for (let page = 1; ; page += 1) {
    const { data, error: listError } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (listError) {
      console.error('[error] No se pudieron listar las cuentas de Auth:', listError.message);
      process.exit(1);
    }
    for (const user of data.users) {
      if (user.email) existing.set(user.email.toLowerCase(), user);
    }
    if (data.users.length < 200) break;
  }

  const report = [];
  const migrated = [];
  const credentials = [];

  for (const row of rows) {
    const email = emailFor(row.username);
    let password = String(row.password || '');
    let tempPassword = null;
    let status;

    let authUser = existing.get(email);

    if (!authUser) {
      if (password.length < 6) {
        tempPassword = randomPassword();
        password = tempPassword;
      }
      const { data, error: createError } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username: row.username, name: row.name }
      });
      if (createError) {
        report.push([row.username, email, `ERROR: ${createError.message}`]);
        continue;
      }
      authUser = data.user;
      status = tempPassword ? 'creada (contraseña temporal)' : 'creada';
    } else {
      status = 'ya existía';
    }

    const { error: linkError } = await supabase
      .from('users')
      .update({ auth_id: authUser.id })
      .eq('id', row.id);

    if (linkError) {
      report.push([row.username, email, `ERROR al vincular: ${linkError.message}`]);
      continue;
    }

    report.push([row.username, email, status, tempPassword || '']);
    migrated.push(row);
    credentials.push({ username: row.username, email, password });
  }

  // Verificación real: iniciar sesión tal como lo hará la app.
  const anonKey = env.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const checks = [];
  if (anonKey) {
    const checker = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    for (const cred of credentials) {
      const { error: signInError } = await checker.auth.signInWithPassword({
        email: cred.email,
        password: cred.password
      });
      checks.push([cred.username, signInError ? `FALLA: ${signInError.message}` : 'login OK']);
      if (!signInError) await checker.auth.signOut();
    }
  }

  // Backup de las contraseñas viejas antes de vaciarlas.
  if (migrated.length > 0) {
    const backupDir = path.join(os.tmpdir(), 'opencode');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `users-password-backup-${stamp}.json`);
    fs.writeFileSync(
      backupPath,
      JSON.stringify(
        rows.map((row) => ({ id: row.id, username: row.username, password: row.password })),
        null,
        2
      ),
      'utf8'
    );
    console.log(`Backup de contraseñas viejas: ${backupPath}\n`);

    for (const row of migrated) {
      if (!row.password) continue;
      await supabase.from('users').update({ password: '' }).eq('id', row.id);
    }
  }

  console.log('usuario'.padEnd(14), 'cuenta de acceso'.padEnd(38), 'estado');
  console.log('-'.repeat(78));
  for (const [username, email, status, temp] of report) {
    console.log(String(username).padEnd(14), email.padEnd(38), status);
    if (temp) console.log(' '.repeat(14), `contraseña temporal: ${temp}`);
  }

  if (checks.length > 0) {
    console.log('\nPrueba de inicio de sesión:');
    for (const [username, result] of checks) {
      console.log(`  ${String(username).padEnd(14)} ${result}`);
    }
  }

  console.log('\nListo. Verificá en Supabase > Authentication que estén las cuentas.');
  console.log('El personal entra con el mismo usuario y la misma contraseña de siempre.\n');
};

main().catch((err) => {
  console.error('[error]', err.message);
  process.exit(1);
});
