import puppeteer from 'puppeteer-core';
const W = 'http://localhost:4300', A = 'http://localhost:3100/api/v1';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fallas = 0;
const ok = (n, c, x = '') => { if (!c) fallas++; console.log((c ? 'OK   ' : 'FAIL ') + n + (x ? '  → ' + x : '')); };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const errores = [], refreshes = [];
const nueva = async () => {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    if (r.url().includes('/auth/refresh')) refreshes.push(Date.now());
    r.url().startsWith('http://localhost:3000/') ? r.continue({ url: r.url().replace(':3000/', ':3100/') }) : r.continue();
  });
  page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/401|400|Failed to load resource/.test(m.text()) && errores.push('console: ' + m.text()));
  return page;
};
const login = async (page, u, p = 'Prueba2026!') => {
  await page.goto(W + '/login', { waitUntil: 'networkidle0' });
  await page.type('#u', u); await page.type('#p', p);
  await page.click('button[type=submit]');
  await espera(2500);
};
const api = async (m, p, token, body) => {
  const r = await fetch(A + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
};
const store = (page) => page.evaluate(() => ({ s: { ...sessionStorage }, l: { ...localStorage } }));

try {
  console.log('--- Login y almacenamiento');
  const p = await nueva();
  await p.goto(W + '/login', { waitUntil: 'networkidle0' });
  await p.evaluate(() => { localStorage.setItem('svi.refresh', 'viejo'); localStorage.setItem('svi.access', 'viejo'); });
  await login(p, 'contador');
  ok('entra al sistema (CSP estricta no rompe la app)', p.url().includes('/inicio'), p.url());
  let st = await store(p);
  ok('tokens en sessionStorage', !!st.s['svi.refresh'] && !!st.s['svi.access']);
  ok('nada de tokens en localStorage (se limpia lo viejo)', !st.l['svi.refresh'] && !st.l['svi.access']);
  await p.screenshot({ path: 'capturas/40-inicio-csp.png' });

  console.log('--- Refresh simultáneo (single-flight)');
  await p.evaluate(() => sessionStorage.setItem('svi.access', 'token.vencido.x'));
  refreshes.length = 0;
  await p.goto(W + '/reportes?tipo=ventas', { waitUntil: 'networkidle0' });
  await espera(1500);
  await p.goto(W + '/inicio', { waitUntil: 'networkidle0' });
  await espera(1500);
  // fuerza varias peticiones a la vez con token vencido
  await p.evaluate(() => sessionStorage.setItem('svi.access', 'token.vencido.y'));
  await p.goto(W + '/inventario', { waitUntil: 'networkidle0' });
  await espera(2000);
  st = await store(p);
  ok('sigue con sesión tras renovar con token vencido', p.url().includes('/inventario') && !!st.s['svi.refresh'], p.url());
  const r = await api('POST', '/auth/refresh', null, { refresh_token: st.s['svi.refresh'] });
  ok('la sesión NO fue revocada por reúso (refresh vigente funciona)', r.s === 200, `refreshes del navegador: ${refreshes.length}`);
  await p.evaluate((t) => sessionStorage.setItem('svi.refresh', t), r.j.refresh_token);
  await p.evaluate((t) => sessionStorage.setItem('svi.access', t), r.j.access_token);

  console.log('--- Logout revoca en el servidor');
  st = await store(p);
  await p.goto(W + '/inicio', { waitUntil: 'networkidle0' });
  await p.click('xpath/.//button[normalize-space()="Salir"]');
  await espera(1500);
  ok('vuelve al login', p.url().includes('/login'));
  ok('sessionStorage vacío', !(await store(p)).s['svi.refresh']);
  ok('el refresh anterior ya no sirve (revocado)', (await api('POST', '/auth/refresh', null, { refresh_token: st.s['svi.refresh'] })).s === 401);

  console.log('--- Política de contraseñas en la UI');
  const adm = (await api('POST', '/auth/login', null, { username: 'admin', password: 'Prueba2026!' })).j.access_token;
  const u = (await api('GET', '/usuarios?q=cajero.sur', adm)).j.data.find((x) => x.username === 'cajero.sur');
  ok('admin restablece a cajero.sur', (await api('PATCH', `/usuarios/${u.id}/password`, adm, { password: 'Caja-Sur-Provisoria-26' })).s === 200);
  const c = await nueva();
  await login(c, 'cajero.sur', 'Caja-Sur-Provisoria-26');
  ok('pide cambiar la contraseña', c.url().includes('cambiar-password'), c.url());
  const txt = await c.evaluate(() => document.body.innerText);
  ok('muestra la regla de 12 caracteres', txt.includes('12 caracteres'));
  await c.type('#a', 'Caja-Sur-Provisoria-26');
  await c.type('#n', 'Corta1');
  await c.type('#c', 'Corta1');
  await espera(300);
  let t2 = await c.evaluate(() => document.body.innerText);
  ok('avisa lo que falta', t2.includes('Falta:') && t2.includes('al menos 12'));
  ok('Guardar deshabilitado', await c.$eval('button[type=submit]', (b) => b.disabled));
  await c.screenshot({ path: 'capturas/41-password-debil.png' });
  const limpiar = async (sel, v) => { await c.click(sel, { count: 3 }); await c.keyboard.press('Backspace'); await c.type(sel, v); };
  await limpiar('#n', 'Intelecto-Caja-2027'); await limpiar('#c', 'Intelecto-Caja-2027');
  await espera(300);
  ok('rechaza el nombre del sistema', (await c.evaluate(() => document.body.innerText)).includes('nombre del sistema'));
  await limpiar('#n', 'Libros-Colegio-Sur-88'); await limpiar('#c', 'Libros-Colegio-Sur-88');
  await espera(300);
  ok('contraseña robusta habilita Guardar', !(await c.$eval('button[type=submit]', (b) => b.disabled)));
  await c.click('button[type=submit]');
  await espera(2000);
  ok('cambio aceptado por el backend', c.url().includes('/inicio'), c.url());

  console.log('--- Pantalla de usuarios (admin)');
  const a = await nueva();
  await login(a, 'admin');
  await a.goto(W + '/admin/usuarios', { waitUntil: 'networkidle0' });
  await espera(1000);
  const t3 = await a.evaluate(() => document.body.innerText);
  ok('pantalla de usuarios carga', t3.includes('cajero.norte'));
} catch (e) {
  fallas++; console.log('ERROR', e.message);
} finally {
  ok('sin errores de JavaScript ni violaciones de CSP en consola', errores.length === 0, errores.slice(0, 5).join(' | '));
  await browser.close();
  console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Seguridad en UI: todo pasó'));
}
