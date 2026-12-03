# Ventas Intelecto — Backend (API + BD)

Contexto compartido entre Claude en VS Code y el proyecto VENTAS INTELECTO en claude.ai. Kevin escribe en español: responde, comenta el código y escribe commits en español.

## Producto
- Sistema de Ventas Intelecto (SVI): venta de libros escolares por colegio en un POS de caja, con turnos, inventario, traslados, pedidos a proveedores, becas, combos, comprobantes por correo y reportes.
- Cliente freelance: Intelecto (Guatemala). Moneda quetzal (`GTQ`), ventas por alumno con licencia digital, ciclo escolar en `parametro.ciclo_actual`.
- Roles (`src/common/roles.ts`): `ADMIN`, `CONTADOR`, `CAJERO`. El cajero con colegio asignado solo opera su colegio (`common/utils/alcance.ts`).
- Fase 2 (preparada, apagada): portal de clientes, pagos en línea y FEL. No se integra terminal POS de tarjeta: solo se registra el pago.
- Proyecto independiente de SIPAE y DentApp (no mezclar código ni convenciones).
- Si un requisito no está definido, pregunta antes de inventarlo.

## Repositorios
- `intelecto-backend` (este): API REST NestJS y la BD (`db/`). No hay repo `intelecto-db` aparte.
- `intelecto-frontend`: Angular 22 standalone + Tailwind 3. Se espera clonado al lado de este (lo usan las pruebas e2e).
- `VentasIntelecto`: repo viejo (2025), no se usa.

## Stack
NestJS 12 + TypeScript 6, TypeORM 0.3 (sin `synchronize`), PostgreSQL 16 en Docker, Node 22 (`.nvmrc`, mínimo 22.12). Prefijo `/api/v1`, Swagger en `/api/docs` (solo fuera de producción).
Despliegue: Neon (BD) + Render (API, `render.yaml`) + Cloudflare Workers (frontend). Guía en `DESPLIEGUE.md`.

## Comandos
```bash
cp .env.example .env && docker compose up -d   # postgres localhost:5434 + pgadmin localhost:5051
npm install
npm run start:dev                              # http://localhost:3000/api/v1
npm run lint
npm test                                       # unitarias (Jest, *.spec.ts)
npm run build
npm run db:migrar -- --ver                     # migraciones pendientes
zsh test/e2e/regresion.sh                      # e2e completas (~30 min, entorno aislado)
```
CI (`.github/workflows/ci.yml`, Node 24): `npm ci --ignore-scripts`, `npm audit --audit-level=moderate`, lint, test y build. Deja todo en verde antes de abrir un PR.

## Estructura
- `src/main.ts`: helmet, `Cache-Control: no-store`, límites de cuerpo, `entradaSegura`, CORS (`CORS_ORIGIN`), `ValidationPipe` estricto.
- `src/modules/<area>/`: un módulo por área (ventas, turnos, cajas, inventario, traslados, libros, combos, precios, becas, alumnos, personas, reportes, usuarios, auth, correo, bitacora…).
- `src/modules/correo/`: cola `correo_saliente` + transporte intercambiable (`transporte-correo.ts`): `CORREO_PROVEEDOR=smtp` (nodemailer, por defecto) o `brevo-api` (fetch a la API HTTPS de Brevo; Render free bloquea SMTP). Errores `permanente` (SMTP 5xx, Brevo 4xx salvo 401/403/408/429) pasan a FALLIDO sin reintento; Brevo 401/403 (clave, allowlist de IP o remitente) son transitorios y dejan un `log.error` visible.
  Correos de cuenta (`BIENVENIDA`, `RECUPERACION_PASSWORD`, `AVISO_RESET_PASSWORD`, `plantillas-cuenta.ts`): sin venta; el enlace va en `correo_saliente.datos` (jsonb) y se pone en NULL al pasar a ENVIADO/FALLIDO. Tokens en `token_password` (solo sha256; `auth/tokens-password.service.ts`, `auth/recuperacion.service.ts`; `/auth/recuperar` y `/auth/restablecer` públicos con throttle). `FRONTEND_URL` obligatoria con correo habilitado (origen puro, https en producción). Los correos de cuenta pendientes más viejos que la vigencia de su token pasan a FALLIDO ("enlace vencido") en el ciclo de la cola.
  Seguridad de cuentas: el correo de una persona con usuario solo lo cambia un ADMIN (`personas/:id/contacto`, `editar` y reenvío de comprobante lo exigen vía `TokensPasswordService.validarCambioCorreo`); al cambiarlo, reset admin, cambio propio de contraseña o desactivación se invalidan sus tokens pendientes. `/auth/recuperar` responde 202 sin esperar el trabajo (segundo plano). `/auth/restablecer`: contraseña débil => 400 `VALIDACION` (lo rechaza el DTO, message arreglo); 400 `PASSWORD_DEBIL` solo por la regla del nombre de usuario; en ambos el token no se consume. El vencimiento de enlaces y la limpieza de tokens corren en un intervalo propio (`CorreoService.mantener`), incluso con el correo deshabilitado. Los 429 del throttler salen como "Demasiadas solicitudes, intente más tarde.".
  Riesgo aceptado: como crear un token invalida los anteriores y hay máximo 3 por hora, quien conozca un usuario puede mantener invalidado (denegación) su enlace de recuperación; el admin puede restablecer la contraseña a mano.
- `src/common/`: guards (JWT, roles, feature), decoradores, `utils/money.ts`, validación de entrada.
- `src/integraciones/`: proveedores de pagos y FEL (fase 2, `manual` por defecto).
- `db/sql/`: `01_schema.sql`, `02_seed.sql`, `migrations/V00N__*.sql`, `demo/` (solo local). Ver `db/README.md`.
- `test/e2e/` y `test/seguridad/`: pruebas de extremo a extremo y de seguridad.

## Reglas
- **KISS**: la solución más simple que cumpla el requisito.
- **Dinero**: siempre `common/utils/money.ts` (decimal.js). Nunca `number` para montos.
- **Esquema**: lo manda `db/sql/`. Nunca editar `01_schema.sql` ni una migración aplicada; cada cambio es una nueva `db/sql/migrations/V00N__descripcion.sql` (siguiente número libre) y se anota en la tabla de `db/README.md`.
- **Permisos**: `@Roles(...)` en el controlador; sin decorador = cualquier autenticado; `@Public()` para rutas abiertas.
- **Fase 2**: rutas con `@Feature('PORTAL_CLIENTES' | 'PAGOS_LINEA' | 'FEL')` responden 404 mientras la bandera esté en `false`.
- **Bitácora**: todo cambio de datos llama a `BitacoraService.registrar`.
- **OWASP Top 10** (ver `SECURITY.md`): DTOs `class-validator`, nada de SQL concatenado, sin secretos en el repo, sin datos personales en logs.
- Toda variable de entorno nueva va en `.env.example` y en `src/config/env.validation.ts`; la API no arranca con valores de ejemplo.
- `demo/` nunca se ejecuta en producción.
- `overrides` de `package.json` (glob, minimatch, uuid): fijan versiones parcheadas de dependencias transitivas con avisos de `npm audit`. Revisa si siguen haciendo falta al actualizar jest, typeorm, @nestjs/cli o exceljs.
- **Dependencias**: Dependabot solo propone versiones menores y parches (`.github/dependabot.yml`). Subir una versión mayor (TypeScript, Node, frameworks, ORM, Tailwind…) es una decisión de stack: se hace en su propio PR y se actualiza la sección Stack de este archivo.

## Mantener el contexto
Cuando se tome una decisión de producto o arquitectura (nuevo módulo, regla de negocio, cambio de stack, versión fijada), actualiza este `CLAUDE.md` en el mismo commit que la implementa. Si afecta al frontend, actualiza también su `CLAUDE.md`. Mantenlo corto: lo que se deduce del código no va aquí.
