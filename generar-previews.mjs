
/**
 * QMS - Generador de vistas previas Open Graph para WhatsApp.
 * Lee Shopify Storefront usando la configuración que YA utiliza la página.
 * NO requiere Admin API ni modifica el catálogo/cart/estilos.
 * Uso: node scripts/generar-previews.mjs
 *
 * Seguridad: solo crea archivos que no existen, y solo actualiza archivos
 * previamente generados por este script. Las fichas hechas a mano se conservan.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCT_DIR = path.join(ROOT, 'productos');
const SITE_URL = 'https://qualityms.com.mx';
const MARKER = '<!-- QMS_AUTO_PREVIEW_GENERATED -->';

export function escapeHTML(input) {
  return String(input ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

export function compactText(input, max = 180) {
  const text = String(input ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length <= max ? text : `${text.slice(0, max - 3).trim()}...`;
}

// Solo handles seguros para nombres de archivo; Shopify normalmente los genera así.
export function safeHandle(handle) {
  return /^[a-z0-9][a-z0-9-]*$/i.test(String(handle || ''));
}

export function readStorefrontConfig(source) {
  function getValue(key) {
    const match = source.match(new RegExp(`\\b${key}\\s*:\\s*["']([^"']+)["']`));
    if (!match) throw new Error(`No se encontró ${key} en shopify-config.js`);
    return match[1];
  }
  const domain = getValue('shopDomain');
  if (!/^[a-z0-9][a-z0-9.-]*\.myshopify\.com$/i.test(domain)) {
    throw new Error('El dominio de Shopify no es válido.');
  }
  return {
    domain,
    token: getValue('storefrontAccessToken'),
    version: getValue('apiVersion'),
  };
}

// La URL en JPG hace la miniatura más compatible que WebP en mensajería.
const PRODUCTS_QUERY = `
query QMSPreviewProducts($cursor: String) @inContext(language: ES) {
  products(first: 100, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        handle
        title
        description
        shortDescription: metafield(namespace: "custom", key: "descripcion_corta") { value }
        featuredImage {
          url
          previewJpg: url(transform: { maxWidth: 1200, preferredContentType: JPG })
        }
      }
    }
  }
}`;

async function requestProductsPage(config, cursor) {
  const endpoint = `https://${config.domain}/api/${config.version}/graphql.json`;
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Storefront-Access-Token': config.token,
        },
        body: JSON.stringify({query: PRODUCTS_QUERY, variables: { cursor }}),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`Shopify respondió HTTP ${response.status}`);
      const json = await response.json();
      if (json.errors?.length) {
        throw new Error(`Error GraphQL de Shopify: ${json.errors.map(e => e.message).join(' | ')}`);
      }
      if (!json.data?.products?.edges || !json.data?.products?.pageInfo) {
        throw new Error('Shopify no devolvió una lista de productos válida.');
      }
      return json.data.products;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

async function getAllProducts(config) {
  const found = new Map();
  let cursor = null;
  for (let page = 0; page < 100; page++) {
    const result = await requestProductsPage(config, cursor);
    for (const edge of result.edges) {
      const product = edge.node;
      if (product?.handle && safeHandle(product.handle)) found.set(product.handle, product);
      else console.warn('Producto ignorado: handle inválido o ausente.');
    }
    if (!result.pageInfo.hasNextPage) return [...found.values()];
    const next = result.pageInfo.endCursor;
    if (!next || next === cursor) throw new Error('Shopify no avanzó en la paginación.');
    cursor = next;
  }
  throw new Error('Se alcanzó el límite de páginas de productos; no se publicaron vistas previas incompletas.');
}

export function generatePreviewHTML(product) {
  if (!safeHandle(product.handle)) throw new Error('Handle inválido');
  const handle = String(product.handle);
  const title = compactText(product.title || handle, 140);
  const description = compactText(
    product.shortDescription?.value || product.description || 'Equipo médico disponible bajo cotización en Quality Medical Service.',
    180
  );
  const image = product.featuredImage?.previewJpg ||
                product.featuredImage?.url || `${SITE_URL}/assets/preview-qms.png`;
  if (!/^https:\/\//i.test(image)) throw new Error(`Imagen insegura para ${handle}`);
  const preview = `${SITE_URL}/productos/${encodeURIComponent(handle)}.html`;
  const target = `../producto.html?handle=${encodeURIComponent(handle)}`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${MARKER}
  <title>${escapeHTML(title)} | Quality Medical Service</title>
  <link rel="icon" type="image/png" href="../assets/favicon.png?v=36">
  <link rel="apple-touch-icon" href="../assets/favicon.png?v=36">
  <meta property="og:type" content="product">
  <meta property="og:site_name" content="Quality Medical Service">
  <meta property="og:title" content="${escapeHTML(title)} | Quality Medical Service">
  <meta property="og:description" content="${escapeHTML(description)}">
  <meta property="og:image" content="${escapeHTML(image)}">
  <meta property="og:image:secure_url" content="${escapeHTML(image)}">
  <meta property="og:url" content="${escapeHTML(preview)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHTML(title)} | Quality Medical Service">
  <meta name="twitter:description" content="${escapeHTML(description)}">
  <meta name="twitter:image" content="${escapeHTML(image)}">
  <link rel="canonical" href="${escapeHTML(preview)}">
  <meta http-equiv="refresh" content="0; url=${escapeHTML(target)}">
  <script>window.location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')});</script>
  <style>body{font-family:Arial,sans-serif;text-align:center;min-height:100vh;display:grid;place-items:center;margin:0;padding:24px;color:#0d2b4e;box-sizing:border-box}img{max-width:230px;max-height:190px;object-fit:contain}a{color:#1a5f9e}</style>
</head>
<body>
  <main>
    <img src="${escapeHTML(image)}" alt="${escapeHTML(title)}">
    <h1>${escapeHTML(title)}</h1>
    <p>${escapeHTML(description)}</p>
    <p><a href="${escapeHTML(target)}">Ver producto</a></p>
  </main>
</body>
</html>
`;
}

export async function generateAll() {
  const configSource = await fs.readFile(path.join(ROOT, 'shopify-config.js'), 'utf8');
  const config = readStorefrontConfig(configSource);
  const products = await getAllProducts(config);
  // No borrar ni modificar páginas si Shopify devolvió una lista vacía.
  if (!products.length) throw new Error('Shopify devolvió 0 productos; se detuvo la generación.');
  await fs.mkdir(PRODUCT_DIR, { recursive: true });
  let added = 0, updated = 0, preserved = 0, unchanged = 0;
  for (const product of products) {
    const filename = path.join(PRODUCT_DIR, `${product.handle}.html`);
    let current = null;
    try { current = await fs.readFile(filename, 'utf8'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    // Conservar siempre cualquier página existente que no haya creado este sistema.
    if (current !== null && !current.includes(MARKER)) { preserved++; continue; }
    const next = generatePreviewHTML(product);
    if (current === next) { unchanged++; continue; }
    await fs.writeFile(filename, next, 'utf8');
    if (current === null) added++; else updated++;
  }
  console.log(`Shopify: ${products.length} productos. Nuevos: ${added}. Actualizados: ${updated}. Existentes protegidos: ${preserved}. Sin cambios: ${unchanged}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateAll().catch(error => {
    console.error('ERROR al generar previews:', error.message);
    process.exitCode = 1;
  });
}
