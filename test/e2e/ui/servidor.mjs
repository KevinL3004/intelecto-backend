// Sirve el build del frontend en :4300 con las mismas cabeceras que Cloudflare (public/_headers)
// y la regla SPA (_redirects): así las pruebas ven la CSP real.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('./web/browser/', import.meta.url));
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2' };

// Cabeceras de la sección "/*" de _headers; la CSP permite además la API de prueba (:3000 → :3100).
const cabeceras = {};
let enGlobal = false;
for (const linea of fs.readFileSync(path.join(RAIZ, '_headers'), 'utf8').split('\n')) {
  if (/^\S/.test(linea)) enGlobal = linea.trim() === '/*';
  else if (enGlobal && linea.includes(':')) {
    const i = linea.indexOf(':');
    cabeceras[linea.slice(0, i).trim()] = linea.slice(i + 1).trim();
  }
}
if (cabeceras['Content-Security-Policy'])
  cabeceras['Content-Security-Policy'] = cabeceras['Content-Security-Policy']
    .replace(/connect-src ([^;]*);/, 'connect-src $1 http://localhost:3000 http://localhost:3100;')
    .replace(/;?\s*upgrade-insecure-requests/, '');
delete cabeceras['Strict-Transport-Security'];

http
  .createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let archivo = path.normalize(path.join(RAIZ, url));
    if (!archivo.startsWith(RAIZ) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory())
      archivo = path.join(RAIZ, 'index.html'); // regla SPA
    res.writeHead(200, { ...cabeceras, 'Content-Type': TIPOS[path.extname(archivo)] ?? 'application/octet-stream' });
    fs.createReadStream(archivo).pipe(res);
  })
  .listen(4300, () => console.log('web en 4300'));
