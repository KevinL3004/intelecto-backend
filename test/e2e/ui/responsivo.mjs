// Auditoría responsiva: recorre todas las pantallas en celular (y tablet) y reporta lo que se sale
// del ancho de la pantalla (provoca desplazamiento horizontal de toda la página).
// Las tablas dentro de un contenedor con scroll horizontal propio NO cuentan: eso es lo correcto.
import puppeteer from 'puppeteer-core';
import { agregarLibro } from './libros.mjs';
const W = 'http://localhost:4300', A = 'http://localhost:3100/api/v1';
const ANCHOS = (process.env.ANCHOS ?? '360,390,768').split(',').map(Number);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 120000 });
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  → ' + x : '')); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const errores = [];

const token = async (u) => (await (await fetch(A + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Prueba2026!' }) })).json()).access_token;
const api = async (tk, path) => (await fetch(A + path, { headers: { authorization: 'Bearer ' + tk } })).json();

/** Elementos que rebasan el ancho visible y no están dentro de un contenedor con scroll horizontal. */
const desbordes = (p) => p.evaluate(() => {
  const ancho = document.documentElement.clientWidth;
  const conScroll = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) return true; if (/(auto|scroll|hidden)/.test(s.overflowX) && e !== document.body && e !== document.documentElement) return true; } return false; };
  const fuera = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || getComputedStyle(el).position === 'fixed') continue;
    if (el.closest('aside') && el.closest('aside').getBoundingClientRect().right <= 0) continue; // menú oculto
    if (r.right > ancho + 1 && !conScroll(el)) fuera.push({ el, r });
  }
  // Solo los más externos (si un padre ya se sale, sus hijos no se listan)
  const ext = fuera.filter((f) => !fuera.some((g) => g !== f && g.el.contains(f.el)));
  const desc = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 4).join('.') : '');
  return {
    paginaMasAncha: document.documentElement.scrollWidth > ancho + 1,
    scrollWidth: document.documentElement.scrollWidth,
    ancho,
    elementos: ext.slice(0, 6).map((f) => `${desc(f.el)} (${Math.round(f.r.right - ancho)}px) «${(f.el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)}»`),
  };
});

const nueva = async (ancho) => {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: ancho, height: 844, isMobile: ancho < 768, hasTouch: ancho < 768, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => { window.print = () => {}; try { localStorage.setItem('svi.tema', 'light'); } catch {} });
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith('http://localhost:3000/') ? r.continue({ url: r.url().replace(':3000/', ':3100/') }) : r.continue()));
  page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
  return page;
};
const login = async (page, u) => {
  await page.goto(W + '/login', { waitUntil: 'networkidle0' });
  await page.type('#u', u); await page.type('#p', 'Prueba2026!');
  await page.click('button[type=submit]');
  await espera(2200);
};

// Datos para las pantallas de detalle
const tka = await token('admin');
const tkc = await token('cajero.norte');
const caja = (await api(tkc, '/cajas/disponibles'))[0];
await fetch(A + '/turnos', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tkc }, body: JSON.stringify({ cajaId: caja.id, conteo: [], observacion: 'prueba' }) });
const venta = (await api(tka, '/ventas?limit=1')).data?.[0];
const turno = (await api(tka, '/turnos?limit=1')).data?.[0];
const traslado = (await api(tka, '/traslados?limit=1')).data?.[0];

const rutas = {
  admin: ['/inicio', '/ventas', venta && `/ventas/${venta.id}`, '/turnos', turno && `/turnos/${turno.id}`, '/reportes', '/reportes?vista=tablas&tipo=ventas',
    '/catalogo/libros', '/catalogo/precios', '/catalogo/combos', '/inventario', '/inventario/traslados', traslado && `/inventario/traslados?id=${traslado.id}`,
    '/inventario/pedidos', '/inventario/proveedores', '/personas', '/alumnos', '/admin/usuarios', '/admin/colegios', '/admin/cajas',
    '/admin/metodos-pago', '/admin/becas', '/admin/configuracion'].filter(Boolean),
  'cajero.norte': ['/pos', '/pos/cierre', '/inicio'],
};

try {
  for (const ancho of ANCHOS) {
    console.log(`\n===== ${ancho}px =====`);
    const l = await nueva(ancho);
    await l.goto(W + '/login', { waitUntil: 'networkidle0' });
    const d0 = await desbordes(l);
    ok(`[${ancho}] /login`, !d0.paginaMasAncha && !d0.elementos.length, d0.elementos.join(' | '));
    for (const [u, rs] of Object.entries(rutas)) {
      const p = await nueva(ancho);
      await login(p, u);
      for (const r of rs) {
        await p.goto(W + r, { waitUntil: 'networkidle0' });
        await espera(1200);
        const d = await desbordes(p);
        ok(`[${ancho}] ${u} ${r}`, !d.paginaMasAncha && !d.elementos.length, d.paginaMasAncha ? `página ${d.scrollWidth}px > ${d.ancho}px; ` + d.elementos.join(' | ') : d.elementos.join(' | '));
        if (ancho === 390) await p.screenshot({ path: `capturas/movil-${u}-${r.replace(/[^a-z0-9]+/gi, '_')}.png`, fullPage: true });
        if (r === '/pos') {
          // Con libros cargados (la etiqueta de estado y las casillas son lo más ancho del POS)
          await agregarLibro(p, 0, { filtro: /\d+ disp\./ });
          await espera(1200);
          await agregarLibro(p, 0, { filtro: /\d+ disp\./ });
          await espera(2500);
          const d2 = await desbordes(p);
          ok(`[${ancho}] ${u} /pos con libros`, !d2.paginaMasAncha && !d2.elementos.length, d2.paginaMasAncha ? `página ${d2.scrollWidth}px > ${d2.ancho}px; ` + d2.elementos.join(' | ') : d2.elementos.join(' | '));
          if (ancho === 390) await p.screenshot({ path: 'capturas/movil-pos-con-libros.png', fullPage: true });
        }
      }
      // Menú móvil: se abre con ☰ y cubre la pantalla sin desbordar
      if (ancho < 768) {
        await p.goto(W + '/inicio', { waitUntil: 'networkidle0' });
        await p.click('button[aria-label="Menú"]');
        await espera(400);
        const vis = await p.$eval('aside', (a) => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth; });
        ok(`[${ancho}] ${u}: el menú ☰ se abre dentro de la pantalla`, vis);
      }
    }
  }
} catch (e) {
  fallas++; console.log('ERROR', e.message);
} finally {
  ok('sin errores de JavaScript', errores.length === 0, errores.slice(0, 3).join(' | '));
  await browser.close();
  console.log('\n' + (fallas ? `❌ ${fallas} pantalla(s) con problemas` : '✅ Todas las pantallas se adaptan al celular'));
}
