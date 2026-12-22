import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { getSiteByDomain } from '../lib/db';
import { PageRenderer } from './components/PageRenderer';
import SitesLanding from './components/homepty/redesign/SitesLanding';

const HOMEPTY_MAIN_DOMAINS = ['localhost', 'homepty.com', 'www.homepty.com', 'sites.homepty.com'];

// Owner, entrada 195 (2026-12-22): el sitio viene incluido desde el plan Asesor ($899 al mes).
const LANDING_METADATA: Metadata = {
  title: 'Homepty Sites | Tu appweb inmobiliaria, incluida en tu plan',
  description:
    'Tu sitio inmobiliario con tu marca, conectado a tu inventario, mapa, seguimiento e IA de Homepty. Desde $899 al mes, con tu sitio incluido.',
  openGraph: {
    title: 'Homepty Sites | Tu appweb inmobiliaria, incluida en tu plan',
    description: 'Desde $899 al mes, con tu sitio incluido: tu marca al frente y Homepty Suite detrás.',
    url: 'https://sites.homepty.com',
    siteName: 'Homepty Sites',
    locale: 'es_MX',
    type: 'website',
  },
};

async function requestDomain() {
  const headersList = await headers();
  const rawHost = headersList.get('host') || '';
  return rawHost.replace('www.', '').replace(/:\d+$/, '');
}

/** La página y sus metadatos leen el mismo sitio una sola vez por petición. */
const siteForDomain = cache((domain: string) => getSiteByDomain(domain));

/** El landing lleva los de Homepty Sites; el sitio de un cliente, su propio título y descripción (nunca los de Homepty). */
export async function generateMetadata(): Promise<Metadata> {
  const domain = await requestDomain();
  if (HOMEPTY_MAIN_DOMAINS.includes(domain) || domain === '') return LANDING_METADATA;
  const site = await siteForDomain(domain);
  if (!site) return { title: 'Sitio no encontrado' };
  return { title: site.config.seo.title, description: site.config.seo.description || undefined };
}

export default async function HomePage() {
  const domain = await requestDomain();

  if (HOMEPTY_MAIN_DOMAINS.includes(domain) || domain === '') {
    return <SitesLanding />;
  }

  const site = await siteForDomain(domain);

  if (!site) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <h1 className="text-4xl font-bold text-gray-900 mb-4">
            Sitio no encontrado
          </h1>
          <p className="text-gray-600 mb-6">
            El dominio <strong>{domain}</strong> no está configurado en Homepty.
          </p>
          <a
            href="https://app.homepty.com/my-site"
            className="inline-block bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 transition"
          >
            Configurar mi sitio
          </a>
        </div>
      </div>
    );
  }

  const page = site.config.pages.find((candidate) => candidate.route === '/');

  if (!page) {
    return <div className="p-10">Página de inicio no configurada</div>;
  }

  return (
    <div
      className="bg-background font-sans text-foreground overflow-x-hidden"
      style={{ fontFamily: site.config.theme.font_family }}
    >
      <PageRenderer
        page={page}
        userId={site.userId}
        siteConfig={site.config}
      />
    </div>
  );
}
