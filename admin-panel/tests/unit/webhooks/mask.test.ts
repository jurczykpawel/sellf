/** @see src/lib/webhooks/mask.ts */
import { describe, it, expect } from 'vitest';
import { maskWebhookSecret } from '@/lib/webhooks/mask';

describe('maskWebhookSecret', () => {
  it('keeps the prefix and the last 4 characters of a whsec_ secret', () => {
    expect(maskWebhookSecret(`whsec_${'9'.repeat(28)}0179`)).toBe('whsec_…0179');
  });

  it('shows only the last 4 characters of a secret without a prefix', () => {
    expect(maskWebhookSecret(`${'9'.repeat(28)}0179`)).toBe('…0179');
  });

  it('shows no characters of a short secret', () => {
    expect(maskWebhookSecret('whsec_legacy')).toBe('whsec_…');
    expect(maskWebhookSecret('local-fixture')).toBe('…');
  });

  it('returns an empty string for a missing secret', () => {
    expect(maskWebhookSecret(undefined)).toBe('');
    expect(maskWebhookSecret(null)).toBe('');
    expect(maskWebhookSecret('')).toBe('');
  });
});

describe('webhook secret contract for API and MCP clients', () => {
  it('describes the masked reads and the one-time full value', async () => {
    const { buildOpenApiSpec } = await import('@/lib/api/openapi/spec');
    const { mcpOperations } = await import('@/lib/mcp/operations');
    const ops = mcpOperations(buildOpenApiSpec() as never);
    const describe = (id: string) => ops.find((op) => op.name === id)?.description ?? '';
    for (const id of ['list_webhooks', 'get_webhook', 'update_webhook']) expect(describe(id)).toContain('whsec_…a1b2');
    for (const id of ['create_webhook', 'rotate_webhook_secret']) expect(describe(id)).toMatch(/full .*secret.*once/);
  });
});
