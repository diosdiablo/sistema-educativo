-- 007_ciclos.sql
-- Agrega el concepto de "Ciclo" (año escolar / escuela) para poder reutilizar
-- la misma base el año que viene sin mezclar datos.
--
-- Idea: cada dato del colegio (alumnos, secciones, notas, asistencia,
-- instrumentos, horario, etc.) queda marcado con un ciclo. La app trabaja
-- siempre contra el ciclo ACTIVO; los cerrados se pueden abrir en solo
-- lectura. No se borra nada.
--
-- Ejecutar en Supabase -> SQL Editor, DESPUES de 006. Es idempotente.

BEGIN;

------------------------------------------------------------------
-- 1. Tabla de ciclos
------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ciclos (
  id            text PRIMARY KEY,
  nombre        text NOT NULL,
  anio          integer,
  colegio       text,
  colegio_corto text,
  codigo        text,
  logo_url      text,
  estado        text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'cerrado')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Un solo ciclo activo a la vez.
CREATE UNIQUE INDEX IF NOT EXISTS ciclos_un_activo
  ON ciclos ((estado)) WHERE estado = 'activo';

ALTER TABLE ciclos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ciclos_select_staff ON ciclos;
CREATE POLICY ciclos_select_staff ON ciclos
  FOR SELECT TO authenticated USING (true);

-- Sin sesión (pantalla de login y portal de padres) solo se ve el ciclo
-- activo, para mostrar el nombre correcto del colegio.
DROP POLICY IF EXISTS ciclos_select_anon ON ciclos;
CREATE POLICY ciclos_select_anon ON ciclos
  FOR SELECT TO anon USING (estado = 'activo');

DROP POLICY IF EXISTS ciclos_admin ON ciclos;
CREATE POLICY ciclos_admin ON ciclos
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- Primer ciclo: los datos que ya existen son de este año y de este colegio.
INSERT INTO ciclos (id, nombre, anio, colegio, colegio_corto, codigo, estado)
SELECT 'ciclo-2026', 'Ciclo 2026', 2026,
       'I.E.P. AGROPECUARIO 110 - YURIMAGUAS', 'Portal Agro', '110', 'activo'
WHERE NOT EXISTS (SELECT 1 FROM ciclos);

------------------------------------------------------------------
-- 2. Helpers
------------------------------------------------------------------
CREATE OR REPLACE FUNCTION current_ciclo_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM ciclos WHERE estado = 'activo' LIMIT 1;
$$;

REVOKE ALL ON FUNCTION current_ciclo_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_ciclo_id() TO anon, authenticated;

-- Red de seguridad: si algun codigo olvida mandar el ciclo, se sella solo
-- con el ciclo activo al insertar.
CREATE OR REPLACE FUNCTION set_ciclo_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.ciclo_id IS NULL THEN
    NEW.ciclo_id := current_ciclo_id();
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION set_ciclo_id() FROM PUBLIC;

------------------------------------------------------------------
-- 3. Columna ciclo_id en los datos del colegio
--    (users, subjects, curriculum, login_history y push_subscriptions
--     quedan fuera: son catalogo nacional o cuentas, no del año)
------------------------------------------------------------------
DO $do$
DECLARE
  t text;
  tablas text[] := ARRAY[
    'students', 'classes', 'attendance', 'grades', 'instruments',
    'instrument_evaluations', 'schedule', 'diagnostic_evaluations',
    'period_dates', 'planning_documents', 'learning_sessions', 'behavior',
    'events', 'chat_messages'
  ];
BEGIN
  FOREACH t IN ARRAY tablas LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS ciclo_id text REFERENCES ciclos(id)', t);
    -- Todo lo que ya existe se asigna al ciclo activo (hoy: 2026).
    EXECUTE format(
      'UPDATE %I SET ciclo_id = (SELECT id FROM ciclos WHERE estado = ''activo'' LIMIT 1) WHERE ciclo_id IS NULL',
      t
    );
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (ciclo_id)', t || '_ciclo_idx', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_ciclo ON %I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_ciclo BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION set_ciclo_id()',
      t
    );
  END LOOP;
END $do$;

------------------------------------------------------------------
-- 3b. Los bimestres ya cargados pasan a tener id "ciclo:periodo"
--     (asi el ciclo nuevo no pisa las fechas del ciclo anterior)
------------------------------------------------------------------
UPDATE period_dates
   SET id = ciclo_id || ':' || id
 WHERE ciclo_id IS NOT NULL
   AND position(':' in id) = 0;

------------------------------------------------------------------
-- 4. Portal de padres: solo hijos del ciclo activo
--    (si un apoderado tuvo hijos el año anterior, no se mezclan)
------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parent_verify(p_dni text, p_birth_date text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dni        text := regexp_replace(coalesce(p_dni, ''), '\D', '', 'g');
  v_date       text := parent_norm_date(p_birth_date);
  v_blocked    timestamptz;
  v_failures   integer;
  v_children   jsonb;
BEGIN
  IF v_dni = '' OR v_date IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'datos');
  END IF;

  SELECT blocked_until INTO v_blocked
    FROM parent_login_attempts WHERE dni = v_dni;

  IF v_blocked IS NOT NULL THEN
    IF v_blocked > now() THEN
      RETURN jsonb_build_object('ok', false, 'error', 'bloqueado');
    END IF;
    DELETE FROM parent_login_attempts WHERE dni = v_dni;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM students s
     WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni
       AND parent_norm_date(s.birth_date) = v_date
       AND (s.ciclo_id IS NULL OR s.ciclo_id = current_ciclo_id())
  ) THEN
    INSERT INTO parent_login_attempts (dni, failures, first_failure_at)
    VALUES (v_dni, 1, now())
    ON CONFLICT (dni) DO UPDATE
      SET failures = CASE
                       WHEN parent_login_attempts.first_failure_at < now() - interval '15 minutes' THEN 1
                       ELSE parent_login_attempts.failures + 1
                     END,
          first_failure_at = CASE
                       WHEN parent_login_attempts.first_failure_at < now() - interval '15 minutes' THEN now()
                       ELSE parent_login_attempts.first_failure_at
                     END
    RETURNING failures INTO v_failures;

    IF v_failures >= 5 THEN
      UPDATE parent_login_attempts
         SET blocked_until = now() + interval '15 minutes'
       WHERE dni = v_dni;
      RETURN jsonb_build_object('ok', false, 'error', 'bloqueado');
    END IF;

    RETURN jsonb_build_object('ok', false, 'error', 'datos');
  END IF;

  SELECT coalesce(
           jsonb_agg(
             jsonb_build_object('id', s.id, 'name', s.name, 'class_id', s.class_id)
             ORDER BY s.name
           ), '[]'::jsonb)
    INTO v_children
    FROM students s
   WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni
     AND (s.ciclo_id IS NULL OR s.ciclo_id = current_ciclo_id());

  DELETE FROM parent_login_attempts WHERE dni = v_dni;

  RETURN jsonb_build_object('ok', true, 'children', v_children, 'birth_date', v_date);
END $$;

REVOKE ALL ON FUNCTION parent_verify(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION parent_verify(text, text) FROM anon, authenticated;

COMMIT;
