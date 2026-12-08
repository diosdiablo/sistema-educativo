import { requireStaff, isStaff, ApiError, handle } from './_auth.js';

// Guarda la suscripción push del personal.
// Antes usaba la anon key y confiaba en el userId del body: con RLS activo la
// escritura fallaba (las notificaciones push estaban muertas) y cualquiera
// podía guardar una suscripción a nombre de otro. Ahora:
//   - se exige sesión de personal;
//   - el user_id sale del token, no del body (un admin puede indicar otro);
//   - se escribe con service_role.
const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

  const staff = await requireStaff(req);
  if (!isStaff(staff.role)) throw new ApiError(403, 'Solo el personal puede recibir notificaciones');

  const { subscription } = req.body || {};
  if (!subscription || !subscription.endpoint) return res.status(400).json({ error: 'Faltan datos' });

  const targetId = staff.role === 'admin' && req.body?.userId ? String(req.body.userId) : staff.staffId;
  const client = staff.admin;
  if (!client) return res.status(500).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor' });

  const { error } = await client.from('push_subscriptions').upsert(
    {
      user_id: targetId,
      user_name: staff.name || '',
      subscription: JSON.stringify(subscription),
      updated_at: new Date().toISOString()
    },
    { onConflict: 'user_id' }
  );

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ ok: true });
};

export default handle(handler);