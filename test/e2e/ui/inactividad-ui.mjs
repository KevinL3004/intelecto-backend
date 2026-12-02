// Cierre de sesión por inactividad en pantalla (frontend :4300 contra API :3100).
// El tiempo se acelera escribiendo `svi.actividad` (última actividad) en sessionStorage.
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const W = 'http://localhost:4300';
const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 120000 });
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x !== '' ? '  → ' + x : '')); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;

async function nueva() {
  const ctx = await b.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 1366, height: 900 });
  await p.setRequestInterception(true);
  p.on('request', (r) => (r.url().startsWith('http://localhost:3000/') ? r.continue({ url: r.url().replace(':3000/', ':3100/') }) : r.continue()));
  await p.goto(W + '/login', { waitUntil: 'networkidle0', timeout: 90000 });
  await p.type('#u', 'contador'); await p.type('#p', 'Prueba2026!'); await p.click('button[type=submit]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20000 });
  await espera(1500);
  return p;
}
const sqlBd = (q) => execFileSync('docker', ['exec', 'intelecto_postgres', 'psql', '-U', process.env.POSTGRES_USER ?? 'intelecto', '-d', 'intelecto_smoke', '-Atc', q]).toString().trim();
const ruta = (p) => p.evaluate(() => location.pathname);
const claves = (p) => p.evaluate(() => Object.keys(sessionStorage).concat(Object.keys(localStorage)).filter((k) => k !== 'svi.tema'));
// Adelanta el reloj de la página (como si el equipo hubiera estado suspendido) y fuerza la revisión (evento focus).
const adelantar = (p, ms) => p.evaluate((m) => {
  if (!window.__off) { window.__off = 0; const o = Date.now.bind(Date); Date.now = () => o() + window.__off; }
  window.__off += m;
  window.dispatchEvent(new Event('focus'));
}, ms);
const fijarActividad = (p, haceMs) => p.evaluate((ms) => sessionStorage.setItem('svi.actividad', String(Date.now() - ms)), haceMs);

try {
  console.log('--- 3. Más de 30 min sin interacción → login con aviso y almacenamiento limpio');
  let p = await nueva();
  ok('tras login no estamos en /login', (await ruta(p)) !== '/login', await ruta(p));
  ok('hay credenciales guardadas', (await claves(p)).length > 0, (await claves(p)).join(','));
  await adelantar(p, 31 * MIN);
  await p.waitForFunction(() => location.pathname.startsWith('/login'), { timeout: 40000 });
  await espera(500);
  const txt = await p.evaluate(() => document.body.innerText);
  ok('redirige a /login', (await ruta(p)).startsWith('/login'));
  ok('aviso "Tu sesión se cerró tras 30 minutos de inactividad"', /Tu sesión se cerró tras 30 minutos de inactividad/.test(txt));
  ok('storage sin svi.actividad ni tokens', (await claves(p)).length === 0, (await claves(p)).join(',') || '(vacío)');
  await p.screenshot({ path: 'capturas/80-inactividad-login.png' });
  await p.browserContext().close();

  console.log('--- 4. Con interacción continua no se cierra');
  p = await nueva();
  for (let i = 0; i < 4; i++) {
    await adelantar(p, 20 * MIN); // 20 min de reloj, y justo antes del límite el usuario interactúa
    await p.mouse.move(300 + i * 40, 300); await p.mouse.move(420 + i * 40, 380);
    await espera(1300); // supera el throttle de 1 s entre registros
  }
  await adelantar(p, 25 * MIN); await espera(500);
  ok('tras 105 min de reloj con interacción cada 20 min sigue autenticado', !(await ruta(p)).startsWith('/login'), await ruta(p));
  await adelantar(p, 31 * MIN);
  await p.waitForFunction(() => location.pathname.startsWith('/login'), { timeout: 10000 }).catch(() => {});
  ok('control: 31 min más sin interacción sí cierra', (await ruta(p)).startsWith('/login'), await ruta(p));
  await p.browserContext().close();

  console.log('--- 5. Recarga con inactividad vencida → login');
  p = await nueva();
  await p.reload({ waitUntil: 'networkidle0' });
  await espera(1000);
  ok('control: recargar con actividad reciente mantiene la sesión', !(await ruta(p)).startsWith('/login'), await ruta(p));
  await fijarActividad(p, 31 * MIN);
  await p.reload({ waitUntil: 'networkidle0' });
  await espera(1500);
  const txt2 = await p.evaluate(() => document.body.innerText);
  ok('tras recargar va a /login', (await ruta(p)).startsWith('/login'), await ruta(p));
  ok('el aviso de inactividad se muestra', /de inactividad/.test(txt2));
  ok('storage limpio', (await claves(p)).length === 0, (await claves(p)).join(',') || '(vacío)');
  await p.screenshot({ path: 'capturas/81-inactividad-recarga.png' });

  console.log('--- 6. El polling de avisos (segundo plano) no mantiene la sesión');
  p = await nueva();
  let avisos = 0;
  p.on('request', (r) => { if (/\/avisos(\?|$)/.test(r.url())) avisos++; });
  console.log('(esperando 65 s para ver al menos un ciclo del polling de avisos…)');
  await espera(65_000);
  ok('el polling de /avisos corrió (>= 1 petición)', avisos >= 1, avisos);
  await adelantar(p, 31 * MIN);
  await p.waitForFunction(() => location.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {});
  const txt3 = await p.evaluate(() => document.body.innerText);
  ok('sin interacción real, cierra pese al polling → /login', (await ruta(p)).startsWith('/login'), await ruta(p));
  ok('aviso de inactividad (30 minutos)', /Tu sesión se cerró tras 30 minutos de inactividad/.test(txt3));
  await p.browserContext().close();

  console.log('--- 7. El servidor revoca primero → aviso genérico "Tu sesión expiró"');
  p = await nueva();
  const sid = (await p.evaluate(() => sessionStorage.getItem('svi.refresh') ?? localStorage.getItem('svi.refresh'))).split('.')[0];
  console.log('(esperando 31 s a que expire la caché de sesión del servidor…)');
  await espera(31_000);
  sqlBd(`UPDATE sesion SET revocada_en = now(), motivo_revocacion = 'EXPIRADA' WHERE id = '${sid}'`);
  await p.goto(W + '/inicio', { waitUntil: 'networkidle0', timeout: 90000 }).catch(() => {});
  await p.waitForFunction(() => location.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {});
  await espera(500);
  const txt4 = await p.evaluate(() => document.body.innerText);
  ok('la petición 401 lleva a /login', (await ruta(p)).startsWith('/login'), await ruta(p));
  ok('aviso "Tu sesión expiró. Vuelve a iniciar sesión."', /Tu sesión expiró\. Vuelve a iniciar sesión\./.test(txt4));
  ok('storage limpio', (await claves(p)).length === 0, (await claves(p)).join(',') || '(vacío)');
  await p.screenshot({ path: 'capturas/82-sesion-expirada-servidor.png' });
} catch (e) { fallas++; console.log('ERROR', e.message); }
await b.close();
console.log(fallas ? `❌ ${fallas}` : '✅ todo pasó');
