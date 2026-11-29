const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const space = { id: 1, nombre: 'Escenario Norte', tipo: 'escenario', zona: 'Norte', capacidad: 100, descripcion: 'Conciertos' };
const product = { id: 1, nombre: 'Camiseta', descripcion: 'Algodon', categoria: 'Ropa', precio: 20, stockDisponible: 3, habilitado: true };
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

async function boot(t, page, fetcher, prepare = () => {}) {
  const html = fs.readFileSync(path.join(root, 'view', `${page}.html`), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/' });
  await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
  const original = new Map();
  for (const [key, value] of Object.entries({ document: dom.window.document, FormData: dom.window.FormData, fetch: fetcher, obtenerSesion: () => ({ token: 'test-token' }) })) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new dom.window.Event('close'));
  };
  const file = require.resolve(path.join(root, 'view', `${page}.js`));
  t.after(() => {
    delete require.cache[file];
    dom.window.close();
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const doc = dom.window.document;
  const $ = selector => doc.querySelector(selector);
  const fire = (selector, type) => $(selector).dispatchEvent(new dom.window.Event(type, { bubbles: true, cancelable: true }));
  prepare($);
  delete require.cache[file];
  require(file);
  if (page === 'espacios') doc.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await settle();
  return { $, fire };
}

test('Espacios: listado, filtros, detalle, limpieza y reintento', async t => {
  const urls = [];
  const { $, fire } = await boot(t, 'espacios', async url => {
    urls.push(url);
    return response(url.endsWith('/1') ? space : [space]);
  });
  assert.equal($('.espacio-card h2').textContent, space.nombre);
  $('#nombre').value = 'Norte';
  fire('#espacios-form', 'submit');
  await settle();
  assert.match(urls.at(-1), /nombre=Norte/);
  $('.espacio-card button').click();
  await settle();
  assert.equal($('#detalle-titulo').textContent, space.nombre);
  assert.equal($('#espacio-detalle').open, true);
  $('#espacios-form').reset();
  await settle();
  assert.equal(new URL(urls.at(-1)).searchParams.has('nombre'), false);
  $('#reintentar').click();
  await settle();
  assert.equal($('#espacios-lista').getAttribute('aria-busy'), 'false');
});

test('Espacios: error de red y recuperacion', async t => {
  let fail = true;
  const { $, fire } = await boot(t, 'espacios', async () => {
    if (fail) throw new TypeError('Network error');
    return response([]);
  });
  assert.equal($('#reintentar').hidden, false);
  assert.equal($('#filtrar').disabled, false);
  fail = false;
  fire('#reintentar', 'click');
  await settle();
  assert.equal($('#reintentar').hidden, true);
  assert.match($('#espacios-feedback').textContent, /No hay espacios/);
});

test('Espacios: fallos inesperados en la carga inicial y en el formulario', async t => {
  const { $, fire } = await boot(t, 'espacios', async () => response([]), $ => {
    $('#espacios-form').reportValidity = () => { throw new Error('Validation API unavailable'); };
  });
  assert.match($('#espacios-feedback').textContent, /No se pudieron cargar/);
  assert.equal($('#reintentar').hidden, false);
  $('#reintentar').hidden = true;
  fire('#espacios-form', 'submit');
  await settle();
  assert.equal($('#reintentar').hidden, false);
});

test('Reservas: consulta de disponibilidad y confirmacion', async t => {
  let saved;
  const { $, fire } = await boot(t, 'espacios', async (url, options) => {
    if (url.includes('/disponibilidad?')) return response({ disponible: true });
    if (options.method === 'POST') {
      saved = JSON.parse(options.body);
      return response({ idReserva: 7, nombreEspacio: space.nombre, ...saved });
    }
    return response([space]);
  });
  $('.espacio-card button:last-child').click();
  $('#reserva-fecha').value = '2027-07-15';
  $('#reserva-inicio').value = '10:00';
  $('#reserva-fin').value = '11:00';
  fire('#reserva-form', 'input');
  $('#reserva-consultar').click();
  await settle();
  assert.equal($('#reserva-confirmar').disabled, false);
  fire('#reserva-form', 'submit');
  await settle();
  assert.equal(saved.horaInicio, '10:00');
  assert.match($('#reserva-feedback').textContent, /Reserva #7 confirmada/);
  assert.equal($('#reserva-franja').disabled, true);
  $('#reserva-cerrar').click();
  assert.equal($('#espacio-reserva').open, false);
});

test('Reservas: el formulario informa de un fallo inesperado', async t => {
  const { $, fire } = await boot(t, 'espacios', async () => response([space]));
  $('.espacio-card button:last-child').click();
  $('#reserva-confirmar').disabled = false;
  $('#reserva-form').reportValidity = () => { throw new Error('Validation API unavailable'); };
  fire('#reserva-form', 'submit');
  await settle();
  assert.match($('#reserva-feedback').textContent, /No se pudo completar la reserva/);
});

test('Merchandising: catalogo, busqueda, precio y detalle actualizado', async t => {
  const { $, fire } = await boot(t, 'merchandising', async url => response(url.endsWith('/1') ? { ...product, stockDisponible: 2 } : [product]));
  assert.equal($('.product-card h3').textContent, product.nombre);
  assert.match($('.price').textContent, /20/);
  $('.product-card button').click();
  await settle();
  assert.equal($('#detail-name').textContent, product.nombre);
  assert.match($('#detail-availability').textContent, /2 unidades/);
  $('#close-dialog').click();
  assert.equal($('#product-dialog').open, false);
  $('#product-search').value = 'no-existe';
  fire('#product-search', 'input');
  assert.equal($('#product-grid').children.length, 0);
  assert.match($('#catalog-status').textContent, /No hay productos/);
});

test('Merchandising: error de servidor y reintento', async t => {
  let fail = true;
  const { $, fire } = await boot(t, 'merchandising', async () => fail ? response({ mensaje: 'Error' }, 500) : response([product]));
  assert.equal($('#catalog-status').classList.contains('error'), true);
  assert.equal($('#catalog-status + button').textContent, 'Reintentar');
  assert.equal($('#catalog-status + button').disabled, false);
  fail = false;
  fire('#catalog-status + button', 'click');
  await settle();
  assert.equal($('#catalog-status').classList.contains('error'), false);
  assert.equal($('.product-card h3').textContent, product.nombre);
});

test('Merchandising: fallo de interfaz durante la carga inicial', async t => {
  const { $ } = await boot(t, 'merchandising', async () => response([]), $ => {
    $('#product-grid').replaceChildren = () => { throw new Error('Rendering unavailable'); };
  });
  assert.match($('#catalog-status').textContent, /No se pudo cargar el/);
  assert.equal($('#catalog-status').classList.contains('error'), true);
  assert.equal($('#catalog-status + button').textContent, 'Reintentar');
  assert.equal($('#catalog-status + button').disabled, false);
});

test('Merchandising: agotados y disponibilidad sin confirmar', async t => {
  const { $ } = await boot(t, 'merchandising', async () => response([
    { ...product, stockDisponible: 0 },
    { ...product, id: 2, stockDisponible: null },
    { ...product, id: 3, disponible: false },
    { ...product, id: 4, habilitado: false }
  ]));
  assert.equal($('#product-grid').children.length, 3);
  assert.match($('.agotado .availability').textContent, /Sin existencias/);
  assert.match($('.sin-confirmar .availability').textContent, /no confirmada/);
  assert.match($('#catalog-status').textContent, /No hay productos disponibles/);
});

test('Merchandising: si falla el detalle no muestra stock antiguo como confirmado', async t => {
  const { $ } = await boot(t, 'merchandising', async url => {
    if (url.endsWith('/1')) throw new TypeError('Network error');
    return response([product]);
  });
  $('.product-card button').click();
  await settle();
  assert.match($('#detail-availability').textContent, /No se pudo confirmar/);
  assert.equal($('#detail-availability').classList.contains('sin-confirmar'), true);
  assert.equal($('.product-card').classList.contains('sin-confirmar'), true);
});
