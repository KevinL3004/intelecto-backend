// Ayudante de las pruebas: agrega un libro con el buscador del punto de venta, como una persona
// (clic en el buscador, escribe y elige de la lista).
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Agrega un libro al alumno `n` (0 = primero).
 * - `texto`: lo que se escribe para filtrar (opcional).
 * - `filtro`: RegExp sobre el texto de la opción (p. ej. /\d+ disp\./ = con existencia).
 * - `k`: si no hay filtro, la posición en la lista (0 = primera).
 * Devuelve el texto de la opción elegida.
 */
export async function agregarLibro(p, n = 0, { texto = '', filtro = null, k = 0 } = {}) {
  const buscadores = await p.$$('input[aria-label="Agregar libro"]');
  if (!buscadores[n]) throw new Error(`No hay buscador de libros para el alumno ${n + 1}`);
  await buscadores[n].click();
  if (texto) await buscadores[n].type(texto);
  await espera(400);
  const opciones = await p.$$('[role="listbox"] [role="option"]');
  const textos = await Promise.all(opciones.map((o) => o.evaluate((e) => e.innerText)));
  const i = filtro ? textos.findIndex((t) => filtro.test(t)) : k;
  if (i < 0 || !opciones[i]) throw new Error(`Ningún libro para agregar (${texto || filtro || k})`);
  await opciones[i].evaluate((e) => e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  await p.keyboard.press('Escape');
  return textos[i];
}

/** Textos de las opciones del buscador del alumno `n` (lo abre y lo vuelve a cerrar). */
export async function opcionesLibros(p, n = 0, texto = '') {
  const b = (await p.$$('input[aria-label="Agregar libro"]'))[n];
  await b.click();
  if (texto) await b.type(texto);
  await espera(400);
  const r = await p.$$eval('[role="listbox"] [role="option"]', (os) => os.map((o) => o.innerText.replace(/\s+/g, ' ').trim()));
  await p.keyboard.press('Escape');
  return r;
}
