import { createServerClient, type SetAllCookies } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { previewContentSecurityPolicy, previewRoute, previewSettings, testSupabaseOrigin } from '@/lib/previewIsolation.mjs';

export async function middleware(request: NextRequest) {
  const settings = previewSettings(process.env);
  const path = request.nextUrl.pathname;
  const route = previewRoute(settings, request.headers.get('host') ?? '', request.method, path);
  if (!settings || route === 'deny') return new NextResponse('Not found', { status: 404 });

  function secured(response: NextResponse) {
    response.headers.set('Content-Security-Policy', previewContentSecurityPolicy(settings!.mode));
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  }

  if (route === 'asset' || route === 'login') return secured(NextResponse.next());
  if (settings.mode === 'local') return secured(path === '/' ? new NextResponse(null, { status: 307, headers: { Location: '/chat' } }) : NextResponse.next());

  const cookieUpdates: Parameters<SetAllCookies>[0] = [];
  const auth = createServerClient(testSupabaseOrigin, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: ((updates) => {
        for (const update of updates) {
          request.cookies.set(update.name, update.value);
          cookieUpdates.push(update);
        }
      }) satisfies SetAllCookies,
    },
  });
  const { data: { user }, error } = await auth.auth.getUser().catch(() => ({ data: { user: null }, error: true }));
  let response;
  if (error || !user || !settings.users.includes(user.id.toLowerCase())) {
    response = new NextResponse(null, { status: 307, headers: { Location: '/preview-login' } });
  } else if (path === '/') {
    response = new NextResponse(null, { status: 307, headers: { Location: '/chat' } });
  } else {
    const headers = new Headers(request.headers);
    headers.set('x-hawl-preview-user', user.id.toLowerCase());
    response = NextResponse.next({ request: { headers } });
  }
  for (const { name, value, options } of cookieUpdates) response.cookies.set(name, value, options);
  return secured(response);
}

export const config = { runtime: 'nodejs', matcher: '/:path*' };
