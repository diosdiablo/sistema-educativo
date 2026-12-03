-- Vuelta atras del paso 3.
--
-- Uso: solo si algo se rompe despues de aplicar 002_rls.sql.
-- Deja la base exactamente como estaba antes: sin RLS y sin el trigger de
-- proteccion de `users`. No toca ni una fila de datos.

BEGIN;

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_users_guard_self_update ON public.users;
DROP FUNCTION IF EXISTS users_guard_self_update();

-- Las funciones del portal de padres se pueden dejar: no hacen dano.
-- Si tambien se quieren borrar, descomentar:
-- DROP FUNCTION IF EXISTS parent_portal(text);
-- DROP FUNCTION IF EXISTS parent_login(text);
-- DROP FUNCTION IF EXISTS clear_force_logout();
-- DROP FUNCTION IF EXISTS is_teacher_or_admin();
-- DROP FUNCTION IF EXISTS is_admin();
-- DROP FUNCTION IF EXISTS is_staff();

DO $$
BEGIN
  RAISE NOTICE 'Rollback del paso 3 aplicado: RLS desactivado, trigger eliminado, datos intactos.';
END $$;

COMMIT;
