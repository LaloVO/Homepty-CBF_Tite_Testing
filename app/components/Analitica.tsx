"use client";

import { Analytics } from "@vercel/analytics/next";
import { urlParaAnalitica } from "@/lib/analitica";

/** La medición de visitas de siempre, sin el token de `/personaliza` (ver lib/analitica.ts). */
export default function Analitica() {
  return <Analytics beforeSend={(evento) => ({ ...evento, url: urlParaAnalitica(evento.url) })} />;
}
