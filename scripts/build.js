#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const layout = fs.readFileSync(path.join(root, 'templates/layout.html'), 'utf8');
const pages = require(path.join(root, 'templates/pages.js'));

const SITE_ORIGIN = 'https://qr.pivovarit.com';

function schemaBlock(page) {
    if (!page.hasSchema) return '';
    const name = page.shortTitle;
    const description = page.schemaDescription || page.ogDescription;
    return `
    <script type="application/ld+json">
    {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        "name": "${name}",
        "description": "${description}",
        "applicationCategory": "UtilitiesApplication",
        "operatingSystem": "Any",
        "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
        "browserRequirements": "Requires a modern web browser"
    }
    </script>`;
}

function seoContentBlock(page) {
    return page.seoContent ? page.seoContent + '\n' : '';
}

function signButton(page) {
    if (!page.hasSign) return '';
    return `
                    <button class="action-btn action-btn-wide" id="signBtn" hidden>
                        <span class="icon">🖨️</span>
                        <span>Print WiFi sign</span>
                    </button>`;
}

function signBlock(page) {
    if (!page.hasSign) return '';
    return `<section class="wifi-sign" id="wifiSign">
    <h2>WiFi</h2>
    <p class="sign-hint">Point your phone camera at the code to connect</p>
    <div class="sign-code" id="signCode"></div>
    <p class="sign-row"><span>Network</span><strong id="signNetwork"></strong></p>
    <p class="sign-row" id="signPasswordRow"><span>Password</span><strong id="signPassword"></strong></p>
</section>

`;
}

function typeNav(currentSlug) {
    const links = pages
        .map(p => {
            const href = p.slug === '' ? '/' : `/${p.slug}/`;
            const current = p.slug === currentSlug ? ' aria-current="page"' : '';
            return `        <a href="${href}"${current}>${p.navLabel}</a>`;
        })
        .join('\n');
    return `<nav class="type-nav" aria-label="QR code type">
${links}
    </nav>`;
}

function pathPrefix(slug) {
    return slug === '' ? '' : '../';
}

function render(page) {
    const prefix = pathPrefix(page.slug);
    const canonical = page.slug === '' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/${page.slug}/`;

    const substitutions = {
        title: page.title,
        description: page.description,
        shortTitle: page.shortTitle,
        ogDescription: page.ogDescription,
        h1: page.h1,
        subtitle: page.subtitle,
        canonical,
        faviconPath: prefix + 'favicon.svg',
        stylePath: prefix + 'style.css',
        ogImage: SITE_ORIGIN + '/og.png',
        qrScriptPath: prefix + 'qr.js',
        presetsScriptPath: prefix + 'presets.js',
        shareScriptPath: prefix + 'share.js',
        appScriptPath: prefix + 'app.js',
        schemaBlock: schemaBlock(page),
        seoContentBlock: seoContentBlock(page),
        typeNav: typeNav(page.slug),
        signButton: signButton(page),
        signBlock: signBlock(page),
    };

    return layout.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        if (!(key in substitutions)) {
            throw new Error(`Unknown template placeholder: {{${key}}}`);
        }
        return substitutions[key];
    });
}

function outputPath(slug) {
    return slug === ''
        ? path.join(root, 'index.html')
        : path.join(root, slug, 'index.html');
}

function build() {
    for (const page of pages) {
        const html = render(page);
        const out = outputPath(page.slug);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, html);
        console.log(`wrote ${path.relative(root, out)}`);
    }
}

if (require.main === module) {
    build();
}

module.exports = { render, pages, build, SITE_ORIGIN };
