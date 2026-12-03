export const testSupabaseOrigin = 'https://ufzoqxhudkcadaqrglsh.supabase.co';
export const testingBranch = 'wp00a-preview';
const testingProjectAlias = 'hawlai-ci-preview.vercel.app';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const disabledVariables = /(?:^|_)(?:SERVICE_ROLE|DATABASE_URL|POSTGRES|CRON|OPENAI|ANTHROPIC|GEMINI|RESEND|VAPI|TWILIO|ELEVENLABS|META|WHATSAPP|INSTAGRAM|STRIPE|RAZORPAY|GOOGLE_ADS|GOOGLE_CLIENT|GUPSHUP|SHOPIFY|WORDPRESS|VOYAGE|PERPLEXITY|BYPASS|ENCRYPTION_KEY|BROWSER_READ|PAGESPEED|RESELLERCLUB|PEXELS|RUNWAY|CANVA|PINTEREST|LINKEDIN|SNAPCHAT|ADMIN_SEED)(?:_|$)/;

/** @returns {{mode:'local'} | {mode:'hosted', users:string[], host:string} | null} */
export function previewSettings(env) {
  if (env.VERCEL === undefined && env.NODE_ENV === 'development' && env.HAWLAI_PREVIEW_LOCAL_FIXTURES === '1') {
    return { mode: 'local' };
  }
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== testingBranch ||
      env.VERCEL_PROJECT_PRODUCTION_URL !== testingProjectAlias || env.NEXT_PUBLIC_SUPABASE_URL !== testSupabaseOrigin ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '')) return null;

  const users = (env.HAWLAI_PREVIEW_USER_IDS ?? '').split(',').map(user => user.trim().toLowerCase());
  if (users.length !== 2 || new Set(users).size !== 2 || users.some(user => !uuid.test(user))) return null;
  const branchHost = env.VERCEL_BRANCH_URL ?? '';
  if (!/^hawlai-ci-preview-git-wp00a-preview-[a-z0-9-]+\.vercel\.app$/.test(branchHost) ||
      env.NEXT_PUBLIC_SITE_URL !== `https://${branchHost}` ||
      Object.entries(env).some(([key, value]) => disabledVariables.test(key) && Boolean(value?.trim()))) return null;

  return { mode: 'hosted', users, host: branchHost };
}

const publicAssets = new Set(['/favicon.ico', '/logo-icon.png', '/logo-full.png']);

export function previewRoute(settings, host, method, path) {
  if (!settings || (method !== 'GET' && method !== 'HEAD')) return 'deny';
  if (settings.mode === 'local' ? !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) : host !== settings.host) return 'deny';
  if (path.startsWith('/_next/static/') || publicAssets.has(path)) return 'asset';
  if (path === '/preview-login' && settings.mode === 'hosted') return 'login';
  if (path === '/' || path === '/chat') return 'employee';
  return 'deny';
}

export function previewContentSecurityPolicy(mode) {
  const connect = mode === 'hosted' ? ` 'self' ${testSupabaseOrigin}` : " 'self'";
  const script = mode === 'local' ? " 'self' 'unsafe-inline' 'unsafe-eval'" : " 'self' 'unsafe-inline'";
  return `default-src 'self'; connect-src${connect}; script-src${script}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;
}
