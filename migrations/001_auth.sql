-- Paso 2: identidad real (Supabase Auth) para el personal.
--
-- Ejecutar UNA sola vez en Supabase -> SQL Editor.
-- Es idempotente: se puede volver a correr sin romper nada.
--
-- Padres: por ahora siguen entrando solo con DNI (portal de consulta).
-- Su acceso se cierra en el paso 3, con una funcion RPC que devuelve
-- unicamente los hijos de ese DNI.

-- Cada fila de `users` (personal) queda ligada a un usuario de Supabase Auth.
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS users_auth_id_idx ON users (auth_id);

-- Rol del que esta autenticado, normalizado (la base tenia "Docente" con mayuscula).
CREATE OR REPLACE FUNCTION current_staff_role()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE lower(coalesce(role, ''))
    WHEN 'docente' THEN 'teacher'
    WHEN 'auxiliar' THEN 'assistant'
    WHEN 'administrador' THEN 'admin'
    ELSE lower(coalesce(role, ''))
  END
  FROM users
  WHERE auth_id = auth.uid()
  LIMIT 1
$$;

-- Id (TEXT) de la fila de `users` del que esta autenticado.
CREATE OR REPLACE FUNCTION current_staff_id()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM users WHERE auth_id = auth.uid() LIMIT 1
$$;

-- Verificacion rapida despues de migrar:
--   SELECT username, role, auth_id IS NOT NULL AS tiene_auth FROM users ORDER BY username;
