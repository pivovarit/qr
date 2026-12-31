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
    set innerHTML(_) { this.children = []; }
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
}

function load({ slug = '', search = '', hash = '' } = {}) {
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

    const copied = [];
    let reloads = 0;
    const window = new FakeElement('window');
    Object.assign(window, {
        QRPresets: require('./presets.js'),
        QRShare: require('./share.js'),
        location: { origin: 'https://qr.test', pathname: slug ? `/${slug}/` : '/', search, hash, reload: () => { reloads++; } }
    });
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), {
        window, document, QRCode, QRShare: window.QRShare, URLSearchParams, console,
        navigator: { clipboard: { writeText: async t => { copied.push(t); } } },
        setTimeout: () => 0, clearTimeout: () => {}
    });

    return {
        elements, document, window, renders, copied,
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

describe('options', () => {
    it('does not render anything before there is content', async () => {
        const app = load();
        await app.elements.fgColor.fire('input');
        assert.equal(app.renders.length, 0);
    });

    it('does not bring back a cleared QR', async () => {
        const app = load();
        await app.type('text', 'hi');
        await app.type('text', '');
        await app.elements.fgColor.fire('input');
        assert.equal(app.renders.length, 1);
    });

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
        await app.elements.shareBtn.fire('click');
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
