import { describe, expect, it } from 'vitest';
import { previewContentSecurityPolicy, previewRoute, previewSettings, testSupabaseOrigin } from '../src/lib/previewIsolation.mjs';

const hosted = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'wp00a-preview',
  VERCEL_PROJECT_PRODUCTION_URL: 'hawlai-ci-preview.vercel.app',
  VERCEL_BRANCH_URL: 'hawlai-ci-preview-git-wp00a-preview-test-team.vercel.app',
  NEXT_PUBLIC_SITE_URL: 'https://hawlai-ci-preview-git-wp00a-preview-test-team.vercel.app',
  NEXT_PUBLIC_SUPABASE_URL: testSupabaseOrigin, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_test',
  HAWLAI_PREVIEW_USER_IDS: '8a2ef919-41ac-49a4-972b-be64de997a01,8a2ef919-41ac-49a4-972b-be64de997a02',
};

describe('isolated employee Preview', () => {
  it('requires a separate Vercel project, the exact branch, and the test database', () => {
    expect(previewSettings(hosted)?.mode).toBe('hosted');
    expect(previewSettings({ ...hosted, VERCEL_ENV: 'production' })).toBeNull();
    expect(previewSettings({ ...hosted, VERCEL_PROJECT_PRODUCTION_URL: 'hawlai.online' })).toBeNull();
    expect(previewSettings({ ...hosted, VERCEL_GIT_COMMIT_REF: 'main' })).toBeNull();
    expect(previewSettings({ ...hosted, NEXT_PUBLIC_SUPABASE_URL: 'https://not-the-test-project.supabase.co' })).toBeNull();
  });

  it('rejects privileged and provider secrets, a wrong origin, and ambiguous test identities', () => {
    for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'POSTGRES_URL', 'CRON_SECRET', 'ANTHROPIC_API_KEY', 'META_WEBHOOK_VERIFY_TOKEN', 'GOOGLE_CLIENT_SECRET', 'ADMIN_SEED_SECRET']) {
      expect(previewSettings({ ...hosted, [key]: 'must-not-be-present' })).toBeNull();
    }
    expect(previewSettings({ ...hosted, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_secret_test' })).toBeNull();
    expect(previewSettings({ ...hosted, NEXT_PUBLIC_SITE_URL: 'https://hawlai.online' })).toBeNull();
    expect(previewSettings({ ...hosted, HAWLAI_PREVIEW_USER_IDS: '8a2ef919-41ac-49a4-972b-be64de997a01,8a2ef919-41ac-49a4-972b-be64de997a01' })).toBeNull();
  });

  it('allows only employee and login reads on the exact Preview alias', () => {
    const settings = previewSettings(hosted);
    const host = hosted.VERCEL_BRANCH_URL;
    expect(previewRoute(settings, host, 'GET', '/chat')).toBe('employee');
    expect(previewRoute(settings, host, 'HEAD', '/preview-login')).toBe('login');
    expect(previewRoute(settings, host, 'GET', '/_next/static/chunk.js')).toBe('asset');
    expect(previewRoute(settings, host, 'POST', '/chat')).toBe('deny');
    expect(previewRoute(settings, 'hawlai.online', 'GET', '/chat')).toBe('deny');
    for (const path of ['/api/master-brain', '/api/webhooks/whatsapp', '/api/autopilot/daily-run', '/api/approvals/1', '/_next/image', '/auth/signup', '/dashboard']) {
      expect(previewRoute(settings, host, 'GET', path)).toBe('deny');
    }
  });

  it('allows the local simulator only on loopback with a real development server', () => {
    const env = { NODE_ENV: 'development', HAWLAI_PREVIEW_LOCAL_FIXTURES: '1' };
    expect(previewSettings({ ...env, VERCEL: '1' })).toBeNull();
    expect(previewSettings({ ...env, NODE_ENV: 'production' })).toBeNull();
    expect(previewRoute(previewSettings(env), '127.0.0.1:3218', 'GET', '/chat')).toBe('employee');
    expect(previewRoute(previewSettings(env), 'example.test', 'GET', '/chat')).toBe('deny');
    expect(previewContentSecurityPolicy('local')).not.toContain('supabase.co');
    expect(previewContentSecurityPolicy('hosted')).toContain(`connect-src 'self' ${testSupabaseOrigin}`);
  });
});
