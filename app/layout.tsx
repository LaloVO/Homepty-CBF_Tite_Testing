import { Geist, Geist_Mono } from "next/font/google";
import Analitica from "./components/Analitica";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Sin título ni descripción aquí: esta raíz también sirve los sitios de clientes en su dominio (app/page.tsx), y cada página pone los
// suyos (el landing y los clientes en app/page.tsx, /plantillas, /personaliza).
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
        <Analitica />
      </body>
    </html>
  );
}
