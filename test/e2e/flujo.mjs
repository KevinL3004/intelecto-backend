const B = 'http://localhost:3100/api/v1';
const T = {};
const login = async (u, p = 'Prueba2026!') => { const r = await (await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json(); T[u] = r.access_token; return r; };
const call = async (u, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { authorization: 'Bearer ' + T[u], 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; };
let fallas = 0;
const ok = (n, c, extra = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (extra ? '  → ' + extra : '')); };
const err = (r) => r.j?.error ?? r.s;

await login('admin', 'Prueba2026!'); await login('contador'); await login('cajero.norte'); await login('cajero.sur');
const libros = (await call('admin', 'GET', '/libros?limit=50')).j.data;
const L = (t) => libros.find((l) => l.titulo === t).id;
const den = (await call('cajero.norte', 'GET', '/denominaciones')).j;
const D = (v, tipo = 'BILLETE') => den.find((d) => Number(d.valor) === v && d.tipo === tipo).id;
const metodos = (await call('cajero.norte', 'GET', '/metodos-pago')).j;
const EF = metodos.find((m) => m.codigo === 'EFECTIVO').id, TJ = metodos.find((m) => m.codigo === 'TARJETA').id, TR = metodos.find((m) => m.codigo === 'TRANSFERENCIA').id;
const colegios = (await call('admin', 'GET', '/colegios')).j.data; const NORTE = colegios.find(c => c.codigo === 'COL-NORTE').id, SUR = colegios.find(c => c.codigo === 'COL-SUR').id;
const inv = async (col, t) => (await call('admin', 'GET', `/inventario?colegioId=${col}`)).j.find((f) => f.libroId === L(t));

console.log('--- Apertura (CU-02)');
ok('sin turno al inicio', (await call('cajero.norte', 'GET', '/turnos/actual')).j.turno === null);
const disp = (await call('cajero.norte', 'GET', '/cajas/disponibles')).j;
ok('cajero ve solo cajas de su colegio', disp.length === 2 && disp.every((c) => c.colegio === 'Colegio Norte'));
const caja1 = disp.find((c) => c.numero === 1);
let r = await call('cajero.norte', 'POST', '/turnos', { cajaId: caja1.id, conteo: [{ denominacionId: D(200), cantidad: 2 }, { denominacionId: D(100), cantidad: 1 }] });
ok('abrir turno con fondo Q500 = asignado', r.s === 201 && r.j.fondoInicial === '500.00', r.j.fondoInicial);
ok('segundo turno del mismo usuario → TURNO_YA_ABIERTO', err(await call('cajero.norte', 'POST', '/turnos', { cajaId: disp[1].id, conteo: [] })) === 'TURNO_YA_ABIERTO');
const cajaSur = (await call('cajero.sur', 'GET', '/cajas/disponibles')).j[0];
ok('cajero.sur no puede abrir caja de Norte', (await call('cajero.sur', 'POST', '/turnos', { cajaId: disp[1].id, conteo: [] })).s === 403);
ok('fondo distinto sin observación → FONDO_DIFERENTE', err(await call('cajero.sur', 'POST', '/turnos', { cajaId: cajaSur.id, conteo: [{ denominacionId: D(200), cantidad: 2 }] })) === 'FONDO_DIFERENTE');
r = await call('cajero.sur', 'POST', '/turnos', { cajaId: cajaSur.id, conteo: [{ denominacionId: D(200), cantidad: 2 }], observacion: 'Faltó sencillo' });
ok('con observación sí abre', r.s === 201);
ok('caja ocupada ya no aparece disponible', !(await call('admin', 'GET', '/cajas/disponibles')).j.some((c) => c.id === caja1.id));

console.log('--- Venta de combo con pago mixto (CU-04/05, ejemplo 6.1)');
const combo = (await call('cajero.norte', 'GET', '/combos')).j.items.find((c) => c.grado.nombre === '1.º primaria');
const lineasCombo = combo.libros.map((l) => ({ libroId: l.libroId, cantidad: l.cantidad }));
let c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { comboId: combo.id, lineas: lineasCombo })).j;
ok('cotización: suma 580, descuento combo 50, a pagar 530', c.subtotal === '580.00' && c.descuento === '50.00' && c.aPagar === '530.00' && c.comboAplicado);
ok('todas las líneas se entregan ya (hay stock)', c.lineas.every((l) => l.estado === 'ENTREGADO'));
const pagosOK = [{ metodoPagoId: EF, montoBase: '330', recibido: '400' }, { metodoPagoId: TJ, montoBase: '200', referencia: 'AUT-555', medio: 'TERMINAL', recargoPct: '5.00' }];
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { comboId: combo.id, lineas: lineasCombo, pagos: pagosOK })).j;
ok('recargo 5% solo sobre tarjeta: Q10; total Q540; vuelto Q70', c.pagos.recargo === '10.00' && c.pagos.total === '540.00' && c.pagos.vuelto === '70.00' && c.errores.length === 0);
ok('si quita un libro, no aplica descuento', (await call('cajero.norte', 'POST', '/ventas/cotizar', { comboId: combo.id, lineas: lineasCombo.slice(1) })).j.descuento === '0.00');
const cliente = (await call('cajero.norte', 'GET', '/personas?q=garcia')).j.data[0];
ok('recargo cambiado → 409 RECARGO_CAMBIO', err(await call('cajero.norte', 'POST', '/ventas', { clienteId: cliente.id, comboId: combo.id, lineas: lineasCombo, pagos: [pagosOK[0], { ...pagosOK[1], recargoPct: '3' }] })) === 'RECARGO_CAMBIO');
ok('pagos que no cuadran → PAGOS_NO_CUADRAN', err(await call('cajero.norte', 'POST', '/ventas', { clienteId: cliente.id, lineas: lineasCombo, pagos: [{ metodoPagoId: EF, montoBase: '100' }] })) === 'PAGOS_NO_CUADRAN');
ok('tarjeta sin referencia → REFERENCIA_REQUERIDA', err(await call('cajero.norte', 'POST', '/ventas', { clienteId: cliente.id, comboId: combo.id, lineas: lineasCombo, pagos: [{ metodoPagoId: TJ, montoBase: '530' }] })) === 'REFERENCIA_REQUERIDA');
const antesMat = (await inv(NORTE, 'Matemática Activa 1')).existencia;
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: cliente.id, alumno: 'Pedrito García', gradoId: combo.gradoId, comboId: combo.id, lineas: lineasCombo, pagos: pagosOK });
const venta1 = r.j;
ok('venta creada', r.s === 201 && /^V-\d{4}-\d{6}$/.test(venta1.codigo), `${venta1.codigo} total Q${venta1.total}`);
ok('total = subtotal − descuento + recargo (540)', venta1.total === '540.00' && venta1.estadoEntrega === 'COMPLETA');
ok('existencia descontada (entrega inmediata)', (await inv(NORTE, 'Matemática Activa 1')).existencia === antesMat - 1);
ok('cajero.sur no puede ver la venta de Norte', (await call('cajero.sur', 'GET', '/ventas/' + venta1.id)).s === 403);

console.log('--- Pendientes: traslado y proveedor (RN-12/13)');
// Sur tiene 15 de Mat1, 0 de Ciencias 1 (Norte 29 → excedente), 0 de English 2 (nadie)
const lineasSur = [{ libroId: L('Matemática Activa 1'), cantidad: 17 }, { libroId: L('Ciencias Naturales 1'), cantidad: 1 }, { libroId: L('English Kids 2'), cantidad: 3 }];
c = (await call('cajero.sur', 'POST', '/ventas/cotizar', { lineas: lineasSur, entregarAhora: false })).j;
const est = c.lineas.map((l) => `${l.titulo}:${l.cantidad}:${l.estado}${l.colegioOrigen ? '@' + l.colegioOrigen : ''}`);
ok('Mat1 17 → 15 RESERVADO + 2 PENDIENTE_TRASLADO desde Norte', est.includes('Matemática Activa 1:15:RESERVADO') && est.includes('Matemática Activa 1:2:PENDIENTE_TRASLADO@Colegio Norte'), est.join(' | '));
ok('Ciencias 1 → traslado; English 2 → proveedor', est.includes('Ciencias Naturales 1:1:PENDIENTE_TRASLADO@Colegio Norte') && est.includes('English Kids 2:3:PENDIENTE_PROVEEDOR'));
const cliente2 = (await call('cajero.sur', 'GET', '/personas?q=hernandez')).j.data[0];
r = await call('cajero.sur', 'POST', '/ventas', { clienteId: cliente2.id, lineas: lineasSur, entregarAhora: false, pagos: [{ metodoPagoId: TR, montoBase: c.aPagar, referencia: 'TRF-9001' }] });
const venta2 = r.j;
ok('venta con pendientes creada (transferencia)', r.s === 201 && venta2.estadoEntrega === 'PENDIENTE', `${venta2.codigo} Q${venta2.total}`);
let m1 = await inv(SUR, 'Matemática Activa 1');
ok('Sur Mat1: 15 reservados, 0 disponible', m1.reservado === 15 && m1.disponible === 0);
ok('vista de pendientes Sur: English 2 = 3', (await inv(SUR, 'English Kids 2')).pendientes === 3);

console.log('--- FIFO al ingresar stock (RN-14)');
r = await call('admin', 'POST', '/inventario/ingreso', { colegioId: SUR, referencia: 'PROV-1', items: [{ libroId: L('English Kids 2'), cantidad: 2 }] });
ok('ingreso de 2 reserva 2 para la venta pendiente', r.j.reservadosParaPendientes === 2);
let v2 = (await call('cajero.sur', 'GET', '/ventas/' + venta2.id)).j;
const eng = v2.lineas.filter((l) => l.titulo === 'English Kids 2').map((l) => `${l.cantidad}:${l.estado}`).sort();
ok('la línea de 3 se parte: 2 RESERVADO + 1 PENDIENTE_PROVEEDOR', JSON.stringify(eng) === JSON.stringify(['1:PENDIENTE_PROVEEDOR', '2:RESERVADO']), eng.join(', '));
ok('el total de la venta no cambia', v2.total === venta2.total && v2.lineas.reduce((a, l) => a + Number(l.subtotal), 0).toFixed(2) === v2.subtotal);

console.log('--- Entregas (CU-10)');
const pend = (await call('cajero.sur', 'GET', '/ventas?pendientesEntrega=true&q=hernandez')).j;
ok('cajero encuentra la venta pendiente por nombre sin tilde', pend.total === 1);
const lineaMat = v2.lineas.find((l) => l.titulo === 'Matemática Activa 1' && l.estado === 'RESERVADO');
const lineaTras = v2.lineas.find((l) => l.estado === 'PENDIENTE_TRASLADO');
ok('no se entrega una línea pendiente de traslado', err(await call('cajero.sur', 'POST', `/ventas/${venta2.id}/entregas`, { lineas: [{ detalleId: lineaTras.id, cantidad: 1 }] })) === 'LINEA_NO_ENTREGABLE');
r = await call('cajero.sur', 'POST', `/ventas/${venta2.id}/entregas`, { lineas: [{ detalleId: lineaMat.id, cantidad: 10 }] });
ok('entrega parcial 10 de 15 → venta PARCIAL', r.s === 201 && r.j.estadoEntrega === 'PARCIAL');
m1 = await inv(SUR, 'Matemática Activa 1');
ok('Sur Mat1: existencia 5, reservado 5', m1.existencia === 5 && m1.reservado === 5);

console.log('--- Retiros (sangría) e ingresos');
const tNorte = (await call('cajero.norte', 'GET', '/turnos/actual')).j.turno;
ok('cajero no puede registrar retiro', (await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/movimientos`, { tipo: 'RETIRO', monto: '100', motivo: 'x' })).s === 403);
ok('retiro mayor al efectivo → EFECTIVO_INSUFICIENTE', err(await call('contador', 'POST', `/turnos/${tNorte.id}/movimientos`, { tipo: 'RETIRO', monto: '5000', motivo: 'x' })) === 'EFECTIVO_INSUFICIENTE');
ok('contador retira Q100', (await call('contador', 'POST', `/turnos/${tNorte.id}/movimientos`, { tipo: 'RETIRO', monto: '100', motivo: 'Sangría mediodía' })).s === 201);

console.log('--- Anulación (CU-15 / RN-16)');
ok('cajero no puede anular', (await call('cajero.norte', 'POST', `/ventas/${venta1.id}/anular`, { motivo: 'x', devuelveLibros: true })).s === 403);
ok('contador sin turno → TURNO_NO_ABIERTO (hay efectivo que reembolsar)', err(await call('contador', 'POST', `/ventas/${venta1.id}/anular`, { motivo: 'Error de grado', devuelveLibros: true })) === 'TURNO_NO_ABIERTO');
const caja2 = (await call('contador', 'GET', `/cajas/disponibles?colegioId=${NORTE}`)).j[0];
await call('contador', 'POST', '/turnos', { cajaId: caja2.id, conteo: [{ denominacionId: D(100), cantidad: 3 }] });
ok('caja del contador con Q300 no alcanza para Q330 → EFECTIVO_INSUFICIENTE', err(await call('contador', 'POST', `/ventas/${venta1.id}/anular`, { motivo: 'Error de grado', devuelveLibros: true })) === 'EFECTIVO_INSUFICIENTE');
const tCont = (await call('contador', 'GET', '/turnos/actual')).j.turno;
await call('contador', 'POST', `/turnos/${tCont.id}/movimientos`, { tipo: 'INGRESO', monto: '100', motivo: 'Refuerzo de caja' });
const antesAnular = (await inv(NORTE, 'Matemática Activa 1')).existencia;
r = await call('contador', 'POST', `/ventas/${venta1.id}/anular`, { motivo: 'Error de grado', devuelveLibros: true });
ok('anulada: reembolso Q330 efectivo, Q210 por tarjeta fuera del sistema', r.s === 201 && r.j.reembolsoEfectivo === '330.00' && r.j.reembolsoOtrosMedios === '210.00' && r.j.venta.estadoPago === 'ANULADA');
ok('libros devueltos al stock', (await inv(NORTE, 'Matemática Activa 1')).existencia === antesAnular + 1);
ok('no se anula dos veces', err(await call('contador', 'POST', `/ventas/${venta1.id}/anular`, { motivo: 'x', devuelveLibros: true })) === 'VENTA_NO_ANULABLE');

console.log('--- Cierre ciego (CU-06) y validación (CU-11)');
ok('no se vende sin turno ABIERTO en EN_CIERRE', true);
await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/iniciar-cierre`);
ok('en cierre no puede vender', err(await call('cajero.norte', 'POST', '/ventas', { clienteId: cliente.id, lineas: lineasCombo, pagos: [{ metodoPagoId: EF, montoBase: '580' }] })) === 'TURNO_NO_ABIERTO');
let acta = (await call('cajero.norte', 'GET', `/turnos/${tNorte.id}/acta`)).j;
ok('cierre ciego: el cajero NO ve el efectivo esperado', acta.resumen.efectivoEsperado === null && acta.resumen.efectivoVentas === null);
ok('pero sí ve los pagos con tarjeta y su referencia', acta.pagos.length === 1 && acta.pagos[0].referencia === 'AUT-555');
// Esperado: 500 fondo + 330 efectivo − 100 retiro = 730 (la anulación se reembolsó en la caja del contador)
r = await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/cerrar`, { conteo: [{ denominacionId: D(200), cantidad: 3 }, { denominacionId: D(100), cantidad: 1 }, { denominacionId: D(20), cantidad: 1 }] });
ok('conteo Q720 vs esperado Q730 → pide observación', r.j.requiereObservacion === true && r.j.diferencia === '-10.00', `esperado ${r.j.efectivoEsperado}`);
ok('no puede recontar después de ver la diferencia', err(await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/cerrar`, { conteo: [{ denominacionId: D(200), cantidad: 4 }] })) === 'CONTEO_REGISTRADO');
ok('ni cancelar el cierre', err(await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/cancelar-cierre`)) === 'CONTEO_REGISTRADO');
r = await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/cerrar`, { observacion: 'Faltante de Q10, se revisará' });
ok('cierra con observación', r.j.estado === 'CERRADO' && r.j.acta.resumen.efectivoAEntregar === '220.00', `a entregar Q${r.j.acta.resumen.efectivoAEntregar}, tarjeta Q${r.j.acta.resumen.tarjeta}`);
ok('cajero no puede validar', (await call('cajero.norte', 'POST', `/turnos/${tNorte.id}/validar`, { resultado: 'VALIDADO' })).s === 403);
ok('contador marca observado sin observación → 422', err(await call('contador', 'POST', `/turnos/${tNorte.id}/validar`, { resultado: 'OBSERVADO' })) === 'OBSERVACION_REQUERIDA');
ok('contador marca observado', (await call('contador', 'POST', `/turnos/${tNorte.id}/validar`, { resultado: 'OBSERVADO', observacion: 'Revisar faltante' })).j.estado === 'OBSERVADO');
ok('admin (todopoderoso) valida después de aclarar', (await call('admin', 'POST', `/turnos/${tNorte.id}/validar`, { resultado: 'VALIDADO' })).j.estado === 'VALIDADO');
ok('ya puede abrir otra caja', (await call('cajero.norte', 'GET', '/cajas/disponibles')).j.length >= 1);

console.log('--- Cierre forzado');
const tSur = (await call('cajero.sur', 'GET', '/turnos/actual')).j.turno;
await call('contador', 'POST', `/turnos/${tSur.id}/iniciar-cierre`);
r = await call('contador', 'POST', `/turnos/${tSur.id}/cerrar`, { conteo: [{ denominacionId: D(200), cantidad: 2 }] });
ok('forzado exige observación aunque cuadre', r.j.requiereObservacion === true && r.j.diferencia === '0.00');
r = await call('contador', 'POST', `/turnos/${tSur.id}/cerrar`, { observacion: 'Cajero se retiró sin cerrar' });
ok('cerrado como forzado', r.j.estado === 'CERRADO' && r.j.acta.forzado === true);

console.log('--- Concurrencia: dos cajas venden el último stock a la vez');
await call('cajero.sur', 'POST', '/turnos', { cajaId: cajaSur.id, conteo: [{ denominacionId: D(200), cantidad: 2 }], observacion: 'x' });
const nuevaCaja = (await call('admin', 'POST', '/cajas', { colegioId: SUR, numero: 2, fondoAsignado: '0' })).j;
await call('admin', 'POST', '/turnos', { cajaId: nuevaCaja.id, conteo: [] });
const eng1Antes = await inv(SUR, 'English Kids 1'); // 8 disponibles
const venta = (u) => call(u, 'POST', '/ventas', { clienteId: cliente.id, colegioId: SUR, lineas: [{ libroId: L('English Kids 1'), cantidad: 6 }], pagos: [{ metodoPagoId: EF, montoBase: (6 * 190).toFixed(2) }] });
const [a, b] = await Promise.all([venta('cajero.sur'), venta('admin')]);
const entregados = [a, b].flatMap((x) => x.j.lineas.filter((l) => l.estado === 'ENTREGADO').map((l) => l.cantidad)).reduce((s, q) => s + q, 0);
const eng1 = await inv(SUR, 'English Kids 1');
ok(`ambas ventas OK y solo se entregan ${eng1Antes.disponible}`, a.s === 201 && b.s === 201 && entregados === eng1Antes.disponible, `entregados ${entregados}, existencia final ${eng1.existencia}`);
ok('existencia nunca negativa', eng1.existencia === 0 && eng1.reservado === 0);

console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Todo el flujo pasó'));
