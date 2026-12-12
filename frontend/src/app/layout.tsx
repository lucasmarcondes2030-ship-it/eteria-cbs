import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono-eteria" });

export const metadata: Metadata = {
  title: "Eteria CBS",
  description: "Assistente da Reforma Tributária: CBS, IBS, Split Payment e simulação de notas fiscais.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${mono.variable}`}>
      <body className="min-h-dvh bg-obsidian font-sans antialiased">{children}</body>
    </html>
  );
}
