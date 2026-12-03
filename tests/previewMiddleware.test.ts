import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { testSupabaseOrigin } from '@/lib/previewIsolation.mjs';

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser } }) }));

const approved = '8a2ef919-41ac-49a4-972b-be64de997a01';
const second = '8a2ef919-41ac-49a4-972b-be64de997a02';
const host = 'hawlai-ci-preview-git-wp00a-preview-test-team.vercel.app';

function setup() {
  const env = {
    VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'wp00a-preview',
    VERCEL_PROJECT_PRODUCTION_URL: 'hawlai-ci-preview.vercel.app', VERCEL_BRANCH_URL: host,
    NEXT_PUBLIC_SITE_URL: `https://${host}`, NEXT_PUBLIC_SUPABASE_URL: testSupabaseOrigin,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_test', HAWLAI_PREVIEW_USER_IDS: `${approved},${second}`,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

const request = (path: string, suppliedId = approved) => new NextRequest(`https://${host}${path}`, {
  headers: { host, 'x-hawl-preview-user': suppliedId },
});

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe('hosted Preview admission', () => {
  it('ignores a forged fixture identity and redirects unauthenticated callers', async () => {
    setup();
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await middleware(request('/chat'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('/preview-login');
  });

  it('forwards the verified synthetic identity in place of a supplied header', async () => {
    setup();
    getUser.mockResolvedValue({ data: { user: { id: approved } }, error: null });
    const res = await middleware(request('/chat', second));
    expect(res.headers.get('x-middleware-request-x-hawl-preview-user')).toBe(approved);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('serves a denial for provider entry points before contacting Auth', async () => {
    setup();
    expect((await middleware(request('/api/master-brain'))).status).toBe(404);
    expect(getUser).not.toHaveBeenCalled();
  });
});
