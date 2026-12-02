// Alumnos, licencias, comprobante y correo (API de prueba en 3100 + SMTP falso en 2525).
import fs from 'node:fs';
const B = 'http://localhost:3100/api/v1';
import { fileURLToPath } from 'node:url';
const BUZON = fileURLToPath(new URL('./smtp/buzon/', import.meta.url));
const T = {};
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  → ' + x : '')); };
const login = async (u, p = 'Prueba2026!') => {
  const r = await (await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json();
  T[u] = r.access_token;
};
const call = async (u, m, p, b) => {
  const r = await fetch(B + p, { method: m, headers: { authorization: 'Bearer ' + T[u], 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
};
const err = (r) => r.j?.error ?? r.s;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const correos = () => fs.readdirSync(BUZON).map((f) => fs.readFileSync(BUZON + f, 'utf8'));
const decodificar = (raw) => {
  // Junta las partes quoted-printable / base64 para buscar texto.
  let t = raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  try { t = Buffer.from(t, 'latin1').toString('utf8'); } catch {}
  for (const b of raw.match(/\r?\n\r?\n([A-Za-z0-9+/=\r\n]{200,})/g) ?? [])
    t += Buffer.from(b.replace(/\s/g, ''), 'base64').toString('utf8');
  return t;
};

await login('admin'); await login('contador'); await login('cajero.norte'); await login('cajero.sur');
const libros = (await call('admin', 'GET', '/libros?limit=50')).j.data;
const L = (t) => libros.find((l) => l.titulo === t).id;
const colegios = (await call('admin', 'GET', '/colegios')).j.data;
const NORTE = colegios.find((c) => c.codigo === 'COL-NORTE').id, SUR = colegios.find((c) => c.codigo === 'COL-SUR').id;
const metodos = (await call('admin', 'GET', '/metodos-pago')).j;
const EF = metodos.find((m) => m.codigo === 'EFECTIVO').id;
const grados = (await call('admin', 'GET', '/grados')).j;
const G = grados[0].id, G2 = grados[2].id;
const invN = (await call('admin', 'GET', `/inventario?colegioId=${NORTE}`)).j;
const conStock = invN.filter((f) => f.existencia - f.reservado >= 3).map((f) => f.libroId);
ok('hay libros con stock en Norte', conStock.length >= 2);
const [A, Bk] = conStock;

const caja = (await call('cajero.norte', 'GET', '/cajas/disponibles')).j[0];
await call('cajero.norte', 'POST', '/turnos', { cajaId: caja.id, conteo: [], observacion: 'prueba' });

console.log('--- Cliente y venta para dos hermanos');
const marta = (await call('cajero.norte', 'POST', '/personas', { nombres: 'Marta', apellidos: 'Pérez <b>', nit: 'CF', correo: 'marta@example.com', telefono: '5555-1234' })).j;
ok('cliente con correo creado', !!marta.id);
const alumnos = [
  { nombres: 'Luis', apellidos: 'Pérez', gradoId: G, licencia: '000101', lineas: [{ libroId: A, cantidad: 1 }, { libroId: Bk, cantidad: 1 }] },
  { nombres: 'Sofía', apellidos: 'Pérez', gradoId: G2, licencia: '000202', lineas: [{ libroId: A, cantidad: 2 }] },
];
let r = await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos });
ok('cotiza por alumno', r.s === 200 && r.j.grupos.length === 2 && r.j.lineas.every((l) => l.grupo === 0 || l.grupo === 1), JSON.stringify(r.j.grupos ?? r.j));
ok('mismo libro en dos alumnos permitido', r.j.lineas.filter((l) => l.libroId === A).length >= 2);
const aPagar = r.j.aPagar;
const n0 = fs.readdirSync(BUZON).length;
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: marta.id, alumnos, pagos: [{ metodoPagoId: EF, montoBase: aPagar, recibido: aPagar }] });
const v1 = r.j;
ok('venta creada', r.s === 201 && v1.codigo, JSON.stringify(r.j).slice(0, 200));
ok('dos alumnos con su licencia (en mayúsculas)', v1.alumnos?.length === 2 && v1.alumnos[0].licencia === '000101' && v1.alumnos[1].licencia === '000202');
const va = Object.fromEntries(v1.alumnos.map((a) => [a.nombre, a.id]));
ok('cada línea ligada a su alumno', v1.lineas.every((l) => l.ventaAlumnoId) && v1.lineas.filter((l) => l.ventaAlumnoId === va['Sofía Pérez']).reduce((a, l) => a + l.cantidad, 0) === 2);
ok('cabecera con nombres de alumnos (para buscar)', v1.alumno === 'Luis Pérez, Sofía Pérez', v1.alumno);
ok('búsqueda de ventas por alumno', (await call('cajero.norte', 'GET', '/ventas?q=sofia')).j.data.some((x) => x.id === v1.id));

console.log('--- Correo automático');
await espera(3000);
let lista = correos();
ok('llegó el comprobante por correo', lista.length === n0 + 1);
const mail = decodificar(lista[lista.length - 1]);
ok('asunto con el código', mail.includes(`Comprobante ${v1.codigo}`));
ok('incluye ambos alumnos y licencias', mail.includes('Luis Pérez') && mail.includes('Sofía Pérez') && mail.includes('000101') && mail.includes('000202'));
const html = mail.slice(mail.indexOf('text/html'));
ok('datos del cliente escapados en el HTML', !html.includes('Pérez <b>') && html.includes('&lt;b&gt;'));
let v = (await call('cajero.norte', 'GET', `/ventas/${v1.id}`)).j;
ok('la venta muestra el correo ENVIADO', v.correos[0]?.estado === 'ENVIADO', JSON.stringify(v.correos));

console.log('--- Licencias');
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: marta.id, alumnos: [{ nombres: 'Luis', apellidos: 'Perez', licencia: '101', lineas: [{ libroId: Bk, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: '999.00' }] });
ok('licencia ya vendida → 409 LICENCIA_DUPLICADA', r.s === 409 && err(r) === 'LICENCIA_DUPLICADA', r.j?.message);
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: marta.id, alumnos: [{ nombres: 'X', licencia: '777', lineas: [{ libroId: Bk, cantidad: 1 }] }, { nombres: 'Y', licencia: '0777', lineas: [{ libroId: A, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: '1.00' }] });
ok('licencia repetida dentro de la venta → 409', r.s === 409);
r = await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ nombres: 'X', licencia: 'a b<script>', lineas: [{ libroId: A, cantidad: 1 }] }] });
ok('formato de licencia inválido → 400', r.s === 400);
r = await call('cajero.norte', 'POST', '/ventas/cotizar', { lineas: [{ libroId: A, cantidad: 1 }], alumnos: [{ nombres: 'X', lineas: [{ libroId: A, cantidad: 1 }] }] });
ok('no se mezclan "lineas" y "alumnos" → 400', r.s === 400);
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: marta.id, alumnos: [{ licencia: '888', lineas: [{ libroId: A, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: '1.00' }] });
ok('alumno sin nombre → 400', r.s === 400);
r = await call('cajero.norte', 'PATCH', `/ventas/${v1.id}/alumnos/${va['Luis Pérez']}/licencia`, { licencia: '000202' });
ok('corregir licencia a una ya usada → 409', r.s === 409);
r = await call('cajero.norte', 'PATCH', `/ventas/${v1.id}/alumnos/${va['Luis Pérez']}/licencia`, { licencia: '000109' });
ok('corregir licencia', r.s === 200 && r.j.alumnos.find((a) => a.id === va['Luis Pérez']).licencia === '000109');
r = await call('cajero.sur', 'PATCH', `/ventas/${v1.id}/alumnos/${va['Luis Pérez']}/licencia`, { licencia: '999' });
ok('cajero de otro colegio no puede corregirla → 403', r.s === 403);
const bit = (await call('admin', 'GET', `/reportes/bitacora?entidad=venta`)).j.filas ?? [];
ok('la corrección queda en bitácora', JSON.stringify(bit).includes('EDITAR_LICENCIA'));

console.log('--- Segunda compra: reutiliza alumnos del encargado');
r = await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ nombres: 'luis', apellidos: 'perez', lineas: [{ libroId: Bk, cantidad: 1 }] }] });
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: marta.id, alumnos: [{ nombres: 'luis', apellidos: 'PEREZ', lineas: [{ libroId: Bk, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: r.j.aPagar }] });
ok('venta 2 creada', r.s === 201, JSON.stringify(r.j).slice(0, 150));
const hijos = (await call('cajero.norte', 'GET', `/personas/${marta.id}/alumnos`)).j;
ok('el encargado tiene 2 alumnos (no duplica "luis perez")', hijos.length === 2, hijos.map((h) => h.nombre).join(', '));
ok('alumno con grado y colegio', hijos.find((h) => h.nombre === 'Sofía Pérez')?.colegio === 'Colegio Norte');
const sofiaId = hijos.find((h) => h.nombre === 'Sofía Pérez').id;
r = await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ alumnoId: sofiaId, lineas: [{ libroId: Bk, cantidad: 1 }] }] });
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: marta.id, alumnos: [{ alumnoId: sofiaId, lineas: [{ libroId: Bk, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: r.j.aPagar }] });
ok('venta eligiendo alumno registrado (alumnoId)', r.s === 201 && r.j.alumno === 'Sofía Pérez', r.j.alumno);

console.log('--- Permisos sobre datos de menores');
ok('cajero NO busca en todos los alumnos (403)', (await call('cajero.norte', 'GET', '/alumnos')).s === 403);
r = await call('contador', 'GET', '/alumnos?q=marta');
ok('contador busca alumnos por nombre del encargado', r.s === 200 && r.j.total === 2);
r = await call('contador', 'GET', `/alumnos/${sofiaId}`);
ok('detalle del alumno con encargados y compras', r.j.encargados?.[0]?.nombre?.startsWith('Marta') && r.j.compras.length === 2);
ok('cajero no edita alumnos (403)', (await call('cajero.norte', 'PATCH', `/alumnos/${sofiaId}`, { nombres: 'X' })).s === 403);
r = await call('contador', 'PATCH', `/alumnos/${sofiaId}`, { nombres: 'Sofía María' });
ok('contador corrige nombre', r.s === 200 && r.j.nombre === 'Sofía María Pérez');

console.log('--- Consumidor Final no acumula alumnos');
const cf = (await call('cajero.norte', 'GET', '/personas?q=consumidor')).j.data.find((p) => p.nit === 'CF');
r = await call('cajero.norte', 'POST', '/ventas/cotizar', { alumnos: [{ nombres: 'Niño', apellidos: 'Anónimo', lineas: [{ libroId: Bk, cantidad: 1 }] }] });
r = await call('cajero.norte', 'POST', '/ventas', { clienteId: cf.id, alumnos: [{ nombres: 'Niño', apellidos: 'Anónimo', lineas: [{ libroId: Bk, cantidad: 1 }] }], pagos: [{ metodoPagoId: EF, montoBase: r.j.aPagar }] });
ok('venta a CF con alumno', r.s === 201);
ok('CF sin alumnos vinculados', (await call('cajero.norte', 'GET', `/personas/${cf.id}/alumnos`)).j.length === 0);

console.log('--- Comprobante y reenvío');
r = await call('cajero.norte', 'GET', `/ventas/${v1.id}/comprobante`);
ok('comprobante con datos del emisor', r.s === 200 && r.j.empresa.nombre && r.j.venta.alumnos.length === 2);
ok('cajero de otro colegio no ve el comprobante (403)', (await call('cajero.sur', 'GET', `/ventas/${v1.id}/comprobante`)).s === 403);
const n1 = fs.readdirSync(BUZON).length;
r = await call('cajero.norte', 'POST', `/ventas/${v1.id}/comprobante/correo`, { correo: 'abuela@example.com' });
ok('reenvío a otro correo → 202', r.s === 202);
r = await call('cajero.norte', 'POST', `/ventas/${v1.id}/comprobante/correo`, { correo: 'no-es-correo' });
ok('correo inválido → 400', r.s === 400);
r = await call('cajero.norte', 'POST', `/ventas/${v1.id}/comprobante/correo`, { correo: 'rebota@example.com' });
await espera(3500);
ok('reenvío recibido por el otro destinatario', correos().some((c) => /^To: abuela@example\.com/m.test(c)));
v = (await call('cajero.norte', 'GET', `/ventas/${v1.id}`)).j;
const reb = v.correos.find((c) => c.destinatario === 'rebota@example.com');
ok('rechazo definitivo (550) → FALLIDO sin reintentos', reb?.estado === 'FALLIDO' && reb.intentos === 1, JSON.stringify(reb));

console.log('--- Pendientes: al partir líneas no se pierde el alumno');
const caja2 = (await call('cajero.sur', 'GET', '/cajas/disponibles')).j[0];
await call('cajero.sur', 'POST', '/turnos', { cajaId: caja2.id, conteo: [], observacion: 'prueba' });
const C1 = L('Ciencias Naturales 1');
const al2 = [
  { nombres: 'Ana', apellidos: 'Ruiz', lineas: [{ libroId: C1, cantidad: 2 }] },
  { nombres: 'Beto', apellidos: 'Ruiz', lineas: [{ libroId: C1, cantidad: 1 }] },
];
const cli2 = (await call('cajero.sur', 'POST', '/personas', { nombres: 'Rosa', apellidos: 'Ruiz', nit: 'CF', telefono: '5555-5678' })).j;
r = await call('cajero.sur', 'POST', '/ventas/cotizar', { alumnos: al2 });
r = await call('cajero.sur', 'POST', '/ventas', { clienteId: cli2.id, alumnos: al2, pagos: [{ metodoPagoId: EF, montoBase: r.j.aPagar }] });
const vp = r.j;
ok('venta con pendientes de traslado para 2 alumnos', vp.lineas.every((l) => l.estado === 'PENDIENTE_TRASLADO'), vp.lineas.map((l) => l.estado).join());
const t1 = (await call('contador', 'POST', '/traslados', { origenId: NORTE, destinoId: SUR, despachar: true, items: [{ libroId: C1, cantidad: 2 }] })).j;
await call('contador', 'POST', `/traslados/${t1.id}/recibir`, { items: [{ libroId: C1, recibido: 2 }] });
v = (await call('admin', 'GET', `/ventas/${vp.id}`)).j;
const por = (n) => v.lineas.filter((l) => l.ventaAlumnoId === v.alumnos.find((a) => a.nombre === n).id);
ok('todas las líneas siguen ligadas a un alumno', v.lineas.every((l) => l.ventaAlumnoId), JSON.stringify(v.lineas.map((l) => [l.ventaAlumnoId, l.cantidad, l.estado])));
ok('Ana sigue con 2 y Beto con 1', por('Ana Ruiz').reduce((a, l) => a + l.cantidad, 0) === 2 && por('Beto Ruiz').reduce((a, l) => a + l.cantidad, 0) === 1);
ok('2 reservadas (FIFO) y 1 pendiente', v.lineas.filter((l) => l.estado === 'RESERVADO').reduce((a, l) => a + l.cantidad, 0) === 2);

console.log('--- Reportes');
r = await call('contador', 'GET', '/reportes/alumnos');
ok('reporte de alumnos y licencias', r.s === 200 && r.j.filas.some((f) => f.licencia === '000109' && f.encargado.startsWith('Marta')), r.j.filas?.length);
ok('cajero no ve el reporte de alumnos (403)', (await call('cajero.norte', 'GET', '/reportes/alumnos')).s === 403);
r = await call('contador', 'GET', '/reportes/pendientes');
ok('pendientes muestra el alumno de cada libro', r.j.filas.some((f) => f.alumno === 'Beto Ruiz' || f.alumno === 'Ana Ruiz'));
r = await fetch(B + '/reportes/alumnos?formato=xlsx', { headers: { authorization: 'Bearer ' + T.contador } });
ok('reporte de alumnos en Excel', r.status === 200 && (await r.arrayBuffer()).byteLength > 1000);

console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Alumnos, licencias y correo: todo pasó'));
