import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Song discovery",
  description: "Pick a song, say what you like about it, and find more of that.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
