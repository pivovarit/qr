const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { render, pages } = require('./scripts/build.js');

// Just enough DOM to run app.js in node. Only QRCode is faked (no canvas here);
// it records the options of every render.
class FakeElement {
    constructor(tag = 'div', id = '') {
        Object.assign(this, { tag, id, value: '', checked: false, textContent: '', style: {}, dataset: {}, children: [], attrs: {}, listeners: {} });
        const classes = new Set();
        this.classList = {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            contains: c => classes.has(c),
            toggle: (c, on = !classes.has(c)) => { on ? classes.add(c) : classes.delete(c); return on; }
        };
    }
    set innerHTML(html) { this.children = []; this.html = html; }
    get innerHTML() { return this.html; }
    appendChild(child) {
        this.children.push(child);
        if (this.tag === 'select' && this.children.length === 1) this.value = child.value;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    fire(type, event = {}) { return Promise.all((this.listeners[type] || []).map(fn => fn({ target: this, ...event }))); }
    querySelector(selector) {
        const tags = selector.split(',').map(s => s.trim());
        return this.children.find(c => tags.includes(c.tag)) || null;
    }
    focus() {}
    click() { FakeElement.clicked.push(this); }
    toDataURL() { return 'data:image/png;base64,'; }
}

FakeElement.clicked = [];

function fakeStorage() {
    const items = {};
    return { getItem: k => k in items ? items[k] : null, setItem: (k, v) => { items[k] = String(v); } };
}

function load({ slug = '', search = '', hash = '', sessionStorage = fakeStorage() } = {}) {
    const html = render(pages.find(p => p.slug === slug));
    const elements = {};
    for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) {
        if (id !== 'text') elements[id] = new FakeElement('div', id);
    }
    Object.assign(elements.fgColor, { value: '#000000' });
    Object.assign(elements.bgColor, { value: '#ffffff' });
    Object.assign(elements.sizeSlider, { value: '256' });
    Object.assign(elements.errorLevel, { value: 'H' });

    const document = new FakeElement('document');
    document.body = new FakeElement('body');
    document.createElement = tag => new FakeElement(tag);
    document.getElementById = id => elements[id] || elements.inputGroup.children.find(c => c.id === id) || null;
    document.querySelector = s => s === '#qrcode canvas' ? elements.qrcode.querySelector('canvas') : null;

    const renders = [];
    let failNext = false;
    function QRCode(container, options) {
        if (failNext) { failNext = false; throw new Error('Data too long for QR code'); }
        renders.push(options);
        container.appendChild(new FakeElement('canvas'));
    }
    QRCode.CorrectLevel = { L: 0, M: 1, Q: 2, H: 3 };
    QRCode.toSVG = (text, options) => { svgs.push({ text, ...options }); return `<svg>${text}</svg>`; };

    const copied = [];
    const svgs = [];
    const blobs = [];
    let prints = 0;
    FakeElement.clicked = [];
    let reloads = 0;
    const window = new FakeElement('window');
    Object.assign(window, {
        QRPresets: require('./presets.js'),
        QRShare: require('./share.js'),
        location: { origin: 'https://qr.test', pathname: slug ? `/${slug}/` : '/', search, hash, reload: () => { reloads++; } },
        print: () => { prints++; }
    });
    Object.defineProperty(window, 'sessionStorage', {
        get: () => typeof sessionStorage === 'function' ? sessionStorage() : sessionStorage
    });
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), {
        window, document, QRCode, QRShare: window.QRShare, URLSearchParams, console,
        Blob: class { constructor(parts, options) { Object.assign(this, { text: parts.join(''), type: options.type }); } },
        URL: { createObjectURL: blob => { blobs.push(blob); return 'blob:x'; }, revokeObjectURL: () => {} },
        navigator: { clipboard: { writeText: async t => { copied.push(t); } } },
        setTimeout: () => 0, clearTimeout: () => {}
    });

    return {
        elements, document, window, renders, copied, svgs, blobs,
        prints: () => prints,
        last: () => renders[renders.length - 1],
        reloads: () => reloads,
        failNextRender: () => { failNext = true; },
        type: (id, value) => { const el = document.getElementById(id); el.value = value; return el.fire('input'); }
    };
}

const WIFI = 'WIFI:T:WPA;S:Home;P:hunter2;;';
const sharedWifi = '#' + new URLSearchParams({ url: WIFI });

describe('share links', () => {
    it('puts the payload in the fragment, never in the query string', async () => {
        const app = load({ slug: 'wifi' });
        await app.type('ssid', 'Home');
        await app.type('password', 'hunter2');
        await app.elements.shareBtn.fire('click');
        const url = new URL(app.copied[0]);
        assert.equal(url.search, '');
        assert.equal(new URLSearchParams(url.hash.slice(1)).get('url'), WIFI);
    });

    it('opens fragment links', () => {
        assert.equal(load({ slug: 'wifi', hash: sharedWifi }).last().text, WIFI);
    });

    it('still opens old ?url= links', () => {
        assert.equal(load({ search: '?url=hello&ecl=l' }).last().text, 'hello');
    });

    it('reloads when a share link is opened over an already open page', async () => {
        const app = load();
        app.window.location.hash = '#url=x';
        await app.window.fire('hashchange');
        assert.equal(app.reloads(), 1);
    });

    it('keeps the default background when the shared colour is invalid', () => {
        assert.equal(load({ hash: '#url=x&bg=red' }).last().colorLight, '#ffffff');
    });

    it('applies shared colours, size and error level', () => {
        const opts = load({ hash: '#url=x&fg=112233&bg=abcdef&size=512&ecl=q' }).last();
        assert.deepEqual([opts.colorDark, opts.colorLight, opts.width, opts.correctLevel], ['#112233', '#abcdef', 512, 2]);
    });
});

describe('editing a shared preset QR', () => {
    it('keeps the payload when options change', async () => {
        const app = load({ slug: 'wifi', hash: sharedWifi });
        app.elements.fgColor.value = '#112233';
        await app.elements.fgColor.fire('input');
        assert.equal(app.last().colorDark, '#112233');
        assert.equal(app.last().text, WIFI);
    });

    it('re-shares the payload on screen, not the empty form', async () => {
        const app = load({ slug: 'wifi', hash: sharedWifi });
        await app.elements.shareBtn.fire('click');
        assert.equal(new URLSearchParams(new URL(app.copied[0]).hash.slice(1)).get('url'), WIFI);
    });
});

describe('sample QR', () => {
    const isSample = app => app.elements.qrFrame.classList.contains('sample');
    const canExport = app => app.elements.actionButtons.classList.contains('visible');

    it('is shown before there is content, without export buttons', () => {
        const app = load();
        assert.equal(app.renders.length, 1);
        assert.ok(isSample(app));
        assert.ok(!canExport(app));
    });

    it('is restyled by the options', async () => {
        const app = load();
        app.elements.fgColor.value = '#112233';
        await app.elements.fgColor.fire('input');
        assert.equal(app.last().colorDark, '#112233');
        assert.ok(isSample(app));
    });

    it('gives way to real content and returns once that is cleared', async () => {
        const app = load();
        await app.type('text', 'hi');
        assert.equal(app.last().text, 'hi');
        assert.ok(!isSample(app) && canExport(app));
        await app.type('text', '');
        assert.notEqual(app.last().text, 'hi');
        assert.ok(isSample(app) && !canExport(app));
    });

    it('is not shown over a shared QR', () => {
        const app = load({ slug: 'wifi', hash: sharedWifi });
        assert.ok(!isSample(app) && canExport(app));
    });
});

describe('coffee popup', () => {
    const popup = app => app.elements.coffeeOverlay.classList;
    const toast = app => app.elements.copyFeedback;
    async function ready(options) {
        const app = load(options);
        await app.type('text', 'hi');
        return app;
    }

    it('appears after the first download only, then a toast confirms', async () => {
        const app = await ready();
        await app.elements.downloadBtn.fire('click');
        assert.ok(popup(app).contains('visible'));
        await app.elements.coffeeDismiss.fire('click');
        await app.elements.downloadBtn.fire('click');
        assert.ok(!popup(app).contains('visible'));
        assert.equal(toast(app).textContent, 'QR code downloaded!');
        assert.ok(toast(app).classList.contains('visible'));
    });

    it('stays away on the other pages during the same visit', async () => {
        const sessionStorage = fakeStorage();
        await (await ready({ sessionStorage })).elements.downloadBtn.fire('click');
        const app = await ready({ sessionStorage });
        await app.elements.downloadBtn.fire('click');
        assert.ok(!popup(app).contains('visible'));
    });

    it('is replaced by a toast when sharing', async () => {
        const app = await ready();
        await app.elements.shareBtn.fire('click');
        assert.ok(!popup(app).contains('visible'));
        assert.equal(toast(app).textContent, 'Link copied to clipboard!');
    });

    it('does not break downloads when storage is blocked', async () => {
        const app = await ready({ sessionStorage: () => { throw new Error('SecurityError'); } });
        await app.elements.downloadBtn.fire('click');
        await app.elements.coffeeDismiss.fire('click');
        await app.elements.downloadBtn.fire('click');
        assert.ok(!popup(app).contains('visible'));
        assert.equal(toast(app).textContent, 'QR code downloaded!');
    });
});

describe('options', () => {

    it('retries text that was too long once error correction is lowered', async () => {
        const app = load();
        app.failNextRender();
        await app.type('text', 'long');
        app.elements.errorLevel.value = 'L';
        await app.elements.errorLevel.fire('change');
        assert.equal(app.last().text, 'long');
    });
});

describe('accessibility', () => {
    it('reflects the options panel state in aria-expanded', async () => {
        const { panelHeader } = load().elements;
        await panelHeader.fire('click');
        assert.equal(panelHeader.attrs['aria-expanded'], 'true');
        await panelHeader.fire('click');
        assert.equal(panelHeader.attrs['aria-expanded'], 'false');
    });

    it('closes the coffee popup on Escape', async () => {
        const app = load();
        await app.type('text', 'hi');
        await app.elements.downloadBtn.fire('click');
        assert.ok(app.elements.coffeeOverlay.classList.contains('visible'));
        await app.document.fire('keydown', { key: 'Escape' });
        assert.ok(!app.elements.coffeeOverlay.classList.contains('visible'));
    });

    it('labels every generated field', () => {
        for (const { slug } of pages) {
            for (const el of load({ slug }).elements.inputGroup.children) {
                assert.ok(el.attrs['aria-label'] && el.attrs['aria-label'] !== 'undefined', `${slug}: ${el.id}`);
            }
        }
    });
});

describe('SVG download', () => {
    it('saves the QR on screen with the chosen look', async () => {
        const app = load({ slug: 'wifi', hash: sharedWifi + '&fg=112233&style=dots&size=512' });
        app.elements.includeBorder.checked = true;
        await app.elements.downloadSvgBtn.fire('click');
        const { text, colorDark, width, margin } = app.svgs[0];
        assert.deepEqual([text, colorDark, width, margin], [WIFI, '#112233', 512, 4]);
        assert.equal(app.blobs[0].type, 'image/svg+xml');
        assert.equal(app.blobs[0].text, `<svg>${WIFI}</svg>`);
        assert.equal(FakeElement.clicked[0].download, 'qrcode.svg');
    });

    it('honours the border option', async () => {
        const app = load({ hash: '#url=x' });
        app.elements.includeBorder.checked = false;
        await app.elements.downloadSvgBtn.fire('click');
        assert.equal(app.svgs[0].margin, 0);
    });
});

describe('WiFi sign', () => {
    it('prints the network, password and code, even from a shared link', async () => {
        const app = load({ slug: 'wifi', hash: '#' + new URLSearchParams({ url: 'WIFI:T:WPA;S:My\\;Net;P:a\\:b;;' }) });
        const { signBtn, signNetwork, signPassword, signPasswordRow, signCode } = app.elements;
        assert.equal(signBtn.hidden, false);
        await signBtn.fire('click');
        assert.equal(signNetwork.textContent, 'My;Net');
        assert.equal(signPassword.textContent, 'a:b');
        assert.equal(signPasswordRow.hidden, false);
        assert.match(signCode.innerHTML, /<svg>/);
        assert.equal(app.prints(), 1);
    });

    it('leaves out the password for an open network', async () => {
        const app = load({ slug: 'wifi', hash: '#url=' + encodeURIComponent('WIFI:T:nopass;S:Cafe;;') });
        await app.elements.signBtn.fire('click');
        assert.equal(app.elements.signPasswordRow.hidden, true);
    });

    it('only replaces the page while the sign is printing', async () => {
        const app = load({ slug: 'wifi', hash: sharedWifi });
        await app.elements.signBtn.fire('click');
        assert.ok(app.document.body.classList.contains('printing-sign'));
        await app.window.fire('afterprint');
        assert.ok(!app.document.body.classList.contains('printing-sign'));
    });

    it('is not offered when the code is not a WiFi network', () => {
        assert.equal(load({ slug: 'wifi', hash: '#url=hello' }).elements.signBtn.hidden, true);
    });

    it('exists only on the WiFi page', () => {
        for (const { slug } of pages) assert.equal('signBtn' in load({ slug }).elements, slug === 'wifi', slug);
    });
});

describe('form values', () => {
    it('keeps spaces at the edges of a WiFi password but trims other fields', async () => {
        const app = load({ slug: 'wifi' });
        await app.type('ssid', ' Home ');
        await app.type('password', ' a b ');
        assert.equal(app.last().text, 'WIFI:T:WPA;S:Home;P: a b ;;');
    });
});
