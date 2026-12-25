import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "كاشير زجل",
  description: "كاشير إيفينت زجل على مخزون وفلوس مشتركين",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
