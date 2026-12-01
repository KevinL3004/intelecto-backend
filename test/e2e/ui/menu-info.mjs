import puppeteer from 'puppeteer-core';
import { agregarLibro, opcionesLibros } from './libros.mjs';
const W = 'http://localhost:4300', A = 'http://localhost:3100/api/v1';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  → ' + x : '')); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const errores = [];
const nueva = async () => {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 900 });
  await page.evaluateOnNewDocument(() => { window.print = () => {}; });
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith('http://localhost:3000/') ? r.continue({ url: r.url().replace(':3000/', ':3100/') }) : r.continue()));
  page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/40[0-9]|Failed to load resource/.test(m.text()) && errores.push('console: ' + m.text()));
  return page;
};
const login = async (page, u) => {
  await page.goto(W + '/login', { waitUntil: 'networkidle0' });
  await page.type('#u', u); await page.type('#p', 'Prueba2026!');
  await page.click('button[type=submit]');
  await espera(2000);
};
const nav = (p) => p.$eval('nav', (n) => n.innerText.replace(/\n+/g, ' | '));
const clic = async (p, sel, txt) => {
  // Reintenta hasta 3 s: Angular (sin zone.js) habilita los botones un instante después de escribir.
  for (let i = 0; i < 30; i++) {
    const r = await p.evaluate((sel, txt) => {
      const el = [...document.querySelectorAll(sel)].find((b) => b.innerText.trim().includes(txt) && !b.disabled);
      if (el) { el.scrollIntoView(); el.click(); }
      return !!el;
    }, sel, txt);
    if (r) return;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`No encontré ${sel} "${txt}"`);
};
const tok = async (u) => (await (await fetch(A + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Prueba2026!' }) })).json()).access_token;
const api = async (t, m, path, body) => (await fetch(A + path, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined })).json();

try {
  // Datos: cajero.norte vende a Marta con libros reservados (recoge después)
  const tk = await tok('cajero.norte');
  const caja = (await api(tk, 'GET', '/cajas/disponibles'))[0];
  await api(tk, 'POST', '/turnos', { cajaId: caja.id, conteo: [], observacion: 'prueba' });
  const marta = await api(tk, 'POST', '/personas', { nombres: 'Marta', apellidos: 'Pérez', nit: 'CF', telefono: '5555-1234' });
  const inv = await api(tk, 'GET', '/inventario?colegioId=' + caja.colegioId);
  const libro = inv.find((f) => f.disponible > 2).libroId;
  const metodos = await api(tk, 'GET', '/metodos-pago');
  const EF = metodos.find((m) => m.codigo === 'EFECTIVO').id;
  const al = [{ nombres: 'Luis', apellidos: 'Pérez', lineas: [{ libroId: libro, cantidad: 1 }] }, { nombres: 'Ana', apellidos: 'Pérez', lineas: [{ libroId: libro, cantidad: 1 }] }];
  const cot = await api(tk, 'POST', '/ventas/cotizar', { alumnos: al, entregarAhora: false });
  const venta = await api(tk, 'POST', '/ventas', { clienteId: marta.id, alumnos: al, entregarAhora: false, pagos: [{ metodoPagoId: EF, montoBase: cot.aPagar }] });
  ok('venta con libros reservados', venta.estadoEntrega === 'PENDIENTE');

  console.log('--- Menú colapsado (cajero)');
  const p = await nueva();
  await login(p, 'cajero.norte');
  let m = await nav(p);
  ok('el cajero entra al POS: solo su grupo (Caja) abierto, el resto colapsado', p.url().endsWith('/pos') && m.includes('Punto de venta') && !m.includes('Entregas pendientes') && !m.includes('Precios'), m);
  ok('Inicio y Reportes son enlaces directos', m.startsWith('Inicio') && m.includes('Reportes'));
  ok('aviso visible con el grupo cerrado (Ventas 1)', /Ventas \| 1/.test(m), m);
  await p.screenshot({ path: 'capturas/60-menu-colapsado.png' });
  await clic(p, 'nav button', 'Ventas');
  await espera(300);
  m = await nav(p);
  ok('al hacer clic se despliegan sus opciones', m.includes('Entregas pendientes') && m.includes('Turnos y cierres'));
  ok('aviso en la opción "Entregas pendientes"', /Entregas pendientes \| 1/.test(m), m);
  ok('aria-expanded', (await p.$eval('nav button[aria-expanded="true"]', (b) => b.innerText)).includes('Ventas'));
  await p.screenshot({ path: 'capturas/61-menu-ventas-abierto.png' });
  await clic(p, 'nav button', 'Caja');
  await espera(300);
  m = await nav(p);
  ok('abrir otro grupo cierra el anterior', m.includes('Punto de venta') && !m.includes('Entregas pendientes'));
  await p.goto(W + '/ventas?pendientes=1', { waitUntil: 'networkidle0' });
  await espera(500);
  ok('al entrar a una pantalla se abre su grupo', (await nav(p)).includes('Entregas pendientes'));
  let t = await p.evaluate(() => document.body.innerText);

  console.log('--- Inicio del cajero');
  await p.goto(W + '/inicio', { waitUntil: 'networkidle0' });
  await espera(800);
  t = await p.evaluate(() => document.body.innerText);
  ok('inicio: entregas pendientes del colegio', t.includes('1 venta(s) de su colegio con libros por entregar'));
  ok('inicio: recargos vigentes', t.includes('Recargos vigentes') && /Tarjeta\s*\n?\s*\+\d/.test(t), t.slice(t.indexOf('Recargos'), t.indexOf('Recargos') + 120));

  console.log('--- Punto de venta');
  await p.goto(W + '/pos', { waitUntil: 'networkidle0' });
  await espera(1200);
  t = await p.evaluate(() => document.body.innerText);
  ok('cuadro de recargos arriba a la derecha (sin libros aún)', t.includes('Recargos vigentes') && t.includes('sin recargo'));
  const box = await p.$eval('[aria-label="Recargos vigentes por método de pago"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  ok('posición: columna derecha, arriba', box.x > 800 && box.y < 250, JSON.stringify(box));
  await p.type('#cli', 'Marta');
  await espera(700);
  await clic(p, 'button', 'Marta Pérez');
  await espera(1500);
  t = await p.evaluate(() => document.body.innerText);
  ok('avisa que tiene libros por recoger', t.includes('Tiene libros por recoger') && t.includes(venta.codigo));
  ok('alumnos registrados como acceso rápido', t.includes('+ Luis Pérez') && t.includes('+ Ana Pérez'));
  const opciones = await opcionesLibros(p, 0);
  ok('el buscador de libros muestra existencias', opciones.some((o) => /\d+ disp\.|sin existencia/.test(o)), opciones[0]);
  const tituloLibro = inv.find((f) => f.libroId === libro).titulo;
  const parte = tituloLibro.slice(0, 6).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const filtradas = await opcionesLibros(p, 0, parte);
  ok('buscar sin tildes ni mayúsculas filtra la lista', filtradas.length >= 1 && filtradas.length < opciones.length && filtradas.every((o) => o.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(parte)), `${opciones.length} → ${filtradas.length}`);
  await clic(p, 'button', '+ Luis Pérez');
  await espera(300);
  await agregarLibro(p, 0, { texto: tituloLibro });
  await espera(2000);
  t = await p.evaluate(() => document.body.innerText);
  const caja2 = await p.$eval('[aria-label="Recargos vigentes por método de pago"]', (e) => e.innerText);
  ok('con libros: total según método', /Q\d+\.\d{2}/.test(caja2) && caja2.includes('Informe el recargo'), caja2.replace(/\n/g, ' | '));
  const tarjeta = metodos.find((x) => x.codigo === 'TARJETA');
  const cot2 = await api(tk, 'POST', '/ventas/cotizar', { alumnos: [{ alumnoId: 1, lineas: [{ libroId: libro, cantidad: 1 }] }] });
  const esperado = cot2.totalSegunMetodo.find((x) => x.metodoPagoId === tarjeta.id).total;
  ok('total con tarjeta = el que calcula el backend', caja2.includes('Q' + esperado), esperado);
  await p.screenshot({ path: 'capturas/62-pos-recargos.png', fullPage: true });

  console.log('--- Detalle: entregar por alumno');
  await p.goto(W + '/ventas/' + venta.id, { waitUntil: 'networkidle0' });
  await espera(1000);
  t = await p.evaluate(() => document.body.innerText);
  ok('entregar muestra a qué alumno es cada libro', /Alumno\s+Libro/.test(t) && t.includes('Luis Pérez') && t.includes('Ana Pérez'));
  await p.screenshot({ path: 'capturas/63-entrega-por-alumno.png', fullPage: true });

  console.log('--- Contador: trabajo pendiente');
  const ts = await tok('cajero.sur');
  const cajaS = (await api(ts, 'GET', '/cajas/disponibles'))[0];
  await api(ts, 'POST', '/turnos', { cajaId: cajaS.id, conteo: [], observacion: 'prueba' });
  const libros = (await api(ts, 'GET', '/libros?limit=50')).data;
  const C1 = libros.find((l) => l.titulo === 'Ciencias Naturales 1').id, E2 = libros.find((l) => l.titulo === 'English Kids 2').id;
  const lin = [{ libroId: C1, cantidad: 2 }, { libroId: E2, cantidad: 3 }];
  const c3 = await api(ts, 'POST', '/ventas/cotizar', { lineas: lin });
  await api(ts, 'POST', '/ventas', { clienteId: marta.id, lineas: lin, pagos: [{ metodoPagoId: EF, montoBase: c3.aPagar }] });
  const c = await nueva();
  await login(c, 'contador');
  await espera(1000);
  t = await c.evaluate(() => document.body.innerText);
  ok('inicio: libros esperando traslado y por pedir', t.includes('libro(s) vendidos esperando traslado') && t.includes('libro(s) vendidos por pedir al proveedor'));
  m = await nav(c);
  ok('menú: aviso en Inventario (cerrado)', /Inventario \| \d+/.test(m), m);
  await c.screenshot({ path: 'capturas/64-inicio-contador.png' });
  await clic(c, 'nav button', 'Inventario');
  await espera(300);
  m = await nav(c);
  ok('aviso en "Pedidos a proveedor": 3', /Pedidos a proveedor \| 3/.test(m), m);
} catch (e) {
  fallas++; console.log('ERROR', e.message);
} finally {
  ok('sin errores de JavaScript ni de CSP', errores.length === 0, errores.slice(0, 4).join(' | '));
  await browser.close();
  console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Menú e información a la vista: todo pasó'));
}
