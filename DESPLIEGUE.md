# Despliegue a producción — Neon + Render + Cloudflare

```
Navegador ──https──▶ Cloudflare Workers (frontend Angular, estático)
    │
    └────https──▶ Render (API NestJS)     ──TLS verificado──▶ Neon (PostgreSQL)
```

Orden: **1. Neon → 2. Render → 3. Cloudflare → 4. primer administrador → 5. verificación**.
Tiempo estimado: 45 minutos. Nada de esto requiere subir secretos al repositorio.

Antes de empezar, decida los nombres (de ellos salen las URL):

| Servicio | Nombre sugerido | URL resultante |
|---|---|---|
| Render | `intelecto-backend` | `https://intelecto-backend.onrender.com` (si el nombre está tomado, Render agrega un sufijo) |
| Cloudflare (Workers) | `intelecto-frontend` | `https://intelecto-frontend.<su-cuenta>.workers.dev` |

---

## 1. Neon (base de datos)

1. [console.neon.tech](https://console.neon.tech) → **New project**.
   - Nombre: `intelecto` · PostgreSQL **16** (la misma versión que en desarrollo).
   - Región: **AWS US East 2 (Ohio)**, la misma que Render.
   - Base de datos: `intelecto`.
2. **Connect** → copie la *connection string* (la directa, sin `-pooler`). Tiene esta forma:
   `postgresql://USUARIO:CLAVE@ep-xxxx.us-east-2.aws.neon.tech/intelecto?sslmode=require`
   Guárdela en su gestor de contraseñas: es la llave de todos los datos.
3. No ejecute nada todavía: el esquema lo crea Render en el primer despliegue (paso 2).

> **Respaldos**: el plan de Neon define cuántos días atrás puede restaurar la base. Para datos
> financieros y de menores elija un plan con al menos 7 días de restauración y, además, haga un
> respaldo propio periódico (ver "Mantenimiento").

## 2. Render (API)

1. [dashboard.render.com](https://dashboard.render.com) → **New → Blueprint** → conecte el
   repositorio `intelecto-backend`. Render lee [`render.yaml`](render.yaml) y prepara el servicio:
   Node 22 (de `.nvmrc`), región Ohio, plan **Free**, health check, migraciones automáticas al
   arrancar y despliegue solo si pasan las pruebas de GitHub.
2. Le pedirá dos valores:
   - `DATABASE_URL`: la connection string de Neon.
   - `CORS_ORIGIN`: la URL https del frontend (`https://intelecto-frontend.<su-cuenta>.workers.dev`), o su dominio propio. Solo https,
     sin `/` al final; si son varios, sepárelos con comas.
3. **Apply**. Al arrancar, `node scripts/migrar.js` aplica lo que falte en Neon (si la base ya se
   preparó desde su computadora, verá `✓ La base ya estaba al día`).
4. Cuando quede *Live*, abra `https://<su-api>.onrender.com/api/v1/health`: debe responder
   `{"status":"ok","db":"ok",…}`.

`JWT_SECRET` lo genera Render al azar. La API **se niega a arrancar** si falta una variable, si
algo trae un valor de ejemplo, si el SSL está apagado o si CORS no es https: el log lo indica.

> **Plan**: Free sirve para probar. Se duerme tras 15 minutos sin uso (cerca de un minuto en
> despertar) y bloquea los puertos de correo 25/465/587 (use `CORREO_PROVEEDOR=brevo-api`). Antes de usarlo en caja real, cambie a
> Starter: en `render.yaml`, `plan: starter` (y, si quiere, Docker con `preDeployCommand`).

## 3. Cloudflare (frontend)

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create** → importar el
   repositorio `intelecto-frontend` desde GitHub (Cloudflare lo crea como Worker de archivos
   estáticos; el repositorio ya trae `wrangler.jsonc`).
2. En el proyecto → **Settings → Build**:

   | Campo | Valor |
   |---|---|
   | Build command | `npm run build:cloudflare` |
   | Deploy command | `npx wrangler deploy` |
   | **Build variables** `API_URL` | `https://<su-api>.onrender.com` (la URL real del paso 2) |
   | **Build variables** `NODE_VERSION` | `22.23.5` |

   Van en **Build variables**, no en "Variables and secrets" (esas son de ejecución y el build
   no las ve). `build:cloudflare` escribe `API_URL` en la app y en la CSP (`connect-src`); si la
   URL no es https, el build falla a propósito.
3. Despliegue (o un `git push` a `main`). La URL queda en **Settings → Domains**
   (`https://intelecto-frontend.<su-cuenta>.workers.dev`): póngala como `CORS_ORIGIN` en Render.

## 4. Primer administrador

La semilla crea el usuario `admin` **sin contraseña utilizable**. Asígnela desde su computadora
(la contraseña se escribe oculta y no queda en el historial):

```bash
cd intelecto-backend
DATABASE_URL='<connection string de Neon>' DATABASE_SSL=true npm run usuario:password -- admin
```

Al entrar por primera vez, el sistema le pedirá cambiarla.

## 5. Verificación (antes de abrir caja)

- [ ] `https://<api>/api/v1/health` → `"db":"ok"`.
- [ ] `https://<api>/api/docs` → **404** (Swagger apagado en producción).
- [ ] La URL del frontend carga; entra con `admin` y obliga a cambiar la contraseña.
- [ ] Recargar una pantalla interna (p. ej. `/ventas`) no da 404 (`not_found_handling` de `wrangler.jsonc`).
- [ ] [securityheaders.com](https://securityheaders.com) sobre el frontend → **A** o mejor.
- [ ] La consola del navegador (F12) no muestra errores de CSP ni de CORS.
- [ ] **Bitácora** (Administración): las acciones registran la IP real de quien las hizo, no una
      IP interna de Render. Esto confirma que el límite de intentos de login es por persona.
- [ ] Cargar los datos reales: colegios, cajas con su fondo, usuarios (un usuario por persona,
      nunca compartido), libros, precios del ciclo y combos. Revisar los recargos de los métodos
      de pago y los datos del comprobante en **Configuración**.
- [ ] Hacer una venta de prueba, imprimir el comprobante, anularla y cuadrar la caja.

**Datos de prueba** (`db/sql/demo/*`): solo en una base de PRUEBAS. Sus usuarios tienen una
contraseña conocida (está en este repositorio público): cámbiela a cada uno apenas los cargue.
Para producción use una base o rama de Neon nueva, sin datos demo. El script de migración nunca
los carga.

---

## Mantenimiento

**Actualizar**: `git push` a `main`. GitHub Actions corre lint, pruebas y auditoría. Si pasan,
Render aplica las migraciones nuevas y publica la versión; Cloudflare vuelve a construir el
frontend por su cuenta.

**Cambios de base de datos**: siempre en un archivo nuevo `db/sql/migrations/V00N__descripcion.sql`.
Nunca edite uno ya aplicado: `migrar.js` lo detecta por su huella SHA-256 y detiene el despliegue.
Haga migraciones compatibles con la versión anterior (agregar antes de quitar): así, volver a la
versión anterior en Render (**Rollback**) no rompe nada.

**Migrar a mano** (ver qué falta o aplicar desde su computadora):
```bash
DATABASE_URL='<neon>' DATABASE_SSL=true npm run db:migrar -- --ver
DATABASE_URL='<neon>' DATABASE_SSL=true npm run db:migrar
```

**Respaldo propio** (mensual, y antes de cada migración grande):
```bash
pg_dump '<connection string de Neon>' -Fc -f respaldo_$(date +%Y%m%d).dump
```
Guárdelo cifrado y fuera de la computadora de caja. Pruebe restaurarlo en una base local al
menos una vez (`pg_restore -d <base_local> respaldo.dump`): un respaldo que nunca se probó no
cuenta.

**Rotar secretos**: si sospecha que se filtraron, cambie la clave en Neon (*Reset password*) y
actualice `DATABASE_URL` en Render. Para `JWT_SECRET`, genere uno nuevo con `openssl rand -hex 32`;
todas las sesiones se cierran.

**Correo de comprobantes**: en Render Free use `CORREO_PROVEEDOR=brevo-api` (HTTPS, no usa puertos
SMTP) con `BREVO_API_KEY`; con SMTP necesita un plan que no bloquee esos puertos. En ambos casos
publique los registros SPF, DKIM y DMARC del dominio remitente, agregue en Render las variables de la
sección "Correo de comprobantes" del [README](README.md) y ponga `CORREO_HABILITADO=true`.

**Dominio propio** (opcional, p. ej. `ventas.intelecto.com` y `api.intelecto.com`): agréguelo
en Cloudflare (Custom domains) y en Render (Custom Domains). Luego actualice `CORS_ORIGIN` en
Render y `API_URL` en Cloudflare, y vuelva a desplegar.
