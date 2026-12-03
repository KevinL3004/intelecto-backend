# intelecto-backend

API REST del Sistema de Ventas Intelecto (NestJS + TypeORM + PostgreSQL).

## Requisitos
Node 22+ (`nvm use`, ver `.nvmrc`) y Docker. La BD vive en `db/` (ver [db/README.md](db/README.md)).

## Desarrollo
```bash
cp .env.example .env
docker compose up -d      # postgres (localhost:5434) + pgadmin (localhost:5051)
npm install
npm run start:dev
```
- API: http://localhost:3000/api/v1
- Swagger: http://localhost:3000/api/docs
- Usuario inicial: `admin` **sin contraseña**. Asignarla con `npm run usuario:password -- admin`
  (la pide sin mostrarla; obliga a cambiarla al entrar). En local, `db/sql/demo/03_datos_prueba.sql`
  le asigna `Prueba2026!` si aún no tiene.

## Con Docker
```bash
docker compose --profile api up -d --build     # BD + API en contenedores
docker compose logs -f api
```

## Scripts
| Comando | Uso |
|---|---|
| `npm run start:dev` | Desarrollo con recarga |
| `npm run lint` / `npm run format` | ESLint / Prettier |
| `npm test` | Pruebas unitarias |
| `npm run build` | Compilar a `dist/` |

## Sesión
| Variable | Defecto | Uso |
|---|---|---|
| `SESION_INACTIVIDAD_MIN` | `30` (rango 5–720) | Minutos sin actividad tras los cuales la sesión expira y hay que iniciar sesión de nuevo. `login` y `refresh` devuelven `inactividad_seg` para que el frontend lo refleje. |

## Reglas del proyecto
- Montos: siempre `common/utils/money.ts` (decimal.js). Nunca `number` para dinero.
- Esquema: lo manda `db/sql/`. `synchronize` está apagado.
- Permisos: `@Roles(...)` en el controlador; sin decorador = cualquier usuario autenticado; `@Public()` para rutas abiertas.
- Fase 2: rutas con `@Feature('PORTAL_CLIENTES' | 'PAGOS_LINEA' | 'FEL')` responden 404 mientras la bandera esté en `false`.
- Todo cambio de datos registra bitácora (`BitacoraService.registrar`).

## Seguridad
Ver [SECURITY.md](SECURITY.md): controles implementados, cómo reportar vulnerabilidades y lista de
verificación para producción.

## Despliegue (Neon + Render + Cloudflare)
Guía paso a paso con verificación final: **[DESPLIEGUE.md](DESPLIEGUE.md)**. Render se configura con
[`render.yaml`](render.yaml) y aplica las migraciones solo en cada despliegue (`npm run db:migrar`).
La API **no arranca** si falta una variable o hay valores de ejemplo.

## Correo de comprobantes
Al cobrar, si el cliente tiene correo, el comprobante (agrupado por alumno, con su licencia) se
envía solo. Hay dos transportes, elegidos con `CORREO_PROVEEDOR`:

- `brevo-api`: API HTTPS de Brevo (`POST /v3/smtp/email`). **Úselo en Render plan Free**, que bloquea los puertos SMTP.
- `smtp` (por defecto): cualquier proveedor SMTP.

Para activarlo, en Render:

| Variable | Ejemplo |
|---|---|
| `CORREO_HABILITADO` | `true` |
| `CORREO_PROVEEDOR` | `brevo-api` o `smtp` (por defecto) |
| `BREVO_API_KEY` | solo `brevo-api`: API key de Brevo (secreto, solo en Render) |
| `SMTP_HOST` / `SMTP_PORT` | solo `smtp`: `smtp-relay.brevo.com` / `587` |
| `SMTP_USUARIO` / `SMTP_PASSWORD` | solo `smtp`: credenciales SMTP del proveedor (no la contraseña de un buzón personal) |
| `SMTP_REQUIERE_TLS` | solo `smtp`: `true` (por defecto); `false` solo en pruebas locales |
| `CORREO_REMITENTE` | `"Intelecto <comprobantes@dominio-de-intelecto.com>"` o solo el correo (ambos proveedores) |
| `CORREO_RESPONDER_A` | opcional, p. ej. `ventas@dominio-de-intelecto.com` |
| `FRONTEND_URL` | URL del frontend, base de los enlaces de los correos de contraseña. Obligatoria con `CORREO_HABILITADO=true`; en producción solo `https://` |
| `TOKEN_RECUPERACION_MIN` / `TOKEN_BIENVENIDA_HORAS` | opcionales: vigencia de los enlaces (30 minutos / 72 horas) |

**Brevo API**: en Brevo, *SMTP & API > API Keys > Generate a new API key* y péguela en
`BREVO_API_KEY` (Render). El remitente de `CORREO_REMITENTE` debe estar verificado en Brevo
(*Senders, Domains & Dedicated IPs*); si no, Brevo rechaza el envío (HTTP 400, queda "No se pudo
enviar"). Errores 4xx (salvo 429) son definitivos; 429, 5xx, timeouts y fallos de red se reintentan.
Con un remitente `@gmail.com` (sin dominio autenticado con SPF/DKIM/DMARC) la entregabilidad es
mala: Gmail suele mandarlos a spam o rechazarlos. Sirve para pruebas; en producción use un dominio propio.

En el DNS del dominio remitente hay que publicar los registros **SPF**, **DKIM** y **DMARC** que
indique el proveedor; sin ellos, Gmail y Outlook mandan los comprobantes a spam o los rechazan.
El estado de cada envío se ve en el detalle de la venta (Enviando / Enviado / No se pudo enviar),
y se puede reenviar a otro correo.

**Contraseñas por correo** (requiere correo habilitado y `persona.correo`):
- `POST /api/v1/auth/recuperar` `{ identificador }` (usuario o correo): siempre responde 202; si la cuenta existe y está activa, encola un correo con un enlace de un solo uso (30 min, máximo 3 por hora y usuario).
- `POST /api/v1/auth/restablecer` `{ token, nueva }`: 204; token inválido, vencido o usado: 400 con `error: TOKEN_INVALIDO`. Contraseña que incumple la política: 400 `error: VALIDACION` (`message` es un arreglo), o `PASSWORD_DEBIL` si contiene el nombre de usuario; en ambos casos el token no se consume. Cierra todas las sesiones del usuario.
- Al crear un usuario con correo se envía una bienvenida con enlace (72 h); al restablecer su contraseña un administrador, el usuario recibe un aviso (sin contraseña).
- El enlace es `FRONTEND_URL/restablecer-password#token=…&tipo=recuperacion|bienvenida`. Solo se guarda el sha256 del token; el enlace queda en `correo_saliente.datos` hasta que el correo se envía o falla definitivamente.

Datos impresos en el comprobante (dirección, teléfono, sitio de las licencias, pie): menú
**Administración → Configuración**.
