-- 003_merge_evaluation.sql
-- Guardado concurrente de evaluaciones (notas) sin pisarse.
--
-- Problema: el cliente hacía un upsert de la fila completa. Si dos docentes
-- editaban la misma evaluación, el segundo borraba lo del primero sin avisar.
--
-- Solución (aditiva, no toca datos):
--   merge_instrument_evaluation(p_id, p_patch, p_expected_updated_at)
--   - bloquea la fila (SELECT ... FOR UPDATE);
--   - si la versión del servidor no es la que el cliente leyó, devuelve
--     {status:'conflict', row:...} SIN escribir;
--   - si coincide, aplica solo los campos del parche y MEZCLA el objeto
--     `scores` por clave (así dos docentes que tocan criterios distintos
--     conservan ambos cambios);
--   - si la fila no existe devuelve {status:'missing'} y el cliente hace el
--     alta normal.
--
-- Es idempotente: se puede ejecutar más de una vez (CREATE OR REPLACE).
--
-- NOTA (corrección): en esta base `date` es TEXT y `scores`/`criteria` son
-- JSONB que guardan el JSON como CADENA (así los escribe el cliente).
-- La primera versión mezclaba tipos y fallaba con 42804.

BEGIN;

CREATE OR REPLACE FUNCTION public.merge_instrument_evaluation(
  p_id text,
  p_patch jsonb,
  p_expected_updated_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_row public.instrument_evaluations%ROWTYPE;
  v_updated integer;
  v_existing_scores jsonb := '{}'::jsonb;
  v_merged_scores jsonb := NULL;
BEGIN
  IF p_id IS NULL OR p_patch IS NULL THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;

  BEGIN
    SELECT * INTO v_row
    FROM public.instrument_evaluations
    WHERE id = p_id
    FOR UPDATE;
  EXCEPTION
    WHEN insufficient_privilege THEN
      -- El rol puede ver la fila pero no actualizarla.
      RETURN jsonb_build_object('status', 'denied');
  END;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing');
  END;

  -- Control de versión optimista: si otro ya guardó, no se pisa nada.
  IF p_expected_updated_at IS NOT NULL
     AND v_row.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object('status', 'conflict', 'row', to_jsonb(v_row));
  END IF;

  -- `scores` puede estar guardado como objeto JSONB o como cadena con el
  -- JSON adentro (como lo escribe el cliente). Se normaliza a objeto para
  -- poder mezclarlo clave por clave.
  IF p_patch ? 'scores' AND jsonb_typeof(p_patch->'scores') = 'object' THEN
    BEGIN
      v_existing_scores := CASE
        WHEN jsonb_typeof(v_row.scores) = 'string'
          THEN COALESCE(NULLIF(v_row.scores #>> '{}', ''), '{}')::jsonb
        ELSE COALESCE(v_row.scores, '{}'::jsonb)
      END;
      IF jsonb_typeof(v_existing_scores) <> 'object' THEN
        v_existing_scores := '{}'::jsonb;
      END IF;
    EXCEPTION
      WHEN others THEN
        v_existing_scores := '{}'::jsonb;
    END;
    -- Mezcla por clave: lo que no vino en el parche se conserva.
    v_merged_scores := v_existing_scores || (p_patch->'scores');
  END IF;

  UPDATE public.instrument_evaluations AS t SET
    instrument_id   = COALESCE(p_patch->>'instrument_id', t.instrument_id),
    student_id      = COALESCE(p_patch->>'student_id', t.student_id),
    user_id         = COALESCE(p_patch->>'user_id', t.user_id),
    score           = CASE
                        WHEN p_patch ? 'score' AND (p_patch->>'score') ~ '^-?[0-9]+(\.[0-9]+)?$'
                        THEN (p_patch->>'score')::numeric
                        ELSE t.score
                      END,
    max_possible    = CASE
                        WHEN p_patch ? 'max_possible' AND (p_patch->>'max_possible') ~ '^-?[0-9]+(\.[0-9]+)?$'
                        THEN (p_patch->>'max_possible')::numeric
                        ELSE t.max_possible
                      END,
    qualitative     = COALESCE(p_patch->>'qualitative', t.qualitative),
    competency_id   = COALESCE(p_patch->>'competency_id', t.competency_id),
    subject_id      = COALESCE(p_patch->>'subject_id', t.subject_id),
    subject_name    = COALESCE(p_patch->>'subject_name', t.subject_name),
    period          = COALESCE(p_patch->>'period', t.period),
    class_id        = COALESCE(p_patch->>'class_id', t.class_id),
    activity_name   = COALESCE(p_patch->>'activity_name', t.activity_name),
    instrument_type = COALESCE(p_patch->>'instrument_type', t.instrument_type),
    student_name    = COALESCE(p_patch->>'student_name', t.student_name),
    date            = COALESCE(p_patch->>'date', t.date),
    criteria        = CASE
                        WHEN p_patch ? 'criteria' AND jsonb_typeof(p_patch->'criteria') = 'array'
                        THEN to_jsonb((p_patch->'criteria')::text)
                        ELSE t.criteria
                      END,
    scores          = CASE
                        WHEN v_merged_scores IS NOT NULL
                        THEN to_jsonb(v_merged_scores::text)
                        ELSE t.scores
                      END,
    updated_at      = now()
  WHERE t.id = p_id
  RETURNING * INTO v_row;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    -- La fila existe pero RLS no permite actualizarla para este usuario.
    RETURN jsonb_build_object('status', 'denied');
  END IF;

  RETURN jsonb_build_object('status', 'applied', 'row', to_jsonb(v_row));
END;
$$;

-- Solo el personal autenticado; nunca anónimos.
REVOKE ALL ON FUNCTION public.merge_instrument_evaluation(text, jsonb, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_instrument_evaluation(text, jsonb, timestamptz) FROM anon;
GRANT EXECUTE ON FUNCTION public.merge_instrument_evaluation(text, jsonb, timestamptz) TO authenticated;

COMMIT;
