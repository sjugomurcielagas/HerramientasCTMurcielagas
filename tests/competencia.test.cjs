const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const competition = read('competencia/index.html');
const origin = 'http://ct.local';
const site = '/HerramientasCTMurcielagas/';
let browser;

before(async () => {
  const channel = process.env.PLAYWRIGHT_CHANNEL;
  browser = await chromium.launch({
    ...(channel && channel !== 'chromium' ? { channel } : {}),
    ...(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {}),
    headless: true
  });
});
after(async () => browser?.close());

async function fixture(html = competition) {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, serviceWorkers: 'block' });
  await page.addInitScript(() => {
    // Sesión sintética de la portada en este fixture aislado.
    localStorage.setItem('mrcl_auth', '1');
    localStorage.setItem('mrcl_auth_ts', String(Date.now()));
    localStorage.setItem('murcielapp.adminSession.v1', 'a'.repeat(64));
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin || !pathname.startsWith(site)) return route.abort();
    const file = pathname.slice(site.length);
    if (!file || file === 'index.html') return route.fulfill({ contentType: 'text/html', body: read('index.html') });
    if (file === 'competencia/') return route.fulfill({ contentType: 'text/html', body: html });
    if (file.startsWith('assets/config.js')) return route.fulfill({ contentType: 'text/javascript', body: read('assets/config.js') });
    if (/^assets\/[a-z0-9.-]+\.webp$/i.test(file)) return route.fulfill({ path: path.join(root, file) });
    return route.fulfill({ status: 404 });
  });
  return { page, errors };
}

test('la portada enlaza a Competencia y en móvil distingue el calendario de los plazos', async () => {
  const { page, errors } = await fixture();
  try {
    await page.goto(origin + site);
    await page.getByRole('link', { name: 'Abrir Competencia', exact: true }).click();
    assert.equal(page.url(), origin + site + 'competencia/');
    await page.getByRole('heading', { name: 'Competencia', exact: true }).waitFor();
    assert.match(await page.locator('#vencimientos').innerText(), /no hay fechas límite oficiales/);
    assert.equal(await page.getByText('Sin fecha oficial cargada', { exact: true }).count(), 6);
    assert.equal(await page.locator('article time').count(), 4);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    await page.getByRole('link', { name: /Herramientas del CT/ }).click();
    assert.equal(page.url(), origin + site);
  } finally { await page.close(); }
});

test('el vencimiento usa el día argentino y no el día UTC', async () => {
  const deadline = competition
    .replace('<li><strong>Confirmación de plaza e inscripción inicial', '<li data-deadline="2027-01-06"><strong>Confirmación de plaza e inscripción inicial')
    .replace('<li><strong>Inscripción nominal y cierre de nómina', '<li data-deadline="2027-01-05"><strong>Inscripción nominal y cierre de nómina');
  const { page, errors } = await fixture(deadline);
  try {
    await page.clock.setFixedTime(new Date('2027-01-07T01:30:00Z'));
    await page.goto(origin + site + 'competencia/');
    assert.match(await page.locator('#vencimientos').innerText(), /06\/01\/2027.*Juegos Mundiales IBSA/);
    assert.equal(await page.getByText('Vence hoy', { exact: true }).count(), 1);
    assert.equal(await page.getByText('Fecha vencida', { exact: true }).count(), 1);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
