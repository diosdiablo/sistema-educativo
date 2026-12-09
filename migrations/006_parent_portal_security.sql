-- 006_parent_portal_security.sql
-- Cierra el hueco del portal de padres: hasta ahora `parent_login(p_dni)` y
-- `parent_portal(p_dni)` aceptaban SOLO el DNI y estaban abiertas a `anon`.
-- Como la anon key viaja en el navegador, cualquiera podia pedir las notas de
-- una familia llamando la funcion directamente (no hacia falta pasar por la
-- pantalla). Comprobado en produccion con la clave publica: devolvia alumnos,
-- evaluaciones y asistencia de un DNI real.
--
-- Cambios:
--   1. Las dos funciones exigen tambien la FECHA DE NACIMIENTO del hijo
--      (dato que maneja la familia, no es publico como el DNI).
--   2. Se borran las versiones viejas de 1 argumento: si quedaran, el hueco
--      seguiria abierto por ese lado.
--   3. Limite de intentos: 5 fallos en 15 minutos bloquean ese DNI 15 minutos.
--      Se controla en la base porque desde el navegador no se puede confiar.
--   4. No hay PIN: nadie crea, pierde ni resetea nada.
--
-- Ejecutar en Supabase -> SQL Editor. Es idempotente.

BEGIN;

------------------------------------------------------------------
-- 0. Intentos fallidos (solo la ven las funciones SECURITY DEFINER)
------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parent_login_attempts (
  dni              text PRIMARY KEY,
  failures         integer NOT NULL DEFAULT 0,
  first_failure_at timestamptz NOT NULL DEFAULT now(),
  blocked_until    timestamptz
);

ALTER TABLE parent_login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON parent_login_attempts FROM anon, authenticated;

------------------------------------------------------------------
-- 1. Normalizador de fechas
--    En la base hay de todo: '15/04/2009', '28/2/2010', '6/8/2009'.
--    Se comparan como 'YYYY-MM-DD' para que el formato no importe.
------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parent_norm_date(p_value text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v        text := trim(coalesce(p_value, ''));
  v_parts  text[];
  v_year   text;
  v_month  text;
  v_day    text;
  v_date   date;
BEGIN
  IF v = '' THEN RETURN NULL; END IF;

  IF v ~ '^\d{4}-\d{1,2}-\d{1,2}$' THEN
    v_parts := regexp_split_to_array(v, '-');
    v_year := v_parts[1]; v_month := v_parts[2]; v_day := v_parts[3];
  ELSE
    v_parts := array_remove(regexp_split_to_array(v, '\D+'), '');
    IF coalesce(array_length(v_parts, 1), 0) <> 3 THEN RETURN NULL; END IF;
    v_day := v_parts[1]; v_month := v_parts[2]; v_year := v_parts[3];
    -- Años de 2 digitos: 09 -> 2009.
    IF char_length(v_year) = 2 THEN
      v_year := CASE WHEN v_year::int < 30 THEN '20' || v_year ELSE '19' || v_year END;
    END IF;
  END IF;

  IF v_year !~ '^\d{4}$' OR v_month !~ '^\d{1,2}$' OR v_day !~ '^\d{1,2}$' THEN
    RETURN NULL;  -- incluye años corruptos tipo '52009'
  END IF;

  BEGIN
    v_date := make_date(v_year::int, v_month::int, v_day::int);
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;  -- 31/02, mes 13, etc.
  END;

  RETURN to_char(v_date, 'YYYY-MM-DD');
END $$;

REVOKE ALL ON FUNCTION parent_norm_date(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION parent_norm_date(text) FROM anon, authenticated;

------------------------------------------------------------------
-- 2. Verificacion + control de intentos
--    Devuelve { ok, error, children, birth_date }.
--    El error es siempre el mismo ('datos') para no revelar si el DNI existe.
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
    -- Cumplio el bloqueo: se limpia el contador.
    DELETE FROM parent_login_attempts WHERE dni = v_dni;
  END IF;

  -- ¿Algun hijo de este DNI nacio ese dia?
  IF NOT EXISTS (
    SELECT 1
      FROM students s
     WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni
       AND parent_norm_date(s.birth_date) = v_date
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

  -- Verificado: se devuelven TODOS los hijos de ese DNI (los apoderados con
  -- varios hijos entran con la fecha de cualquiera de ellos y ven a todos).
  SELECT coalesce(
           jsonb_agg(
             jsonb_build_object('id', s.id, 'name', s.name, 'class_id', s.class_id)
             ORDER BY s.name
           ), '[]'::jsonb)
    INTO v_children
    FROM students s
   WHERE regexp_replace(coalesce(s.guardian_dni, ''), '\D', '', 'g') = v_dni;

  DELETE FROM parent_login_attempts WHERE dni = v_dni;

  RETURN jsonb_build_object('ok', true, 'children', v_children, 'birth_date', v_date);
END $$;

REVOKE ALL ON FUNCTION parent_verify(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION parent_verify(text, text) FROM anon, authenticated;

------------------------------------------------------------------
-- 3. Login: valida y registra el acceso
------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parent_login(p_dni text, p_birth_date text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dni  text := regexp_replace(coalesce(p_dni, ''), '\D', '', 'g');
  v_res  jsonb;
  v_name text;
BEGIN
  v_res := parent_verify(p_dni, p_birth_date);

  IF NOT coalesce((v_res ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', v_res ->> 'error');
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

  RETURN jsonb_build_object(
    'ok', true,
    'children', v_res -> 'children',
    'birth_date', v_res ->> 'birth_date'
  );
END $$;

------------------------------------------------------------------
-- 4. Portal: misma validacion, devuelve los datos de esos hijos
------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parent_portal(p_dni text, p_birth_date text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res        jsonb;
  v_children   text[];
  v_class_ids  text[];
BEGIN
  v_res := parent_verify(p_dni, p_birth_date);

  IF NOT coalesce((v_res ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', v_res ->> 'error',
      'students', '[]'::jsonb, 'classes', '[]'::jsonb, 'subjects', '[]'::jsonb,
      'grades', '[]'::jsonb, 'attendance', '[]'::jsonb, 'behavior', '[]'::jsonb,
      'instrument_evaluations', '[]'::jsonb, 'instruments', '[]'::jsonb,
      'period_dates', '[]'::jsonb
    );
  END IF;

  SELECT coalesce(array_agg(x.id), '{}')
    INTO v_children
    FROM jsonb_to_recordset(v_res -> 'children') AS x(id text, name text, class_id text);

  SELECT coalesce(array_agg(DISTINCT s.class_id), '{}')
    INTO v_class_ids
    FROM students s
   WHERE s.id = ANY(v_children)
     AND s.class_id IS NOT NULL;

  RETURN jsonb_build_object(
    'ok', true,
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

------------------------------------------------------------------
-- 5. Permisos: fuera las versiones viejas (las que aceptaban solo el DNI)
------------------------------------------------------------------
DROP FUNCTION IF EXISTS parent_login(text);
DROP FUNCTION IF EXISTS parent_portal(text);

REVOKE ALL ON FUNCTION parent_login(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION parent_portal(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION parent_login(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION parent_portal(text, text) TO anon, authenticated;

COMMIT;
