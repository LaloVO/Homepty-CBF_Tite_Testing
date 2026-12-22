/**
 * HPY-224: Vercel Web Analytics manda la URL completa de cada página, con su query. En `/personaliza` la query es `?t=<token>`, el
 * enlace de un solo uso que abre el formulario de una orden: no sale de CBF. Las demás páginas conservan su query (campañas, referencias).
 * Si la URL no se puede leer, sale sin query ni fragmento.
 */
export function urlParaAnalitica(url: string): string {
  try {
    const u = new URL(url);
    if (u.pathname === "/personaliza" || u.pathname.startsWith("/personaliza/")) {
      u.search = "";
      u.hash = "";
    }
    return u.toString();
  } catch {
    return url.replace(/[?#].*$/, "");
  }
}
