import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/api/cbf/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET,POST,OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Authorization,Content-Type" },
        ],
      },
      // HPY-224: el enlace del formulario de personalización es su llave (`?t=`). El <meta name="referrer"> de la página llega después
      // de sus hojas, precargas y scripts, que salían con la URL completa (y el token) como Referer; la cabecera rige desde la primera
      // petición, también para las propias (revisión independiente de CBF, hallazgo 6).
      {
        source: "/personaliza",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
