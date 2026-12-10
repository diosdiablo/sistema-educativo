-- 009_student_contact.sql
-- Columnas de contacto del estudiante: dirección y teléfono.
--
-- El formulario de Alumnos ya mostraba Dirección y Teléfono, pero la tabla
-- nunca tuvo esas columnas y TABLE_COLUMNS las filtraba: lo escrito solo
-- vivía en la caché local de esa PC y se perdía al recargar.
--
-- Ejecutar en Supabase -> SQL Editor. Es idempotente.
-- El frontend ya degrada sin romper: si la columna aún no existe y el
-- campo viene vacío no se envía; si viene con datos, el guardado queda en
-- la cola de reintento y se aplica solo apenas se corre esta migración.

BEGIN;

ALTER TABLE public.students ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS phone   text;

COMMIT;

NOTIFY pgrst, 'reload schema';
