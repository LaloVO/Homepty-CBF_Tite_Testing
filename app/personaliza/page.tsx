import type { Metadata } from "next";
import { Manrope, Space_Grotesk } from "next/font/google";
import { ESTADOS_DEL_ENLACE, MI_SITIO_URL, datosIniciales, type EstadoDelEnlace } from "@/lib/personaliza";
import { abrirEnlace } from "@/lib/personaliza-server";
import { getTemplateBySlug, getTemplates } from "@/lib/templates";
import PersonalizaForm, { type Plantilla } from "./PersonalizaForm";
import styles from "./Personaliza.module.css";

export const dynamic = "force-dynamic";

// El enlace es la llave del formulario: la página no se indexa y no manda la URL (con su `?t=`) a otros sitios.
export const metadata: Metadata = {
  title: "Personaliza tu sitio | Homepty Sites",
  description: "El formulario para preparar tu sitio y tu primer meet de ajustes con Homepty.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const manrope = Manrope({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--personaliza-font-body", display: "swap" });
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], weight: ["500", "600"], variable: "--personaliza-font-display", display: "swap" });

/** Sólo lo que el selector de referencias muestra; las que la orden ya trae van primero aunque hoy no estén en el catálogo público. */
function catalogo(preelegidas: string[]): Plantilla[] {
  const visibles = getTemplates();
  const extra = preelegidas
    .filter((slug) => !visibles.some((t) => t.slug === slug))
    .map((slug) => getTemplateBySlug(slug) ?? { slug, name: slug, category: "", tagline: "Referencia que guardaste", demoUrl: null });
  return [...extra, ...visibles].map(({ slug, name, category, tagline, demoUrl }) => ({ slug, name, category, tagline, demoUrl }));
}

function Estado({ estado, token }: { estado: EstadoDelEnlace; token: string | null }) {
  const { titulo, texto, boton } = ESTADOS_DEL_ENLACE[estado];
  const reintentar = estado === "unavailable" && token;
  return (
    <section className={styles.state} aria-labelledby="estado-titulo">
      <p className={styles.eyebrow}>{"Personaliza tu sitio"}</p>
      <h1 id="estado-titulo" className={styles.stateTitle}>
        {titulo}
      </h1>
      <p className={styles.stateText}>{texto}</p>
      <div className={styles.stateActions}>
        {reintentar ? (
          <a className={styles.btnPrimary} href={`/personaliza?t=${encodeURIComponent(reintentar)}`}>
            {"Intentar de nuevo"}
          </a>
        ) : null}
        <a className={reintentar ? styles.btnSecondary : styles.btnPrimary} href={MI_SITIO_URL}>
          {boton}
        </a>
      </div>
    </section>
  );
}

/**
 * `/personaliza?t=<token>` (HPY-224, D12): el formulario de personalización del sitio incluido en el plan. Sin un enlace válido no se
 * pinta ningún dato de la orden ni de la cuenta: sólo el estado del enlace y el camino a Mi sitio para pedir otro.
 */
export default async function PersonalizaPage({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const { t } = await searchParams;
  const token = typeof t === "string" ? t : null;
  const enlace = await abrirEnlace(token);
  const inicial = enlace.ok ? datosIniciales(enlace.prellenado, enlace.planId) : null;

  return (
    <div className={`${styles.root} ${manrope.variable} ${spaceGrotesk.variable}`}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true"></span>
          <span>
            {"homepty "}
            <span className={styles.brandSub}>{"sites"}</span>
          </span>
        </div>
      </header>
      <main className={styles.shell}>
        {enlace.ok && inicial && token ? (
          <PersonalizaForm token={token} inicial={inicial} plantillas={catalogo(inicial.referenceSlugs)} />
        ) : (
          <Estado estado={enlace.ok ? "invalid" : enlace.estado} token={token} />
        )}
      </main>
    </div>
  );
}
