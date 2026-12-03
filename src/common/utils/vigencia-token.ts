export type PropositoToken = 'RECUPERACION' | 'BIENVENIDA';

const entero = (v: unknown, defecto: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : defecto;
};

/** Vigencia en minutos de un token de contraseña: RECUPERACION 30 min, BIENVENIDA 72 h (configurables por env). */
export const vigenciaTokenMin = (get: (clave: string) => unknown, p: PropositoToken): number =>
  p === 'RECUPERACION'
    ? entero(get('TOKEN_RECUPERACION_MIN'), 30)
    : entero(get('TOKEN_BIENVENIDA_HORAS'), 72) * 60;
