-- Paso 3: cerrar la base (RLS por rol + portal de padres por RPC).
--
-- Ejecutar UNA sola vez en Supabase -> SQL Editor (despues de 001_auth.sql).
-- Es idempotente: vuelve a crear las politicas desde cero si se corre de nuevo.
--
-- NO borra datos: solo habilita RLS, crea/borra politicas, funciones y un trigger.
--
-- Resumen de acceso:
--   anon (padres, sin cuenta)  -> sin acceso directo a tablas; solo parent_login() / parent_portal()
--   authenticated (personal)   -> lee todo; escribe segun su rol
--   service_role (api/staff)   -> sin cambios (bypassa RLS)
--
-- Todo va en UNA transaccion: si algo falla, no se aplica nada a medias.

BEGIN;
--
-- La matriz de escritura copia lo que la app ya permite en la interfaz:
--   admin      -> todo
--   teacher    -> academicas (notas, instrumentos, planificacion, calendario, estudiantes)
--   assistant  -> asistencia, conducta, horario, chat

------------------------------------------------------------------
-- 0. Helpers de rol
------------------------------------------------------------------

CREATE OR REPLACE FUNCTION is_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT current_staff_id() IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT current_staff_role() = 'admin'
$$;

-- teacher o admin (la app le bloquea las pantallas academicas al auxiliar)
CREATE OR REPLACE FUNCTION is_teacher_or_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT current_staff_role() IN ('teacher', 'admin')
$$;

-- Limpia la marca de "forzar salida" del usuario autenticado, sin darle
-- permiso general de escritura sobre `users`.
CREATE OR REPLACE FUNCTION clear_force_logout()
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE users SET force_logout = false WHERE auth_id = auth.uid()
$$;

REVOKE ALL ON FUNCTION clear_force_logout() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clear_force_logout() TO authenticated;

------------------------------------------------------------------
-- 1. Politicas actuales: borrar todas y habilitar RLS en todas las tablas
------------------------------------------------------------------

DO $$
DECLARE
  p record;
  t record;
BEGIN
  FOR p IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;

  FOR t IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

------------------------------------------------------------------
-- 2. Lectura: todo el personal autenticado lee todo
------------------------------------------------------------------

DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'attendance', 'behavior', 'chat_messages', 'classes', 'curriculum',
    'diagnostic_evaluations', 'events', 'grades', 'instrument_evaluations',
    'instruments', 'learning_sessions', 'login_history', 'period_dates',
    'planning_documents', 'profiles', 'push_subscriptions', 'schedule',
    'students', 'subjects', 'users'
  ];
BEGIN
  FOREACH t IN ARRAY tables
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (is_staff())',
      'p_' || t || '_select', t
    );
  END LOOP;
END $$;

------------------------------------------------------------------
-- 3. Escritura por rol
------------------------------------------------------------------

-- 3.1 Cualquier personal (asistencia, conducta, horario, chat)
DO $$
DECLARE
  t text;
  tables text[] := ARRAY['attendance', 'behavior', 'schedule', 'chat_messages'];
BEGIN
  FOREACH t IN ARRAY tables
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (is_staff())',
      'p_' || t || '_insert', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (is_staff()) WITH CHECK (is_staff())',
      'p_' || t || '_update', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (is_staff())',
      'p_' || t || '_delete', t
    );
  END LOOP;
END $$;

-- 3.2 Docente o admin (pantallas academicas)
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'grades', 'instrument_evaluations', 'instruments',
    'diagnostic_evaluations', 'planning_documents', 'learning_sessions',
    'events'
  ];
BEGIN
  FOREACH t IN ARRAY tables
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (is_teacher_or_admin())',
      'p_' || t || '_insert', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (is_teacher_or_admin()) WITH CHECK (is_teacher_or_admin())',
      'p_' || t || '_update', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (is_teacher_or_admin())',
      'p_' || t || '_delete', t
    );
  END LOOP;
END $$;

-- 3.3 Estudiantes: docente/admin cargan y editan; solo admin borra
CREATE POLICY p_students_insert ON public.students
  FOR INSERT TO authenticated WITH CHECK (is_teacher_or_admin());
CREATE POLICY p_students_update ON public.students
  FOR UPDATE TO authenticated USING (is_teacher_or_admin()) WITH CHECK (is_teacher_or_admin());
CREATE POLICY p_students_delete ON public.students
  FOR DELETE TO authenticated USING (is_admin());

-- 3.4 Configuracion del colegio: solo admin
DO $$
DECLARE
  t text;
  tables text[] := ARRAY['classes', 'subjects', 'curriculum', 'period_dates', 'profiles'];
BEGIN
  FOREACH t IN ARRAY tables
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (is_admin())',
      'p_' || t || '_insert', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin())',
      'p_' || t || '_update', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (is_admin())',
      'p_' || t || '_delete', t
    );
  END LOOP;
END $$;

-- 3.5 Usuarios: solo admin crea/edita/borra; cada uno puede actualizar su fila
--     (el trigger de abajo impide que se cambie el rol a si mismo).
CREATE POLICY p_users_insert ON public.users
  FOR INSERT TO authenticated WITH CHECK (is_admin());
CREATE POLICY p_users_update_admin ON public.users
  FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY p_users_update_self ON public.users
  FOR UPDATE TO authenticated USING (auth_id = auth.uid()) WITH CHECK (auth_id = auth.uid());
CREATE POLICY p_users_delete ON public.users
  FOR DELETE TO authenticated USING (is_admin());

CREATE OR REPLACE FUNCTION users_guard_self_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- service_role (api/staff) no tiene auth.uid(): no se le restringe nada.
  IF auth.uid() IS NOT NULL AND NOT is_admin() THEN
    NEW.id := OLD.id;
    NEW.username := OLD.username;
    NEW.role := OLD.role;
    NEW.assignments := OLD.assignments;
    NEW.auth_id := OLD.auth_id;
    NEW.password := OLD.password;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_users_guard_self_update ON public.users;
CREATE TRIGGER trg_users_guard_self_update
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION users_guard_self_update();

-- 3.6 Historial de accesos: cada uno registra el suyo; admin puede reparar todo
CREATE POLICY p_login_history_insert ON public.login_history
  FOR INSERT TO authenticated
  WITH CHECK (is_staff() AND (user_id = current_staff_id() OR is_admin()));
CREATE POLICY p_login_history_update ON public.login_history
  FOR UPDATE TO authenticated
  USING (is_staff() AND (user_id = current_staff_id() OR is_admin()))
  WITH CHECK (is_staff() AND (user_id = current_staff_id() OR is_admin()));
CREATE POLICY p_login_history_delete ON public.login_history
  FOR DELETE TO authenticated USING (is_admin());

-- 3.7 Notificaciones push: cada uno administra las suyas
CREATE POLICY p_push_subscriptions_insert ON public.push_subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (user_id = current_staff_id() OR is_admin());
CREATE POLICY p_push_subscriptions_update ON public.push_subscriptions
  FOR UPDATE TO authenticated
  USING (user_id = current_staff_id() OR is_admin())
  WITH CHECK (user_id = current_staff_id() OR is_admin());
CREATE POLICY p_push_subscriptions_delete ON public.push_subscriptions
  FOR DELETE TO authenticated
  USING (user_id = current_staff_id() OR is_admin());

------------------------------------------------------------------
-- 4. Portal de padres: funciones que devuelven SOLO sus hijos
------------------------------------------------------------------

-- Valida el DNI, registra el acceso y devuelve la lista de hijos.
CREATE OR REPLACE FUNCTION parent_login(p_dni text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_dni text := regexp_replace(coalesce(p_dni, ''), '\D', '', 'g');
  v_children jsonb;
  v_name text;
BEGIN
  IF v_dni = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DNI vacio');
  END IF;

  SELECT coalesce(
           jsonb_agg(
             jsonb_build_object('id', s.id, 'name', s.name, 'class_id', s.class_id)
             ORDER BY s.name
           ),
           '[]'::jsonb
         )
    INTO v_children
    FROM students s
   WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni;

  IF jsonb_array_length(v_children) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin hijos');
  END IF;

  SELECT guardian_name INTO v_name
    FROM students s
   WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni
     AND coalesce(s.guardian_name, '') <> ''
   LIMIT 1;

  INSERT INTO login_history (id, user_id, user_name, username, login_at)
  VALUES (
    gen_random_uuid()::text,
    v_dni,
    coalesce(v_name, 'Padre (DNI: ' || v_dni || ')'),
    v_dni,
    now()
  );

  RETURN jsonb_build_object('ok', true, 'children', v_children);
END $$;

-- Devuelve todo lo necesario para el panel, filtrado a los hijos de ese DNI.
CREATE OR REPLACE FUNCTION parent_portal(p_dni text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_dni text := regexp_replace(coalesce(p_dni, ''), '\D', '', 'g');
  v_children text[];
  v_class_ids text[];
BEGIN
  SELECT coalesce(array_agg(s.id), '{}')
    INTO v_children
    FROM students s
   WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni
     AND v_dni <> '';

  IF array_length(v_children, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'students', '[]'::jsonb, 'classes', '[]'::jsonb, 'subjects', '[]'::jsonb,
      'grades', '[]'::jsonb, 'attendance', '[]'::jsonb, 'behavior', '[]'::jsonb,
      'instrument_evaluations', '[]'::jsonb, 'instruments', '[]'::jsonb,
      'period_dates', '[]'::jsonb
    );
  END IF;

  SELECT coalesce(array_agg(DISTINCT s.class_id), '{}')
    INTO v_class_ids
    FROM students s
   WHERE s.id = ANY(v_children)
     AND s.class_id IS NOT NULL;

  RETURN jsonb_build_object(
    'students', (
      SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
        FROM students s WHERE s.id = ANY(v_children)
    ),
    'classes', (
      SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
        FROM classes c WHERE c.id = ANY(v_class_ids)
    ),
    'subjects', (
      SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) FROM subjects s
    ),
    'grades', (
      SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        FROM grades g WHERE g.student_id = ANY(v_children)
    ),
    'behavior', (
      SELECT coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb)
        FROM behavior b WHERE b.student_id = ANY(v_children)
    ),
    'instrument_evaluations', (
      SELECT coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb)
        FROM instrument_evaluations e WHERE e.student_id = ANY(v_children)
    ),
    'instruments', (
      SELECT coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb)
        FROM instruments i
        WHERE i.class_id IS NULL OR i.class_id = ANY(v_class_ids)
    ),
    'period_dates', (
      SELECT coalesce(jsonb_agg(to_jsonb(pd)), '[]'::jsonb) FROM period_dates pd
    ),
    -- La asistencia se guarda una fila por dia con un mapa alumno -> marcas:
    -- se devuelve la fila recortada a los hijos de este DNI.
    'attendance', (
      WITH recortado AS (
        SELECT
          a.id,
          a.date,
          (
            SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
              FROM jsonb_each(
                CASE
                  WHEN jsonb_typeof(a.records) = 'object' THEN a.records
                  WHEN jsonb_typeof(a.records) = 'string'
                    THEN coalesce((a.records #>> '{}')::jsonb, '{}'::jsonb)
                  ELSE '{}'::jsonb
                END
              ) AS e
             WHERE e.key = ANY(v_children)
          ) AS records
        FROM attendance a
      )
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'date', date, 'records', records)), '[]'::jsonb)
        FROM recortado
       WHERE records <> '{}'::jsonb
    )
  );
END $$;

REVOKE ALL ON FUNCTION parent_login(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION parent_portal(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION parent_login(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION parent_portal(text) TO anon, authenticated;

------------------------------------------------------------------
-- 5. Aviso en el log
------------------------------------------------------------------
DO $$
BEGIN
  RAISE NOTICE 'RLS activado: staff autenticado con permisos por rol; padres solo via parent_portal()/parent_login().';
END $$;

COMMIT;
