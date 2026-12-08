import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ProductDoc } from '../src/types/nikzorah.js';
import {
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  RETURN_COMPLAINT_DEADLINE_HOURS,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../shared/businessPolicy.js';
import {
  CANONICAL_SITE_ORIGIN,
  buildFabricProductJsonLd,
  buildFabricProductSeo,
  buildFabricsCategoryJsonLd,
  extractFabricProductFacts,
  getAvailableFabricCollections,
  getFabricCollectionSeo,
  getFabricImageAlt,
  getFabricsFaqs,
  isFabricProduct,
  productMatchesFabricCollection,
} from '../shared/fabricsSeo.js';
import {
  buildSitemapEntries,
  CANONICAL_PRODUCTION_ORIGIN,
  injectFabricsRouteSeoIntoHtml,
} from '../server/seoSitemap.js';

function makeFabricProduct(overrides: Partial<ProductDoc> = {}): ProductDoc {
  return {
    id: 'fab_default_1',
    nameEn: '*Alhamdulilla* *Zara Shahjhan winter collection 2026*',
    descriptionEn:
      '*Best sale offer*\nStuff: Dhank\n(SHIRT).... Embroidered neck & Sleeves✔️\n(DUPATTA).... Digtal Printed Shawl✔️\n(TROUSER).... Dyed Dhank✔️\n*Whole sale rate 2750/-*',
    productCategory: 'fabrics',
    categorySlug: 'fabrics',
    subcategorySlug: '',
    collectionSlug: 'winter-collection',
    retailPrice: 3550,
    images: ['https://res.cloudinary.com/demo/image/upload/v1/suit1.jpg'],
    published: true,
    stockQuantity: 10,
    ...overrides,
  };
}

function makeWatchProduct(overrides: Partial<ProductDoc> = {}): ProductDoc {
  return {
    id: 'watch_1',
    nameEn: 'Arabic Aura Silver Steel Watch',
    descriptionEn: 'Classic Eastern Arabic numeral dial watch with stainless steel bracelet.',
    productCategory: 'watches',
    categorySlug: 'watches',
    watchBrand: 'Arabic Aura',
    retailPrice: 4500,
    images: ['https://res.cloudinary.com/demo/image/upload/v1/watch1.jpg'],
    published: true,
    stockQuantity: 5,
    ...overrides,
  };
}

test('NikZorah Fabrics SEO Implementation Suite', async (t) => {
  await t.test('1. Watches are strictly isolated and excluded from Fabrics SEO logic', () => {
    const watch = makeWatchProduct();
    assert.equal(isFabricProduct(watch), false);
    assert.equal(isFabricProduct({ productCategory: 'watches', categorySlug: 'mens-watches' }), false);
    assert.equal(productMatchesFabricCollection(watch, 'velvet'), false);
    assert.equal(productMatchesFabricCollection(watch, 'all'), false);
  });

  await t.test('2. Extracts real fabric facts cleanly without supplier WhatsApp spam or invented specs', () => {
    const khaddarRaw = makeFabricProduct({
      id: 'bin_1',
      nameEn: '*Alhamdulilla* *Winter collection 2026*',
      descriptionEn:
        '𝘽𝙧𝙖𝙣𝙙 : BinSaeed\n𝙎𝙩𝙪𝙛𝙛 : Khaddar\n03Pcs Suit\n(SHIRT).... Digtal Printed Khaddar✔️\n(DUPPTA).... Digtal Printed Khaddar Shawl✔️\n(TROUSER).... Dyed Khaddar✔️\n*Whole sale rate 2750/-*',
      retailPrice: 3950,
    });

    const facts = extractFabricProductFacts(khaddarRaw);
    assert.equal(facts.isFabric, true);
    assert.equal(facts.isRawSupplierFormatted, true);
    assert.equal(facts.brand, 'BinSaeed');
    assert.equal(facts.primaryFabric, 'Khaddar');
    assert.equal(facts.pieceType, '3-Piece Unstitched');
    assert.equal(facts.shirtFabric, 'Digital Printed Khaddar');
    assert.equal(facts.dupattaFabric, 'Digital Printed Khaddar Shawl');
    assert.equal(facts.trouserFabric, 'Dyed Khaddar');
    assert.equal(facts.materialSlugs.includes('khaddar'), true);
    assert.equal(facts.collectionSlugs.includes('3-piece-suits'), true);

    assert.equal(facts.cleanTitleEn.toLowerCase().includes('alhamdulilla'), false);
    assert.equal(facts.cleanTitleEn.toLowerCase().includes('whole sale'), false);
    assert.equal(facts.cleanShortDescriptionEn.toLowerCase().includes('alhamdulilla'), false);
    assert.equal(facts.cleanShortDescriptionEn.includes('GSM'), false);
  });

  await t.test('3. Empty material collections are excluded from active navigation and marked noindex', () => {
    const catalog = [
      makeFabricProduct({ id: 'p_dhank' }),
      makeFabricProduct({
        id: 'p_velvet',
        nameEn: 'Velvet Micro 9000 Embroidered 3-Piece',
        descriptionEn: 'Stuff: Velvet Micro 9000\n03Pcs Suit\nEmbroided Velvet Shawl✔️',
      }),
    ];

    const available = getAvailableFabricCollections(catalog);
    const activeSlugs = available.map((c) => c.meta.slug);

    assert.equal(activeSlugs.includes('dhank'), true);
    assert.equal(activeSlugs.includes('velvet'), true);
    assert.equal(activeSlugs.includes('lawn'), false);
    assert.equal(activeSlugs.includes('linen'), false);
    assert.equal(activeSlugs.includes('cotton'), false);
    assert.equal(activeSlugs.includes('boski'), false);

    const lawnSeo = getFabricCollectionSeo({
      collectionSlug: 'lawn',
      language: 'en',
      productCount: 0,
    });
    assert.equal(lawnSeo.noindex, true);
    assert.equal(lawnSeo.canonicalUrl, `${CANONICAL_SITE_ORIGIN}/fabrics/lawn`);

    const fabricsMainSeo = getFabricCollectionSeo({
      collectionSlug: 'fabrics',
      language: 'en',
      productCount: catalog.length,
    });
    assert.equal(fabricsMainSeo.title, 'Unstitched Fabric Online in Pakistan | NikZorah');
    assert.equal(fabricsMainSeo.canonicalUrl, `${CANONICAL_SITE_ORIGIN}/fabrics`);
    assert.equal(fabricsMainSeo.noindex, false);
  });

  await t.test('4. Produces unique SEO titles and descriptions even for duplicate-named suits at the same price', () => {
    const suitA = makeFabricProduct({ id: 'prodAAA1', retailPrice: 3550, code: '' });
    const suitB = makeFabricProduct({ id: 'prodBBB2', retailPrice: 3550, code: '' });
    const catalog = [suitA, suitB];

    const seoA = buildFabricProductSeo(suitA, 'en', catalog);
    const seoB = buildFabricProductSeo(suitB, 'en', catalog);

    assert.notEqual(seoA.title, seoB.title);
    assert.notEqual(seoA.description, seoB.description);
    assert.equal(seoA.title.endsWith('| NikZorah'), true);
    assert.equal(seoA.title.length <= 65, true);
    assert.equal(seoA.description.length <= 160, true);
    assert.equal(seoA.description.includes('Alhamdulilla'), false);
    assert.equal(getFabricImageAlt(suitA, 0).includes('Alhamdulilla'), false);
  });

  await t.test('5. Schema.org JSON-LD and policy FAQs emit accurate PKR structured data without fake ratings', () => {
    const khaddarSuit = makeFabricProduct({
      id: 'nhWzfhPC4YJEGrTlRCUu',
      nameEn: 'BinSaeed Khaddar 3-Piece Winter Suit',
      brand: 'BinSaeed',
      fabric: 'Khaddar',
      retailPrice: 3950,
    });
    const seo = buildFabricProductSeo(khaddarSuit, 'en', [khaddarSuit]);
    const schemas = buildFabricProductJsonLd({
      product: khaddarSuit,
      canonicalUrl: `${CANONICAL_SITE_ORIGIN}/product/${khaddarSuit.id}`,
      effectivePrice: 3950,
      seoDescription: seo.description,
      cleanTitle: seo.cleanTitle,
      reviews: [],
    });

    assert.equal(schemas.length, 2);
    const prodSchema = schemas[0] as Record<string, any>;
    assert.equal(prodSchema['@type'], 'Product');
    assert.equal(prodSchema.offers.priceCurrency, 'PKR');
    assert.equal(prodSchema.offers.price, '3950');
    assert.equal(prodSchema.aggregateRating, undefined);

    const faqs = getFabricsFaqs([], 'en');
    assert.equal(faqs.some((f) => f.answer.includes(`PKR ${STANDARD_DELIVERY_CHARGE_PKR}`)), true);
    assert.equal(faqs.some((f) => f.answer.includes(`${FREE_DELIVERY_MIN_TOTAL_UNITS} or more`)), true);
    assert.equal(faqs.some((f) => f.answer.includes(`${RETURN_COMPLAINT_DEADLINE_HOURS} hours`)), true);

    const catSchemas = buildFabricsCategoryJsonLd({
      canonicalUrl: `${CANONICAL_SITE_ORIGIN}/fabrics/khaddar`,
      title: 'Khaddar Fabric Online in Pakistan',
      description: 'Shop khaddar fabric online in Pakistan.',
      collectionName: 'Khaddar',
      collectionSlug: 'khaddar',
      products: [khaddarSuit],
      faqs,
    });
    assert.equal(catSchemas.map((s) => s['@type']).includes('CollectionPage'), true);
    assert.equal(catSchemas.map((s) => s['@type']).includes('BreadcrumbList'), true);
    assert.equal(catSchemas.map((s) => s['@type']).includes('FAQPage'), true);
  });

  await t.test('6. Sitemap includes active /fabrics/:slug URLs over HTTPS and server HTML injects route head tags', () => {
    const entries = buildSitemapEntries({
      baseUrl: CANONICAL_PRODUCTION_ORIGIN,
      catalog: {
        categorySlugs: ['fabrics', 'watches', 'winter-collection'],
        fabricCollectionSlugs: ['khaddar', 'dhank', 'velvet', '3-piece-suits'],
        products: [{ id: 'nhWzfhPC4YJEGrTlRCUu', lastmod: '2026-12-08T00:00:00.000Z' }],
      },
    });
    const locs = entries.map((e) => e.loc);

    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/fabrics'), true);
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/fabrics/khaddar'), true);
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/fabrics/dhank'), true);
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/fabrics/velvet'), true);
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/fabrics/lawn'), false);
    assert.equal(locs.includes('https://nikzorahe-commerce.vercel.app/categories/winter-collection'), false);
    assert.equal(new Set(locs).size, locs.length);

    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const fabricsHtml = injectFabricsRouteSeoIntoHtml(indexHtml, '/fabrics');
    assert.equal(fabricsHtml.includes('<title>Unstitched Fabric Online in Pakistan | NikZorah</title>'), true);
    assert.equal(fabricsHtml.includes('<link rel="canonical" href="https://nikzorahe-commerce.vercel.app/fabrics"'), true);

    const watchesHtml = injectFabricsRouteSeoIntoHtml(indexHtml, '/watches');
    assert.equal(watchesHtml, indexHtml);
  });
});
