-- V007: tokens de un solo uso para restablecer la contraseña (recuperación y bienvenida) y
-- datos efímeros en la bandeja de correo para armar el enlace al enviar.
-- Aditiva: no modifica ni borra datos existentes.

-- ---------- Tokens de contraseña ----------
-- Solo se guarda el sha256 del token (hex); el token en claro viaja únicamente en el correo.
CREATE TABLE token_password (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id  BIGINT NOT NULL REFERENCES usuario(id),
  proposito   VARCHAR(12) NOT NULL CHECK (proposito IN ('RECUPERACION', 'BIENVENIDA')),
  token_hash  CHAR(64) NOT NULL,
  expira_en   TIMESTAMPTZ NOT NULL,
  usado_en    TIMESTAMPTZ,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Búsqueda por hash (canjear el token) y límite por usuario/propósito en la última hora.
CREATE UNIQUE INDEX ux_token_password_hash ON token_password (token_hash);
CREATE INDEX ix_token_password_usuario ON token_password (usuario_id, proposito, creado_en);

-- ---------- Bandeja de correo: datos efímeros ----------
-- Para correos de cuenta (enlace de restablecimiento). Se pone en NULL al pasar a ENVIADO o
-- FALLIDO; nunca se registra en logs ni en ultimo_error.
ALTER TABLE correo_saliente ADD COLUMN datos JSONB;
