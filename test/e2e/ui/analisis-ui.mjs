import puppeteer from 'puppeteer-core';
const W = 'http://localhost:4300', A = 'http://localhost:3100/api/v1';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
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
  await espera(1800);
};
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
const get = async (tok, path) => (await fetch(A + path, { headers: { authorization: 'Bearer ' + tok } })).json();

try {
  const p = await nueva();
  await login(p, 'contador');
  await p.goto(W + '/reportes', { waitUntil: 'networkidle0' });
  await espera(2500);
  let t = await p.evaluate(() => document.body.innerText);
  ok('Reportes abre en "Análisis y pronósticos"', t.includes('Ventas diarias y pronóstico') && t.includes('Ingresos'));
  ok('alertas con acciones', t.includes('riesgo crítico de abastecimiento') && t.includes('Ver sugerencias'));
  ok('indicadores con comparación', /vs\. los 30 días anteriores/.test(t) && t.includes('Proyección próximos 14 días'));
  ok('dinero cobrado por entregar', t.includes('Cobrado, por entregar'));
  ok('gráfica SVG con línea real, pronóstico y banda', (await p.$$eval('app-linea-pronostico path', (ps) => ps.filter((x) => (x.getAttribute('d') || '').length > 20).length)) === 3);
  const svg = await p.$('app-linea-pronostico svg[role=img]');
  await svg.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await espera(300);
  const bb = await svg.boundingBox();
  await p.mouse.move(bb.x + bb.width * 0.9, bb.y + bb.height / 2);
  await espera(300);
  const tip = await p.$eval('app-linea-pronostico [role=status]', (e) => e.innerText).catch(() => '');
  ok('tooltip al pasar el cursor (pronóstico con rango)', tip.includes('Pronóstico') && tip.includes('Rango'), tip.replace(/\n/g, ' | '));
  await p.screenshot({ path: 'capturas/70-analisis.png', fullPage: true });
  ok('barras por colegio, método, grado, libros y antigüedad', (await p.$$('app-barras li')).length >= 15);
  t = await p.evaluate(() => document.body.innerText);
  ok('sugerencias de traslado y de pedido', t.includes('Trasladar') && t.includes('Pedir'));
  const tok = await p.evaluate(() => sessionStorage.getItem('svi.access'));
  const antes = await get(tok, '/traslados?estado=BORRADOR');
  await clic(p, 'app-abastecimiento button', 'Crear traslado');
  await espera(2500);
  const despues = await get(tok, '/traslados?estado=BORRADOR');
  ok('"Crear traslado" deja un borrador', despues.total === antes.total + 1, `${antes.total} → ${despues.total}`);
  const pedAntes = await get(tok, '/pedidos-proveedor?estado=SOLICITADO');
  await clic(p, 'app-abastecimiento button', 'Crear pedidos');
  await espera(3000);
  const ped = await get(tok, '/pedidos-proveedor?estado=SOLICITADO');
  ok('pedidos sugeridos creados (uno por proveedor y colegio)', ped.total >= pedAntes.total + 3, `${pedAntes.total} → ${ped.total}`);
  const ab = await get(tok, '/reportes/abastecimiento');
  ok('al recalcular ya no sugiere pedir lo ya pedido', ab.sugerencias.filter((s) => s.tipo === 'PEDIDO').length === 0, ab.sugerencias.filter((s) => s.tipo === 'PEDIDO').map((s) => s.titulo + ' ' + s.destino + ' ' + s.cantidad).join('; '));
  await p.goto(W + '/reportes', { waitUntil: 'networkidle0' });
  await espera(2000);
  await p.select('#acol', (await p.$$eval('#acol option', (os) => os.map((o) => o.value)))[2]);
  await espera(2000);
  await clic(p, 'button', '90 días');
  await espera(2500);
  t = await p.evaluate(() => document.body.innerText);
  ok('filtros colegio + 90 días (sin período anterior en los datos)', t.includes('Sin período anterior para comparar') && (await p.$eval('#acol', (e) => e.selectedOptions[0].textContent)).includes('Colegio'));
  await p.screenshot({ path: 'capturas/71-analisis-colegio.png', fullPage: false });
  const d = await nueva(true);
  await login(d, 'contador');
  await d.goto(W + '/reportes', { waitUntil: 'networkidle0' });
  await espera(2500);
  await d.screenshot({ path: 'capturas/72-analisis-oscuro.png', fullPage: false });
  await p.goto(W + '/reportes?tipo=pendientes', { waitUntil: 'networkidle0' });
  await espera(2000);
  ok('reportes detallados siguen disponibles', (await p.evaluate(() => document.body.innerText)).includes('Pendientes de entrega'));

  const c = await nueva();
  await login(c, 'cajero.norte');
  await c.goto(W + '/reportes', { waitUntil: 'networkidle0' });
  await espera(1500);
  t = await c.evaluate(() => document.body.innerText);
  ok('cajero: sin pestaña de análisis', !t.includes('Análisis y pronósticos'));
  const tc = await c.evaluate(() => sessionStorage.getItem('svi.access'));
  const pend = await get(tc, '/ventas?pendientesEntrega=true&limit=1');
  await c.goto(W + '/ventas/' + pend.data[0].id, { waitUntil: 'networkidle0' });
  await espera(1500);
  let tk = await c.$eval('.ticket', (e) => e.innerText);
  ok('ticket: PENDIENTE DE ENTREGA', tk.includes('PENDIENTE DE ENTREGA'));
  const todas = await get(tc, '/ventas?limit=100');
  const comp = todas.data.find((v) => v.estadoEntrega === 'COMPLETA');
  await c.goto(W + '/ventas/' + comp.id, { waitUntil: 'networkidle0' });
  await espera(1500);
  tk = await c.$eval('.ticket', (e) => e.innerText);
  ok('ticket: ENTREGADO con fecha', /ENTREGADO\s+el \d{2}\/\d{2}\/\d{4}/.test(tk), tk.slice(0, 300).replace(/\n/g, ' | '));
  await c.screenshot({ path: 'capturas/73-ticket-entregado.png', fullPage: true });
} catch (e) {
  fallas++; console.log('ERROR', e.message);
} finally {
  ok('sin errores de JavaScript ni de CSP', errores.length === 0, errores.slice(0, 4).join(' | '));
  await browser.close();
  console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Análisis, sugerencias y estado de entrega: todo pasó'));
}
