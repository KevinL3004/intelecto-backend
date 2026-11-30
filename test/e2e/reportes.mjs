// Se ejecuta DESPUÉS de flujo.mjs sobre la misma BD temporal (usa sus ventas, turnos y anulación).
const B = 'http://localhost:3100/api/v1';
const T = {};
const login = async (u, p = 'Prueba2026!') => {
  const r = await (await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json();
  T[u] = r.access_token;
};
const call = async (u, p) => {
  const r = await fetch(B + p, { headers: { authorization: 'Bearer ' + T[u] } });
  const ct = r.headers.get('content-type') || '';
  return { s: r.status, ct, cd: r.headers.get('content-disposition'), j: ct.includes('json') ? await r.json() : null, buf: ct.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
};
let fallas = 0;
const ok = (n, c, extra = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (extra ? '  → ' + extra : '')); };
const hoy = new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10); // fecha en Guatemala
const rango = `desde=${hoy}&hasta=${hoy}`;

await login('admin', 'Prueba2026!'); await login('contador'); await login('cajero.norte'); await login('cajero.sur');

console.log('--- Permisos');
ok('cajero ve su reporte de ventas', (await call('cajero.norte', `/reportes/ventas?${rango}`)).s === 200);
ok('cajero ve pendientes', (await call('cajero.sur', '/reportes/pendientes')).s === 200);
ok('cajero NO ve cuadres', (await call('cajero.norte', '/reportes/cuadres')).s === 403);
ok('cajero NO ve el tablero', (await call('cajero.norte', '/reportes/dashboard')).s === 403);
ok('reporte inexistente → 404', (await call('admin', '/reportes/nada')).s === 404);
ok('fecha inválida → 400', (await call('admin', '/reportes/ventas?desde=hoy')).s === 400);

console.log('--- Contenido');
const todas = (await call('admin', `/reportes/ventas?${rango}`)).j;
const propias = (await call('cajero.norte', `/reportes/ventas?${rango}`)).j;
ok('cajero solo ve sus ventas', propias.filas.length > 0 && propias.filas.every((f) => f.usuario === 'cajero.norte') && propias.filas.length < todas.filas.length, `${propias.filas.length} de ${todas.filas.length}`);
const pagadas = todas.filas.filter((f) => f.estadoPago === 'PAGADA').reduce((a, f) => a + Math.round(Number(f.total) * 100), 0) / 100;
ok('total de ventas = suma de pagadas (excluye anuladas)', Number(todas.totales.total) === pagadas, `Q${todas.totales.total}`);
ok('hay una anulada en el listado pero no en el total', todas.filas.some((f) => f.estadoPago === 'ANULADA'));

const mp = (await call('admin', `/reportes/metodos-pago?${rango}`)).j;
const tj = mp.filas.find((f) => f.metodo === 'Tarjeta');
ok('métodos: total = base + recargo en cada fila', mp.filas.every((f) => (Number(f.base) + Number(f.recargo)).toFixed(2) === Number(f.total).toFixed(2)));
ok('métodos: total general = ventas pagadas', Number(mp.totales.total) === pagadas, `métodos Q${mp.totales.total} vs ventas Q${pagadas}`);

const anul = (await call('admin', `/reportes/anuladas?${rango}`)).j;
ok('anuladas: con motivo y reembolso de Q330', anul.filas.length === 1 && anul.filas[0].reembolsoEfectivo === '330.00' && anul.filas[0].motivo === 'Error de grado');

const cua = (await call('admin', `/reportes/cuadres?${rango}`)).j;
const t1 = cua.filas.find((f) => f.cajero === 'cajero.norte');
ok('cuadres: turno de cajero.norte con diferencia −10', t1?.diferencia === '-10.00' && t1.estado === 'VALIDADO');
const dif = (await call('admin', `/reportes/diferencias?${rango}`)).j;
const dn = dif.filas.find((f) => f.usuario === 'cajero.norte');
ok('diferencias: faltante Q10 para cajero.norte', dn?.faltantes === '10.00' && dn.neto === '-10.00');

const pen = (await call('cajero.sur', '/reportes/pendientes')).j;
ok('pendientes del cajero: solo su colegio', pen.filas.length > 0 && pen.filas.every((f) => f.colegio === 'Colegio Sur'));
const libros = (await call('admin', `/reportes/libros?${rango}`)).j;
ok('libros vendidos con cantidades', libros.filas.length > 0 && libros.totales.cantidad > 0, `${libros.totales.cantidad} libros, Q${libros.totales.monto}`);
const bit = (await call('admin', `/reportes/bitacora?${rango}&entidad=venta`)).j;
ok('bitácora filtrada por entidad', bit.filas.length > 0 && bit.filas.every((f) => f.entidad === 'venta'));
ok('existencias', (await call('contador', '/reportes/existencias')).j.filas.length > 0);

console.log('--- Tablero (R-13)');
const d = (await call('contador', '/reportes/dashboard')).j;
ok('ventas de hoy = reporte de ventas', Number(d.hoy.total) === pagadas, `Q${d.hoy.total}, ${d.hoy.ventas} ventas`);
ok('7 días, hoy al final', d.ultimos7.length === 7 && d.ultimos7[6].dia === hoy && Number(d.ultimos7[6].total) === pagadas);
ok('cajas abiertas y pendientes', Array.isArray(d.cajasAbiertas) && d.pendientes.length > 0, `${d.cajasAbiertas.length} abiertas`);

console.log('--- Excel');
const x = await call('contador', `/reportes/ventas?${rango}&formato=xlsx`);
ok('descarga .xlsx', x.s === 200 && x.ct.includes('spreadsheetml') && /reporte-ventas-.*\.xlsx/.test(x.cd || ''), `${x.buf?.length} bytes`);
ok('es un archivo ZIP/XLSX válido (firma PK)', x.buf && x.buf[0] === 0x50 && x.buf[1] === 0x4b);
const fs = await import('node:fs');
fs.writeFileSync(process.argv[2] + '/reporte-ventas.xlsx', x.buf);
for (const t of ['cuadres', 'libros', 'bitacora', 'existencias']) await call('admin', `/reportes/${t}?formato=xlsx`);
ok('la API sigue viva después de 5 descargas', (await fetch(B + '/health')).status === 200);
ok('cajero no exporta cuadres', (await call('cajero.norte', '/reportes/cuadres?formato=xlsx')).s === 403);

ok('la API sigue viva al final', (await fetch(B + '/health')).status === 200);
console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Reportes pasaron'));
