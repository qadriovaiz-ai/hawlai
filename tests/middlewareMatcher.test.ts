import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import { config } from '@/middleware';

describe('Preview middleware matcher', () => {
  it('applies the isolation policy to callbacks, assets and every app route', () => {
    for (const url of ['/', '/chat', '/preview-login', '/api/webhooks/whatsapp', '/api/integrations/shopify/callback',
      '/api/autopilot/daily-run?group=signals', '/api/master-brain', '/_next/image', '/_next/static/chunk.js', '/logo-icon.png']) {
      expect(unstable_doesMiddlewareMatch({ config, url }), url).toBe(true);
    }
  });
});
