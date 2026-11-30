// UI: becas (admin y POS), beca del 100 %, celular obligatorio, licencia numérica y envío a domicilio.
import puppeteer from 'puppeteer-core';
const W = 'http://localhost:4300', A = 'http://localhost:3100/api/v1';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 120000 });
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  → ' + x : '')); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const errores = [];
const nueva = async (dark = false) => {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 900 });
  await page.evaluateOnNewDocument((dark) => { window.print = () => {}; try { localStorage.setItem('svi.tema', dark ? 'dark' : 'light'); } catch {} }, dark);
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
const texto = (p) => p.evaluate(() => document.body.innerText);
/** Textos de los avisos (toasts) visibles ahora. */
const avisos = (p) => p.evaluate(() => [...document.querySelectorAll('[aria-live="polite"] .card span')].map((s) => s.textContent.trim()).join(' | '));
/** Cuántos avisos aparecieron desde que se instaló el contador (aunque ya se hayan ido). */
const contarAvisos = (p) => p.evaluate(() => {
  if (!window.__obs) {
    window.__nAvisos = 0;
    window.__obs = new MutationObserver((ms) => ms.forEach((m) => (window.__nAvisos += [...m.addedNodes].filter((n) => n.nodeType === 1).length)));
    window.__obs.observe(document.querySelector('[aria-live="polite"]'), { childList: true });
  }
  return window.__nAvisos;
});
const enfocado = (p) => p.evaluate(() => document.activeElement?.id ?? '');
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
const habilitado = (p, sel, txt) => p.evaluate((sel, txt) => {
  const el = [...document.querySelectorAll(sel)].find((b) => b.innerText.trim().includes(txt));
  return el ? !el.disabled : null;
}, sel, txt);
const token = async (u) => (await (await fetch(A + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Prueba2026!' }) })).json()).access_token;
const api = async (m, path, tk, body) => (await fetch(A + path, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tk }, body: body ? JSON.stringify(body) : undefined })).json();

try {
  console.log('--- Admin: catálogo de becas');
  const ad = await nueva();
  await ad.goto(W + '/login', { waitUntil: 'networkidle0' });
  ok('formularios: los obligatorios llevan * rojo (login: usuario y contraseña)', await ad.$$eval('label.req', (ls) => ls.length === 2 && ls.every((l) => getComputedStyle(l, '::after').content.includes('*'))));
  await login(ad, 'admin');
  await ad.goto(W + '/admin/becas', { waitUntil: 'networkidle0' });
  await espera(1000);
  ok('menú Administración → Becas', (await texto(ad)).includes('Becas') && (await texto(ad)).includes('Aún no hay becas'));
  await ad.type('#bn', 'Hermanos');
  await ad.type('#bp', '0');
  await espera(200);
  ok('porcentaje 0 no se acepta', (await habilitado(ad, 'button', 'Agregar beca')) === false && (await texto(ad)).includes('De 0.01 a 100'));
  await ad.click('#bp', { count: 3 }); await ad.keyboard.press('Backspace'); await ad.type('#bp', '50');
  await espera(400);
  await clic(ad, 'button', 'Agregar beca');
  await espera(1200);
  await ad.type('#bn', 'Beca completa'); await ad.type('#bp', '100');
  await espera(400);
  await clic(ad, 'button', 'Agregar beca');
  await espera(1200);
  let t = await texto(ad);
  ok('becas creadas y listadas con su %', t.includes('Hermanos') && t.includes('50 %') && t.includes('Beca completa') && t.includes('100 %'));
  await ad.screenshot({ path: 'capturas/80-becas-admin.png', fullPage: true });

  console.log('--- POS: celular obligatorio, licencia numérica y beca');
  const tk = await token('cajero.norte');
  const caja = (await api('GET', '/cajas/disponibles', tk))[0];
  await api('POST', '/turnos', tk, { cajaId: caja.id, conteo: [], observacion: 'prueba' });
  const p = await nueva();
  await login(p, 'cajero.norte');
  await p.goto(W + '/pos', { waitUntil: 'networkidle0' });
  await espera(1200);
  await p.type('#cli', 'Lucía');
  await espera(600);
  await clic(p, 'button', 'Registrar cliente nuevo');
  await espera(300);
  await p.type('input[placeholder="Nombres *"]', 'Lucía');
  await p.type('input[placeholder="Apellidos"]', 'Gómez');
  ok('sin celular no se puede guardar el cliente', (await habilitado(p, 'button', 'Guardar')) === false);
  await p.type('input[placeholder="Celular *"]', '5555-7788');
  await p.type('input[placeholder^="Dirección"]', 'Barrio El Centro, Quiché');
  ok('con celular sí', (await habilitado(p, 'button', 'Guardar')) === true);
  await clic(p, 'button', 'Guardar');
  await espera(1200);
  const ids = await p.$$eval('input[id^="an"]', (xs) => xs.map((x) => x.id.slice(2)));
  const k = ids[0];
  await p.type(`#an${k}`, 'Mateo');
  await p.type(`#aa${k}`, 'Gómez');
  await p.type(`#al${k}`, 'ABC-12');
  await espera(300);
  ok('licencia con letras: aviso "Solo números"', (await texto(p)).includes('Solo números'));
  await p.click(`#al${k}`, { count: 3 }); await p.keyboard.press('Backspace');
  await p.type(`#al${k}`, '004321');
  const sel = (await p.$$('select[aria-label="Agregar libro"]'))[0];
  await sel.select(await sel.$$eval('option', (os) => os[1].value));
  await espera(2000);
  t = await texto(p);
  ok('licencia numérica aceptada', !t.includes('Solo números'));
  ok('selector de beca visible en totales', !!(await p.$('#beca')));
  const total0 = await p.$eval('button.btn-solid', (b) => b.innerText);
  const opciones = await p.$$eval('#beca option', (os) => os.map((o) => o.textContent.trim()));
  ok('el cajero solo elige becas del catálogo', opciones.includes('Sin beca') && opciones.some((o) => o.includes('Hermanos (50 %)')), opciones.join(' | '));
  const valor = await p.$$eval('#beca option', (os) => os.find((o) => o.textContent.includes('Hermanos')).value);
  await p.select('#beca', valor);
  await espera(2500);
  t = await texto(p);
  const total1 = await p.$eval('button.btn-solid', (b) => b.innerText);
  ok('al elegir beca aparece el descuento y baja el total', t.includes('Hermanos (50 %)') && total1 !== total0, `${total0} → ${total1}`);
  await p.screenshot({ path: 'capturas/81-pos-beca.png', fullPage: true });
  await p.keyboard.press('F9');
  await espera(3000);
  const ticket = await p.$eval('.ticket', (e) => e.innerText).catch(() => '');
  ok('ticket con la beca por alumno y la licencia', ticket.includes('Hermanos (50 %)') && ticket.includes('004321'), ticket.slice(0, 200).replace(/\n/g, ' | '));

  console.log('--- POS: estado por libro (uno se lleva, otro queda pendiente)');
  await p.keyboard.press('F2');
  await espera(800);
  const sl = (await p.$$('select[aria-label="Agregar libro"]'))[0];
  // Dos libros CON existencia (los que no tienen no muestran la casilla: no se pueden entregar ya).
  const ops = await sl.$$eval('option', (os) =>
    os.filter((o) => o.value && /\d+ disp\./.test(o.textContent)).slice(0, 2).map((o) => o.value),
  );
  await sl.select(ops[0]);
  await espera(1500);
  const sl2 = (await p.$$('select[aria-label="Agregar libro"]'))[0];
  await sl2.select(ops[1]);
  await espera(2500);
  const casillas = await p.$$('input[aria-label^="Se lleva ahora: "]');
  ok('cada libro con existencia tiene su casilla "Se lleva ahora"', casillas.length === 2, String(casillas.length));
  await casillas[1].click();
  await espera(2500);
  ok('el libro desmarcado queda reservado', /reserv/i.test(await texto(p)));
  await p.keyboard.press('F9');
  await espera(3000);
  const tkMix = await p.$eval('.ticket', (e) => e.innerText).catch(() => '');
  ok('ticket: PENDIENTE DE ENTREGA · 1 libro por entregar', tkMix.includes('PENDIENTE DE ENTREGA') && tkMix.includes('1 libro(s) por entregar'), tkMix.slice(0, 200).replace(/\n/g, ' | '));
  await p.screenshot({ path: 'capturas/84-pos-por-libro.png', fullPage: true });

  console.log('--- POS: beca del 100 %');
  await p.keyboard.press('F2');
  await espera(800);
  const sel2 = (await p.$$('select[aria-label="Agregar libro"]'))[0];
  await sel2.select(await sel2.$$eval('option', (os) => os[1].value));
  await espera(1500);
  const v100 = await p.$$eval('#beca option', (os) => os.find((o) => o.textContent.includes('Beca completa')).value);
  await p.select('#beca', v100);
  await espera(2500);
  t = await texto(p);
  ok('aviso de que la beca cubre todo y botón "Registrar venta con beca"', t.includes('La beca cubre el 100 %') && (await habilitado(p, 'button.btn-solid', 'Registrar venta con beca')) === true);
  await p.keyboard.press('F9');
  await espera(3000);
  t = await texto(p);
  ok('venta con beca completa registrada (TOTAL Q0.00)', /Venta V-\d{4}-\d{6} registrada/.test(t) && (await p.$eval('.ticket', (e) => e.innerText)).includes('Q0.00'));

  console.log('--- Cliente existente sin celular');
  const sinCel = await api('POST', '/personas', tk, { nombres: 'Rodrigo', apellidos: 'Sin Cel' });
  await p.keyboard.press('F2');
  await espera(800);
  await p.type('#cli', 'Rodrigo Sin');
  await espera(1200);
  await clic(p, 'button', 'Rodrigo Sin Cel');
  await espera(800);
  const sel3 = (await p.$$('select[aria-label="Agregar libro"]'))[0];
  await sel3.select(await sel3.$$eval('option', (os) => os[1].value));
  await espera(2000);
  ok('pide el celular del cliente', (await texto(p)).includes('Celular del cliente'));
  await p.keyboard.press('F9');
  await espera(800);
  ok('al cobrar sin celular: un aviso y el cursor va al campo celular', (await avisos(p)).includes('Escriba el celular del cliente') && (await enfocado(p)) === 'celcli', await enfocado(p));
  ok('…y no se registró la venta', !(await p.$('.ticket')));
  await p.type('#celcli', '5555-9900');
  await espera(400);
  await clic(p, 'button', 'Guardar celular');
  await espera(1500);
  ok('al guardar el celular queda registrado', (await api('GET', `/personas/${sinCel.id}`, tk)).telefono === '5555-9900');

  console.log('--- Validación al cobrar (sin avisos mientras se escribe)');
  await p.keyboard.press('F2');
  await espera(800);
  const s4 = (await p.$$('select[aria-label="Agregar libro"]'))[0];
  await s4.select(await s4.$$eval('option', (os) => os[1].value));
  await espera(1500);
  await clic(p, 'button', 'Agregar otro alumno');
  await espera(400);
  const claves = await p.$$eval('input[id^="an"]', (xs) => xs.map((x) => x.id.slice(2)));
  const antes = await contarAvisos(p);
  await p.type(`#an${claves[1]}`, 'Hermano Sin Libros');
  await espera(1500);
  ok('escribir el nombre de un alumno sin libros no muestra avisos', (await contarAvisos(p)) === antes, `${antes} → ${await contarAvisos(p)}`);
  ok('el nombre del alumno se marca obligatorio (*) con varios alumnos', await p.$eval(`label[for="an${claves[0]}"]`, (l) => l.classList.contains('req') && getComputedStyle(l, '::after').content.includes('*')));
  await p.keyboard.press('F9');
  await espera(800);
  ok('al cobrar: aviso del primer pendiente (nombre del alumno 1) y cursor ahí', (await avisos(p)).includes('Escriba el nombre del alumno 1') && (await enfocado(p)) === 'an' + claves[0], await enfocado(p));
  ok('el campo pendiente queda marcado en rojo', await p.$eval(`#an${claves[0]}`, (e) => e.classList.contains('input-error')));
  await p.type(`#an${claves[0]}`, 'Primero');
  await espera(1500);
  await p.keyboard.press('F9');
  await espera(800);
  ok('siguiente pendiente: libros del alumno 2, cursor en "Agregar libro"', (await avisos(p)).includes('Agregue al menos un libro para Hermano Sin Libros') && (await enfocado(p)) === 'lib' + claves[1], await enfocado(p));

  console.log('--- Envío a domicilio desde el detalle de la venta');
  const tka = await token('admin');
  const libros = (await api('GET', '/libros?limit=5', tka)).data;
  const met = await api('GET', '/metodos-pago', tk);
  const EF = met.find((m) => m.codigo === 'EFECTIVO').id;
  const lucia = (await api('GET', '/personas?q=Lucía Gómez', tk)).data[0];
  const cot = await api('POST', '/ventas/cotizar', tk, { lineas: [{ libroId: libros[0].id, cantidad: 1 }], entregarAhora: false });
  const v = await api('POST', '/ventas', tk, { clienteId: lucia.id, lineas: [{ libroId: libros[0].id, cantidad: 1 }], entregarAhora: false, pagos: [{ metodoPagoId: EF, montoBase: cot.aPagar }] });
  await p.goto(W + '/ventas/' + v.id, { waitUntil: 'networkidle0' });
  await espera(1500);
  await clic(p, 'button', 'Todo');
  await p.evaluate(() => document.querySelector('input[value="DOMICILIO"]').click());
  await espera(300);
  const dir = await p.$eval('#dir', (e) => e.value);
  ok('a domicilio: precarga la dirección del cliente', dir.includes('Quiché'), dir);
  await p.type('#guia', 'GUIA-77');
  await clic(p, 'button', 'Registrar envío');
  await espera(2000);
  t = await texto(p);
  ok('envío registrado y listado', t.includes('Envíos a domicilio') && t.includes('GUIA-77'));
  const tk2 = await p.$eval('.ticket', (e) => e.innerText);
  ok('ticket: ENTREGADO y "Enviado a domicilio"', tk2.includes('ENTREGADO') && tk2.includes('Enviado a domicilio') && tk2.includes('Quiché'));
  await p.screenshot({ path: 'capturas/82-envio-domicilio.png', fullPage: true });

  console.log('--- Cuadre con depósito y modo oscuro');
  const d = await nueva(true);
  await login(d, 'cajero.norte');
  await d.goto(W + '/admin/metodos-pago', { waitUntil: 'networkidle0' });
  await espera(800);
  ok('Depósito aparece en métodos de pago', (await texto(d)).includes('Depósito'));
  await d.goto(W + '/pos', { waitUntil: 'networkidle0' });
  await espera(1500);
  await d.screenshot({ path: 'capturas/83-pos-oscuro.png', fullPage: false });
} catch (e) {
  fallas++; console.log('ERROR', e.message);
} finally {
  ok('sin errores de JavaScript ni de CSP', errores.length === 0, errores.slice(0, 4).join(' | '));
  await browser.close();
  console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Ajustes en pantalla: todo pasó'));
}
