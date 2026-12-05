import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { CaptureSessionProvider } from "@/features/session/capture-session-provider";
import "./globals.css";
import "./library-motion.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "찰칵",
  description: "레퍼런스 사진을 고르고 포즈와 구도를 따라 찍으세요.",
};

export const viewport: Viewport = { viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <CaptureSessionProvider>{children}</CaptureSessionProvider>
      </body>
    </html>
  );
}
