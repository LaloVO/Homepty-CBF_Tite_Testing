// Owner, entrada 195 (2026-12-22): el sitio ya no se cobra aparte; la appweb viene incluida desde el plan Asesor de $899 al mes, y en
// Agencia de $1,798 al mes. Son los montos de `plans.price_mxn_cents` en la Suite (89900 y 179800): si cambian allá, cambian aquí.
export const PRECIO_ASESOR = "$899";
export const PRECIO_AGENCIA = "$1,798";
/** Contratar y llegar al formulario de personalización empiezan en Mi sitio de la Suite. */
export const CREAR_APPWEB_URL = "https://app.homepty.com/my-site";

export default function PlanPrice() {
  return (
    <div className="price-offer" id="precio">
      <p className="price-headline">
        <span className="price-from">{"Desde"}</span>{" "}
        <span className="price-amount">{`${PRECIO_ASESOR} al mes,`}</span>{" "}
        <span className="price-terms">{"con tu sitio incluido"}</span>
      </p>
      <p className="price-plans">
        {`Es el plan Asesor. El plan Agencia, para equipos, es de ${PRECIO_AGENCIA} al mes y también incluye su sitio.`}
      </p>
      <div className="price-footer">
        <a href={CREAR_APPWEB_URL} className="btn-primary price-cta">
          {"Crear mi appweb "}
          <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"></path>
          </svg>
        </a>
        <small>{"Sin pagos aparte por tu sitio"}</small>
      </div>
    </div>
  );
}
