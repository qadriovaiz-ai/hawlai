import type { ReactNode } from 'react';

export default function ChatLayout({ children }: { children: ReactNode }) {
  return <main className="h-[100dvh] overflow-hidden bg-[#fafbf7]">{children}</main>;
}
