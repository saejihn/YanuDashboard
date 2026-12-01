import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "YanuDashboard",
  description:
    "Single-creator Reels studio for YouTube Shorts, Instagram Reels, Facebook Reels, and TikTok",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#141415] text-[#ededed] antialiased">
        {children}
      </body>
    </html>
  );
}
