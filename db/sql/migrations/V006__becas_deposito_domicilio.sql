-- V006: becas (porcentaje de descuento que administra el Admin), pago por depósito,
-- dirección del comprador y entregas a domicilio, y parentescos de abuelos y tutor legal.

-- ---------- Becas ----------
CREATE TABLE beca (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre          VARCHAR(60)  NOT NULL,
  porcentaje      NUMERIC(5,2) NOT NULL CHECK (porcentaje > 0 AND porcentaje <= 100),
  activo          BOOLEAN NOT NULL DEFAULT true,
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  creado_por      BIGINT REFERENCES usuario(id)
);
CREATE UNIQUE INDEX ux_beca_nombre ON beca (f_norm(nombre));
CREATE TRIGGER tg_beca_upd BEFORE UPDATE ON beca FOR EACH ROW EXECUTE FUNCTION fn_actualizado_en();

-- La venta guarda la beca y su porcentaje TAL COMO estaban al cobrar (si luego el Admin cambia
-- el porcentaje, las ventas anteriores no cambian). venta.descuento sigue siendo el total de
-- descuentos (combos + beca); descuento_beca es la parte que corresponde a la beca.
ALTER TABLE venta
  ADD COLUMN beca_id        BIGINT REFERENCES beca(id),
  ADD COLUMN beca_nombre    VARCHAR(60),
  ADD COLUMN beca_pct       NUMERIC(5,2),
  ADD COLUMN descuento_beca NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT ck_venta_beca CHECK (
    descuento_beca >= 0 AND descuento_beca <= descuento
    AND (beca_id IS NULL) = (beca_pct IS NULL)
    AND (beca_id IS NOT NULL OR descuento_beca = 0));
ALTER TABLE venta_alumno
  ADD COLUMN descuento_beca NUMERIC(12,2) NOT NULL DEFAULT 0
    CHECK (descuento_beca >= 0 AND descuento_beca <= descuento);
CREATE INDEX ix_venta_beca ON venta (beca_id) WHERE beca_id IS NOT NULL;

-- ---------- Pago por depósito bancario (pide el número de boleta) ----------
INSERT INTO metodo_pago (codigo, nombre, recargo_pct, requiere_referencia)
VALUES ('DEPOSITO', 'Depósito', 0, true)
ON CONFLICT (codigo) DO NOTHING;

-- ---------- Dirección del comprador y entregas a domicilio ----------
ALTER TABLE persona ADD COLUMN direccion VARCHAR(250);

ALTER TABLE entrega
  ADD COLUMN modalidad        VARCHAR(10) NOT NULL DEFAULT 'COLEGIO'
                              CHECK (modalidad IN ('COLEGIO', 'DOMICILIO')),
  ADD COLUMN direccion_envio  VARCHAR(250),
  ADD COLUMN referencia_envio VARCHAR(60),
  ADD CONSTRAINT ck_entrega_domicilio CHECK (modalidad = 'COLEGIO' OR direccion_envio IS NOT NULL);

-- ---------- Parentescos ----------
ALTER TABLE persona_alumno DROP CONSTRAINT persona_alumno_parentesco_check;
ALTER TABLE persona_alumno ADD CONSTRAINT persona_alumno_parentesco_check
  CHECK (parentesco IN ('PADRE', 'MADRE', 'ABUELO', 'ABUELA', 'TUTOR_LEGAL', 'ENCARGADO', 'OTRO'));

-- ---------- Licencias: "123" y "000123" son la misma tarjeta ----------
-- La búsqueda de duplicados compara sin ceros a la izquierda; este índice la mantiene rápida.
CREATE INDEX ix_venta_alumno_licencia_clave ON venta_alumno (ltrim(upper(licencia), '0'))
  WHERE licencia IS NOT NULL;
