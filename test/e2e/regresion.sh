#!/bin/zsh
# Regresión completa: cada suite sobre una base limpia. Si una suite no imprime su línea final
# (✅/❌) se marca CAÍDA con sus últimas líneas: un error nunca pasa como "sin fallas".
#   zsh test/e2e/regresion.sh          (unos 30 min; incluye el fuzzer de seguridad)
E=${0:A:h}; B=${E:h:h}
source ~/.nvm/nvm.sh >/dev/null && nvm use "$(cat $B/.nvmrc)" >/dev/null
U=$(grep ^POSTGRES_USER= $B/.env | cut -d= -f2)
limpia() { zsh $E/preparar.sh --sin-web >/dev/null 2>&1; }
historial() { docker exec -i intelecto_postgres psql -U $U -d intelecto_smoke -q < $B/db/sql/demo/04_historial.sql >/dev/null 2>&1; }
fallas=0
r() {
  local nombre=$1; shift
  local salida; salida=$("$@" 2>&1)
  echo "== $nombre"
  echo "$salida" | grep -E "^(FAIL|ERROR)" | head -10
  if echo "$salida" | grep -q "✅"; then echo "$salida" | grep "✅";
  else fallas=$((fallas+1)); echo "$salida" | grep -q "❌" && echo "$salida" | grep "❌" || { echo "CAÍDA:"; echo "$salida" | tail -6; }; fi
}
zsh $E/preparar.sh >/dev/null 2>&1   # incluye compilar el frontend
cd $E && r flujo node flujo.mjs && r reportes node reportes.mjs $E/salidas
limpia; cd $E && r logistica node logistica.mjs
limpia; cd $E && r alumnos node alumnos.mjs
limpia; cd $E && r seguridad node seguridad.mjs
limpia; cd $E && r ajustes node ajustes.mjs
limpia; cd $E && r inactividad node inactividad.mjs
limpia; cd $B && r integridad node test/seguridad/integridad.mjs
for u in seguridad-ui pos-alumnos menu-info ajustes-ui inactividad-ui; do limpia; cd $E/ui && r $u node $u.mjs; done
limpia; historial; cd $E/ui && r analisis-ui node analisis-ui.mjs && r aviso-ui node aviso-ui.mjs
limpia; cd $E/salidas && echo "== fuzz (seguridad)" && node $B/test/seguridad/fuzz.mjs > fuzz.txt 2>&1
grep -A1 "Peticiones" $E/salidas/fuzz.txt; grep -E "^### |✅|❌" $E/salidas/fuzz.txt
grep -q "✅ Sin hallazgos" $E/salidas/fuzz.txt || fallas=$((fallas+1))
echo; [ $fallas -eq 0 ] && echo "✅ REGRESIÓN COMPLETA: todo pasó" || echo "❌ $fallas suite(s) con fallas"
