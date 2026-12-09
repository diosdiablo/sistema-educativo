-- 008_identidad_ciclo.sql
-- Identidad visual por ciclo: colores institucionales, código modular,
-- nivel y plantillas de registro configurables desde la pantalla Ciclos,
-- sin tocar código cuando se abre el ciclo en otra escuela.
--
-- Ejecutar en Supabase -> SQL Editor, DESPUES de 007. Es idempotente.
-- Sin esta migración la app sigue con los colores/nombre actuales
-- (los valores vienen con fallback en el frontend).

BEGIN;

------------------------------------------------------------------
-- 1. Columnas de identidad en ciclos
------------------------------------------------------------------
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS color_sidebar  text DEFAULT '#004d4d';
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS color_acento   text DEFAULT '#1a73e8';
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS codigo_modular text;
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS nivel          text DEFAULT 'SECUNDARIA';
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS plantilla_registro_url text;
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS plantilla_regnotas_url text;

-- El ciclo 2026 conserva exactamente la identidad de hoy.
UPDATE ciclos
   SET color_sidebar  = coalesce(color_sidebar, '#004d4d'),
       color_acento   = coalesce(color_acento, '#1a73e8'),
       nivel          = coalesce(nivel, 'SECUNDARIA')
 WHERE id = 'ciclo-2026';

UPDATE ciclos
   SET codigo_modular = '0579086-0'
 WHERE id = 'ciclo-2026' AND codigo_modular IS NULL;

------------------------------------------------------------------
-- 2. Bucket público para logos (lectura pública, escritura admin)
------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('branding', 'branding', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS branding_public_read ON storage.objects;
CREATE POLICY branding_public_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'branding');

DROP POLICY IF EXISTS branding_admin_insert ON storage.objects;
CREATE POLICY branding_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'branding' AND is_admin());

DROP POLICY IF EXISTS branding_admin_update ON storage.objects;
CREATE POLICY branding_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'branding' AND is_admin())
  WITH CHECK (bucket_id = 'branding' AND is_admin());

DROP POLICY IF EXISTS branding_admin_delete ON storage.objects;
CREATE POLICY branding_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'branding' AND is_admin());

COMMIT;
