// Cierre de sesión por inactividad contra la API de prueba (BD temporal intelecto_smoke, :3100).
// Manipula sesion.ultimo_uso con SQL para no esperar 30 min reales.
import { execFileSync } from 'node:child_process';
const B = 'http://localhost:3100/api/v1';
const BD_USUARIO = process.env.POSTGRES_USER ?? 'intelecto';
let fallas = 0;
const ok = (n, c, extra = '') => {
  if (!c) fallas++;
  console.log((c ? 'OK   ' : 'FAIL ') + n + (extra ? '  → ' + extra : ''));
};
const sql = (q) =>
  execFileSync('docker', ['exec', 'intelecto_postgres', 'psql', '-U', BD_USUARIO, '-d', 'intelecto_smoke', '-Atc', q]).toString().trim();
const req = async (m, p, { token, body } = {}) => {
  const r = await fetch(B + p, {
    method: m,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { s: r.status, j: await r.json().catch(() => null) };
};
const login = async () => {
  const r = await req('POST', '/auth/login', { body: { username: 'cajero.norte', password: 'Prueba2026!' } });
  if (r.s !== 200) throw new Error('login falló: ' + r.s + ' ' + JSON.stringify(r.j));
  return { ...r.j, id: r.j.refresh_token.split('.')[0] };
};
const fila = (id) => sql(`SELECT revocada_en IS NOT NULL, coalesce(motivo_revocacion,''), extract(epoch FROM now()-ultimo_uso)::int FROM sesion WHERE id='${id}'`).split('|');
const fijar = (id, intervalo) => sql(`UPDATE sesion SET ultimo_uso = now() - interval '${intervalo}' WHERE id='${id}'`);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('--- 1. Inactividad vencida: access y refresh rechazados, motivo EXPIRADA');
const a = await login();
ok('login devuelve inactividad_seg = 1800', a.inactividad_seg === 1800, a.inactividad_seg);
ok('petición autenticada con sesión recién creada → 200', (await req('GET', '/auth/perfil', { token: a.access_token })).s === 200);
fijar(a.id, '31 minutes');
console.log('(esperando 31 s a que expire la caché de sesión activa…)');
await espera(31_000);
ok('con ultimo_uso hace 31 min → 401', (await req('GET', '/auth/perfil', { token: a.access_token })).s === 401);
const [rev, motivo] = fila(a.id);
ok("sesión revocada con motivo 'EXPIRADA'", rev === 't' && motivo === 'EXPIRADA', `${rev}/${motivo}`);
ok('el refresh de esa sesión también → 401', (await req('POST', '/auth/refresh', { body: { refresh_token: a.refresh_token } })).s === 401);

console.log('--- 1b. Refresh directo con inactividad vencida (sin petición previa)');
const e = await login();
fijar(e.id, '31 minutes');
ok('refresh con ultimo_uso hace 31 min → 401', (await req('POST', '/auth/refresh', { body: { refresh_token: e.refresh_token } })).s === 401);
const [rev2, motivo2] = fila(e.id);
ok("sesión revocada con motivo 'EXPIRADA'", rev2 === 't' && motivo2 === 'EXPIRADA', `${rev2}/${motivo2}`);

console.log('--- 1c. Dentro del límite sigue válida');
const d = await login();
fijar(d.id, '29 minutes');
ok('ultimo_uso hace 29 min → 200', (await req('GET', '/auth/perfil', { token: d.access_token })).s === 200);
ok('refresh con ultimo_uso reciente → 200', (await req('POST', '/auth/refresh', { body: { refresh_token: d.refresh_token } })).s === 200);

console.log('--- 2. Toque de ultimo_uso (como mucho 1 vez/min)');
const b = await login();
fijar(b.id, '2 minutes');
ok('ultimo_uso hace 2 min → 200', (await req('GET', '/auth/perfil', { token: b.access_token })).s === 200);
const [, , edadB] = fila(b.id);
ok('ultimo_uso se actualizó (edad < 5 s)', Number(edadB) < 5, `${edadB} s`);
const c = await login();
fijar(c.id, '10 seconds');
ok('ultimo_uso hace 10 s → 200', (await req('GET', '/auth/perfil', { token: c.access_token })).s === 200);
const [, , edadC] = fila(c.id);
ok('ultimo_uso NO se actualizó (edad >= 10 s)', Number(edadC) >= 10, `${edadC} s`);

console.log('--- 3. /avisos (@SinActividad): valida y revoca, pero no toca ultimo_uso');
const f = await login();
fijar(f.id, '2 minutes');
ok('/avisos con ultimo_uso hace 2 min → 200', (await req('GET', '/avisos', { token: f.access_token })).s === 200);
const [, , edadF] = fila(f.id);
ok('/avisos NO actualiza ultimo_uso (edad >= 120 s)', Number(edadF) >= 120, `${edadF} s`);
const g = await login();
fijar(g.id, '31 minutes');
ok('/avisos con ultimo_uso hace 31 min → 401', (await req('GET', '/avisos', { token: g.access_token })).s === 401);
const [revG, motivoG] = fila(g.id);
ok("sesión revocada con motivo 'EXPIRADA'", revG === 't' && motivoG === 'EXPIRADA', `${revG}/${motivoG}`);
ok('el refresh de esa sesión → 401', (await req('POST', '/auth/refresh', { body: { refresh_token: g.refresh_token } })).s === 401);
ok('exactamente 1 fila de bitácora SESION_EXPIRADA_INACTIVIDAD (entidad sesion)',
  sql(`SELECT count(*) FROM bitacora WHERE accion='SESION_EXPIRADA_INACTIVIDAD' AND entidad='sesion' AND entidad_id='${g.id}'`) === '1');
console.log('--- 3b. Bitácora única también al expirar por petición normal y repetir');
ok('sesión a (caso 1): 1 fila de bitácora',
  sql(`SELECT count(*) FROM bitacora WHERE accion='SESION_EXPIRADA_INACTIVIDAD' AND entidad_id='${a.id}'`) === '1');
ok('sesión e (expirada vía refresh): bitácora = 1',
  sql(`SELECT count(*) FROM bitacora WHERE accion='SESION_EXPIRADA_INACTIVIDAD' AND entidad_id='${e.id}'`) === '1',
  sql(`SELECT count(*) FROM bitacora WHERE accion='SESION_EXPIRADA_INACTIVIDAD' AND entidad_id='${e.id}'`));

console.log('--- 4. El refresh no modifica ultimo_uso');
const h = await login();
fijar(h.id, '10 minutes');
ok('refresh → 200', (await req('POST', '/auth/refresh', { body: { refresh_token: h.refresh_token } })).s === 200);
const [, , edadH] = fila(h.id);
ok('ultimo_uso NO cambió (edad >= 600 s)', Number(edadH) >= 600, `${edadH} s`);

console.log(fallas ? `❌ ${fallas}` : '✅ todo pasó');
process.exit(fallas ? 1 : 0);
