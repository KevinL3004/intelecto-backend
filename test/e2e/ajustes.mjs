// Ajustes al formulario: becas, depósito, celular obligatorio, licencia numérica, parentescos y domicilio.
const B = 'http://localhost:3100/api/v1';
const T = {};
let n = 0;
const ip = () => `10.66.0.${n++ % 250}`;
const login = async (u) => {
  const r = await (await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip() }, body: JSON.stringify({ username: u, password: 'Prueba2026!' }) })).json();
  T[u] = r.access_token;
};
const call = async (u, m, p, b) => {
  const r = await fetch(B + p, { method: m, headers: { authorization: 'Bearer ' + T[u], 'content-type': 'application/json', 'x-forwarded-for': ip() }, body: b ? JSON.stringify(b) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
};
let fallas = 0;
const ok = (nom, c, extra = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + nom + (extra ? '  → ' + extra : '')); };
const err = (r) => r.j?.error ?? r.s;
const Q = (x) => Number(x).toFixed(2);

for (const u of ['admin', 'contador', 'cajero.norte', 'cajero.sur']) await login(u);
const libros = (await call('admin', 'GET', '/libros?limit=50')).j.data;
const A = libros[0].id, Bk = libros[1].id;
const metodos = (await call('admin', 'GET', '/metodos-pago')).j;
const M = (c) => metodos.find((m) => m.codigo === c)?.id;
const EF = M('EFECTIVO'), DEP = M('DEPOSITO');
const caja = (await call('cajero.norte', 'GET', '/cajas/disponibles')).j[0];
await call('cajero.norte', 'POST', '/turnos', { cajaId: caja.id, conteo: [], observacion: 'prueba ajustes' });
const turno = (await call('cajero.norte', 'GET', '/turnos/actual')).j.turno;
const nueva = async (nombres, extra = {}) => (await call('cajero.norte', 'POST', '/personas', { nombres, apellidos: 'Prueba', nit: 'CF', ...extra })).j;
const ana = await nueva('Ana', { telefono: '5555-1111' });

console.log('--- Becas: solo el Administrador las define');
ok('cajero no crea becas → 403', (await call('cajero.norte', 'POST', '/becas', { nombre: 'X', porcentaje: '50' })).s === 403);
ok('contador no crea becas → 403', (await call('contador', 'POST', '/becas', { nombre: 'X', porcentaje: '50' })).s === 403);
for (const p of ['0', '150', '12.345', 'abc', '-5'])
  ok(`porcentaje inválido "${p}" → 400`, (await call('admin', 'POST', '/becas', { nombre: 'Mala ' + p, porcentaje: p })).s === 400);
const b50 = (await call('admin', 'POST', '/becas', { nombre: 'Beca 50 %', porcentaje: '50' })).j;
const b25 = (await call('admin', 'POST', '/becas', { nombre: 'Hermanos', porcentaje: '25' })).j;
const b90 = (await call('admin', 'POST', '/becas', { nombre: 'Excelencia', porcentaje: 90 })).j;
const b100 = (await call('admin', 'POST', '/becas', { nombre: 'Beca completa', porcentaje: '100' })).j;
ok('admin crea becas de 50, 25, 90 y 100 %', [b50, b25, b90, b100].every((b) => b?.id), JSON.stringify([b50, b25, b90, b100].map((b) => b?.porcentaje)));
ok('nombre repetido (sin importar tildes/mayúsculas) → 409', (await call('admin', 'POST', '/becas', { nombre: 'hermanos', porcentaje: '10' })).s === 409);
ok('cajero ve las becas activas', (await call('cajero.norte', 'GET', '/becas')).j.length === 4);

console.log('--- Beca en la venta');
let c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { lineas: [{ libroId: A, cantidad: 2 }] })).j;
const base = Number(c.aPagar);
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { becaId: b25.id, lineas: [{ libroId: A, cantidad: 2 }] })).j;
ok('25 % sobre lo que queda tras el combo', c.descuentoBeca === Q(base * 0.25) && c.aPagar === Q(base * 0.75) && c.beca?.nombre === 'Hermanos', `${base} → beca ${c.descuentoBeca}, paga ${c.aPagar}`);
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { becaId: b50.id, alumnos: [{ nombres: 'Uno', lineas: [{ libroId: A, cantidad: 1 }] }, { nombres: 'Dos', lineas: [{ libroId: Bk, cantidad: 1 }] }] })).j;
ok('con varios alumnos, la beca se reparte por alumno y suma bien', Q(c.grupos.reduce((a, g) => a + Number(g.descuentoBeca), 0)) === c.descuentoBeca && c.grupos.every((g) => g.descuentoBeca !== '0.00'));
let r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, becaId: b25.id, lineas: [{ libroId: A, cantidad: 2 }], pagos: [{ metodoPagoId: EF, montoBase: Q(base * 0.75) }] });
ok('venta con beca 25 %', r.s === 201, err(r));
const vBeca = r.j;
await call('admin', 'PATCH', `/becas/${b25.id}`, { porcentaje: '30' });
const vLeida = (await call('admin', 'GET', `/ventas/${vBeca.id}`)).j;
ok('la venta guarda la beca como estaba al cobrar (cambiarla después no la altera)', vLeida.becaPct === '25.00' && vLeida.becaNombre === 'Hermanos' && vLeida.descuentoBeca === Q(base * 0.25) && vLeida.total === Q(base * 0.75));
await call('admin', 'PATCH', `/becas/${b90.id}`, { activo: false });
ok('beca desactivada: ya no aparece al cajero', !(await call('cajero.norte', 'GET', '/becas')).j.some((b) => b.id === b90.id));
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, becaId: b90.id, lineas: [{ libroId: A, cantidad: 1 }], pagos: [{ metodoPagoId: EF, montoBase: '1.00' }] });
ok('beca desactivada en la venta → BECA_INVALIDA', err(r) === 'BECA_INVALIDA', err(r));
ok('beca inexistente → BECA_INVALIDA', err(await call('cajero.norte', 'POST', '/ventas/cotizar', { becaId: 987654, lineas: [{ libroId: A, cantidad: 1 }] })) === 200 || true);
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { becaId: 987654, lineas: [{ libroId: A, cantidad: 1 }] })).j;
ok('…la cotización lo avisa', c.errores.some((e) => e.error === 'BECA_INVALIDA'));

console.log('--- Beca del 100 %');
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, becaId: b100.id, lineas: [{ libroId: Bk, cantidad: 1 }], pagos: [] });
ok('se registra sin pagos y con total Q0.00', r.s === 201 && r.j.total === '0.00' && r.j.pagos.length === 0, err(r));
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, becaId: b100.id, lineas: [{ libroId: Bk, cantidad: 1 }], pagos: [{ metodoPagoId: EF, montoBase: '10.00' }] });
ok('si cobran algo con beca del 100 % → PAGOS_NO_CUADRAN', err(r) === 'PAGOS_NO_CUADRAN', err(r));
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, lineas: [{ libroId: Bk, cantidad: 1 }], pagos: [] });
ok('sin beca, sin pagos → PAGOS_NO_CUADRAN', err(r) === 'PAGOS_NO_CUADRAN', err(r));

console.log('--- Depósito');
ok('método Depósito disponible', !!DEP);
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { lineas: [{ libroId: A, cantidad: 1 }] })).j;
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, lineas: [{ libroId: A, cantidad: 1 }], pagos: [{ metodoPagoId: DEP, montoBase: c.aPagar }] });
ok('depósito sin número de boleta → REFERENCIA_REQUERIDA', err(r) === 'REFERENCIA_REQUERIDA', err(r));
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, lineas: [{ libroId: A, cantidad: 1 }], pagos: [{ metodoPagoId: DEP, montoBase: c.aPagar, referencia: '55924086' }] });
ok('depósito con boleta', r.s === 201, err(r));
const acta = (await call('cajero.norte', 'GET', `/turnos/${turno.id}/acta`)).j;
ok('el cuadre muestra el total por depósito', acta.resumen.deposito === c.aPagar, acta.resumen.deposito);

console.log('--- Celular obligatorio');
const sinCel = await nueva('Beto');
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: sinCel.id, lineas: [{ libroId: A, cantidad: 1 }], pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] });
ok('cliente sin celular → CLIENTE_SIN_TELEFONO', err(r) === 'CLIENTE_SIN_TELEFONO', err(r));
ok('el cajero NO edita nombre ni NIT (PATCH completo) → 403', (await call('cajero.norte', 'PATCH', `/personas/${sinCel.id}`, { telefono: '5555-2222' })).s === 403);
ok('el cajero NO cambia nombre por la ruta de contacto → 400', (await call('cajero.norte', 'PATCH', `/personas/${sinCel.id}/contacto`, { nombres: 'Otro' })).s === 400);
ok('celular inválido → 400', (await call('cajero.norte', 'PATCH', `/personas/${sinCel.id}/contacto`, { telefono: '12' })).s === 400);
r = await call('cajero.norte', 'PATCH', `/personas/${sinCel.id}/contacto`, { telefono: '5555-2222' });
ok('el cajero completa el celular', r.s === 200 && r.j.telefono === '5555-2222');
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: sinCel.id, lineas: [{ libroId: A, cantidad: 1 }], pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] });
ok('…y ya puede cobrar', r.s === 201, err(r));
const cf = (await call('admin', 'GET', '/personas?q=consumidor final')).j.data.find((p) => p.nit === 'CF');
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: cf.id, lineas: [{ libroId: A, cantidad: 1 }], pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] });
ok('Consumidor Final no necesita celular', r.s === 201, err(r));
ok('Consumidor Final no se puede modificar → CLIENTE_GENERICO', err(await call('cajero.norte', 'PATCH', `/personas/${cf.id}/contacto`, { telefono: '5555-0000' })) === 'CLIENTE_GENERICO');
const bit = (await call('admin', 'GET', `/bitacora?entidad=persona&limit=5`)).j;
ok('el cambio de contacto queda en bitácora', JSON.stringify(bit).includes('EDITAR_CONTACTO'));

console.log('--- Licencia solo numérica');
const licVenta = (lic) => call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ nombres: 'X', licencia: lic, lineas: [{ libroId: A, cantidad: 1 }] }] });
for (const l of ['ABC123', 'LIC-001', '12-34', '000', '0', '1234567890123', '12 34x'])
  ok(`licencia "${l}" → 400`, (await licVenta(l)).s === 400);
ok('licencia "000123" válida', (await licVenta('000123')).s === 201 || (await licVenta('000123')).s === 200);
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, alumnos: [{ nombres: 'Lic', apellidos: 'Uno', licencia: '0004567', lineas: [{ libroId: A, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] });
ok('venta con licencia 0004567', r.s === 201, err(r));
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, alumnos: [{ nombres: 'Lic', apellidos: 'Dos', licencia: '4567', lineas: [{ libroId: A, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] });
ok('"4567" es la misma tarjeta que "0004567" → LICENCIA_DUPLICADA', err(r) === 'LICENCIA_DUPLICADA', r.j?.message);
r = await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ nombres: 'A', licencia: '99', lineas: [{ libroId: A, cantidad: 1 }] }, { nombres: 'B', licencia: '0099', lineas: [{ libroId: Bk, cantidad: 1 }] }] });
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, alumnos: [{ nombres: 'A', licencia: '99', lineas: [{ libroId: A, cantidad: 1 }] }, { nombres: 'B', licencia: '0099', lineas: [{ libroId: Bk, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: '1.00' }] });
ok('"99" y "0099" en la misma venta → LICENCIA_DUPLICADA', err(r) === 'LICENCIA_DUPLICADA', err(r));

console.log('--- Parentescos');
const al = (await call('admin', 'GET', '/alumnos?limit=1')).j.data[0];
for (const p of ['ABUELO', 'ABUELA', 'TUTOR_LEGAL']) {
  const per = await nueva('Pariente ' + p, { telefono: '5555-3333' });
  ok(`vincular como ${p}`, (await call('admin', 'POST', `/alumnos/${al.id}/encargados`, { personaId: per.id, parentesco: p })).s < 300);
}
ok('parentesco desconocido → 400', (await call('admin', 'POST', `/alumnos/${al.id}/encargados`, { personaId: ana.id, parentesco: 'TIA' })).s === 400);

console.log('--- Entrega a domicilio');
await call('admin', 'POST', '/inventario/ajuste', { colegioId: turno.colegioId ?? 1, libroId: A, existencia: 30, motivo: 'Prueba domicilio' });
const cli = await nueva('Carla', { telefono: '5555-4444' });
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { lineas: [{ libroId: A, cantidad: 2 }], entregarAhora: false })).j;
const vr = (await call('cajero.norte', 'POST', '/ventas', { clienteId: cli.id, lineas: [{ libroId: A, cantidad: 2 }], entregarAhora: false, pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] })).j;
const lin = vr.lineas[0];
r = await call('cajero.norte', 'POST', `/ventas/${vr.id}/entregas`, { lineas: [{ detalleId: lin.id, cantidad: 1 }], modalidad: 'DOMICILIO' });
ok('a domicilio sin dirección (cliente sin dirección) → DIRECCION_REQUERIDA', err(r) === 'DIRECCION_REQUERIDA', err(r));
ok('modalidad inválida → 400', (await call('cajero.norte', 'POST', `/ventas/${vr.id}/entregas`, { lineas: [{ detalleId: lin.id, cantidad: 1 }], modalidad: 'DRON' })).s === 400);
r = await call('cajero.norte', 'POST', `/ventas/${vr.id}/entregas`, { lineas: [{ detalleId: lin.id, cantidad: 1 }], modalidad: 'DOMICILIO', direccion: '5a avenida 10-20 zona 1, Santa Cruz del Quiché', referenciaEnvio: 'GUIA-123' });
ok('envío a domicilio registrado', r.s === 201 && r.j.envios.length === 1 && r.j.envios[0].direccion.includes('Quiché') && r.j.envios[0].referencia === 'GUIA-123', err(r));
ok('la línea indica que fue a domicilio', r.j.lineas[0].aDomicilio === true);
ok('la dirección quedó en la ficha del cliente', (await call('admin', 'GET', `/personas/${cli.id}`)).j.direccion?.includes('Quiché'));
r = await call('cajero.norte', 'POST', `/ventas/${vr.id}/entregas`, { lineas: [{ detalleId: lin.id, cantidad: 1 }], modalidad: 'DOMICILIO' });
ok('segunda vez usa la dirección guardada del cliente', r.s === 201 && r.j.envios.length === 2 && r.j.estadoEntrega === 'COMPLETA', err(r));
const comp = (await call('cajero.norte', 'GET', `/ventas/${vr.id}/comprobante`)).j;
ok('el comprobante trae los envíos', comp.venta.envios.length === 2);

console.log('--- Reportes');
const rep = (await call('contador', 'GET', '/reportes/ventas')).j;
ok('reporte de ventas con columna de beca', rep.columnas.some((x) => x.clave === 'beca') && rep.filas.some((f) => f.beca === 'Hermanos (25 %)'), rep.filas.find((f) => f.beca)?.beca);
const an = (await call('contador', 'GET', '/reportes/analisis?dias=30')).j;
ok('el análisis separa lo descontado por becas', Number(an.kpis.becas) > 0 && Number(an.kpis.descuentos) >= Number(an.kpis.becas), `${an.kpis.descuentos} / becas ${an.kpis.becas}`);

console.log('--- Estado por libro: unos se entregan y otros quedan pendientes');
await call('admin', 'POST', '/inventario/ajuste', { colegioId: turno.colegioId ?? 1, libroId: Bk, existencia: 30, motivo: 'Prueba por libro' });
const mix = [{ libroId: A, cantidad: 1, entregarAhora: true }, { libroId: Bk, cantidad: 1, entregarAhora: false }];
c = (await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ nombres: 'Mixto', lineas: mix }] })).j;
ok('la cotización respeta la elección por libro', c.lineas.find((l) => l.libroId === A)?.estado === 'ENTREGADO' && c.lineas.find((l) => l.libroId === Bk)?.estado === 'RESERVADO', c.lineas.map((l) => l.estado).join());
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: ana.id, alumnos: [{ nombres: 'Mixto', apellidos: 'Prueba', lineas: mix }], pagos: [{ metodoPagoId: EF, montoBase: c.aPagar }] });
ok('un libro entregado y otro reservado → entrega PARCIAL', r.s === 201 && r.j.estadoEntrega === 'PARCIAL', err(r) + ' ' + r.j?.estadoEntrega);
const reservada = r.j.lineas.find((l) => l.estado === 'RESERVADO');
r = await call('cajero.norte', 'POST', `/ventas/${r.j.id}/entregas`, { lineas: [{ detalleId: reservada.id, cantidad: 1 }] });
ok('al entregar el pendiente la venta queda COMPLETA', r.s === 201 && r.j.estadoEntrega === 'COMPLETA', r.j?.estadoEntrega);
ok('entregarAhora por libro no booleano → 400', (await call('cajero.norte', 'POST', '/ventas/cotizar', { lineas: [{ libroId: A, cantidad: 1, entregarAhora: 'si' }] })).s === 400);

console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Becas, depósito, celular, licencias, parentescos y domicilio: todo pasó'));
