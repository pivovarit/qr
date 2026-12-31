const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { render, pages } = require('./scripts/build.js');

const home = pages.find(p => p.slug === '');
const sub = pages.find(p => p.slug === 'wifi');

describe('social card meta (Open Graph / Twitter)', () => {
    it('og:image is an absolute raster (PNG) URL, not a relative SVG', () => {
        const html = render(home);
        const m = html.match(/<meta property="og:image" content="([^"]+)"/);
        assert.ok(m, 'og:image meta present');
        assert.ok(m[1].startsWith('https://'), `og:image must be absolute: ${m[1]}`);
        assert.match(m[1], /\.png$/);
        assert.doesNotMatch(m[1], /\.svg$/);
    });

    it('uses the same absolute og:image on subpages (no ../ relative path)', () => {
        const html = render(sub);
        const m = html.match(/<meta property="og:image" content="([^"]+)"/);
        assert.ok(m[1].startsWith('https://'));
        assert.doesNotMatch(m[1], /\.\.\//);
    });

    it('declares og:image type and 1200x630 dimensions', () => {
        const html = render(home);
        assert.match(html, /<meta property="og:image:type" content="image\/png"/);
        assert.match(html, /<meta property="og:image:width" content="1200"/);
        assert.match(html, /<meta property="og:image:height" content="630"/);
    });

    it('sets twitter:image to the same absolute PNG', () => {
        const html = render(home);
        const og = html.match(/<meta property="og:image" content="([^"]+)"/)[1];
        const tw = html.match(/<meta name="twitter:image" content="([^"]+)"/);
        assert.ok(tw, 'twitter:image present');
        assert.equal(tw[1], og);
    });

    it('sets og:url to the page canonical URL', () => {
        const html = render(home);
        const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)[1];
        const ogurl = html.match(/<meta property="og:url" content="([^"]+)"/);
        assert.ok(ogurl, 'og:url present');
        assert.equal(ogurl[1], canonical);
    });

    it('still uses the SVG favicon for the icon link', () => {
        const html = render(home);
        assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="favicon\.svg"/);
    });
});

describe('og image asset', () => {
    it('exists at repo root as a valid 1200x630-class PNG', () => {
        const p = path.join(__dirname, 'og.png');
        assert.ok(fs.existsSync(p), 'og.png must exist at repo root');
        const buf = fs.readFileSync(p);
        assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG magic bytes');
        // PNG IHDR width/height are big-endian uint32 at offsets 16 and 20
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        assert.equal(width, 1200);
        assert.equal(height, 630);
    });
});

describe('analytics', () => {
    function reported(href, referrer) {
        const script = render(home).match(/<script>([\s\S]*?)<\/script>/)[1];
        const window = { addEventListener: (_, fn) => fn() };
        vm.runInNewContext(script + '\n;window.dataLayer = dataLayer;', {
            window, URL, location: { href }, get dataLayer() { return window.dataLayer; },
            document: { referrer, createElement: () => ({}), head: { appendChild() {} } }
        });
        const config = [...window.dataLayer].map(args => [...args]).find(args => args[0] === 'config');
        return config[2] || {};
    }

    it('strips the QR payload from the reported page URL but keeps campaign params', () => {
        const { page_location } = reported('https://qr.test/wifi/?utm_source=x&url=hunter2#url=hunter2', '');
        assert.equal(page_location, 'https://qr.test/wifi/?utm_source=x');
    });

    it('strips the QR payload from the reported referrer', () => {
        const { page_referrer } = reported('https://qr.test/', 'https://qr.test/wifi/?url=hunter2');
        assert.equal(page_referrer, 'https://qr.test/wifi/');
    });

    it('does not claim "no tracking" while analytics is loaded', () => {
        for (const page of pages) assert.doesNotMatch(render(page), /no tracking/i);
    });
});

describe('accessibility markup', () => {
    it('ties the options button to its panel, initially collapsed', () => {
        assert.match(render(home), /id="panelHeader" aria-expanded="false" aria-controls="panelContent"/);
    });

    it('announces feedback messages', () => {
        assert.match(render(home), /id="copyFeedback" role="status" aria-live="polite"/);
    });
});

describe('form labels', () => {
    it('labels both gradient colours', () => {
        assert.match(render(home), /id="gradientFrom"[^>]* aria-label="Gradient start"/);
        assert.match(render(home), /id="gradientTo"[^>]* aria-label="Gradient end"/);
    });
});

describe('QR type navigation', () => {
    it('sits above the form and links every page', () => {
        for (const page of pages) {
            const html = render(page);
            const nav = html.match(/<nav class="type-nav"[\s\S]*?<\/nav>/);
            assert.ok(nav, 'type nav present');
            assert.ok(nav.index < html.indexOf('class="main-layout"'));
            const hrefs = [...nav[0].matchAll(/href="([^"]+)"/g)].map(m => m[1]);
            assert.deepEqual(hrefs, pages.map(p => p.slug ? `/${p.slug}/` : '/'));
        }
    });

    it('marks only the current page', () => {
        for (const page of pages) {
            const current = [...render(page).matchAll(/<a href="([^"]+)" aria-current="page"/g)].map(m => m[1]);
            assert.deepEqual(current, [page.slug ? `/${page.slug}/` : '/']);
        }
    });
});
