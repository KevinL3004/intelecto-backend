const B = 'http://localhost:3100/api/v1';
const T = {};
const login = async (u, p = 'Prueba2026!') => {
  const r = await (await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json();
  T[u] = r.access_token;
};
const call = async (u, m, p, b) => {
  const r = await fetch(B + p, { method: m, headers: { authorization: 'Bearer ' + T[u], 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
};
let fallas = 0;
const ok = (n, c, extra = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (extra ? '  → ' + extra : '')); };
const err = (r) => r.j?.error ?? r.s;

await login('admin', 'Prueba2026!'); await login('contador'); await login('cajero.sur');
const libros = (await call('admin', 'GET', '/libros?limit=50')).j.data;
const L = (t) => libros.find((l) => l.titulo === t).id;
const colegios = (await call('admin', 'GET', '/colegios')).j.data;
const NORTE = colegios.find((c) => c.codigo === 'COL-NORTE').id, SUR = colegios.find((c) => c.codigo === 'COL-SUR').id;
const metodos = (await call('admin', 'GET', '/metodos-pago')).j;
const TR = metodos.find((m) => m.codigo === 'TRANSFERENCIA').id;
const inv = async (col, t) => (await call('admin', 'GET', `/inventario?colegioId=${col}`)).j.find((f) => f.libroId === L(t));
const cliente = (await call('admin', 'GET', '/personas?q=garcia')).j.data[0];

// Preparación: cajero.sur vende con pendientes (Sur no tiene Ciencias 1 ni English 2; Norte sí tiene Ciencias 1)
const caja = (await call('cajero.sur', 'GET', '/cajas/disponibles')).j[0];
await call('cajero.sur', 'POST', '/turnos', { cajaId: caja.id, conteo: [], observacion: 'prueba' });
const lineas = [{ libroId: L('Ciencias Naturales 1'), cantidad: 3 }, { libroId: L('English Kids 2'), cantidad: 4 }];
const cot = (await call('cajero.sur', 'POST', '/ventas/cotizar', { lineas })).j;
const venta = (await call('cajero.sur', 'POST', '/ventas', { clienteId: cliente.id, lineas, pagos: [{ metodoPagoId: TR, montoBase: cot.aPagar, referencia: 'TRF-1' }] })).j;
const est = (v) => v.lineas.map((l) => `${l.titulo}:${l.cantidad}:${l.estado}`).sort().join(' | ');
ok('venta con pendientes', venta.codigo && est(venta).includes('Ciencias Naturales 1:3:PENDIENTE_TRASLADO') && est(venta).includes('English Kids 2:4:PENDIENTE_PROVEEDOR'), est(venta));

console.log('--- Permisos');
ok('cajero no ve sugerencias de traslado', (await call('cajero.sur', 'GET', '/inventario/sugerencias-traslado')).s === 403);
ok('cajero no ve pedidos', (await call('cajero.sur', 'GET', '/pedidos-proveedor')).s === 403);
ok('admin sí (todopoderoso)', (await call('admin', 'GET', '/pedidos-proveedor')).s === 200);

console.log('--- Traslados (CU-13, RN-15)');
const sug = (await call('contador', 'GET', '/inventario/sugerencias-traslado')).j;
const s1 = sug.find((s) => s.libroId === L('Ciencias Naturales 1') && s.destinoId === SUR);
ok('sugerencia: Sur necesita 3 de Ciencias 1, Norte tiene excedente', s1?.pendientes === 3 && s1.origenes[0]?.colegio === 'Colegio Norte', JSON.stringify(s1?.origenes));
ok('mismo origen y destino → 400', (await call('contador', 'POST', '/traslados', { origenId: SUR, destinoId: SUR, items: [{ libroId: L('Ciencias Naturales 1'), cantidad: 1 }] })).s === 400);
ok('sin stock suficiente en origen → STOCK_INSUFICIENTE', err(await call('contador', 'POST', '/traslados', { origenId: SUR, destinoId: NORTE, despachar: true, items: [{ libroId: L('Ciencias Naturales 1'), cantidad: 1 }] })) === 'STOCK_INSUFICIENTE');
const norteAntes = (await inv(NORTE, 'Ciencias Naturales 1')).existencia;
let r = await call('contador', 'POST', '/traslados', { origenId: NORTE, destinoId: SUR, items: [{ libroId: L('Ciencias Naturales 1'), cantidad: 2 }] });
const t1 = r.j;
ok('borrador creado (no mueve stock)', t1.estado === 'BORRADOR' && (await inv(NORTE, 'Ciencias Naturales 1')).existencia === norteAntes);
r = await call('contador', 'POST', `/traslados/${t1.id}/despachar`);
ok('despachado: descuenta del origen', r.j.estado === 'EN_TRANSITO' && (await inv(NORTE, 'Ciencias Naturales 1')).existencia === norteAntes - 2);
let v = (await call('admin', 'GET', '/ventas/' + venta.id)).j;
ok('la venta pasa 2 a EN_TRANSITO y 1 sigue PENDIENTE_TRASLADO', est(v).includes('Ciencias Naturales 1:2:EN_TRANSITO') && est(v).includes('Ciencias Naturales 1:1:PENDIENTE_TRASLADO'), est(v));
ok('no se despacha dos veces', err(await call('contador', 'POST', `/traslados/${t1.id}/despachar`)) === 'TRASLADO_NO_BORRADOR');
ok('recibir de menos sin observación → OBSERVACION_REQUERIDA', err(await call('contador', 'POST', `/traslados/${t1.id}/recibir`, { items: [{ libroId: L('Ciencias Naturales 1'), recibido: 1 }] })) === 'OBSERVACION_REQUERIDA');
r = await call('contador', 'POST', `/traslados/${t1.id}/recibir`, { items: [{ libroId: L('Ciencias Naturales 1'), recibido: 2 }] });
ok('recibido: 2 reservados FIFO para la venta', r.j.reservadosParaPendientes === 2 && r.j.traslado.estado === 'RECIBIDO');
const sur = await inv(SUR, 'Ciencias Naturales 1');
ok('Sur: existencia 2, reservado 2', sur.existencia === 2 && sur.reservado === 2);
v = (await call('admin', 'GET', '/ventas/' + venta.id)).j;
ok('venta: 2 RESERVADO + 1 PENDIENTE_TRASLADO', est(v).includes('Ciencias Naturales 1:2:RESERVADO') && est(v).includes('Ciencias Naturales 1:1:PENDIENTE_TRASLADO'), est(v));
// Traslado con incidencia: se envían 1 y llegan 0
r = await call('admin', 'POST', '/traslados', { origenId: NORTE, destinoId: SUR, despachar: true, items: [{ libroId: L('Ciencias Naturales 1'), cantidad: 1 }] });
r = await call('admin', 'POST', `/traslados/${r.j.id}/recibir`, { items: [{ libroId: L('Ciencias Naturales 1'), recibido: 0 }], observacion: 'Caja dañada' });
v = (await call('admin', 'GET', '/ventas/' + venta.id)).j;
ok('incidencia: no llegó nada → la línea vuelve a PENDIENTE_TRASLADO', r.j.incidencia === true && est(v).includes('Ciencias Naturales 1:1:PENDIENTE_TRASLADO'), est(v));

console.log('--- Pedidos a proveedor (CU-14)');
const prov = (await call('contador', 'POST', '/proveedores', { nombre: 'Distribuidora Oxford GT', nit: '1234567', telefono: '2222-3333' })).j;
ok('proveedor creado', !!prov.id);
const pp = (await call('contador', 'GET', '/inventario/por-pedir')).j.find((x) => x.libroId === L('English Kids 2'));
ok('por pedir: Sur necesita 4 de English 2', pp?.pendientes === 4 && pp.colegio === 'Colegio Sur');
r = await call('contador', 'POST', '/pedidos-proveedor', { proveedorId: prov.id, colegioDestinoId: SUR, items: [{ libroId: L('English Kids 2'), solicitado: 3 }] });
const ped = r.j;
ok('pedido creado', ped.estado === 'SOLICITADO');
v = (await call('admin', 'GET', '/ventas/' + venta.id)).j;
ok('venta: 3 EN_PEDIDO + 1 PENDIENTE_PROVEEDOR', est(v).includes('English Kids 2:3:EN_PEDIDO') && est(v).includes('English Kids 2:1:PENDIENTE_PROVEEDOR'), est(v));
ok('por pedir ahora: solo 1', (await call('contador', 'GET', '/inventario/por-pedir')).j.find((x) => x.libroId === L('English Kids 2'))?.pendientes === 1);
ok('recibir más de lo pedido → RECIBIDO_EXCEDE', err(await call('contador', 'POST', `/pedidos-proveedor/${ped.id}/recepciones`, { items: [{ libroId: L('English Kids 2'), cantidad: 5 }] })) === 'RECIBIDO_EXCEDE');
r = await call('contador', 'POST', `/pedidos-proveedor/${ped.id}/recepciones`, { items: [{ libroId: L('English Kids 2'), cantidad: 2 }], referencia: 'FAC-77' });
ok('recepción parcial 2/3 → PARCIAL, 2 reservados', r.j.pedido.estado === 'PARCIAL' && r.j.reservadosParaPendientes === 2);
r = await call('contador', 'POST', `/pedidos-proveedor/${ped.id}/recepciones`, { items: [{ libroId: L('English Kids 2'), cantidad: 1 }] });
ok('recepción final → RECIBIDO', r.j.pedido.estado === 'RECIBIDO' && r.j.reservadosParaPendientes === 1);
v = (await call('admin', 'GET', '/ventas/' + venta.id)).j;
const eng = v.lineas.filter((l) => l.titulo === 'English Kids 2');
ok('venta: 3 reservados, 1 sigue PENDIENTE_PROVEEDOR', eng.filter((l) => l.estado === 'RESERVADO').reduce((a, l) => a + l.cantidad, 0) === 3 && eng.some((l) => l.estado === 'PENDIENTE_PROVEEDOR' && l.cantidad === 1), est(v));
ok('el total de la venta no cambió con las particiones', v.total === venta.total && v.lineas.reduce((a, l) => a + Number(l.subtotal), 0).toFixed(2) === v.subtotal);
// Cancelación: lo pendiente vuelve a "por pedir"
r = await call('contador', 'POST', '/pedidos-proveedor', { proveedorId: prov.id, colegioDestinoId: SUR, items: [{ libroId: L('English Kids 2'), solicitado: 1 }] });
await call('contador', 'POST', `/pedidos-proveedor/${r.j.id}/cancelar`);
ok('al cancelar, vuelve a "por pedir"', (await call('contador', 'GET', '/inventario/por-pedir')).j.find((x) => x.libroId === L('English Kids 2'))?.pendientes === 1);
ok('proveedor con pedidos se desactiva, no se borra', (await call('contador', 'DELETE', `/proveedores/${prov.id}`)).j.resultado === 'DESACTIVADO');

console.log('--- Kárdex');
const k = (await call('admin', 'GET', `/inventario/movimientos?colegioId=${SUR}&libroId=${L('English Kids 2')}`)).j.data.map((m) => `${m.tipo}:${m.cantidad}:${m.referencia}`);
ok('entradas de proveedor y reservas en el kárdex', k.includes(`PROVEEDOR_ENTRADA:2:P-${ped.id}`) && k.filter((x) => x.startsWith('RESERVA')).length >= 2, k.join(', '));

console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Traslados y pedidos pasaron'));
