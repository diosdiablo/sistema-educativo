-- 005_backfill_eval_owner.sql
-- Las notas viejas (creadas antes de que la app guardara el duenio) quedaron
-- sin `user_id`. Con la politica de 004, esas filas quedaban editables por
-- cualquier docente (la politica admite NULL). Se las asigna al docente que
-- las creo, que en esta base es el usuario con rol docente.
--
-- Idempotente: se puede ejecutar mas de una vez.
-- Para una base nueva no hace falta: el cliente ya manda user_id en cada nota.

BEGIN;

DO $$
DECLARE
  v_teacher text;
BEGIN
  -- El docente con notas propias (user_id no nulo), no el admin.
  SELECT user_id INTO v_teacher
    FROM public.instrument_evaluations
   WHERE user_id IS NOT NULL
   GROUP BY user_id
   ORDER BY count(*) DESC
   LIMIT 1;

  IF v_teacher IS NULL THEN
    SELECT id INTO v_teacher FROM public.users
     WHERE lower(role) NOT IN ('admin', 'administrador')
     ORDER BY created_at LIMIT 1;
  END IF;

  IF v_teacher IS NOT NULL THEN
    UPDATE public.instrument_evaluations
       SET user_id = v_teacher
     WHERE user_id IS NULL;
    RAISE NOTICE 'Notas sin duenio asignadas a %', v_teacher;
  ELSE
    RAISE NOTICE 'No se encontro docente para asignar; las notas siguen con user_id NULL';
  END IF;
END $$;

COMMIT;