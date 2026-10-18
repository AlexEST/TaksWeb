import type { APIRoute } from 'astro';
import { HOME_PATH, LOCALES, PRIVACY_PATH, SITE_URL } from '../config';

/** sitemap.xml with hreflang alternates for every locale (spec §8). */
export const GET: APIRoute = () => {
  const groups = [HOME_PATH, PRIVACY_PATH];
  const urls = groups.flatMap((paths) => LOCALES.map((locale) => {
    const alternates = LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${new URL(paths[l], SITE_URL).href}"/>`)
      .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${new URL(paths.et, SITE_URL).href}"/>`)
      .join('\n');
    return `  <url>\n    <loc>${new URL(paths[locale], SITE_URL).href}</loc>\n${alternates}\n  </url>`;
  }));
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
