/* js/qr.js
 * Generate, pratinjau, unduh (PNG), dan cetak label QR.
 * Isi QR berupa URL aplikasi: <base>#/asset/KODE, sehingga scan dari kamera HP
 * langsung membuka detail aset (atau bisa dibaca oleh pemindai ini).
 * Kontrak: Qr.showModal(asset), Qr.renderPreview(el, items), Qr.printLabels(items)
 */
(function () {
  'use strict';

  const UI = window.UI;
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const QR_SIZE = 256;
  const SIZE_STORAGE_KEY = 'aset_qr_print_cfg';

  const PRESETS = {
    sm: { preset: 'sm', qrMm: 24, cols: 4, rows: 6, cellHeightMm: 44, padMm: 2.5, kodePt: 8.5, namaPt: 6.5, previewPx: 84 },
    md: { preset: 'md', qrMm: 40, cols: 3, rows: 4, cellHeightMm: 68, padMm: 4, kodePt: 11, namaPt: 8, previewPx: 120 },
    lg: { preset: 'lg', qrMm: 75, cols: 2, rows: 2, cellHeightMm: 134, padMm: 6, kodePt: 15, namaPt: 11, previewPx: 176 }
  };

  let printCfg = loadSavedConfig();

  function loadSavedConfig() {
    try {
      const raw = localStorage.getItem(SIZE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return normalizeConfig(parsed);
      }
    } catch (_) {}
    return { preset: 'md', qrMm: 40, cols: 0 };
  }

  function normalizeConfig(cfg) {
    const preset = ['sm', 'md', 'lg', 'custom'].indexOf(cfg.preset) >= 0 ? cfg.preset : 'md';
    if (preset !== 'custom') {
      return { preset: preset, qrMm: PRESETS[preset].qrMm, cols: 0 };
    }
    const qrMm = Math.max(15, Math.min(120, Math.round(Number(cfg.qrMm) || 40)));
    const cols = Math.max(0, Math.min(5, Math.round(Number(cfg.cols) || 0)));
    return { preset: 'custom', qrMm: qrMm, cols: cols };
  }

  function setPrintConfig(cfg) {
    printCfg = normalizeConfig(Object.assign({}, printCfg, cfg || {}));
    try { localStorage.setItem(SIZE_STORAGE_KEY, JSON.stringify(printCfg)); } catch (_) {}
    return getPrintSpec();
  }

  function getPrintConfig() {
    return Object.assign({}, printCfg);
  }

  function getPrintSpec(overrideCfg) {
    const cfg = overrideCfg ? normalizeConfig(overrideCfg) : printCfg;
    if (cfg.preset !== 'custom') {
      const p = PRESETS[cfg.preset];
      return Object.assign({}, p, { perPage: p.cols * p.rows, requestedCols: p.cols });
    }
    const qrMm = cfg.qrMm;
    const padMm = Math.max(2, Math.round(qrMm * 0.1));
    const textHeightMm = Math.max(11, Math.round(qrMm * 0.25) + 6);
    const cellHeightMm = Math.min(270, Math.round(qrMm + padMm * 2 + textHeightMm));
    const maxCols = Math.max(1, Math.floor(190 / (qrMm + padMm * 2 + 2)));
    const cols = cfg.cols > 0 ? Math.min(cfg.cols, maxCols) : Math.min(4, maxCols);
    const rows = Math.max(1, Math.floor(274 / cellHeightMm));
    return {
      preset: 'custom',
      qrMm: qrMm,
      cols: cols,
      requestedCols: cfg.cols,
      rows: rows,
      perPage: cols * rows,
      cellHeightMm: cellHeightMm,
      padMm: padMm,
      kodePt: Math.max(7.5, Math.min(18, Number((qrMm * 0.24 + 1.5).toFixed(1)))),
      namaPt: Math.max(6, Math.min(13, Number((qrMm * 0.16 + 1.5).toFixed(1)))),
      previewPx: Math.max(64, Math.min(210, Math.round(qrMm * 2.8)))
    };
  }

  function ensureLib() {
    if (typeof QRCode === 'undefined') {
      UI.toast('Pembuat QR belum dimuat. Periksa koneksi lalu coba lagi.', 'error');
      return false;
    }
    return true;
  }

  /** Alamat dasar aplikasi tanpa query dan hash, misalnya https://user.github.io/aset/ */
  function appBaseUrl() {
    return location.href.split('#')[0].split('?')[0];
  }

  function qrPayload(kode) {
    return appBaseUrl() + '#/asset/' + encodeURIComponent(kode);
  }

  /**
   * Membuat QR sebagai <canvas> di dalam wrapper.
   * Mengembalikan canvas atau null jika library belum siap.
   */
  function makeQrCanvas(wrapper, text, size) {
    if (!ensureLib()) return null;
    wrapper.innerHTML = '';
    const holder = document.createElement('div');
    wrapper.appendChild(holder);
    new QRCode(holder, {
      text: text,
      width: size,
      height: size,
      colorDark: '#000000',
      colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.M
    });
    const canvas = holder.querySelector('canvas');
    if (canvas) return canvas;
    // Beberapa versi qrcode.js hanya menghasilkan <img>
    const img = holder.querySelector('img');
    return img || null;
  }

  function toImageSource(el) {
    if (el.tagName === 'CANVAS') return el.toDataURL('image/png');
    return el.src;
  }

  /* ---------- Modal QR satu aset ---------- */

  let current = null;

  function syncModalSizeButtons() {
    const spec = getPrintSpec();
    const info = $('#qrModalSizeInfo');
    if (info) info.textContent = spec.qrMm + ' mm · ' + spec.perPage + '/A4';
    $$('#qrModalSizeGroup [data-qr-modal-size]').forEach((b) => {
      const active = b.dataset.qrModalSize === spec.preset;
      b.className = (active ? 'btn-primary' : 'btn-secondary') + ' !min-h-[34px] !px-2 text-xs';
    });
  }

  function showModal(asset) {
    if (!asset || !asset.kode_aset) return;
    current = { kode_aset: asset.kode_aset, nama_aset: asset.nama_aset || '' };
    $('#qrNama').textContent = current.nama_aset;
    $('#qrKode').textContent = current.kode_aset;
    const el = makeQrCanvas($('#qrCanvas'), qrPayload(current.kode_aset), QR_SIZE);
    if (!el) return;
    syncModalSizeButtons();
    UI.openModal('qrModal');
  }

  function closeModal() {
    UI.closeModal('qrModal');
  }

  function downloadPng() {
    if (!current) return;
    const canvas = $('#qrCanvas canvas');
    const img = $('#qrCanvas img');
    const src = canvas ? canvas.toDataURL('image/png') : (img && img.src ? img.src : '');
    if (!src) {
      UI.toast('QR belum siap diunduh.', 'warning');
      return;
    }
    const link = document.createElement('a');
    link.href = src;
    link.download = 'QR_' + current.kode_aset + '.png';
    document.body.appendChild(link);
    link.click();
    link.remove();
    UI.toast('QR diunduh.', 'success');
  }

  /* ---------- Pratinjau label ---------- */

  function labelCardHtml(item) {
    return '<div class="label-cell">' +
      '<div class="label-qr"></div>' +
      '<p class="label-nama">' + UI.esc(item.nama_aset) + '</p>' +
      '<p class="label-kode">' + UI.esc(item.kode_aset) + '</p>' +
      '</div>';
  }

  function renderPreview(el, items) {
    if (!el) return;
    if (!items || !items.length) {
      el.innerHTML = '';
      return;
    }
    const spec = getPrintSpec();
    el.innerHTML = items.map(labelCardHtml).join('');
    const cells = el.querySelectorAll('.label-cell');
    items.forEach((item, i) => {
      const holder = cells[i].querySelector('.label-qr');
      makeQrCanvas(holder, qrPayload(item.kode_aset), spec.previewPx);
    });
  }

  /* ---------- Cetak label massal ---------- */

  /**
   * Menyusun halaman A4 berisi label sesuai ukuran & kolom pilihan pengguna, lalu mencetak.
   * QR dibuat lebih dulu sebagai data URL agar tampil stabil saat dicetak.
   */
  function printLabels(items, overrideCfg) {
    if (!items || !items.length) {
      UI.toast('Tidak ada label untuk dicetak.', 'warning');
      return;
    }
    if (!ensureLib()) return;

    const spec = getPrintSpec(overrideCfg);
    const perPage = spec.perPage;
    const renderPx = Math.max(220, Math.min(600, Math.round(spec.qrMm * 6)));

    const sandbox = document.createElement('div');
    sandbox.style.position = 'absolute';
    sandbox.style.left = '-9999px';
    document.body.appendChild(sandbox);

    const pages = [];
    for (let i = 0; i < items.length; i += perPage) {
      pages.push(items.slice(i, i + perPage));
    }

    const html = pages.map((page) => {
      const cells = page.map((item) => {
        const tmp = document.createElement('div');
        const el = makeQrCanvas(tmp, qrPayload(item.kode_aset), renderPx);
        const src = el ? toImageSource(el) : '';
        return '<div class="label-cell">' +
          '<img src="' + src + '" alt="QR ' + UI.esc(item.kode_aset) + '" />' +
          '<div class="label-nama">' + UI.esc(item.nama_aset) + '</div>' +
          '<div class="label-kode">' + UI.esc(item.kode_aset) + '</div>' +
          '</div>';
      });
      while (cells.length < perPage) cells.push('<div class="label-cell" style="border:none"></div>');
      return '<div class="print-grid">' + cells.join('') + '</div>';
    }).join('<div style="page-break-after: always"></div>');

    sandbox.remove();
    const area = $('#printArea');
    area.style.setProperty('--print-cols', String(spec.cols));
    area.style.setProperty('--label-height', spec.cellHeightMm + 'mm');
    area.style.setProperty('--label-pad', spec.padMm + 'mm');
    area.style.setProperty('--qr-size', spec.qrMm + 'mm');
    area.style.setProperty('--kode-fs', spec.kodePt + 'pt');
    area.style.setProperty('--nama-fs', spec.namaPt + 'pt');
    area.innerHTML = html;
    area.setAttribute('aria-hidden', 'false');

    const cleanup = () => {
      area.innerHTML = '';
      area.setAttribute('aria-hidden', 'true');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    // Tunggu gambar selesai dimuat sebelum mencetak
    const imgs = Array.from(area.querySelectorAll('img'));
    const ready = imgs.map((img) => (img.complete ? Promise.resolve() : new Promise((res) => {
      img.onload = res;
      img.onerror = res;
    })));
    Promise.all(ready).then(() => {
      setTimeout(() => window.print(), 150);
    });
  }

  function bindEvents() {
    $('#btnQrClose').addEventListener('click', closeModal);
    $('#btnQrDownload').addEventListener('click', downloadPng);
    $('#btnQrPrint').addEventListener('click', () => {
      if (current) printLabels([current]);
    });
    const sizeGroup = $('#qrModalSizeGroup');
    if (sizeGroup) {
      sizeGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-qr-modal-size]');
        if (!btn) return;
        setPrintConfig({ preset: btn.dataset.qrModalSize });
        syncModalSizeButtons();
      });
    }
  }

  const QRTools = Object.freeze({
    openQrModal: showModal,
    renderLabelSheet: renderPreview,
    printLabelSheet: printLabels,
    getPrintConfig: getPrintConfig,
    setPrintConfig: setPrintConfig,
    getPrintSpec: getPrintSpec,
    showModal: showModal,
    renderPreview: renderPreview,
    printLabels: printLabels
  });

  window.QRTools = QRTools;
  window.Qr = QRTools;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }
})();