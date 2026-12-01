/**
 * Functions executed INSIDE the page via page.evaluate().
 * Playwright serialises them with toString(), so each must be fully self-contained.
 */

/**
 * Inventory the page: facts, sections, interactive elements, forms, images.
 * Tags each inventoried element with data-maac-el="<index>" so node-side tests can target it
 * precisely during the same page load.
 */
function inventoryPage(maxElements) {
  const text = (s) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const accName = (el) => {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => (document.getElementById(id) || {}).innerText || '').join(' ');
      if (text(t)) return text(t);
    }
    if (el.getAttribute('aria-label')) return text(el.getAttribute('aria-label'));
    if (el.labels && el.labels.length) return text([...el.labels].map((l) => l.innerText).join(' '));
    if (el.tagName === 'IMG') return text(el.getAttribute('alt'));
    if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) return text(el.value);
    if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
      const inner = text(el.innerText || el.textContent);
      if (inner) return inner;
      const img = el.querySelector('img[alt]');
      if (img && text(img.alt)) return text(img.alt);
      const svgTitle = el.querySelector('svg title');
      if (svgTitle) return text(svgTitle.textContent);
    }
    return text(el.getAttribute('title') || el.getAttribute('placeholder'));
  };
  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const t = el.tagName;
    if (t === 'A') return 'link';
    if (t === 'BUTTON' || t === 'SUMMARY') return 'button';
    if (t === 'SELECT') return 'combobox';
    if (t === 'TEXTAREA') return 'textbox';
    if (t === 'IMG') return 'img';
    if (t === 'FORM') return 'form';
    if (t === 'TABLE') return 'table';
    if (t === 'INPUT') {
      return ({ checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', range: 'slider', search: 'searchbox' })[el.type] || 'textbox';
    }
    return 'generic';
  };
  const cssPath = (el) => {
    const okId = (id) => id && /^[A-Za-z][\w-]*$/.test(id) && document.querySelectorAll('#' + id).length === 1;
    if (okId(el.id)) return '#' + el.id;
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && parts.length < 6 && n !== document.body) {
      if (okId(n.id)) { parts.unshift('#' + n.id); break; }
      let sel = n.tagName.toLowerCase();
      const p = n.parentElement;
      if (p) {
        const sib = [...p.children].filter((c) => c.tagName === n.tagName);
        if (sib.length > 1) sel += ':nth-of-type(' + (sib.indexOf(n) + 1) + ')';
      }
      parts.unshift(sel);
      n = p;
    }
    return parts.join(' > ');
  };
  const sectionOf = (el) => {
    const s = el.closest('header,nav,main,footer,aside,section,form,dialog,[role=dialog],[role=navigation],[role=banner],[role=contentinfo],[role=main]');
    if (!s) return 'body';
    const h = s.querySelector('h1,h2,h3,legend');
    const lab = s.getAttribute('aria-label') || (h && text(h.innerText));
    return s.tagName.toLowerCase() + (lab ? ': ' + lab.slice(0, 60) : '');
  };
  const kindOf = (el) => {
    const t = el.tagName;
    const role = el.getAttribute('role');
    const popup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
    if (t === 'SUMMARY') return 'accordion';
    if (role === 'tab') return 'tab';
    if (popup === 'dialog') return 'dialog-trigger';
    if (popup === 'menu' || popup === 'true' || popup === 'listbox' || role === 'menuitem') return 'menu';
    if (el.hasAttribute('aria-expanded') && t !== 'INPUT') return 'accordion';
    if (t === 'A') return 'link';
    if (t === 'SELECT') return 'select';
    if (t === 'TEXTAREA') return 'textarea';
    if (t === 'INPUT') {
      const ty = el.type;
      if (['checkbox', 'radio', 'file', 'email', 'password', 'search', 'number', 'url', 'tel'].includes(ty)) return ty;
      if (['date', 'datetime-local', 'month', 'week', 'time'].includes(ty)) return 'date';
      if (['submit', 'button', 'reset', 'image'].includes(ty)) return 'button';
      if (ty === 'hidden') return null;
      return 'input';
    }
    if (t === 'BUTTON' || role === 'button' || role === 'switch' || role === 'checkbox') return 'button';
    return null;
  };

  const selector = 'a[href],button,input,select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=switch],[role=checkbox],[aria-haspopup],[aria-expanded]';
  const nodes = [...document.querySelectorAll(selector)];
  const seen = new Set();
  const elements = [];
  document.querySelectorAll('[data-maac-el]').forEach((e) => e.removeAttribute('data-maac-el'));
  for (const el of nodes) {
    if (seen.has(el)) continue;
    seen.add(el);
    const kind = kindOf(el);
    if (!kind) continue;
    if (elements.length >= maxElements) break;
    const idx = elements.length;
    el.setAttribute('data-maac-el', String(idx));
    const form = el.closest('form');
    elements.push({
      idx,
      kind,
      role: roleOf(el),
      name: accName(el),
      selector: cssPath(el),
      section: sectionOf(el),
      href: el.tagName === 'A' ? el.href : undefined,
      rawHref: el.tagName === 'A' ? (el.getAttribute('href') || '') : undefined,
      target: el.getAttribute('target') || undefined,
      inputType: el.tagName === 'INPUT' ? el.type : (el.tagName === 'BUTTON' ? (el.getAttribute('type') || 'submit') : undefined),
      inForm: Boolean(form),
      visible: visible(el),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      readOnly: Boolean(el.readOnly),
      expanded: el.getAttribute('aria-expanded'),
      controls: el.getAttribute('aria-controls') || undefined,
    });
  }
  const totalInteractive = nodes.length;

  // Forms
  const forms = [...document.querySelectorAll('form')].slice(0, 10).map((f, i) => {
    f.setAttribute('data-maac-form', String(i));
    const fields = [...f.elements]
      .filter((e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName) && !['hidden', 'submit', 'button', 'reset', 'image'].includes(e.type))
      .slice(0, 30)
      .map((e) => ({
        name: e.name || e.id || '',
        type: e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase(),
        label: accName(e),
        required: Boolean(e.required || e.getAttribute('aria-required') === 'true'),
        nativeRequired: Boolean(e.required),
        pattern: e.getAttribute('pattern') || undefined,
        min: e.getAttribute('min') || undefined,
        max: e.getAttribute('max') || undefined,
        minLength: e.minLength > 0 ? e.minLength : undefined,
        maxLength: e.maxLength > 0 ? e.maxLength : undefined,
      }));
    const submit = f.querySelector('button:not([type]),button[type=submit],input[type=submit],input[type=image]');
    return {
      index: i,
      name: f.getAttribute('aria-label') || f.getAttribute('name') || f.id || ('Form ' + (i + 1)),
      method: (f.getAttribute('method') || 'get').toLowerCase(),
      action: f.getAttribute('action') || '',
      noValidate: f.noValidate,
      hasSubmit: Boolean(submit),
      submitName: submit ? accName(submit) : '',
      hasPassword: Boolean(f.querySelector('input[type=password]')),
      fields,
    };
  });

  // Sections
  const sections = [...document.querySelectorAll('header,nav,main,footer,aside,section,[role=banner],[role=navigation],[role=main],[role=contentinfo]')]
    .slice(0, 40)
    .map((s) => {
      const h = s.querySelector('h1,h2,h3');
      return { tag: s.tagName.toLowerCase(), label: text(s.getAttribute('aria-label') || (h && h.innerText) || '').slice(0, 80) };
    });

  // Images
  const imgs = [...document.images];
  const brokenImages = imgs
    .filter((im) => im.complete && im.naturalWidth === 0 && (im.currentSrc || im.src))
    .slice(0, 20)
    .map((im) => im.currentSrc || im.src);

  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].slice(0, 60).map((h) => ({ level: Number(h.tagName[1]), text: text(h.innerText).slice(0, 120) }));
  const bodyText = (document.body && document.body.innerText) || '';

  return {
    title: document.title || '',
    lang: document.documentElement.getAttribute('lang') || '',
    hasViewportMeta: Boolean(document.querySelector('meta[name=viewport]')),
    textLength: bodyText.trim().length,
    hasMedia: Boolean(document.querySelector('img,svg,canvas,video')),
    headings,
    sections,
    elements,
    totalInteractive,
    forms,
    imageCount: imgs.length,
    brokenImages,
    tables: document.querySelectorAll('table').length,
  };
}

/** Responsive layout metrics at the current viewport size. */
function responsiveMetrics() {
  const vw = window.innerWidth;
  const short = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    else if (el.classList.length) s += '.' + [...el.classList].slice(0, 2).join('.');
    return s;
  };
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const docOverflow = document.documentElement.scrollWidth > vw + 2;
  const offenders = [];
  if (docOverflow) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw + 2 && getComputedStyle(el).position !== 'fixed') {
        // keep only outermost offenders
        if (!offenders.some((o) => o.el.contains(el))) offenders.push({ el, right: Math.round(r.right) });
        if (offenders.length >= 6) break;
      }
    }
  }
  const clickables = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button]')]
    .filter(isVisible)
    .slice(0, 150);
  const outside = clickables
    .filter((el) => { const r = el.getBoundingClientRect(); return r.right > vw + 2 || r.left < -2; })
    .slice(0, 8)
    .map((el) => short(el) + (el.innerText ? ' "' + el.innerText.trim().slice(0, 30) + '"' : ''));
  const overlaps = [];
  const rects = clickables.map((el) => ({ el, r: el.getBoundingClientRect() }));
  for (let i = 0; i < rects.length && overlaps.length < 6; i++) {
    for (let j = i + 1; j < rects.length && overlaps.length < 6; j++) {
      const a = rects[i];
      const b = rects[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w <= 0 || h <= 0) continue;
      const smaller = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if (smaller > 0 && (w * h) / smaller > 0.3) overlaps.push(short(a.el) + ' ↔ ' + short(b.el));
    }
  }
  let smallText = 0;
  const smallSamples = [];
  for (const el of document.querySelectorAll('p,span,a,li,td,th,label,button,small')) {
    if (!el.childNodes.length || !isVisible(el)) continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
    if (!hasText) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 12) { smallText++; if (smallSamples.length < 4) smallSamples.push(short(el) + ' (' + fs + 'px)'); }
  }
  const nav = [...document.querySelectorAll('nav,[role=navigation]')];
  const navVisible = nav.some(isVisible);
  const menuToggle = [...document.querySelectorAll('button,[role=button]')].some((b) =>
    isVisible(b) && (b.hasAttribute('aria-expanded') || /menu|nav|☰/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || ''))));
  return {
    viewportWidth: vw,
    scrollWidth: document.documentElement.scrollWidth,
    docOverflow,
    offenders: offenders.map((o) => short(o.el) + ' (right edge ' + o.right + 'px)'),
    outside,
    overlaps,
    smallText,
    smallSamples,
    hasNav: nav.length > 0,
    navVisible,
    menuToggle,
    textLength: ((document.body && document.body.innerText) || '').trim().length,
  };
}

/** Snapshot interaction-relevant state for one tagged element. */
function elementState(idx) {
  const el = document.querySelector('[data-maac-el="' + idx + '"]');
  if (!el) return null;
  const controlled = el.getAttribute('aria-controls');
  const target = controlled ? document.getElementById(controlled.split(/\s+/)[0]) : null;
  const visibleOf = (n) => { if (!n) return null; const r = n.getBoundingClientRect(); const s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
  const details = el.tagName === 'SUMMARY' ? el.parentElement : null;
  const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog],dialog[open],[aria-modal=true]')].filter(visibleOf).length;
  return {
    expanded: el.getAttribute('aria-expanded'),
    selected: el.getAttribute('aria-selected'),
    pressed: el.getAttribute('aria-pressed'),
    checked: 'checked' in el ? el.checked : el.getAttribute('aria-checked'),
    value: 'value' in el ? String(el.value).slice(0, 200) : null,
    detailsOpen: details ? details.open : null,
    controlledVisible: visibleOf(target),
    dialogs,
    domSize: document.getElementsByTagName('*').length,
    url: location.href,
  };
}

/** HTML5 constraint-validation probe of one form. Never submits. Mutates values then resets. */
function probeForm(formIdx, mode) {
  const f = document.querySelector('[data-maac-form="' + formIdx + '"]');
  if (!f) return null;
  const fields = [...f.elements].filter((e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName) && !['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(e.type));
  const describe = (e) => (e.name || e.id || e.type) + (e.validationMessage ? ' → "' + e.validationMessage.slice(0, 120) + '"' : '');
  const result = { mode, invalid: [], valid: [], formValid: null, details: [] };
  try {
    if (mode === 'empty') {
      for (const e of fields) {
        if (e.type === 'checkbox' || e.type === 'radio') e.checked = false;
        else if (e.tagName === 'SELECT') e.selectedIndex = -1;
        else e.value = '';
      }
      result.formValid = f.checkValidity();
      for (const e of fields) (e.validity.valid ? result.valid : result.invalid).push(describe(e));
    } else if (mode === 'email' || mode === 'url') {
      const bad = mode === 'email' ? 'not-an-email' : 'not a url';
      const re = mode === 'email' ? /e-?mail/i : /url|website|link/i;
      for (const e of fields) {
        const looks = e.type === mode || re.test((e.name || '') + ' ' + (e.id || '') + ' ' + (e.getAttribute('placeholder') || ''));
        if (!looks || e.tagName !== 'INPUT') continue;
        e.value = bad;
        const rejects = !e.validity.valid;
        result.details.push({ field: e.name || e.id || e.type, type: e.type, hasPattern: e.hasAttribute('pattern'), rejects, message: e.validationMessage.slice(0, 160) });
      }
    } else if (mode === 'range') {
      for (const e of fields) {
        if (e.type !== 'number' || (!e.hasAttribute('min') && !e.hasAttribute('max'))) continue;
        const min = parseFloat(e.min);
        e.value = Number.isFinite(min) ? String(min - 1) : String(parseFloat(e.max) + 1);
        result.details.push({ field: e.name || e.id, value: e.value, rejects: !e.validity.valid, message: e.validationMessage.slice(0, 160) });
      }
    }
  } finally {
    f.reset();
  }
  return result;
}

module.exports = { inventoryPage, responsiveMetrics, elementState, probeForm };
