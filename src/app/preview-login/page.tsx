'use client';

import { useState, type FormEvent } from 'react';
import { createClient } from '@/lib/supabase/client';

export default function PreviewLogin() {
  const [status, setStatus] = useState<'idle' | 'busy' | 'failed'>('idle');

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'busy') return;
    const fields = new FormData(event.currentTarget);
    setStatus('busy');
    try {
      const { error } = await createClient().auth.signInWithPassword({
        email: String(fields.get('email') ?? ''),
        password: String(fields.get('password') ?? ''),
      });
      if (!error) {
        window.location.replace('/chat');
        return;
      }
    } catch {
      // Keep provider responses and account details out of UI errors.
    }
    setStatus('failed');
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-[#fafbf7] p-5 text-[#24362c]">
      <form onSubmit={signIn} className="w-full max-w-sm space-y-5 rounded-2xl border border-[#dce6da] bg-white p-7">
        <header>
          <h1 className="text-2xl font-semibold">HawlAI test workspace</h1>
          <p className="mt-1 text-sm">Sign in with an assigned test account.</p>
        </header>
        <label className="block text-sm">Email
          <input name="email" type="email" autoComplete="username" required className="mt-1 block w-full rounded-lg border p-2" />
        </label>
        <label className="block text-sm">Password
          <input name="password" type="password" autoComplete="current-password" required className="mt-1 block w-full rounded-lg border p-2" />
        </label>
        <button type="submit" disabled={status === 'busy'} className="w-full rounded-lg bg-[#31513e] p-2 text-white">
          {status === 'busy' ? 'Signing in…' : 'Sign in'}
        </button>
        {status === 'failed' && <p role="alert" className="text-sm text-red-700">The test account could not sign in.</p>}
      </form>
    </main>
  );
}
