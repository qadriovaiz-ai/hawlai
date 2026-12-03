import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HawlAI test workspace",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
