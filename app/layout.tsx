import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Character Studio",
  description: "Your private character and motion studio.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
