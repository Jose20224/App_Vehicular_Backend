import { expect, test, type Page } from '@playwright/test';
const user = {
  id: '018bcfe5-6800-7abc-8def-0123456789ab',
  display_name: 'Ana Pérez',
  phone: null,
  email: 'ana@example.com',
  role: 'user',
};
async function prepare(page: Page) {
  const writes: Record<string, unknown>[] = [];
  let vehicles: Record<string, unknown>[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    let data: unknown = {};
    if (path === '/catalogs/vehicle-brands') {
      data = { items: [{ id: 'brand-toyota', name: 'Toyota' }], count: 1 };
    } else if (path === '/catalogs/vehicle-models') {
      data = {
        items: [{
          id: 'model-hilux',
          name: 'Hilux',
          brand_id: 'brand-toyota',
          vehicle_category: 'automobile',
        }],
        count: 1,
      };
    } else if (path === '/auth/email/login')
      data = {
        tokens: { access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 },
        is_new_user: false,
        user,
      };
    else if (path === '/auth/logout') data = {};
    else if (path === '/vehicles' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push(body);
      vehicles.push({ ...body, alias: body.nickname });
      data = vehicles.at(-1);
    } else if (path === '/vehicles') data = { items: vehicles, count: vehicles.length };
    else {
      await route.fulfill({
        status: 500,
        json: { code: 'TEST_UNEXPECTED_ENDPOINT', message: `Unexpected ${req.method()} ${path}` },
      });
      return;
    }
    await route.fulfill({ json: data });
  });
  return writes;
}
async function login(page: Page) {
  await page.goto('/#/bienvenida');
  await page.getByRole('link', { name: /Comenzar/ }).click();
  await page.getByLabel('Correo electrónico').fill('ana@example.com');
  await page.getByLabel('Contraseña').fill('Prueba123!');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Tu vehículo, al día' })).toBeVisible();
}
test('welcome, email login and mobile empty dashboard', async ({ page }) => {
  await prepare(page);
  await login(page);
  await expect(page.getByRole('heading', { name: 'Aquí comienza tu garaje' })).toBeVisible();
  await page.screenshot({ path: 'test-results/dashboard-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('creates a vehicle with a v7 id and actual DTO fields', async ({ page }) => {
  const writes = await prepare(page);
  await login(page);
  await page.getByRole('link', { name: 'Registrar mi primer vehículo' }).click();
  await page.getByLabel('Placa', { exact: true }).fill('M123456');
  const brandSelect = page.locator('select[name="brand_id"]');
  await expect(brandSelect.locator('option[value="brand-toyota"]')).toHaveCount(1);
  await brandSelect.selectOption('brand-toyota');
  const modelSelect = page.locator('select[name="model_id"]');
  await expect(modelSelect.locator('option[value="model-hilux"]')).toHaveCount(1);
  await modelSelect.selectOption('model-hilux');
  await page.getByRole('button', { name: 'Registrar vehículo' }).click();
  await expect(page.getByRole('heading', { name: 'Toyota Hilux', exact: true })).toBeVisible();
  expect(writes[0]).toMatchObject({
    id: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-7/),
    plate: 'M123456',
    brand: 'Toyota',
    model: 'Hilux',
    brand_id: 'brand-toyota',
    model_id: 'model-hilux',
    vehicle_type: 'automobile',
  });
});
test('logout purges private state and protected routes redirect', async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.getByRole('link', { name: 'Mi cuenta', exact: true }).click();
  await page.getByRole('button', { name: 'Cerrar sesión y borrar datos de la sesión' }).click();
  await expect(page.getByRole('heading', { name: /Tu auto/ })).toBeVisible();
  await page.goto('/#/inicio');
  await expect(page.getByRole('heading', { name: /Tu auto/ })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-access');
});
test('shows a useful API connection error', async ({ page }) => {
  await prepare(page);
  await page.route('**/api/v1/auth/email/login', (route) => route.abort());
  await page.goto('/#/ingresar');
  await page.getByLabel('Correo electrónico').fill('ana@example.com');
  await page.getByLabel('Contraseña').fill('Prueba123!');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('alert')).toContainText('No se pudo conectar con el servidor');
});
