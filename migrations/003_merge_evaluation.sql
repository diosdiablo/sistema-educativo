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
-- Es idempotente: se puede ejecutar más de una vez.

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
BEGIN
  IF p_id IS NULL OR p_patch IS NULL THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;

  SELECT * INTO v_row
  FROM public.instrument_evaluations
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;

  -- Control de versión optimista: si otro ya guardó, no se pisa nada.
  IF p_expected_updated_at IS NOT NULL
     AND v_row.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object('status', 'conflict', 'row', to_jsonb(v_row));
  END IF;

  UPDATE public.instrument_evaluations SET
    instrument_id   = COALESCE(p_patch->>'instrument_id', instrument_id),
    student_id      = COALESCE(p_patch->>'student_id', student_id),
    user_id         = COALESCE(p_patch->>'user_id', user_id),
    score           = CASE
                        WHEN p_patch ? 'score' AND p_patch->>'score' IS NOT NULL
                        THEN (p_patch->>'score')::numeric
                        ELSE score
                      END,
    max_possible    = CASE
                        WHEN p_patch ? 'max_possible' AND p_patch->>'max_possible' IS NOT NULL
                        THEN (p_patch->>'max_possible')::numeric
                        ELSE max_possible
                      END,
    qualitative     = COALESCE(p_patch->>'qualitative', qualitative),
    competency_id   = COALESCE(p_patch->>'competency_id', competency_id),
    subject_id      = COALESCE(p_patch->>'subject_id', subject_id),
    subject_name    = COALESCE(p_patch->>'subject_name', subject_name),
    period          = COALESCE(p_patch->>'period', period),
    class_id        = COALESCE(p_patch->>'class_id', class_id),
    activity_name   = COALESCE(p_patch->>'activity_name', activity_name),
    instrument_type = COALESCE(p_patch->>'instrument_type', instrument_type),
    student_name    = COALESCE(p_patch->>'student_name', student_name),
    date            = CASE
                        WHEN p_patch ? 'date' AND COALESCE(p_patch->>'date', '') <> ''
                        THEN (p_patch->>'date')::date
                        ELSE date
                      END,
    criteria        = CASE
                        WHEN p_patch ? 'criteria' AND jsonb_typeof(p_patch->'criteria') = 'array'
                        THEN p_patch->'criteria'
                        ELSE criteria
                      END,
    -- Mezcla por clave: lo que no vino en el parche se conserva.
    scores          = CASE
                        WHEN p_patch ? 'scores' AND jsonb_typeof(p_patch->'scores') = 'object'
                        THEN COALESCE(scores, '{}'::jsonb) || (p_patch->'scores')
                        ELSE scores
                      END,
    updated_at      = now()
  WHERE id = p_id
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
