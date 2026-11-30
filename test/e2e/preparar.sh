#!/bin/zsh
# Deja listo un entorno de prueba AISLADO (nunca toca la base de desarrollo ni producción):
#   base intelecto_smoke (esquema + migraciones + datos demo), API en :3100 con SMTP falso
#   en :2525, y el frontend compilado servido en :4300 con la CSP real.
#   zsh test/e2e/preparar.sh            → todo (compila también el frontend)
#   zsh test/e2e/preparar.sh --sin-web  → solo base y API (más rápido)
set -u
E=${0:A:h}
B=${E:h:h}
F=${FRONTEND_DIR:-${B:h}/intelecto-frontend}
P=$E/.pids; mkdir -p $P $E/smtp/buzon $E/ui/capturas $E/capturas $E/salidas
source ~/.nvm/nvm.sh >/dev/null && nvm use "$(cat $B/.nvmrc)" >/dev/null

for d in ui smtp; do [ -d $E/$d/node_modules ] || (cd $E/$d && npm install --no-audit --no-fund --ignore-scripts >/dev/null); done
lsof -iTCP:2525 -sTCP:LISTEN >/dev/null 2>&1 || (cd $E/smtp && node servidor.mjs > smtp.log 2>&1 & echo $! > $P/smtp.pid)

[ -f $P/api.pid ] && kill $(cat $P/api.pid) 2>/dev/null
[ "${1:-}" != "--sin-web" ] && [ -f $P/web.pid ] && kill $(cat $P/web.pid) 2>/dev/null
mv $E/smtp/buzon $E/smtp/buzon.$(date +%s) && mkdir $E/smtp/buzon

cd $B
U=$(grep ^POSTGRES_USER= .env | cut -d= -f2)
sleep 1
docker exec intelecto_postgres psql -U $U -d postgres -qc "DROP DATABASE IF EXISTS intelecto_smoke" -c "CREATE DATABASE intelecto_smoke" 2>&1 | grep -v NOTICE
for f in db/sql/01_schema.sql db/sql/02_seed.sql db/sql/migrations/V0*.sql db/sql/demo/03_datos_prueba.sql; do
  docker exec -i intelecto_postgres psql -U $U -d intelecto_smoke -q -v ON_ERROR_STOP=1 < $f >/dev/null || echo "FALLO $f"
done
npx nest build 2>&1 | tail -3
URL=$(grep ^DATABASE_URL= .env | cut -d= -f2- | sed 's#/intelecto$#/intelecto_smoke#; s#/intelecto?#/intelecto_smoke?#')
(PORT=3100 DATABASE_URL="$URL" CORS_ORIGIN=http://localhost:4200,http://localhost:4300 CORREO_HABILITADO=true \
  SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USUARIO=prueba SMTP_PASSWORD=clave-prueba SMTP_REQUIERE_TLS=false \
  CORREO_REMITENTE='Intelecto <comprobantes@intelecto.test>' node dist/main.js > $E/api.log 2>&1 & echo $! > $P/api.pid)
for i in $(seq 1 60); do grep -qE "API lista|Error" $E/api.log && break; sleep 0.5; done
grep -q "API lista" $E/api.log && echo "API 3100 lista" || tail -5 $E/api.log

if [ "${1:-}" != "--sin-web" ]; then
  (cd $F && npx ng build --configuration development --output-path $E/ui/web 2>&1 | grep -E "rror|complete")
fi
lsof -iTCP:4300 -sTCP:LISTEN >/dev/null 2>&1 || (cd $E/ui && node servidor.mjs > web.log 2>&1 & echo $! > $P/web.pid)
