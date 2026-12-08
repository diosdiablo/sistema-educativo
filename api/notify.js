import webpush from 'web-push';
import { requireStaff, isStaff, isAdmin, ApiError, handle } from './_auth.js';

// Envía notificaciones push al personal.
// Antes: sin autenticación (cualquiera podía enviar), con la anon key (no podía
// leer push_subscriptions con RLS activo) y con setVapidDetails al importar el
// módulo (si faltaban las variables, la función entera crasheaba).
// Ahora: exige sesión de personal, y solo admin puede enviar a otra persona.
const getVapid = () => ({
  publicKey: process.env.VITE_VAPID_PUBLIC_KEY,
  privateKey: process.env.VAPID_PRIVATE_KEY
});

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

  const staff = await requireStaff(req);
  if (!isStaff(staff.role)) throw new ApiError(403, 'Solo el personal del colegio recibe notificaciones');

  const { publicKey, privateKey } = getVapid();
  if (!publicKey || !privateKey) {
    return res.status(500).json({ error: 'Faltan las claves VAPID en el servidor' });
  }
  // Se configura dentro del handler: si falta una variable, responde 500 en
  // lugar de romper todo el archivo al importarlo.
  webpush.setVapidDetails('mailto:admin@portalagro110.com', publicKey, privateKey);

  const { title, message, url, userId } = req.body || {};
  if (!title) return res.status(400).json({ error: 'Falta título' });

  // Solo un administrador puede mandar a otra persona; el resto, a sí mismo.
  const targetId = userId && isAdmin(staff.role) ? String(userId) : staff.staffId;

  const client = staff.admin;
  if (!client) return res.status(500).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor' });

  const { data: subscriptions, error } = await client
    .from('push_subscriptions')
    .select('subscription, user_id')
    .eq('user_id', targetId);

  if (error) return res.status(500).json({ error: error.message });
  if (!subscriptions?.length) return res.json({ sent: 0 });

  const payload = JSON.stringify({ title, message, url: url || '/' });
  let sent = 0;

  await Promise.allSettled(
    subscriptions.map(async (row) => {
      try {
        const sub = JSON.parse(row.subscription);
        await webpush.sendNotification(sub, payload);
        sent++;
      } catch (err) {
        // Suscripción vencida: se limpia para no reintentarla.
        if (err.statusCode === 410 || err.statusCode === 404) {
          await client.from('push_subscriptions').delete().eq('subscription', row.subscription);
        }
      }
    })
  );

  return res.json({ sent });
};

export default handle(handler);