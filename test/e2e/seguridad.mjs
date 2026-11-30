// Pruebas de seguridad contra la API de prueba (BD temporal con datos demo).
const B = 'http://localhost:3100/api/v1';
let fallas = 0;
const ok = (n, c, extra = '') => {
  if (!c) fallas++;
  console.log((c ? 'OK   ' : 'FAIL ') + n + (extra ? '  → ' + extra : ''));
};
const req = async (m, p, { token, body, headers = {}, raw } = {}) => {
  const r = await fetch(B + p, {
    method: m,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { s: r.status, h: r.headers, j: await r.json().catch(() => null) };
};
const login = (u, p = 'Prueba2026!') => req('POST', '/auth/login', { body: { username: u, password: p } });

console.log('--- Respuestas de login (antes de agotar el límite de intentos)');
ok('mismo mensaje para usuario inexistente', (await login('nadie-xyz', 'x')).j.message === 'Usuario o contraseña incorrectos');

console.log('--- Enumeración de usuarios por tiempo');
const t = async (u) => {
  const i = performance.now();
  await login(u, 'Incorrecta-123456');
  return performance.now() - i;
};
await t('cajero.norte'); // calentamiento
let existe = 0, noExiste = 0;
for (let i = 0; i < 3; i++) {
  existe += await t('cajero.norte');
  noExiste += await t('usuario-que-no-existe-' + i);
}
const ratio = noExiste / existe;
ok('usuario inexistente tarda lo mismo (±40 %)', ratio > 0.6 && ratio < 1.4, `existe ${(existe / 3).toFixed(0)} ms vs no existe ${(noExiste / 3).toFixed(0)} ms`);
console.log('(esperando 61 s a que se reinicie el límite de intentos por IP…)');
await new Promise((r) => setTimeout(r, 61_000));

console.log('--- Sesiones y refresh tokens');
let a = (await login('cajero.norte')).j;
ok('login entrega access y refresh opaco', a.access_token && /^[0-9a-f-]{36}\.[\w-]{40,}$/.test(a.refresh_token));
const r1 = a.refresh_token;
let r = await req('POST', '/auth/refresh', { body: { refresh_token: r1 } });
ok('refresh rota el token', r.s === 200 && r.j.refresh_token !== r1);
const r2 = r.j.refresh_token;
const acceso2 = r.j.access_token;
r = await req('POST', '/auth/refresh', { body: { refresh_token: r1 } });
ok('reusar un refresh ya rotado → 401', r.s === 401);
r = await req('POST', '/auth/refresh', { body: { refresh_token: r2 } });
ok('…y eso revoca toda la sesión (el refresh vigente tampoco sirve)', r.s === 401);
ok('…y el access token de esa sesión deja de servir', (await req('GET', '/auth/perfil', { token: acceso2 })).s === 401);
ok('refresh mal formado → 401', (await req('POST', '/auth/refresh', { body: { refresh_token: 'x.y' } })).s === 401);

a = (await login('cajero.norte')).j;
ok('logout → 200', (await req('POST', '/auth/logout', { token: a.access_token })).s === 200);
ok('tras logout el access token ya no sirve', (await req('GET', '/auth/perfil', { token: a.access_token })).s === 401);
ok('tras logout el refresh ya no sirve', (await req('POST', '/auth/refresh', { body: { refresh_token: a.refresh_token } })).s === 401);

console.log('--- Cambio de contraseña cierra las demás sesiones');
const s1 = (await login('cajero.sur')).j;
const s2 = (await login('cajero.sur')).j;
r = await req('PATCH', '/auth/password', { token: s1.access_token, body: { actual: 'Prueba2026!', nueva: 'corta' } });
ok('contraseña débil rechazada', r.s === 400, String(r.j?.message).slice(0, 80));
r = await req('PATCH', '/auth/password', { token: s1.access_token, body: { actual: 'Prueba2026!', nueva: 'Intelecto2027-xyz' } });
ok('palabra prohibida ("intelecto") rechazada', r.s === 400);
r = await req('PATCH', '/auth/password', { token: s1.access_token, body: { actual: 'Prueba2026!', nueva: 'Libros-Escolares-87' } });
ok('contraseña robusta aceptada', r.s === 200);
ok('la sesión actual sigue activa', (await req('GET', '/auth/perfil', { token: s1.access_token })).s === 200);
ok('la OTRA sesión quedó cerrada', (await req('GET', '/auth/perfil', { token: s2.access_token })).s === 401);
ok('el refresh de la otra sesión ya no sirve', (await req('POST', '/auth/refresh', { body: { refresh_token: s2.refresh_token } })).s === 401);

console.log('--- Admin: restablecer y desactivar cortan el acceso');
const adm = (await login('admin')).j.access_token;
const c = (await login('contador')).j;
const usuarios = (await req('GET', '/usuarios?q=contador', { token: adm })).j.data;
const idc = usuarios.find((u) => u.username === 'contador').id;
r = await req('PATCH', `/usuarios/${idc}/password`, { token: adm, body: { password: 'Temporal123' } });
ok('reset con contraseña débil rechazado', r.s === 400);
r = await req('PATCH', `/usuarios/${idc}/password`, { token: adm, body: { password: 'Nueva-Clave-Segura-9' } });
ok('reset aceptado', r.s === 200);
ok('la sesión del contador se cerró al restablecer', (await req('GET', '/auth/perfil', { token: c.access_token })).s === 401);
const c2 = (await login('contador', 'Nueva-Clave-Segura-9')).j;
await req('PATCH', `/usuarios/${idc}`, { token: adm, body: { activo: false } });
ok('al desactivar, su refresh ya no sirve', (await req('POST', '/auth/refresh', { body: { refresh_token: c2.refresh_token } })).s === 401);
await req('PATCH', `/usuarios/${idc}`, { token: adm, body: { activo: true } });

console.log('--- Tokens manipulados');
const [h, p, f] = adm.split('.');
const pl = JSON.parse(Buffer.from(p, 'base64url').toString());
const falso = `${h}.${Buffer.from(JSON.stringify({ ...pl, sub: '999' })).toString('base64url')}.${f}`;
ok('payload alterado → 401', (await req('GET', '/auth/perfil', { token: falso })).s === 401);
const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${p}.`;
ok('alg "none" → 401', (await req('GET', '/auth/perfil', { token: none })).s === 401);

console.log('--- Cabeceras y límites');
r = await req('GET', '/health');
ok('Cache-Control: no-store', r.h.get('cache-control') === 'no-store');
ok('HSTS con preload', /max-age=31536000.*preload/.test(r.h.get('strict-transport-security') || ''));
ok('X-Content-Type-Options: nosniff', r.h.get('x-content-type-options') === 'nosniff');
ok('sin X-Powered-By', !r.h.get('x-powered-by'));
r = await req('POST', '/auth/login', { raw: JSON.stringify({ username: 'a', password: 'x'.repeat(300_000) }) });
ok('cuerpo de 300 KB rechazado (413)', r.s === 413);
r = await fetch(B + '/health', { headers: { origin: 'https://sitio-malicioso.example' } });
ok('CORS: origen no autorizado sin Access-Control-Allow-Origin', !r.headers.get('access-control-allow-origin'));
r = await fetch(B + '/health', { headers: { origin: 'http://localhost:4200' } });
ok('CORS: origen autorizado sí', r.headers.get('access-control-allow-origin') === 'http://localhost:4200');
r = await req('POST', '/personas', { token: adm, body: { nombres: 'X', activo: false, creadoPor: 1 } });
ok('campos no permitidos rechazados (mass assignment)', r.s === 400);
ok('SQL en la búsqueda no rompe ni filtra', (await req('GET', "/libros?q=' OR 1=1 --", { token: adm })).j.total === 0);

console.log('--- Fuerza bruta');
let bloqueado = false;
for (let i = 0; i < 12 && !bloqueado; i++) bloqueado = (await login('cajero.norte', 'mala-' + i)).s === 429;
ok('el login se limita por IP (429) ante intentos repetidos', bloqueado);

console.log('\n' + (fallas ? `❌ ${fallas} prueba(s) fallaron` : '✅ Seguridad: todo pasó'));
