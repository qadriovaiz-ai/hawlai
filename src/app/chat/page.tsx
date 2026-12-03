import MasterChatPage from '@/components/chat/MasterChatPage';
import { previewSettings } from '@/lib/previewIsolation.mjs';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function ChatPage() {
  const settings = previewSettings(process.env);
  if (!settings) notFound();
  if (settings.mode === 'local') return <MasterChatPage employeeDemo />;

  const user = (await headers()).get('x-hawl-preview-user');
  if (!user || !settings.users.includes(user)) notFound();
  const scope = createHash('sha256').update(user).digest('hex').slice(0, 24);
  return <MasterChatPage employeeDemo demoStorageScope={scope} />;
}
