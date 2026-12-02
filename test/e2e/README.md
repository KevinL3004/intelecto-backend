# Pruebas de extremo a extremo (API y pantallas)

Prueban el sistema completo como lo usa la gente: abren caja, venden, cobran, entregan, anulan,
envían comprobantes, generan reportes y recorren las pantallas en un navegador real.

**Siempre en un entorno aislado**: base `intelecto_smoke` (se borra y se crea en cada suite), API
en `:3100`, frontend en `:4300` y un SMTP falso en `:2525`. Nunca tocan la base de desarrollo
ni la de producción.

## Requisitos
- Docker con el contenedor `intelecto_postgres` corriendo (`docker compose up -d`).
- `.env` del backend (lo usa para el usuario de Postgres).
- Google Chrome instalado (otra ruta: variable `CHROME_PATH`).
- El repositorio del frontend al lado del backend (otra ruta: variable `FRONTEND_DIR`).

## Uso
```bash
cd intelecto-backend
zsh test/e2e/regresion.sh               # todo: ~30 min, termina con ✅ o ❌
zsh test/e2e/preparar.sh                 # solo dejar el entorno listo para probar a mano
node test/e2e/ajustes.mjs                # una suite suelta (después de preparar)
```
La primera vez, `preparar.sh` instala las herramientas de prueba en `ui/` y `smtp/`
(versiones fijas en sus `package.json`, separadas de las dependencias del sistema).

## Suites
| Suite | Qué prueba |
|---|---|
| `flujo.mjs` | Apertura de turno, venta con combo, recargos, pagos mixtos, entregas, anulación, cierre ciego y validación |
| `reportes.mjs` | Los 10 reportes, filtros, permisos por rol y exportación a Excel |
| `logistica.mjs` | Traslados entre colegios y pedidos a proveedor |
| `alumnos.mjs` | Alumnos y encargados, licencias (únicas, solo números), comprobante por correo |
| `seguridad.mjs` | Sesiones, fuerza bruta, enumeración de usuarios, cabeceras, permisos |
| `inactividad.mjs` | Cierre de sesión por inactividad (401, revocación EXPIRADA, refresh, toque de `ultimo_uso`) |
| `ajustes.mjs` | Becas, depósito, celular obligatorio, licencia numérica, parentescos, envío a domicilio |
| `ui/*.mjs` | Las mismas reglas vistas en pantalla (POS, ticket, menú, análisis, becas, CSP sin errores) |
| `../seguridad/` | Fuzzer de seguridad e integridad bajo concurrencia (ver su README) |

Las capturas de pantalla quedan en `ui/capturas/` (no se suben al repositorio).
