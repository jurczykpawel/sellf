import { saveIntegrationSettings } from './helpers/integration-settings';
import { test, expect, Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { acceptAllCookies } from './helpers/consent';
import { setAuthSession } from './helpers/admin-auth';
import pl from '@/messages/pl.json';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !ANON_KEY) {
  throw new Error('Missing Supabase env variables for testing');
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

test.describe('Currency API Configuration', () => {
  test.describe.configure({ mode: 'serial' });

  let adminEmail: string;
  const adminPassword = 'password123';
  let adminUserId: string;

  const loginAsAdmin = async (page: Page) => {
    await acceptAllCookies(page);

    await page.addInitScript(() => {
      const addStyle = () => {
        if (document.head) {
          const style = document.createElement('style');
          style.innerHTML = '#cc-main { display: none !important; }';
          document.head.appendChild(style);
        } else {
          setTimeout(addStyle, 10);
        }
      };
      addStyle();
    });

    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');

    await setAuthSession(page, adminEmail, adminPassword);

    await page.waitForTimeout(1000);
  };

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin, true);
    adminEmail = `test-currency-config-${crypto.randomUUID()}@example.com`;

    // Create admin user
    const { data: { user }, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
    });
    if (createError) throw createError;
    adminUserId = user!.id;

    await supabaseAdmin
      .from('admin_users')
      .insert({ user_id: user!.id });
  });

  test.afterAll(async () => {
    await restore?.();
    if (adminUserId) {
      await supabaseAdmin.from('admin_users').delete().eq('user_id', adminUserId);
      await supabaseAdmin.auth.admin.deleteUser(adminUserId);
    }
  });

  test.beforeEach(async () => {
    // Ensure the singleton row exists and reset to default ECB
    await supabaseAdmin
      .from('integrations_config')
      .upsert({
        id: 1,
        currency_api_provider: 'ecb',
        currency_api_key_encrypted: null,
        currency_api_key_iv: null,
        currency_api_key_tag: null,
        currency_api_enabled: true,
      }, { onConflict: 'id' });
  });

  test('should show currency settings in integrations page', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Look for Currency Settings heading
    const currencyHeading = page.locator('h2', { hasText: /Currency Exchange|Ustawienia Wymiany Walut/i });
    await expect(currencyHeading).toBeVisible({ timeout: 10000 });
  });

  test('should display ECB provider by default', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Find provider dropdown
    const providerSelect = page.locator('select#provider');
    await expect(providerSelect).toBeVisible({ timeout: 10000 });

    // Should be set to ECB by default
    const selectedValue = await providerSelect.inputValue();
    expect(selectedValue).toBe('ecb');
  });

  test('should save currency config to database', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Select ECB provider (doesn't need API key)
    const providerSelect = page.locator('select#provider');
    await providerSelect.selectOption('ecb');
    await page.waitForTimeout(500);

    // Click save button
    const saveButton = page.locator('button', { hasText: /^Save|^Zapisz/i });
    await saveButton.click();

    // Wait for success message
    const successMessage = page.locator('text=/saved|zapisano|successfully/i').first();
    await expect(successMessage).toBeVisible({ timeout: 10000 });

    // Wait a bit for database update
    await page.waitForTimeout(2000);

    // Verify in database
    const { data: config } = await supabaseAdmin
      .from('integrations_config')
      .select('currency_api_provider, currency_api_enabled')
      .eq('id', 1)
      .single();

    console.log('Config after save:', config);
    expect(config?.currency_api_provider).toBe('ecb');
    expect(config?.currency_api_enabled).toBe(true);
  });

  test('should require API key for exchangerate-api provider', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Select exchangerate-api provider
    const providerSelect = page.locator('select#provider');
    await providerSelect.selectOption('exchangerate-api');

    // Try to save without API key
    const saveButton = page.locator('button', { hasText: /^Save|^Zapisz/i });
    await saveButton.click();

    // Should show error toast about required API key
    const errorToast = page.locator('[data-sonner-toast]', { hasText: /API key is required|Klucz API jest wymagany/i });
    await expect(errorToast).toBeVisible({ timeout: 5000 });
  });

  test('should save and encrypt API key for exchangerate-api', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Select exchangerate-api provider
    const providerSelect = page.locator('select#provider');
    await providerSelect.selectOption('exchangerate-api');

    // Enter test API key
    const apiKeyInput = page.locator('input[type="password"]#currency-api-key');
    await apiKeyInput.fill('test_api_key_12345');

    // Save
    const saveButton = page.locator('button', { hasText: /^Save|^Zapisz/i });
    await saveButton.click();

    // Wait for success
    await expect(page.locator('text=/saved|zapisano/i')).toBeVisible({ timeout: 10000 });

    // Verify in database - key should be encrypted
    const { data: config } = await supabaseAdmin
      .from('integrations_config')
      .select('currency_api_provider, currency_api_key_encrypted, currency_api_key_iv, currency_api_key_tag, currency_api_enabled')
      .eq('id', 1)
      .single();

    expect(config?.currency_api_provider).toBe('exchangerate-api');
    expect(config?.currency_api_enabled).toBe(true);
    expect(typeof config?.currency_api_key_encrypted).toBe('string');
    expect((config?.currency_api_key_encrypted as string).length).toBeGreaterThan(0);
    expect(typeof config?.currency_api_key_iv).toBe('string');
    expect((config?.currency_api_key_iv as string).length).toBeGreaterThan(0);
    expect(typeof config?.currency_api_key_tag).toBe('string');
    expect((config?.currency_api_key_tag as string).length).toBeGreaterThan(0);

    // Encrypted key should NOT equal plain text
    expect(config?.currency_api_key_encrypted).not.toBe('test_api_key_12345');
  });

  test('should show config status (database vs env)', async ({ page }) => {
    // First save config via DB with a non-default provider
    const { error } = await supabaseAdmin
      .from('integrations_config')
      .update({
        currency_api_provider: 'exchangerate-api',
        currency_api_key_encrypted: 'test_encrypted',
        currency_api_key_iv: 'test_iv',
        currency_api_key_tag: 'test_tag',
        currency_api_enabled: true,
      })
      .eq('id', 1);

    expect(error).toBeNull();

    await loginAsAdmin(page);
    await page.goto('/pl/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.getByRole('button', { name: pl.integrations.tabs.currency, exact: true });
    await currencyTab.click();

    const envProvider = process.env.NEXT_PUBLIC_CURRENCY_PROVIDER || 'ecb';
    const status = pl.settings.currency.status;
    const description = envProvider === 'ecb'
      ? status.configuredDatabaseDescription
      : status.configuredBothDescription;
    await expect(page.getByText(description, { exact: true })).toBeVisible();
    await expect(page.locator('select#provider')).toHaveValue('exchangerate-api');
  });

  test('should delete currency config from database', async ({ page }) => {
    // First save config
    await supabaseAdmin
      .from('integrations_config')
      .update({
        currency_api_provider: 'ecb',
        currency_api_key_encrypted: 'encrypted_test',
        currency_api_key_iv: 'iv_test',
        currency_api_key_tag: 'tag_test',
        currency_api_enabled: true,
      })
      .eq('id', 1);

    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Click delete configuration button
    const deleteButton = page.locator('button', { hasText: /Delete Configuration|Usuń/i });
    await deleteButton.click();

    // Wait for modal and confirm deletion
    const confirmDeleteButton = page.locator('button', { hasText: /^Delete|^Usuń$/i }).last();
    await confirmDeleteButton.click();

    // Wait for success toast
    const successToast = page.locator('[data-sonner-toast]', { hasText: /deleted successfully|pomyślnie usunięty/i });
    await expect(successToast).toBeVisible({ timeout: 10000 });

    // Verify in database - should be reset
    const { data: config } = await supabaseAdmin
      .from('integrations_config')
      .select('currency_api_key_encrypted, currency_api_key_iv, currency_api_key_tag')
      .eq('id', 1)
      .single();

    expect(config?.currency_api_key_encrypted).toBeNull();
    expect(config?.currency_api_key_iv).toBeNull();
    expect(config?.currency_api_key_tag).toBeNull();
  });

  test('should change provider and update config', async ({ page }) => {
    // Start with exchangerate-api
    await supabaseAdmin
      .from('integrations_config')
      .update({
        currency_api_provider: 'exchangerate-api',
        currency_api_key_encrypted: 'test_encrypted',
        currency_api_key_iv: 'test_iv',
        currency_api_key_tag: 'test_tag',
        currency_api_enabled: true,
      })
      .eq('id', 1);

    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Change to ECB
    const providerSelect = page.locator('select#provider');
    await providerSelect.selectOption('ecb');

    // Save
    const saveButton = page.locator('button', { hasText: /^Save|^Zapisz/i });
    await saveButton.click();

    await expect(page.locator('text=/saved|zapisano/i')).toBeVisible({ timeout: 10000 });

    // Verify change
    const { data: config } = await supabaseAdmin
      .from('integrations_config')
      .select('currency_api_provider')
      .eq('id', 1)
      .single();

    expect(config?.currency_api_provider).toBe('ecb');
  });

  test('should preserve enabled state when changing provider', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/dashboard/integrations');
    await page.waitForLoadState('domcontentloaded');

    // Click on Currency tab
    const currencyTab = page.locator('button', { hasText: /Currency|Waluta/i });
    await currencyTab.click();
    await page.waitForTimeout(500);

    // Select ECB provider and save
    const providerSelect = page.locator('select#provider');
    await providerSelect.selectOption('ecb');

    const saveButton = page.locator('button', { hasText: /^Save|^Zapisz/i });
    await saveButton.click();
    // The save ends by reloading the stored provider into the form; an earlier change would be overwritten.
    await expect(page.locator('[data-sonner-toast]', { hasText: /saved|zapisan/i }).first()).toBeVisible({ timeout: 10000 });
    await expect(saveButton).toBeEnabled({ timeout: 10000 });

    // Change provider to exchangerate-api with API key
    await providerSelect.selectOption('exchangerate-api');

    // Enter API key
    const apiKeyInput = page.locator('input[type="password"]#currency-api-key');
    await apiKeyInput.fill('test_key_12345');

    await saveButton.click();

    // Verify enabled is still true
    await expect.poll(async () => {
      const { data } = await supabaseAdmin
        .from('integrations_config')
        .select('currency_api_enabled, currency_api_provider')
        .eq('id', 1)
        .single();
      return data;
    }, { timeout: 10000 }).toEqual({ currency_api_enabled: true, currency_api_provider: 'exchangerate-api' });
  });
});
