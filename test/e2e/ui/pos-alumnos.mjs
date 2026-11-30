import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const W = 'http://localhost:4300', A = 'http://localhost:3100/api/v1';
const BUZON = new URL('../smtp/buzon/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  → ' + x : '')); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const errores = [];
const nueva = async () => {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 900 });
  await page.evaluateOnNewDocument(() => { window.__impresiones = 0; window.print = () => { window.__impresiones++; }; });
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith('http://localhost:3000/') ? r.continue({ url: r.url().replace(':3000/', ':3100/') }) : r.continue()));
  page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/40[0-9]|Failed to load resource/.test(m.text()) && errores.push('console: ' + m.text()));
  return page;
};
const login = async (page, u, p = 'Prueba2026!') => {
  await page.goto(W + '/login', { waitUntil: 'networkidle0' });
  await page.type('#u', u); await page.type('#p', p);
  await page.click('button[type=submit]');
  await espera(2000);
};
const texto = (p) => p.evaluate(() => document.body.innerText);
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
const escribir = async (p, sel, v) => { await p.click(sel, { count: 3 }); await p.keyboard.press('Backspace'); await p.type(sel, v); };
const api = async (m, path, token, body) => (await fetch(A + path, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined })).json();

try {
  console.log('--- Configuración (Admin)');
  const ad = await nueva();
  await login(ad, 'admin');
  await ad.goto(W + '/admin/configuracion', { waitUntil: 'networkidle0' });
  await escribir(ad, '#direccion_empresa', '6a. Avenida 12-34, Zona 1, Guatemala');
  await ad.evaluate(() => document.querySelector('#direccion_empresa').dispatchEvent(new Event('input')));
  await espera(200);
  let guardados = await ad.$$eval('button', (bs) => bs.filter((b) => b.innerText === 'Guardar' && !b.disabled).length);
  await clic(ad, 'button', 'Guardar');
  await espera(800);
  await escribir(ad, '#sitio_licencias', 'aula.intelecto.test');
  await espera(200);
  await clic(ad, 'button', 'Guardar');
  await espera(800);
  await escribir(ad, '#telefono_empresa', '2222-0000');
  await espera(200);
  await clic(ad, 'button', 'Guardar');
  await espera(800);
  await ad.screenshot({ path: 'capturas/50-configuracion.png', fullPage: true });
  ok('configuración guardada', guardados === 1 && (await texto(ad)).includes('Sitio web de las licencias'));

  console.log('--- POS: venta para dos hermanos');
  const tk = (await (await fetch(A + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'cajero.norte', password: 'Prueba2026!' }) })).json()).access_token;
  const caja = (await api('GET', '/cajas/disponibles', tk))[0];
  await api('POST', '/turnos', tk, { cajaId: caja.id, conteo: [], observacion: 'prueba' });
  const p = await nueva();
  await login(p, 'cajero.norte');
  await p.goto(W + '/pos', { waitUntil: 'networkidle0' });
  await espera(1000);
  await p.type('#cli', 'Marta');
  await espera(600);
  await clic(p, 'button', 'Registrar cliente nuevo');
  await espera(300);
  await p.type('input[placeholder="Nombres *"]', 'Marta');
  await p.type('input[placeholder="Apellidos"]', 'Pérez');
  await p.type('input[placeholder="Celular *"]', '5555-1234');
  await p.type('input[placeholder^="Correo"]', 'marta@example.com');
  await clic(p, 'button', 'Guardar');
  await espera(1200);
  ok('cliente creado con correo', (await texto(p)).includes('se enviará a marta@example.com'));

  const ids = async () => p.$$eval('input[id^="an"]', (xs) => xs.map((x) => x.id.slice(2)));
  let [k1] = await ids();
  await p.type(`#an${k1}`, 'Luis');
  await p.type(`#aa${k1}`, 'Pérez');
  const opciones = await p.$$eval(`#ag${k1} option`, (os) => os.map((o) => o.textContent.trim()));
  const conCombo = opciones.findIndex((o) => o.includes('combo'));
  ok('hay grados con combo', conCombo > 0, opciones.join(' | '));
  await p.select(`#ag${k1}`, (await p.$$eval(`#ag${k1} option`, (os) => os.map((o) => o.value)))[conCombo]);
  await espera(1500);
  await p.type(`#al${k1}`, '000301');
  await espera(800);
  let t = await texto(p);
  ok('combo cargado para el alumno 1', /Subtotal alumno/.test(t));

  await clic(p, 'button', 'Agregar otro alumno');
  await espera(300);
  const k2 = (await ids())[1];
  await p.type(`#an${k2}`, 'Sofía');
  await p.type(`#aa${k2}`, 'Pérez');
  await p.type(`#al${k2}`, '000402');
  const sel2 = (await p.$$('select[aria-label="Agregar libro"]'))[1];
  const libro = await sel2.$$eval('option', (os) => os[1].value);
  await sel2.select(libro);
  await espera(2000);
  t = await texto(p);
  ok('dos bloques de alumno con su subtotal', (t.match(/Subtotal alumno/g) || []).length === 2);
  ok('resumen por alumno en totales', t.includes('Luis Pérez') && t.includes('Sofía Pérez'));
  await p.screenshot({ path: 'capturas/51-pos-dos-alumnos.png', fullPage: true });
  const n0 = fs.readdirSync(BUZON).length;
  await p.keyboard.press('F9');
  await espera(3000);
  t = await texto(p);
  ok('venta registrada y comprobante visible', /Venta V-\d{4}-\d{6} registrada/.test(t), t.slice(0, 120));
  ok('se abrió la impresión automáticamente', (await p.evaluate(() => window.__impresiones)) === 1);
  const ticket = await p.$eval('.ticket', (e) => e.innerText);
  ok('ticket: ALUMNO Luis con su licencia', ticket.includes('ALUMNO: Luis Pérez') && ticket.includes('000301'));
  ok('ticket: ALUMNO Sofía con su licencia', ticket.includes('ALUMNO: Sofía Pérez') && ticket.includes('000402'));
  ok('ticket: datos del emisor y sitio de licencias', ticket.includes('6a. Avenida 12-34') && ticket.includes('aula.intelecto.test'));
  await p.screenshot({ path: 'capturas/52-comprobante-pantalla.png', fullPage: true });
  // Cómo sale impreso: solo el ticket, 80 mm de ancho.
  await p.emulateMediaType('print');
  const visibles = await p.evaluate(() => [...document.querySelectorAll('aside, header, .card')].filter((e) => e.offsetParent !== null && !e.closest('.ticket')).length);
  ok('al imprimir solo se ve el ticket', visibles === 0, `elementos visibles: ${visibles}`);
  await p.pdf({ path: 'capturas/53-ticket-80mm.pdf', width: '80mm', printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
  await p.emulateMediaType('screen');
  await espera(2500);
  const lista = fs.readdirSync(BUZON);
  ok('correo enviado automáticamente', lista.length === n0 + 1);
  await espera(3000);
  t = await texto(p);
  ok('estado del correo: Enviado', t.includes('Enviado') && t.includes('marta@example.com'));

  console.log('--- Detalle de venta: corregir licencia y reenviar');
  const codigo = /Venta (V-\d{4}-\d{6}) registrada/.exec(await texto(p))[1];
  const ventas = await api('GET', '/ventas?q=' + codigo, tk);
  await p.goto(W + '/ventas/' + ventas.data[0].id, { waitUntil: 'networkidle0' });
  await espera(1000);
  await clic(p, 'button', 'Corregir');
  await espera(300);
  await escribir(p, 'input[aria-label="Licencia"]', '000309');
  await clic(p, 'button', 'Guardar');
  await espera(1200);
  ok('licencia corregida en el ticket', (await p.$eval('.ticket', (e) => e.innerText)).includes('000309'));
  await escribir(p, 'input[aria-label="Correo para enviar el comprobante"]', 'abuela@example.com');
  await espera(400);
  await clic(p, 'button', 'Reenviar');
  await espera(6000);
  t = await texto(p);
  ok('reenvío a otro correo enviado', t.includes('abuela@example.com'));
  await p.screenshot({ path: 'capturas/54-detalle-venta.png', fullPage: true });

  console.log('--- Segunda venta: alumnos registrados del cliente');
  await p.goto(W + '/pos', { waitUntil: 'networkidle0' });
  await espera(1000);
  await p.type('#cli', 'Marta');
  await espera(800);
  await clic(p, 'button', 'Marta Pérez');
  await espera(1200);
  t = await texto(p);
  ok('muestra los alumnos registrados de Marta', t.includes('+ Luis Pérez') && t.includes('+ Sofía Pérez'));
  await clic(p, 'button', '+ Sofía Pérez');
  await espera(800);
  const [k3] = await ids();
  ok('alumno registrado cargado (solo lectura)', (await p.$eval(`#an${k3}`, (e) => e.readOnly && e.value)) === 'Sofía');

  console.log('--- Alumnos (Contador)');
  const c = await nueva();
  await login(c, 'contador');
  await c.goto(W + '/alumnos', { waitUntil: 'networkidle0' });
  await c.type('input[aria-label="Buscar alumnos"]', 'marta');
  await espera(1200);
  t = await texto(c);
  ok('búsqueda por encargado encuentra a sus 2 hijos', t.includes('Luis Pérez') && t.includes('Sofía Pérez'));
  await clic(c, 'button', 'Ver');
  await espera(1000);
  t = await texto(c);
  ok('detalle con encargado y compra con licencia', t.includes('Marta Pérez') && /000309|000402/.test(t));
  await c.screenshot({ path: 'capturas/55-alumnos.png', fullPage: true });
  await c.goto(W + '/reportes?tipo=alumnos', { waitUntil: 'networkidle0' });
  await espera(1500);
  t = await texto(c);
  ok('reporte Alumnos y licencias', t.includes('Alumnos y licencias') && t.includes('000402'));
  await c.screenshot({ path: 'capturas/56-reporte-alumnos.png', fullPage: true });

  console.log('--- Cajero no ve la pantalla de alumnos');
  await p.goto(W + '/alumnos', { waitUntil: 'networkidle0' });
  ok('cajero redirigido', !p.url().endsWith('/alumnos'), p.url());
} catch (e) {
  fallas++;
  console.log('ERROR', e.message);
} finally {
  ok('sin errores de JavaScript ni de CSP', errores.length === 0, errores.slice(0, 4).join(' | '));
  await browser.close();
  console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ POS por alumno, comprobante y correo en UI: todo pasó'));
}
