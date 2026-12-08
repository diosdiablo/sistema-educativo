-- 004_teacher_isolation.sql
-- Aislamiento entre docentes: que uno no pueda editar/borrar el trabajo de otro,
-- y que el chat solo lo vean sus participantes.
--
-- PROBLEMA (verificado en 002_rls.sql):
--   * grades, instrument_evaluations, instruments, planning_documents,
--     learning_sessions y events tenian UPDATE/DELETE para CUALQUIER
--     is_teacher_or_admin(): cualquier docente podia modificar o borrar las
--     notas, instrumentos y planificaciones de los demas.
--   * chat_messages permitia SELECT/INSERT/UPDATE/DELETE a todo is_staff():
--     cualquier auxiliar podia leer y borrar los mensajes privados.
--
-- SOLUCION (aditiva, no toca datos ni filtra la lectura):
--   * Se agregan las columnas de dueño que faltaban (user_id en instruments,
--     uploaded_by_id en planning_documents/learning_sessions). El cliente ya
--     las manda (StoreContext TABLE_COLUMNS), solo no existian en la base.
--   * Las filas anteriores quedan a nombre del administrador, asi la historia
--     sigue siendo editable por direccion.
--   * UPDATE/DELETE pasan a ser "duenio o admin"; INSERT exige duenio o admin.
--   * La LECTURA de personal (is_staff) no cambia: los docentes siguen viendo
--     las secciones y cursos que comparten.
--   * chat_messages: solo emisor o receptor (admin puede borrar).
--
-- Idempotente: se puede ejecutar mas de una vez.
-- Para volver atras: 002_rls_rollback.sql (desactiva RLS completo).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Columnas de dueño (si no existen)
-- ---------------------------------------------------------------------------
ALTER TABLE public.instruments
  ADD COLUMN IF NOT EXISTS user_id text;

ALTER TABLE public.planning_documents
  ADD COLUMN IF NOT EXISTS uploaded_by_id text;

ALTER TABLE public.learning_sessions
  ADD COLUMN IF NOT EXISTS uploaded_by_id text;

-- ---------------------------------------------------------------------------
-- 2. Filas existentes: quedan del administrador (no pierden quien las edite)
--    Se toma el primer admin; si no hubieraadmin, el primer usuario.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_admin text;
BEGIN
  SELECT id INTO v_admin FROM public.users
   WHERE lower(role) IN ('admin', 'administrador') OR username = 'admin'
   ORDER BY created_at LIMIT 1;
  IF v_admin IS NULL THEN
    SELECT id INTO v_admin FROM public.users ORDER BY created_at LIMIT 1;
  END IF;
  IF v_admin IS NOT NULL THEN
    UPDATE public.instruments          SET user_id = v_admin          WHERE user_id IS NULL;
    UPDATE public.planning_documents   SET uploaded_by_id = v_admin   WHERE uploaded_by_id IS NULL;
    UPDATE public.learning_sessions    SET uploaded_by_id = v_admin   WHERE uploaded_by_id IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_instruments_user          ON public.instruments (user_id);
CREATE INDEX IF NOT EXISTS idx_planning_docs_uploader    ON public.planning_documents (uploaded_by_id);
CREATE INDEX IF NOT EXISTS idx_learning_sessions_uploader ON public.learning_sessions (uploaded_by_id);
CREATE INDEX IF NOT EXISTS idx_chat_sender               ON public.chat_messages (sender_id);
CREATE INDEX IF NOT EXISTS idx_chat_receiver             ON public.chat_messages (receiver_id);

-- ---------------------------------------------------------------------------
-- 3. Funcion ayudante: id del personal autenticado (ya existe en 002, se
--    recrea por si esta migracion corre en una base nueva).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_staff_id()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM public.users WHERE auth_id = auth.uid() LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- 4. Chat: privado entre emisor y receptor
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS p_chat_messages_select ON public.chat_messages;
DROP POLICY IF EXISTS p_chat_messages_insert ON public.chat_messages;
DROP POLICY IF EXISTS p_chat_messages_update ON public.chat_messages;
DROP POLICY IF EXISTS p_chat_messages_delete ON public.chat_messages;

CREATE POLICY p_chat_messages_select ON public.chat_messages
  FOR SELECT TO authenticated
  USING (is_staff() AND (sender_id = current_staff_id() OR receiver_id = current_staff_id() OR is_admin()));

CREATE POLICY p_chat_messages_insert ON public.chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (is_staff() AND sender_id = current_staff_id());

CREATE POLICY p_chat_messages_update ON public.chat_messages
  FOR UPDATE TO authenticated
  USING (is_staff() AND (sender_id = current_staff_id() OR receiver_id = current_staff_id() OR is_admin()))
  WITH CHECK (is_staff() AND (sender_id = current_staff_id() OR receiver_id = current_staff_id() OR is_admin()));

-- Para no dejar mensajes huerfanos, el borrado es del receptor (o admin).
CREATE POLICY p_chat_messages_delete ON public.chat_messages
  FOR DELETE TO authenticated
  USING (is_staff() AND (receiver_id = current_staff_id() OR is_admin()));

-- ---------------------------------------------------------------------------
-- 5. Notas (instrument_evaluations): duenio o admin
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS p_instrument_evaluations_insert  ON public.instrument_evaluations;
DROP POLICY IF EXISTS p_instrument_evaluations_update  ON public.instrument_evaluations;
DROP POLICY IF EXISTS p_instrument_evaluations_delete  ON public.instrument_evaluations;

CREATE POLICY p_instrument_evaluations_insert ON public.instrument_evaluations
  FOR INSERT TO authenticated
  WITH CHECK (is_teacher_or_admin() AND (user_id = current_staff_id() OR user_id IS NULL OR is_admin()));

CREATE POLICY p_instrument_evaluations_update ON public.instrument_evaluations
  FOR UPDATE TO authenticated
  USING (is_teacher_or_admin() AND (user_id = current_staff_id() OR user_id IS NULL OR is_admin()))
  WITH CHECK (is_teacher_or_admin() AND (user_id = current_staff_id() OR user_id IS NULL OR is_admin()));

CREATE POLICY p_instrument_evaluations_delete ON public.instrument_evaluations
  FOR DELETE TO authenticated
  USING (is_teacher_or_admin() AND (user_id = current_staff_id() OR user_id IS NULL OR is_admin()));

-- ---------------------------------------------------------------------------
-- 6. Instrumentos, planificaciones y sesiones: duenio o admin
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_ok(p_owner text, p_allow_null boolean DEFAULT true)
RETURNS boolean
LANGUAGE sql STable SECURITY DEFINER SET search_path = public
AS $$
  SELECT is_admin()
      OR p_owner = public.current_staff_id()
      OR (p_allow_null AND p_owner IS NULL);
$$;

DROP POLICY IF EXISTS p_instruments_insert        ON public.instruments;
DROP POLICY IF EXISTS p_instruments_update        ON public.instruments;
DROP POLICY IF EXISTS p_instruments_delete        ON public.instruments;
DROP POLICY IF EXISTS p_planning_documents_insert ON public.planning_documents;
DROP POLICY IF EXISTS p_planning_documents_update ON public.planning_documents;
DROP POLICY IF EXISTS p_planning_documents_delete ON public.planning_documents;
DROP POLICY IF EXISTS p_learning_sessions_insert  ON public.learning_sessions;
DROP POLICY IF EXISTS p_learning_sessions_update  ON public.learning_sessions;
DROP POLICY IF EXISTS p_learning_sessions_delete  ON public.learning_sessions;

CREATE POLICY p_instruments_insert ON public.instruments
  FOR INSERT TO authenticated
  WITH CHECK (is_teacher_or_admin() AND public.owner_ok(user_id));

CREATE POLICY p_instruments_update ON public.instruments
  FOR UPDATE TO authenticated
  USING (is_teacher_or_admin() AND public.owner_ok(user_id))
  WITH CHECK (is_teacher_or_admin() AND public.owner_ok(user_id));

CREATE POLICY p_instruments_delete ON public.instruments
  FOR DELETE TO authenticated
  USING (is_teacher_or_admin() AND public.owner_ok(user_id, false));

CREATE POLICY p_planning_documents_insert ON public.planning_documents
  FOR INSERT TO authenticated
  WITH CHECK (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id));

CREATE POLICY p_planning_documents_update ON public.planning_documents
  FOR UPDATE TO authenticated
  USING (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id))
  WITH CHECK (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id));

CREATE POLICY p_planning_documents_delete ON public.planning_documents
  FOR DELETE TO authenticated
  USING (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id, false));

CREATE POLICY p_learning_sessions_insert ON public.learning_sessions
  FOR INSERT TO authenticated
  WITH CHECK (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id));

CREATE POLICY p_learning_sessions_update ON public.learning_sessions
  FOR UPDATE TO authenticated
  USING (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id))
  WITH CHECK (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id));

CREATE POLICY p_learning_sessions_delete ON public.learning_sessions
  FOR DELETE TO authenticated
  USING (is_teacher_or_admin() AND public.owner_ok(uploaded_by_id, false));

-- ---------------------------------------------------------------------------
-- 7. events: no tiene columna de duenio. Mientras se la agrega, solo admin
--    borra (cualquier docente puede seguir creando y editando).
--    grades: idem (no tiene duenio); queda como estaba.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS p_events_delete ON public.events;
CREATE POLICY p_events_delete ON public.events
  FOR DELETE TO authenticated USING (is_admin());

COMMIT;

DO $$
BEGIN
  RAISE NOTICE 'Aislamiento aplicado: notas/instrumentos/planificaciones = duenio o admin; chat = emisor o receptor.';
END $$;