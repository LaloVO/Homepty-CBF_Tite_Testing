"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  ACEPTA_ARCHIVOS,
  ESTADOS_DEL_ENLACE,
  MAX_COLORES,
  MAX_REFERENCIAS,
  MI_SITIO_URL,
  TAMANOS_DE_EQUIPO,
  TIPOS_DE_PROYECTO,
  esEstadoDelEnlace,
  intakeDelFormulario,
  leerFormulario,
  leerPedidoDeArchivo,
  type DatosIniciales,
  type ErroresPorCampo,
} from "@/lib/personaliza";
import styles from "./Personaliza.module.css";

/** Lo que el selector de referencias necesita de cada plantilla del catálogo (`lib/templates.ts`). */
export type Plantilla = { slug: string; name: string; category: string; tagline: string; demoUrl: string | null };

type Archivo = { id: number; nombre: string; estado: "subiendo" | "listo" | "error"; ruta?: string; error?: string };
type Resultado = { tipo: "listo" } | { tipo: "enlace"; estado: "invalid" | "used" | "expired" };

// El orden del asistente de junio (cf05a66): tipo, referencias, marca, negocio, visión y contacto (aquí, con el primer meet).
const PASOS = [
  { titulo: "¿Qué tipo de proyecto es?", corto: "Tipo de proyecto" },
  { titulo: "Referencias visuales", corto: "Referencias" },
  { titulo: "Tu marca", corto: "Tu marca" },
  { titulo: "Tu negocio", corto: "Tu negocio" },
  { titulo: "Tu visión", corto: "Tu visión" },
  { titulo: "Contacto y primer meet", corto: "Contacto" },
] as const;
const ULTIMO = PASOS.length - 1;

/** El paso de cada campo, para llevar a la persona al primer error. */
function pasoDelCampo(campo: string): number {
  if (campo === "project_type") return 0;
  if (campo === "reference_slugs") return 1;
  if (campo.startsWith("brand.")) return 2;
  if (campo.startsWith("business.")) return 3;
  if (campo === "vision") return 4;
  if (campo.startsWith("contact.") || campo.startsWith("meet.")) return 5;
  return -1;
}

const idDelCampo = (campo: string) => `campo-${campo.replace(/\./g, "-")}`;

const CATEGORIAS: Record<string, string> = {
  "luxury-real-estate": "Lujo",
  agency: "Agencia",
  broker: "Broker",
  developer: "Desarrollador",
};

const COLORES_SUGERIDOS = ["#0F172A", "#1E40AF", "#7C3AED", "#B45309", "#065F46", "#9F1239"];

/** `www.algo.com` y `http://` se vuelven `https://`: es lo que acepta `site_intake_submit` para un enlace de referencia. */
function normalizarEnlace(valor: string): string | null {
  let s = valor.trim();
  if (!s) return null;
  if (/^http:\/\//i.test(s)) s = `https://${s.slice(7)}`;
  else if (/^https:\/\//i.test(s)) s = `https://${s.slice(8)}`;
  else s = `https://${s.replace(/^\/+/, "")}`;
  try {
    if (!new URL(s).hostname.includes(".")) return null;
  } catch {
    return null;
  }
  return [...s].length <= 500 ? s : null;
}

function normalizarColor(valor: string): string | null {
  let s = valor.trim();
  if (!s.startsWith("#")) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/i.test(s)) s = `#${[...s.slice(1)].map((c) => c + c).join("")}`;
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : null;
}

function Campo({
  campo,
  etiqueta,
  opcional,
  ayuda,
  errores,
  children,
}: {
  campo: string;
  etiqueta: string;
  opcional?: boolean;
  ayuda?: string;
  errores: ErroresPorCampo;
  children: ReactNode;
}) {
  const id = idDelCampo(campo);
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {etiqueta}
        {opcional ? <span className={styles.optional}>{" (opcional)"}</span> : <span className={styles.required}>{" (obligatorio)"}</span>}
      </label>
      {children}
      {ayuda ? (
        <p id={`${id}-ayuda`} className={styles.help}>
          {ayuda}
        </p>
      ) : null}
      {errores[campo] ? (
        <p id={`${id}-error`} className={styles.error}>
          {errores[campo]}
        </p>
      ) : null}
    </div>
  );
}

/** Los atributos de accesibilidad de un control con su ayuda y su error. */
function describir(campo: string, errores: ErroresPorCampo, conAyuda = false) {
  const id = idDelCampo(campo);
  const descritoPor = [conAyuda ? `${id}-ayuda` : "", errores[campo] ? `${id}-error` : ""].filter(Boolean).join(" ");
  return { id, "aria-invalid": errores[campo] ? true : undefined, "aria-describedby": descritoPor || undefined };
}

export default function PersonalizaForm({
  token,
  inicial,
  plantillas,
}: {
  token: string;
  inicial: DatosIniciales;
  plantillas: Plantilla[];
}) {
  const [paso, setPaso] = useState(0);
  const [tipo, setTipo] = useState(inicial.projectType);
  const [referencias, setReferencias] = useState<string[]>(inicial.referenceSlugs);
  const [categoria, setCategoria] = useState("todas");
  const [sitio, setSitio] = useState("");
  const [instagram, setInstagram] = useState("");
  const [logo, setLogo] = useState<Archivo | null>(null);
  const [colores, setColores] = useState<string[]>([]);
  const [colorNuevo, setColorNuevo] = useState("#0B5FFF");
  const [enlaces, setEnlaces] = useState<string[]>([]);
  const [enlaceNuevo, setEnlaceNuevo] = useState("");
  const [archivos, setArchivos] = useState<Archivo[]>([]);
  const [negocio, setNegocio] = useState({
    company_name: inicial.companyName,
    location: inicial.location,
    services: inicial.services,
    team_size: "",
  });
  const [vision, setVision] = useState("");
  const [contacto, setContacto] = useState({ ...inicial.contact, whatsapp: "" });
  const [disponibilidad, setDisponibilidad] = useState("");
  const [errores, setErrores] = useState<ErroresPorCampo>({});
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [cambios, setCambios] = useState(false);
  const [saltos, setSaltos] = useState(0);
  const enfocar = useRef<string | null>(null);
  const siguienteId = useRef(1);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const estadoRef = useRef<HTMLHeadingElement>(null);

  const subiendo = logo?.estado === "subiendo" || archivos.some((a) => a.estado === "subiendo");

  // Salir con cambios sin enviar pregunta antes (el navegador muestra su propio aviso).
  useEffect(() => {
    if (!cambios || resultado) return;
    const avisar = (evento: BeforeUnloadEvent) => {
      evento.preventDefault();
      evento.returnValue = "";
    };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [cambios, resultado]);

  // Al cambiar de paso, el foco va a su título (o al primer campo con error), para teclado y lector de pantalla.
  useEffect(() => {
    if (saltos === 0) return;
    const campo = enfocar.current ? document.getElementById(idDelCampo(enfocar.current)) : null;
    (campo ?? tituloRef.current)?.focus();
    enfocar.current = null;
  }, [saltos]);

  useEffect(() => {
    if (resultado) estadoRef.current?.focus();
  }, [resultado]);

  const marcar = () => setCambios(true);

  function moverFoco(destino: number, campo: string | null) {
    setPaso(destino);
    enfocar.current = campo;
    setSaltos((n) => n + 1);
  }

  function armarIntake() {
    return intakeDelFormulario({
      tipo,
      referencias,
      sitio,
      instagram,
      logo,
      colores,
      enlaces,
      archivos,
      negocio,
      vision,
      contacto,
      disponibilidad,
    });
  }

  /** Muestra los errores, dice cuántos son y lleva al paso del primero. */
  function mostrarErrores(nuevos: ErroresPorCampo) {
    setErrores(nuevos);
    const campos = Object.keys(nuevos);
    const primero = campos.filter((c) => pasoDelCampo(c) >= 0).sort((a, b) => pasoDelCampo(a) - pasoDelCampo(b))[0];
    if (nuevos.formulario) setAviso(nuevos.formulario);
    else setAviso(campos.length === 1 ? "Revisa el campo marcado." : `Revisa los ${campos.length} campos marcados.`);
    if (primero) moverFoco(pasoDelCampo(primero), primero);
  }

  function irA(destino: number) {
    setAviso(null);
    moverFoco(destino, null);
  }

  /** Revisa sólo el paso actual: los demás se revisan al enviar. */
  function continuar() {
    const leido = leerFormulario(armarIntake());
    const todos = leido.ok ? {} : leido.errores;
    const deOtrosPasos = Object.fromEntries(Object.entries(errores).filter(([c]) => pasoDelCampo(c) !== paso));
    const delPaso = Object.fromEntries(Object.entries(todos).filter(([c]) => pasoDelCampo(c) === paso));
    const campos = Object.keys(delPaso);
    setErrores({ ...deOtrosPasos, ...delPaso });
    if (campos.length > 0) {
      setAviso(campos.length === 1 ? "Revisa el campo marcado." : `Revisa los ${campos.length} campos marcados.`);
      moverFoco(paso, campos[0]);
      return;
    }
    irA(Math.min(paso + 1, ULTIMO));
  }

  async function enviar() {
    if (subiendo) {
      setAviso("Espera a que terminen de subir tus archivos.");
      return;
    }
    const leido = leerFormulario(armarIntake());
    if (!leido.ok) {
      mostrarErrores(leido.errores);
      return;
    }
    setEnviando(true);
    setAviso(null);
    try {
      const respuesta = await fetch("/api/personaliza", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, intake: leido.intake }),
      });
      const cuerpo = await respuesta.json().catch(() => ({}));
      if (respuesta.ok && cuerpo.ok === true) {
        setResultado({ tipo: "listo" });
        return;
      }
      if (cuerpo.fields && typeof cuerpo.fields === "object") {
        mostrarErrores(cuerpo.fields as ErroresPorCampo);
        return;
      }
      if (esEstadoDelEnlace(cuerpo.link)) {
        setResultado({ tipo: "enlace", estado: cuerpo.link });
        return;
      }
      setAviso(typeof cuerpo.error === "string" ? cuerpo.error : "No pudimos enviar tu información. Intenta de nuevo en unos minutos.");
    } catch {
      setAviso("No pudimos enviar tu información. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setEnviando(false);
    }
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (paso < ULTIMO) continuar();
    else void enviar();
  }

  /** Pide el permiso a CBF, sube el archivo directo al bucket con la URL firmada y guarda su ruta. */
  async function subir(archivo: File, alCambiar: (cambio: Archivo) => void) {
    const id = siguienteId.current++;
    const base = { id, nombre: archivo.name };
    const pedido = leerPedidoDeArchivo({ file_name: archivo.name, content_type: archivo.type, size: archivo.size });
    if (!pedido.ok) {
      alCambiar({ ...base, estado: "error", error: pedido.error });
      return;
    }
    alCambiar({ ...base, estado: "subiendo" });
    marcar();
    try {
      const permiso = await fetch("/api/personaliza/subidas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, file_name: archivo.name, content_type: pedido.tipo, size: archivo.size }),
      });
      const cuerpo = await permiso.json().catch(() => ({}));
      if (!permiso.ok || cuerpo.ok !== true) {
        if (esEstadoDelEnlace(cuerpo.link)) setResultado({ tipo: "enlace", estado: cuerpo.link });
        alCambiar({ ...base, estado: "error", error: typeof cuerpo.error === "string" ? cuerpo.error : "No pudimos subir este archivo." });
        return;
      }
      const subida = await fetch(cuerpo.upload_url, { method: "PUT", headers: { "Content-Type": cuerpo.content_type }, body: archivo });
      if (!subida.ok) {
        alCambiar({ ...base, estado: "error", error: "No pudimos subir este archivo. Intenta de nuevo." });
        return;
      }
      alCambiar({ ...base, estado: "listo", ruta: cuerpo.path });
    } catch {
      alCambiar({ ...base, estado: "error", error: "No pudimos subir este archivo. Revisa tu conexión e intenta de nuevo." });
    }
  }

  function subirLogo(lista: FileList | null) {
    const archivo = lista?.[0];
    if (!archivo) return;
    void subir(archivo, (cambio) => setLogo((actual) => (actual && actual.id > cambio.id ? actual : cambio)));
  }

  function subirReferencias(lista: FileList | null) {
    const nuevos = Array.from(lista ?? []);
    const espacio = MAX_REFERENCIAS - archivos.filter((a) => a.estado !== "error").length;
    if (nuevos.length > espacio) setAviso(`Puedes adjuntar hasta ${MAX_REFERENCIAS} archivos de referencia.`);
    for (const archivo of nuevos.slice(0, Math.max(espacio, 0))) {
      void subir(archivo, (cambio) =>
        setArchivos((actuales) =>
          actuales.some((a) => a.id === cambio.id) ? actuales.map((a) => (a.id === cambio.id ? cambio : a)) : [...actuales, cambio],
        ),
      );
    }
  }

  /** Quita el error de un campo cuando la persona lo corrige. */
  const sinError = (campo: string) =>
    setErrores((actuales) => Object.fromEntries(Object.entries(actuales).filter(([c]) => c !== campo)));

  function agregarColor() {
    const color = normalizarColor(colorNuevo);
    if (!color) {
      setErrores((e) => ({ ...e, "brand.colors": "Escribe el color como #RRGGBB, por ejemplo #0B5FFF." }));
      return;
    }
    if (colores.length >= MAX_COLORES) {
      setErrores((e) => ({ ...e, "brand.colors": `Puedes elegir hasta ${MAX_COLORES} colores.` }));
      return;
    }
    sinError("brand.colors");
    if (!colores.includes(color)) setColores([...colores, color]);
    marcar();
  }

  function alternarColor(color: string) {
    marcar();
    if (colores.includes(color)) setColores(colores.filter((c) => c !== color));
    else if (colores.length < MAX_COLORES) setColores([...colores, color]);
  }

  function agregarEnlace() {
    const enlace = normalizarEnlace(enlaceNuevo);
    if (!enlace) {
      setErrores((e) => ({ ...e, "brand.reference_urls": "Escribe un enlace completo, por ejemplo www.sitioquetegusta.com." }));
      return;
    }
    if (enlaces.length >= MAX_REFERENCIAS) {
      setErrores((e) => ({ ...e, "brand.reference_urls": `Puedes agregar hasta ${MAX_REFERENCIAS} enlaces.` }));
      return;
    }
    sinError("brand.reference_urls");
    if (!enlaces.includes(enlace)) setEnlaces([...enlaces, enlace]);
    setEnlaceNuevo("");
    marcar();
  }

  const conEnter = (accion: () => void) => (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      accion();
    }
  };

  function alternarReferencia(slug: string) {
    marcar();
    if (referencias.includes(slug)) setReferencias(referencias.filter((s) => s !== slug));
    else if (referencias.length < MAX_REFERENCIAS) setReferencias([...referencias, slug]);
  }

  if (resultado?.tipo === "listo") {
    return (
      <section className={styles.state} aria-labelledby="listo-titulo">
        <span className={styles.doneMark} aria-hidden="true"></span>
        <h1 id="listo-titulo" className={styles.stateTitle} tabIndex={-1} ref={estadoRef}>
          {"¡Listo! Recibimos tu información."}
        </h1>
        <p className={styles.stateText}>{"El equipo de Homepty te contactará para agendar tu primer meet de ajustes."}</p>
        <div className={styles.stateActions}>
          <a className={styles.btnPrimary} href={MI_SITIO_URL}>
            {"Volver a Homepty"}
          </a>
        </div>
      </section>
    );
  }

  if (resultado?.tipo === "enlace") {
    const { titulo, texto, boton } = ESTADOS_DEL_ENLACE[resultado.estado];
    return (
      <section className={styles.state} aria-labelledby="enlace-titulo">
        <h1 id="enlace-titulo" className={styles.stateTitle} tabIndex={-1} ref={estadoRef}>
          {titulo}
        </h1>
        <p className={styles.stateText}>{texto}</p>
        <div className={styles.stateActions}>
          <a className={styles.btnPrimary} href={MI_SITIO_URL}>
            {boton}
          </a>
        </div>
      </section>
    );
  }

  const categorias = ["todas", ...Array.from(new Set(plantillas.map((p) => p.category).filter((c) => c in CATEGORIAS)))];
  const visibles = categoria === "todas" ? plantillas : plantillas.filter((p) => p.category === categoria);
  const largoVision = [...vision.trim()].length;

  return (
    <form className={styles.card} onSubmit={alEnviar} noValidate>
      <div className={styles.intro}>
        <p className={styles.eyebrow}>{"Personaliza tu sitio"}</p>
        <p className={styles.lead}>
          {
            "Con esto preparamos tu sitio y tu primer meet de ajustes. Sólo el nombre comercial y tu visión son obligatorios; lo demás lo puedes dejar para el meet."
          }
        </p>
      </div>

      <nav aria-label="Pasos del formulario" className={styles.steps}>
        <ol>
          {PASOS.map((p, i) => (
            <li key={p.corto}>
              <button
                type="button"
                className={`${styles.stepButton} ${i === paso ? styles.stepActive : ""} ${i < paso ? styles.stepDone : ""}`}
                aria-current={i === paso ? "step" : undefined}
                onClick={() => irA(i)}
              >
                <span className={styles.stepNumber} aria-hidden="true">
                  {i + 1}
                </span>
                <span className={styles.stepLabel}>{p.corto}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className={styles.progress} aria-hidden="true">
        <span style={{ width: `${((paso + 1) / PASOS.length) * 100}%` }}></span>
      </div>

      <p className={styles.stepCount}>{`Paso ${paso + 1} de ${PASOS.length}`}</p>
      <h2 className={styles.stepTitle} ref={tituloRef} tabIndex={-1}>
        {PASOS[paso].titulo}
      </h2>

      {aviso ? (
        <p className={styles.banner} role="alert">
          {aviso}
        </p>
      ) : null}

      {paso === 0 ? (
        <fieldset className={styles.fieldset} aria-describedby="tipo-ayuda">
          <legend className={styles.srOnly}>{"Tipo de proyecto"}</legend>
          <p id="tipo-ayuda" className={styles.hint}>
            {"Elige el que más se parezca a tu negocio. Si dudas, lo platicamos en el meet."}
          </p>
          <div className={styles.options}>
            {TIPOS_DE_PROYECTO.map((t) => (
              <label key={t.value} className={`${styles.option} ${tipo === t.value ? styles.optionOn : ""}`}>
                <input
                  type="radio"
                  name="project_type"
                  value={t.value}
                  checked={tipo === t.value}
                  onChange={() => {
                    setTipo(t.value);
                    marcar();
                  }}
                  className={styles.srOnly}
                />
                <span className={styles.radioMark} aria-hidden="true"></span>
                <span>{t.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {paso === 1 ? (
        <fieldset className={styles.fieldset} aria-describedby="referencias-ayuda">
          <legend className={styles.srOnly}>{"Referencias visuales del catálogo"}</legend>
          <p id="referencias-ayuda" className={styles.hint}>
            {
              "Elige los diseños cuyo estilo te gusta. Sólo inspiran: tu sitio se diseña desde cero y ninguna referencia se clona. Puedes elegir varias o ninguna."
            }
          </p>
          <div className={styles.filters} role="group" aria-label="Filtrar por categoría">
            {categorias.map((c) => (
              <button
                key={c}
                type="button"
                className={`${styles.filter} ${categoria === c ? styles.filterOn : ""}`}
                aria-pressed={categoria === c}
                onClick={() => setCategoria(c)}
              >
                {c === "todas" ? "Todas" : CATEGORIAS[c]}
              </button>
            ))}
          </div>
          <p className={styles.counter} aria-live="polite">
            {referencias.length === 0
              ? "Aún no eliges ninguna."
              : `${referencias.length} ${referencias.length === 1 ? "elegida" : "elegidas"} (hasta ${MAX_REFERENCIAS}).`}
          </p>
          {errores.reference_slugs ? (
            <p id={idDelCampo("reference_slugs")} className={styles.error} tabIndex={-1}>
              {errores.reference_slugs}
            </p>
          ) : null}
          <ul className={styles.refGrid}>
            {visibles.map((p) => {
              const elegida = referencias.includes(p.slug);
              return (
                <li key={p.slug} className={`${styles.refCard} ${elegida ? styles.refOn : ""}`}>
                  <label className={styles.refLabel}>
                    <input
                      type="checkbox"
                      checked={elegida}
                      disabled={!elegida && referencias.length >= MAX_REFERENCIAS}
                      onChange={() => alternarReferencia(p.slug)}
                      className={styles.srOnly}
                    />
                    <span className={styles.checkMark} aria-hidden="true"></span>
                    <span className={styles.refText}>
                      <span className={styles.refName}>{p.name}</span>
                      <span className={styles.refTagline}>{p.tagline}</span>
                    </span>
                  </label>
                  {p.demoUrl ? (
                    <a className={styles.refLink} href={p.demoUrl} target="_blank" rel="noopener noreferrer">
                      {"Ver demo"}
                      <span className={styles.srOnly}>{` de ${p.name} (se abre en otra pestaña)`}</span>
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : null}

      {paso === 2 ? (
        <div className={styles.fields}>
          <div className={styles.row}>
            <Campo campo="brand.website" etiqueta="Tu sitio actual" opcional errores={errores}>
              <input
                {...describir("brand.website", errores)}
                className={styles.input}
                inputMode="url"
                autoComplete="url"
                maxLength={500}
                placeholder="www.tuinmobiliaria.com"
                value={sitio}
                onChange={(e) => {
                  setSitio(e.target.value);
                  marcar();
                }}
              />
            </Campo>
            <Campo campo="brand.instagram" etiqueta="Instagram" opcional errores={errores}>
              <input
                {...describir("brand.instagram", errores)}
                className={styles.input}
                maxLength={200}
                placeholder="@tuinmobiliaria"
                value={instagram}
                onChange={(e) => {
                  setInstagram(e.target.value);
                  marcar();
                }}
              />
            </Campo>
          </div>

          <Campo campo="brand.logo_path" etiqueta="Tu logo" opcional ayuda="PNG, JPG, WebP, SVG, GIF o PDF, de hasta 10 MB." errores={errores}>
            <input
              {...describir("brand.logo_path", errores, true)}
              type="file"
              accept={ACEPTA_ARCHIVOS}
              className={styles.file}
              onChange={(e) => {
                subirLogo(e.target.files);
                e.target.value = "";
              }}
            />
            {logo ? (
              <ul className={styles.files} aria-live="polite">
                <li className={styles.fileItem}>
                  <span className={styles.fileName}>{logo.nombre}</span>
                  <span className={logo.estado === "error" ? styles.fileError : styles.fileStatus}>
                    {logo.estado === "subiendo" ? "Subiendo…" : logo.estado === "listo" ? "Listo" : logo.error}
                  </span>
                  {logo.estado !== "subiendo" ? (
                    <button type="button" className={styles.linkButton} onClick={() => setLogo(null)}>
                      {"Quitar"}
                      <span className={styles.srOnly}>{` ${logo.nombre}`}</span>
                    </button>
                  ) : null}
                </li>
              </ul>
            ) : null}
          </Campo>

          <fieldset className={styles.fieldset}>
            <legend className={styles.label}>
              {"Colores de tu marca"}
              <span className={styles.optional}>{" (opcional)"}</span>
            </legend>
            <div className={styles.swatches}>
              {COLORES_SUGERIDOS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`${styles.swatch} ${colores.includes(c) ? styles.swatchOn : ""}`}
                  style={{ backgroundColor: c }}
                  aria-pressed={colores.includes(c)}
                  aria-label={`Color ${c}`}
                  onClick={() => alternarColor(c)}
                ></button>
              ))}
            </div>
            <div className={styles.inline}>
              <input
                type="color"
                className={styles.colorPicker}
                aria-label="Elegir otro color"
                value={normalizarColor(colorNuevo) ?? "#0B5FFF"}
                onChange={(e) => setColorNuevo(e.target.value.toUpperCase())}
              />
              <input
                {...describir("brand.colors", errores)}
                className={`${styles.input} ${styles.hex}`}
                aria-label="Color en formato #RRGGBB"
                maxLength={7}
                value={colorNuevo}
                onChange={(e) => setColorNuevo(e.target.value)}
                onKeyDown={conEnter(agregarColor)}
              />
              <button type="button" className={styles.btnSecondary} onClick={agregarColor}>
                {"Agregar color"}
              </button>
            </div>
            {errores["brand.colors"] ? (
              <p id={`${idDelCampo("brand.colors")}-error`} className={styles.error}>
                {errores["brand.colors"]}
              </p>
            ) : null}
            {colores.length > 0 ? (
              <ul className={styles.chips} aria-label="Colores elegidos">
                {colores.map((c) => (
                  <li key={c} className={styles.chip}>
                    <span className={styles.chipSwatch} style={{ backgroundColor: c }} aria-hidden="true"></span>
                    {c}
                    <button type="button" className={styles.chipRemove} onClick={() => alternarColor(c)} aria-label={`Quitar ${c}`}>
                      {"×"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </fieldset>

          <Campo
            campo="brand.reference_urls"
            etiqueta="Sitios o perfiles que te gustan"
            opcional
            ayuda="Pega un enlace y presiona Agregar. Pueden ser sitios, Pinterest o redes."
            errores={errores}
          >
            <div className={styles.inline}>
              <input
                {...describir("brand.reference_urls", errores, true)}
                className={styles.input}
                inputMode="url"
                maxLength={500}
                placeholder="www.sitioquetegusta.com"
                value={enlaceNuevo}
                onChange={(e) => setEnlaceNuevo(e.target.value)}
                onKeyDown={conEnter(agregarEnlace)}
              />
              <button type="button" className={styles.btnSecondary} onClick={agregarEnlace}>
                {"Agregar"}
              </button>
            </div>
            {enlaces.length > 0 ? (
              <ul className={styles.files} aria-label="Enlaces de referencia">
                {enlaces.map((u) => (
                  <li key={u} className={styles.fileItem}>
                    <span className={styles.fileName}>{u}</span>
                    <button
                      type="button"
                      className={styles.linkButton}
                      onClick={() => {
                        setEnlaces(enlaces.filter((x) => x !== u));
                        marcar();
                      }}
                    >
                      {"Quitar"}
                      <span className={styles.srOnly}>{` ${u}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Campo>

          <Campo
            campo="brand.reference_paths"
            etiqueta="Archivos de referencia"
            opcional
            ayuda={`Capturas, manuales de marca o lo que te inspire: hasta ${MAX_REFERENCIAS} archivos de 10 MB.`}
            errores={errores}
          >
            <input
              {...describir("brand.reference_paths", errores, true)}
              type="file"
              multiple
              accept={ACEPTA_ARCHIVOS}
              className={styles.file}
              onChange={(e) => {
                subirReferencias(e.target.files);
                e.target.value = "";
              }}
            />
            {archivos.length > 0 ? (
              <ul className={styles.files} aria-live="polite" aria-label="Archivos de referencia">
                {archivos.map((a) => (
                  <li key={a.id} className={styles.fileItem}>
                    <span className={styles.fileName}>{a.nombre}</span>
                    <span className={a.estado === "error" ? styles.fileError : styles.fileStatus}>
                      {a.estado === "subiendo" ? "Subiendo…" : a.estado === "listo" ? "Listo" : a.error}
                    </span>
                    {a.estado !== "subiendo" ? (
                      <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() => setArchivos((actuales) => actuales.filter((x) => x.id !== a.id))}
                      >
                        {"Quitar"}
                        <span className={styles.srOnly}>{` ${a.nombre}`}</span>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </Campo>
        </div>
      ) : null}

      {paso === 3 ? (
        <div className={styles.fields}>
          <Campo campo="business.company_name" etiqueta="Nombre comercial" errores={errores}>
            <input
              {...describir("business.company_name", errores)}
              className={styles.input}
              autoComplete="organization"
              maxLength={200}
              required
              aria-required="true"
              placeholder="Inmobiliaria Montoya"
              value={negocio.company_name}
              onChange={(e) => {
                setNegocio({ ...negocio, company_name: e.target.value });
                marcar();
              }}
            />
          </Campo>
          <Campo campo="business.location" etiqueta="Ubicación principal" opcional errores={errores}>
            <input
              {...describir("business.location", errores)}
              className={styles.input}
              maxLength={300}
              placeholder="Ciudad y estado donde trabajas"
              value={negocio.location}
              onChange={(e) => {
                setNegocio({ ...negocio, location: e.target.value });
                marcar();
              }}
            />
          </Campo>
          <Campo campo="business.services" etiqueta="Servicios que ofreces" opcional errores={errores}>
            <textarea
              {...describir("business.services", errores)}
              className={styles.textarea}
              rows={3}
              maxLength={2000}
              placeholder="Venta, renta, administración de propiedades…"
              value={negocio.services}
              onChange={(e) => {
                setNegocio({ ...negocio, services: e.target.value });
                marcar();
              }}
            />
          </Campo>
          <Campo campo="business.team_size" etiqueta="Tamaño del equipo" opcional errores={errores}>
            <select
              {...describir("business.team_size", errores)}
              className={styles.select}
              value={negocio.team_size}
              onChange={(e) => {
                setNegocio({ ...negocio, team_size: e.target.value });
                marcar();
              }}
            >
              <option value="">{"Elige una opción"}</option>
              {TAMANOS_DE_EQUIPO.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </Campo>
        </div>
      ) : null}

      {paso === 4 ? (
        <div className={styles.fields}>
          <Campo
            campo="vision"
            etiqueta="¿Cómo imaginas tu sitio?"
            ayuda={`${largoVision} ${largoVision === 1 ? "carácter" : "caracteres"}; mínimo 20. Mientras más nos cuentes, mejor llegamos al meet.`}
            errores={errores}
          >
            <textarea
              {...describir("vision", errores, true)}
              className={styles.textarea}
              rows={8}
              maxLength={6000}
              required
              aria-required="true"
              placeholder="¿Cuál es tu meta principal? ¿Quiénes son tus clientes ideales? ¿Qué quieres que sientan al entrar? ¿Qué te distingue?"
              value={vision}
              onChange={(e) => {
                setVision(e.target.value);
                marcar();
              }}
            />
          </Campo>
        </div>
      ) : null}

      {paso === 5 ? (
        <div className={styles.fields}>
          <p className={styles.hint}>{"Usamos estos datos sólo para preparar y agendar tu meet. Ya traen los de tu cuenta: cámbialos si prefieres otros."}</p>
          <Campo campo="contact.name" etiqueta="Tu nombre" opcional errores={errores}>
            <input
              {...describir("contact.name", errores)}
              className={styles.input}
              autoComplete="name"
              maxLength={200}
              value={contacto.name}
              onChange={(e) => {
                setContacto({ ...contacto, name: e.target.value });
                marcar();
              }}
            />
          </Campo>
          <div className={styles.row}>
            <Campo campo="contact.email" etiqueta="Correo" opcional errores={errores}>
              <input
                {...describir("contact.email", errores)}
                type="email"
                className={styles.input}
                autoComplete="email"
                maxLength={320}
                value={contacto.email}
                onChange={(e) => {
                  setContacto({ ...contacto, email: e.target.value });
                  marcar();
                }}
              />
            </Campo>
            <Campo campo="contact.phone" etiqueta="Teléfono" opcional errores={errores}>
              <input
                {...describir("contact.phone", errores)}
                type="tel"
                className={styles.input}
                autoComplete="tel"
                maxLength={40}
                value={contacto.phone}
                onChange={(e) => {
                  setContacto({ ...contacto, phone: e.target.value });
                  marcar();
                }}
              />
            </Campo>
          </div>
          <Campo campo="contact.whatsapp" etiqueta="WhatsApp" opcional errores={errores}>
            <div className={styles.inline}>
              <input
                {...describir("contact.whatsapp", errores)}
                type="tel"
                className={styles.input}
                maxLength={40}
                value={contacto.whatsapp}
                onChange={(e) => {
                  setContacto({ ...contacto, whatsapp: e.target.value });
                  marcar();
                }}
              />
              {contacto.phone.trim() && contacto.whatsapp.trim() !== contacto.phone.trim() ? (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => {
                    setContacto({ ...contacto, whatsapp: contacto.phone });
                    marcar();
                  }}
                >
                  {"Usar mi teléfono"}
                </button>
              ) : null}
            </div>
          </Campo>
          <Campo
            campo="meet.availability"
            etiqueta="¿Cuándo te acomoda el primer meet de ajustes?"
            opcional
            ayuda="Días y horarios que te funcionan; con eso te proponemos una fecha."
            errores={errores}
          >
            <textarea
              {...describir("meet.availability", errores, true)}
              className={styles.textarea}
              rows={3}
              maxLength={1000}
              placeholder="Por ejemplo: martes o jueves después de las 5 de la tarde"
              value={disponibilidad}
              onChange={(e) => {
                setDisponibilidad(e.target.value);
                marcar();
              }}
            />
          </Campo>
        </div>
      ) : null}

      <div className={styles.actions}>
        <button type="button" className={styles.btnGhost} onClick={() => irA(Math.max(paso - 1, 0))} disabled={paso === 0 || enviando}>
          {"Atrás"}
        </button>
        {paso < ULTIMO ? (
          <button type="submit" className={styles.btnPrimary}>
            {"Continuar"}
          </button>
        ) : (
          <button type="submit" className={styles.btnPrimary} disabled={enviando || subiendo} aria-busy={enviando || undefined}>
            {enviando ? "Enviando…" : subiendo ? "Subiendo archivos…" : "Enviar"}
          </button>
        )}
      </div>
    </form>
  );
}
