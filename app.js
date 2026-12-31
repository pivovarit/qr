const presets = window.QRPresets;

const pathSegments = window.location.pathname.split('/').filter(Boolean);
const pathPreset = (pathSegments.pop() || '').replace(/\.html?$/, '').toLowerCase();
const preset = presets[pathPreset] || presets.text;
const inputGroup = document.getElementById('inputGroup');
const qrContainer = document.getElementById('qrcode');
const qrFrame = document.getElementById('qrFrame');
const actionButtons = document.getElementById('actionButtons');
const downloadBtn = document.getElementById('downloadBtn');
const downloadSvgBtn = document.getElementById('downloadSvgBtn');
const copyBtn = document.getElementById('copyBtn');
const shareBtn = document.getElementById('shareBtn');
const signBtn = document.getElementById('signBtn'); // WiFi page only
const copyFeedback = document.getElementById('copyFeedback');

const panelHeader = document.getElementById('panelHeader');
const panelContent = document.getElementById('panelContent');
const fgColor = document.getElementById('fgColor');
const bgColor = document.getElementById('bgColor');
const sizeSlider = document.getElementById('sizeSlider');
const sizeValue = document.getElementById('sizeValue');
const errorLevel = document.getElementById('errorLevel');
const includeBorder = document.getElementById('includeBorder');
const styleSwitch = document.getElementById('styleSwitch');
let currentStyle = 'classic';
const gradientToggle = document.getElementById('gradientToggle');
const gradientOptions = document.getElementById('gradientOptions');
const gradientFrom = document.getElementById('gradientFrom');
const gradientTo = document.getElementById('gradientTo');

let feedbackTimer = null;
function showFeedback(message, { duration = 2000, isError = false } = {}) {
    clearTimeout(feedbackTimer);
    copyFeedback.textContent = message;
    copyFeedback.classList.toggle('error', isError);
    copyFeedback.classList.add('visible');
    feedbackTimer = setTimeout(() => {
        copyFeedback.classList.remove('visible', 'error');
    }, duration);
}

const ERROR_LEVELS = {
    'L': QRCode.CorrectLevel.L,
    'M': QRCode.CorrectLevel.M,
    'Q': QRCode.CorrectLevel.Q,
    'H': QRCode.CorrectLevel.H
};

panelHeader.addEventListener('click', () => {
    const expanded = panelHeader.classList.toggle('expanded');
    panelContent.classList.toggle('expanded', expanded);
    panelHeader.setAttribute('aria-expanded', expanded);
});

sizeSlider.addEventListener('input', () => {
    sizeValue.textContent = sizeSlider.value + 'px';
    refreshQRCode();
});

// The payload on screen. It can come from a share link rather than the form, so
// restyling and re-sharing must use this instead of re-reading the form.
// While it is null, a faded sample is shown instead.
let currentText = null;
const SAMPLE_TEXT = 'https://qr.pivovarit.com/';

fgColor.addEventListener('input', refreshQRCode);
bgColor.addEventListener('input', refreshQRCode);
errorLevel.addEventListener('change', refreshQRCode);
styleSwitch.addEventListener('click', (e) => {
    const btn = e.target.closest('.style-option');
    if (!btn || btn.dataset.style === currentStyle) return;
    styleSwitch.querySelector('.active').classList.remove('active');
    btn.classList.add('active');
    currentStyle = btn.dataset.style;
    refreshQRCode();
});
gradientToggle.addEventListener('change', () => {
    gradientOptions.style.display = gradientToggle.checked ? 'flex' : 'none';
    refreshQRCode();
});
gradientFrom.addEventListener('input', refreshQRCode);
gradientTo.addEventListener('input', refreshQRCode);

function createInputFields() {
    inputGroup.innerHTML = '';

    preset.fields.forEach(field => {
        if (field.type === 'select') {
            const select = document.createElement('select');
            select.id = field.id;
            select.setAttribute('aria-label', field.label);
            field.options.forEach(opt => {
                const option = document.createElement('option');
                option.value = opt.value;
                option.textContent = opt.label;
                select.appendChild(option);
            });
            select.addEventListener('change', regenerateIfValid);
            inputGroup.appendChild(select);
        } else if (field.type === 'textarea') {
            const textarea = document.createElement('textarea');
            textarea.id = field.id;
            textarea.placeholder = field.placeholder;
            textarea.setAttribute('aria-label', field.placeholder);
            textarea.addEventListener('input', regenerateIfValid);
            inputGroup.appendChild(textarea);
        } else {
            const input = document.createElement('input');
            input.type = field.type;
            input.id = field.id;
            input.placeholder = field.placeholder;
            input.setAttribute('aria-label', field.placeholder);
            input.addEventListener('input', regenerateIfValid);
            inputGroup.appendChild(input);
        }
    });

    const firstInput = inputGroup.querySelector('input, textarea');
    if (firstInput) firstInput.focus();

    clearQRCode();
}

function collectFormValues() {
    const values = {};
    preset.fields.forEach(field => {
        const el = document.getElementById(field.id);
        const value = el ? el.value : '';
        values[field.id] = field.keepSpaces ? value : value.trim();
    });
    return values;
}

function isFormValid() {
    const values = collectFormValues();

    const firstField = preset.fields[0];
    return values[firstField.id].length > 0;
}

function regenerateIfValid() {
    if (isFormValid()) {
        generateQRCode();
    } else {
        clearQRCode();
    }
}

function clearQRCode() {
    currentText = null;
    refreshQRCode();
}

function hideQRCode() {
    qrContainer.innerHTML = '';
    qrFrame.classList.remove('visible');
    styleSwitch.classList.remove('visible');
    actionButtons.classList.remove('visible');
}

function renderQRFromText(text) {
    if (!text) return;
    currentText = text;
    refreshQRCode();
}

function getLook() {
    const size = parseInt(sizeSlider.value);
    return {
        width: size,
        height: size,
        colorDark: fgColor.value,
        colorLight: bgColor.value,
        correctLevel: ERROR_LEVELS[errorLevel.value],
        style: currentStyle,
        gradient: gradientToggle.checked
            ? { type: 'linear', from: gradientFrom.value, to: gradientTo.value }
            : null
    };
}

function refreshQRCode() {
    const isSample = currentText === null;

    qrContainer.innerHTML = '';
    try {
        new QRCode(qrContainer, { text: isSample ? SAMPLE_TEXT : currentText, ...getLook() });
    } catch (err) {
        hideQRCode();
        showFeedback('Text is too long for a QR code - try shorter input or lower error correction', { duration: 4000, isError: true });
        return;
    }

    qrFrame.classList.add('visible');
    qrFrame.classList.toggle('sample', isSample);
    styleSwitch.classList.add('visible');
    actionButtons.classList.toggle('visible', !isSample);
    if (signBtn) signBtn.hidden = !presets.wifi.parse(currentText);
}

function generateQRCode() {
    renderQRFromText(preset.format(collectFormValues()));
}

function getExportCanvas() {
    const canvas = document.querySelector('#qrcode canvas');
    if (!canvas) return null;
    if (!includeBorder.checked) return canvas;

    const padding = QRCode.quietZone(canvas.width, Number(canvas.dataset.modules));
    const padded = document.createElement('canvas');
    padded.width = canvas.width + padding * 2;
    padded.height = canvas.height + padding * 2;
    const ctx = padded.getContext('2d');
    ctx.fillStyle = bgColor.value;
    ctx.fillRect(0, 0, padded.width, padded.height);
    ctx.drawImage(canvas, padding, padding);
    return padded;
}

const coffeeOverlay = document.getElementById('coffeeOverlay');
const coffeeStatus = document.getElementById('coffeeStatus');
const coffeeDismiss = document.getElementById('coffeeDismiss');

// Ask for a coffee once per visit, after the first download.
const COFFEE_SHOWN_KEY = 'coffeeShown';
let coffeeShown = false;
try {
    coffeeShown = window.sessionStorage.getItem(COFFEE_SHOWN_KEY) !== null;
} catch {
    // Storage is blocked: fall back to once per page load.
}

function showCoffeePopup(statusText) {
    coffeeShown = true;
    try {
        window.sessionStorage.setItem(COFFEE_SHOWN_KEY, '1');
    } catch {}
    coffeeStatus.textContent = statusText;
    coffeeOverlay.classList.add('visible');
}

function hideCoffeePopup() {
    coffeeOverlay.classList.remove('visible');
}

coffeeDismiss.addEventListener('click', hideCoffeePopup);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideCoffeePopup();
});
coffeeOverlay.addEventListener('click', (e) => {
    if (e.target === coffeeOverlay) hideCoffeePopup();
});

downloadBtn.addEventListener('click', () => {
    const canvas = getExportCanvas();
    if (!canvas) return;
    saveFile('qrcode.png', canvas.toDataURL('image/png'));
});

downloadSvgBtn.addEventListener('click', () => {
    if (!currentText) return;

    const svg = QRCode.toSVG(currentText, { ...getLook(), margin: includeBorder.checked ? 4 : 0 });
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    saveFile('qrcode.svg', url);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
});

function saveFile(name, href) {
    const link = document.createElement('a');
    link.download = name;
    link.href = href;
    link.click();
    if (coffeeShown) showFeedback('QR code downloaded!');
    else showCoffeePopup('QR code downloaded!');
}

if (signBtn) {
    signBtn.addEventListener('click', () => {
        const wifi = presets.wifi.parse(currentText);
        if (!wifi) return;

        const hasPassword = wifi.encryption !== 'nopass' && wifi.password !== '';
        document.getElementById('signCode').innerHTML = QRCode.toSVG(currentText, { ...getLook(), margin: 4 });
        document.getElementById('signNetwork').textContent = wifi.ssid;
        document.getElementById('signPassword').textContent = wifi.password;
        document.getElementById('signPasswordRow').hidden = !hasPassword;

        document.body.classList.add('printing-sign');
        window.print();
    });
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-sign'));
}

copyBtn.addEventListener('click', async () => {
    const canvas = getExportCanvas();
    if (!canvas) return;

    if (!navigator.clipboard?.write || !window.ClipboardItem) {
        showFeedback('Copy not supported in this browser - try Download instead', { duration: 3000, isError: true });
        return;
    }

    try {
        const clipboardItem = new ClipboardItem({
            'image/png': new Promise((resolve, reject) => {
                canvas.toBlob((blob) => {
                    if (blob) resolve(blob);
                    else reject(new Error('Failed to create image'));
                }, 'image/png');
            })
        });
        await navigator.clipboard.write([clipboardItem]);
        showFeedback('Copied to clipboard!');
    } catch (err) {
        console.error('Clipboard error:', err);
        showFeedback('Copy failed - try Download instead', { duration: 3000, isError: true });
    }
});

shareBtn.addEventListener('click', async () => {
    if (!currentText) return;

    const query = QRShare.buildShareQuery({
        text: currentText,
        fg: fgColor.value,
        bg: bgColor.value,
        size: sizeSlider.value,
        ecl: errorLevel.value,
        style: currentStyle,
        gradient: gradientToggle.checked
            ? { enabled: true, from: gradientFrom.value, to: gradientTo.value }
            : null
    });

    // The payload may hold secrets (WiFi passwords): a fragment is never sent to the server.
    const shareUrl = window.location.origin + window.location.pathname + '#' + query;

    try {
        await navigator.clipboard.writeText(shareUrl);
        showFeedback('Link copied to clipboard!');
    } catch {
        showFeedback('Could not copy link - clipboard access denied', { duration: 3000, isError: true });
    }
});

createInputFields();

function initFromUrlParams() {
    const params = QRShare.readShareParams(window.location.search, window.location.hash);
    const urlParam = params.get('url');

    if (!urlParam) return;

    const isEmbed = params.get('embed') === 'true' || params.get('embed') === '1';
    const hasBorder = params.get('border') !== 'false' && params.get('border') !== '0';

    if (isEmbed) {
        document.body.classList.add('embed-mode');
        if (hasBorder) {
            document.body.classList.add('embed-border');
        }
    }

    const shared = QRShare.parseShareQuery(params);
    if (shared.fg) fgColor.value = shared.fg;
    if (shared.bg) bgColor.value = shared.bg;
    if (shared.size) {
        sizeSlider.value = shared.size;
        sizeValue.textContent = sizeSlider.value + 'px';
    }
    if (shared.ecl) errorLevel.value = shared.ecl;
    if (shared.style) {
        const styleBtn = styleSwitch.querySelector(`.style-option[data-style="${shared.style}"]`);
        if (styleBtn) {
            const active = styleSwitch.querySelector('.active');
            if (active) active.classList.remove('active');
            styleBtn.classList.add('active');
            currentStyle = shared.style;
        }
    }
    if (shared.gradient) {
        gradientToggle.checked = true;
        gradientOptions.style.display = 'flex';
        gradientFrom.value = shared.gradient.from;
        gradientTo.value = shared.gradient.to;
    }

    const textInput = document.getElementById('text');
    if (textInput) {
        textInput.value = urlParam;
        generateQRCode();
    } else {
        renderQRFromText(urlParam);
    }

    if (isEmbed && hasBorder) {
        qrContainer.style.backgroundColor = bgColor.value;
    }
}

initFromUrlParams();

// Opening a share link over an already open page only changes the fragment.
window.addEventListener('hashchange', () => window.location.reload());
