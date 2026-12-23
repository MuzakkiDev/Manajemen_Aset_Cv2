/* ============================================================
 * js/app.js
 * Router hash (#/...), state, render semua view, dan utilitas UI.
 *
 * Kontrak dengan modul Tahap 4 (dipanggil di sini):
 *   Scanner.open({ onDecode(text) })   Scanner.close()
 *   UploadTools.open({ kodeAset, jenisDefault, source, onUploaded })
 *       source: 'camera' | 'gallery' | undefined
 *   QRTools.openQrModal(asset)
 *   QRTools.renderLabelSheet(containerEl, assets)
 *   QRTools.printLabelSheet(assets)
 * Modul-modul tersebut memiliki modal masing-masing dan menutupnya
 * sendiri melalui UI.closeModal().
 * ============================================================ */

(function () {
  'use strict';

  /* ==========================================================
   * 1. UTILITAS DOM & FORMAT (diekspor sebagai window.UI)
   * ========================================================== */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function debounce(fn, ms) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function rupiah(n) {
    return 'Rp ' + Number(n || 0).toLocaleString('id-ID');
  }

  function formatMoney(n) {
    const num = Number(n || 0);
    return num ? num.toLocaleString('id-ID') : '';
  }

  function isDateStr(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
  }

  function formatDate(s) {
    if (!s) return '-';
    const d = new Date(String(s).length === 10 ? s + 'T00:00:00' : String(s).replace(' ', 'T'));
    if (isNaN(d)) return String(s);
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatDateTime(s) {
    if (!s) return '-';
    const d = new Date(String(s).replace(' ', 'T'));
    if (isNaN(d)) return String(s);
    return d.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /** Selisih hari dari hari ini ke tanggal yyyy-mm-dd. Null bila kosong/tidak valid. */
  function daysUntil(s) {
    s = toDateValue(s);
    if (!s) return null;
    const target = new Date(s + 'T00:00:00');
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((target - today) / 86400000);
  }

  const UI = {
    esc: esc,
    rupiah: rupiah,
    formatMoney: formatMoney,
    formatDate: formatDate,
    dateTime: formatDateTime,
    daysUntil: daysUntil,
    isDateStr: isDateStr,

    icons() {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
    },

    toast(message, type, ms) {
      const root = $('#toastRoot');
      if (!root) return;
      const el = document.createElement('div');
      el.className = 'toast toast-' + (type || 'info');
      el.setAttribute('role', type === 'error' ? 'alert' : 'status');
      el.innerHTML = '<span class="flex-1">' + esc(message) + '</span>';
      root.appendChild(el);
      while (root.children.length > 3) root.removeChild(root.firstElementChild);
      setTimeout(() => {
        el.classList.add('is-leaving');
        setTimeout(() => el.remove(), 220);
      }, ms || 3500);
    },

    setLoading(on, text) {
      const ov = $('#loadingOverlay');
      if (!ov) return;
      if (on) {
        loadingCount++;
        $('#loadingText').textContent = text || 'Memproses...';
        ov.classList.remove('hidden');
      } else {
        loadingCount = Math.max(0, loadingCount - 1);
        if (loadingCount === 0) ov.classList.add('hidden');
      }
    },

    setBtnLoading(btn, on, text) {
      if (!btn) return;
      btn.disabled = !!on;
      btn.classList.toggle('is-loading', !!on);
      const label = btn.querySelector('.btn-label');
      if (!label) return;
      if (on) {
        if (label.dataset.orig === undefined) label.dataset.orig = label.textContent;
        label.textContent = text || 'Memproses...';
      } else if (label.dataset.orig !== undefined) {
        label.textContent = label.dataset.orig;
        delete label.dataset.orig;
      }
    },

    openModal(id) {
      const m = document.getElementById(id);
      if (m) m.classList.add('is-open');
    },

    closeModal(id) {
      const m = document.getElementById(id);
      if (!m || !m.classList.contains('is-open')) return;
      m.classList.remove('is-open');
      document.dispatchEvent(new CustomEvent('modal:closed', { detail: { id: id } }));
    },

    confirmDialog(opts) {
      const o = opts || {};
      return new Promise((resolve) => {
        pendingConfirm = resolve;
        $('#confirmTitle').textContent = o.title || 'Konfirmasi';
        $('#confirmMessage').textContent = o.message || '';
        const ok = $('#btnConfirmOk');
        ok.textContent = o.okText || 'Ya, lanjutkan';
        ok.className = o.danger ? 'btn-danger' : 'btn-primary';
        UI.openModal('confirmModal');
      });
    }
  };

  let loadingCount = 0;
  let pendingConfirm = null;

  function settleConfirm(value) {
    if (!pendingConfirm) return;
    const resolve = pendingConfirm;
    pendingConfirm = null;
    resolve(value);
  }

  window.UI = UI;

  /* ==========================================================
   * 2. STATE
   * ========================================================== */

  const state = {
    user: null,
    master: null,
    currentView: null,
    list: {
      q: '', kategori: '', lokasi: '', kondisi: '', status: '',
      sortBy: 'updated_at', sortDir: 'desc',
      page: 1, totalPages: 1, total: 0,
      includeDeleted: false,
      selectMode: false,
      selected: new Set(),
      items: []
    },
    detail: { asset: null, documents: [], kode: null },
    opname: {
      sessions: [],
      current: null,
      items: [],
      drafts: {},
      filter: ''
    },
    form: { mode: 'new', kode: null, asset: null, prefill: null, dirty: false },
    labelPrefill: null
  };

  let booted = false;
  let listReq = 0;
  let assetCache = null;
  let assetCacheAt = 0;

  const VIEW_IDS = {
    login: 'view-login', home: 'view-home', list: 'view-list',
    asset: 'view-detail', form: 'view-form', label: 'view-label',
    opname: 'view-opname', account: 'view-account'
  };
  const TITLES = {
    home: 'Beranda', list: 'Daftar aset', asset: 'Detail aset',
    form: 'Form aset', label: 'Cetak label', opname: 'Stock Opname', account: 'Akun'
  };
  const NAV_FOR = { home: 'home', list: 'list', asset: 'list', form: 'list', label: 'label', opname: 'opname', account: 'account' };

  function canEdit() {
    return !!state.user && APP_CONFIG.ROLE_RANK[state.user.role] >= APP_CONFIG.ROLE_RANK.Operator;
  }

  function isAdmin() {
    return !!state.user && state.user.role === 'Admin';
  }

  /* ==========================================================
   * 3. ROUTER
   * ========================================================== */

  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean).map((p) => {
      try { return decodeURIComponent(p); } catch (_) { return p; }
    });
    return { name: parts[0] || '', param: parts[1] || '', sub: parts[2] || '' };
  }

  /** Pindah halaman dengan riwayat (tombol kembali bekerja). */
  function go(path) {
    const target = '#/' + path;
    if (location.hash === target) {
      route();
    } else {
      location.hash = target;
    }
  }

  /** Pindah halaman tanpa riwayat (dipakai untuk pengalihan guard). */
  function redirect(path) {
    history.replaceState(null, '', '#/' + path);
    route();
  }

  async function route() {
    if (!booted) return;
    const r = parseHash();
    const name = r.name || 'home';

    if (!state.user) {
      if (name !== 'login') return redirect('login');
      return showLogin();
    }
    if (name === 'login') return redirect('home');
    if (!VIEW_IDS[name]) return redirect('home');

    if (name === 'form') {
      if (!canEdit()) {
        UI.toast('Anda tidak memiliki akses untuk menambah atau mengubah aset.', 'warning');
        return redirect('list');
      }
      if (r.param !== 'new' && !(r.param === 'edit' && r.sub)) return redirect('list');
    }
    if (name === 'asset' && !r.param) return redirect('list');

    if (state.currentView === 'form' && name !== 'form') {
      state.form.dirty = false;
    }

    showView(name);
    await ensureMaster();

    switch (name) {
      case 'home': return loadHome();
      case 'list': return loadList();
      case 'asset': return loadDetail(r.param);
      case 'form': return loadForm(r);
      case 'label': return loadLabel();
      case 'opname': return loadOpname(r.param);
      case 'account': return loadAccount();
    }
  }

  function showLogin() {
    state.currentView = 'login';
    showView('login');
    const form = $('#formLogin');
    clearErrors(form);
    $('#loginUsername').focus();
  }

  function showView(name) {
    state.currentView = name;
    $$('[data-view]').forEach((el) => el.classList.add('hidden'));
    const target = document.getElementById(VIEW_IDS[name]);
    if (target) target.classList.remove('hidden');

    const loggedIn = !!state.user;
    $('#appHeader').classList.toggle('hidden', !loggedIn || name === 'login');
    $('#bottomNav').classList.toggle('hidden', !loggedIn || name === 'login');
    $('#btnAddAsset').classList.toggle('hidden', !(loggedIn && canEdit() && (name === 'list' || name === 'home')));

    $('#headerTitle').textContent = TITLES[name] || APP_CONFIG.APP_NAME;
    $('#headerUser').textContent = loggedIn ? state.user.nama + ' · ' + state.user.role : '';
    $$('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.nav === NAV_FOR[name]));
    $$('.nav-item-desktop').forEach((b) => {
      if (b.dataset.nav !== 'scan') {
        b.classList.toggle('is-active', b.dataset.nav === NAV_FOR[name]);
      }
    });

    document.title = (TITLES[name] ? TITLES[name] + ' · ' : '') + APP_CONFIG.APP_NAME;
    window.scrollTo(0, 0);
    UI.icons();
  }

  /* ==========================================================
   * 4. HELPER DATA & ERROR
   * ========================================================== */

  function handleError(err) {
    if (err && err.code === 'UNAUTH') return;
    UI.toast((err && err.message) || 'Terjadi kesalahan. Silakan coba lagi.', 'error', 5000);
  }

  const CUSTOM_LOKASI_KEY = 'aset_custom_lokasi';

  function getCustomLocations() {
    try {
      const raw = localStorage.getItem(CUSTOM_LOKASI_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()) : [];
    } catch (_) {
      return [];
    }
  }

  function mergeCustomLocations(master) {
    if (!master) return master;
    const base = Array.isArray(master.lokasi) ? master.lokasi.slice() : [];
    const seen = new Set(base.map((x) => String(x).trim().toLowerCase()));
    getCustomLocations().forEach((loc) => {
      const key = loc.trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        base.push(loc.trim());
      }
    });
    master.lokasi = base;
    return master;
  }

  function saveCustomLocation(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    const list = getCustomLocations();
    const exists = list.some((x) => x.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      list.push(clean);
      try { localStorage.setItem(CUSTOM_LOKASI_KEY, JSON.stringify(list)); } catch (_) {}
    }
    if (state.master) mergeCustomLocations(state.master);
    return true;
  }

  async function ensureMaster() {
    if (state.master || !state.user) return state.master;
    const res = await Api.getMaster();
    state.master = mergeCustomLocations(res.data);
    return state.master;
  }

  function loadMasterQuietly() {
    ensureMaster().catch(() => {});
  }

  function invalidateCache() {
    assetCache = null;
    assetCacheAt = 0;
  }

  /** Mengambil seluruh aset aktif (dipakai dashboard dan label). Di-cache 60 detik. */
  async function getAllAssets() {
    if (assetCache && Date.now() - assetCacheAt < 60000) return assetCache;
    const out = [];
    let page = 1;
    let totalPages = 1;
    do {
      const res = await Api.listAssets({
        page: page,
        pageSize: APP_CONFIG.PAGE_SIZE_MAX,
        sortBy: 'kode_aset',
        sortDir: 'asc'
      });
      out.push(...res.data.items);
      totalPages = res.data.totalPages;
      page++;
    } while (page <= totalPages);
    assetCache = out;
    assetCacheAt = Date.now();
    return out;
  }

  function normalizeKode(raw) {
    let s = String(raw || '').trim();
    const hashMatch = s.match(/#\/asset\/([^/?#\s]+)/i);
    if (hashMatch) {
      try { s = decodeURIComponent(hashMatch[1]); } catch (_) { s = hashMatch[1]; }
    } else {
      try {
        const k = new URL(s).searchParams.get('kode');
        if (k) s = k;
      } catch (_) { /* bukan URL, lanjut */ }
    }
    s = s.trim().toUpperCase();
    return APP_CONFIG.KODE_PATTERN.test(s) ? s : '';
  }

  function sameKode(a, b) {
    return String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();
  }

  function conditionBadge(k) {
    const map = { 'Baik': 'badge-success', 'Rusak Ringan': 'badge-warning', 'Rusak Berat': 'badge-danger' };
    return '<span class="badge ' + (map[k] || 'badge-neutral') + '">' + esc(k || '-') + '</span>';
  }

  function statusBadge(s) {
    const map = { 'Aktif': 'badge-info', 'Dipinjam': 'badge-warning', 'Maintenance': 'badge-warning', 'Dihapusbukukan': 'badge-neutral' };
    return '<span class="badge ' + (map[s] || 'badge-neutral') + '">' + esc(s || '-') + '</span>';
  }

  function countBy(items, key) {
    const map = new Map();
    items.forEach((a) => {
      const label = a[key] ? String(a[key]) : '(kosong)';
      map.set(label, (map.get(label) || 0) + 1);
    });
    return Array.from(map.entries()).sort((x, y) => y[1] - x[1]);
  }

  /* ==========================================================
   * 5. FORM HELPER
   * ========================================================== */

  function clearErrors(form) {
    if (!form) return;
    $$('[data-err]', form).forEach((el) => { el.textContent = ''; });
    $$('.is-invalid', form).forEach((el) => el.classList.remove('is-invalid'));
  }

  function setFieldError(form, name, message) {
    const el = form.querySelector('[data-err="' + name + '"]');
    if (el) el.textContent = message;
    const input = form.elements[name];
    if (input) input.classList.add('is-invalid');
  }

  function showFormError(id, message) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('hidden', !message);
  }

  /* ==========================================================
   * 6. LOGIN, LOGOUT, TEMA, SESI
   * ========================================================== */

  async function onLogin(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    showFormError('loginError', '');

    const username = $('#loginUsername').value.trim().toLowerCase();
    const password = $('#loginPassword').value;
    let ok = true;
    if (!username) { setFieldError(form, 'username', 'Username wajib diisi.'); ok = false; }
    if (!password) { setFieldError(form, 'password', 'Password wajib diisi.'); ok = false; }
    if (!ok) return;

    const btn = $('#btnLogin');
    UI.setBtnLoading(btn, true, 'Memeriksa...');
    try {
      const res = await Api.login(username, password);
      Api.setToken(res.data.token);
      state.user = res.data.user;
      $('#loginPassword').value = '';
      loadMasterQuietly();
      UI.toast('Selamat datang, ' + state.user.nama + '.', 'success');
      redirect('home');
    } catch (err) {
      showFormError('loginError', err.message);
    } finally {
      UI.setBtnLoading(btn, false);
    }
  }

  async function onLogout() {
    try { await Api.logout(); } catch (_) { /* sesi mungkin sudah habis */ }
    clearSession();
    UI.toast('Anda sudah keluar.', 'info');
    redirect('login');
  }

  function clearSession() {
    Api.clearToken();
    state.user = null;
    state.master = null;
    state.list.selected.clear();
    state.list.selectMode = false;
    state.labelPrefill = null;
    state.form = { mode: 'new', kode: null, asset: null, prefill: null, dirty: false };
    invalidateCache();
  }

  function onAuthExpired() {
    if (!state.user) return;
    clearSession();
    UI.toast('Sesi Anda sudah habis. Silakan masuk kembali.', 'warning', 5000);
    redirect('login');
  }

  function togglePasswordVisibility() {
    const input = $('#loginPassword');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    const btn = $('#btnTogglePassword');
    btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
    btn.innerHTML = '<i data-lucide="' + (show ? 'eye-off' : 'eye') + '" class="w-5 h-5"></i>';
    UI.icons();
  }

  function applyTheme(isDark) {
    document.documentElement.classList.toggle('dark', !!isDark);
    const btn = $('#btnTheme');
    if (btn) {
      btn.innerHTML = '<i data-lucide="' + (isDark ? 'sun' : 'moon') + '" class="w-5 h-5"></i>';
    }
    const btnLogin = $('#btnLoginTheme');
    if (btnLogin) {
      btnLogin.innerHTML = '<i data-lucide="' + (isDark ? 'sun' : 'moon') + '" class="w-5 h-5"></i>';
    }
    UI.icons();
  }

  function toggleTheme() {
    const dark = !document.documentElement.classList.contains('dark');
    applyTheme(dark);
    try { localStorage.setItem(APP_CONFIG.STORAGE_KEYS.THEME, dark ? 'dark' : 'light'); } catch (_) {}
  }

  /* ==========================================================
   * 7. BERANDA (DASHBOARD)
   * ========================================================== */

  async function loadHome() {
    $('#homeName').textContent = state.user ? state.user.nama : '';
    try {
      const items = await getAllAssets();
      renderDashboard(items);
    } catch (err) {
      handleError(err);
    }
  }

  function renderDashboard(items) {
    const total = items.length;
    const nilai = items.reduce((s, a) => s + (Number(a.harga_perolehan) || 0), 0);
    const rusak = items.filter((a) => a.kondisi === 'Rusak Ringan' || a.kondisi === 'Rusak Berat').length;
    const garansi = items.filter((a) => {
      const d = daysUntil(a.garansi_sampai);
      return d !== null && d >= 0;
    });

    $('#statTotal').textContent = total.toLocaleString('id-ID');
    $('#statValue').textContent = rupiah(nilai);
    $('#statRusak').textContent = rusak.toLocaleString('id-ID');
    $('#statGaransi').textContent = garansi.length.toLocaleString('id-ID');

    renderKategoriChart($('#chartKategori'), countBy(items, 'kategori'), total);
    renderKondisiChart($('#chartKondisi'), countBy(items, 'kondisi'), total);
    renderLokasiChart(countBy(items, 'lokasi'), total);
    renderAlerts(items);
    UI.icons();
  }

  const KAT_COLORS = ['#9f1239', '#0f766e', '#d97706', '#4f46e5', '#0284c7', '#7c3aed', '#64748b'];
  const KONDISI_COLORS = {
    'Baik': '#10b981',
    'Rusak Ringan': '#f59e0b',
    'Rusak Berat': '#ef4444'
  };
  let lastLokasiCounts = [];
  let lastLokasiTotal = 0;
  let lokasiExpanded = false;

  function fmtPct(n, total) {
    if (!total || !n) return '0%';
    const p = (n / total) * 100;
    if (p < 1) return p.toFixed(1).replace('.', ',') + '%';
    return (p >= 10 ? Math.round(p) : p.toFixed(1).replace('.', ',')).toString().replace(/,0$/, '') + '%';
  }

  function filterListByChart(field, value) {
    Object.assign(state.list, {
      q: '', kategori: '', lokasi: '', kondisi: '', status: '',
      includeDeleted: false, page: 1
    });
    state.list[field] = value;
    go('list');
  }

  function renderKategoriChart(container, counts, total) {
    const meta = $('#chartKategoriMeta');
    if (meta) meta.textContent = counts.length ? counts.length + ' kategori' : '';
    container.innerHTML = '';
    if (!counts.length) {
      container.innerHTML = '<p class="text-sm text-slate-500 dark:text-slate-400">Belum ada data.</p>';
      return;
    }

    const segs = counts.map(([, n], i) => {
      const w = total ? ((n / total) * 100).toFixed(2) : 0;
      const color = KAT_COLORS[i % KAT_COLORS.length];
      return '<div style="width:' + w + '%;background:' + color + '" class="h-full first:rounded-l-full last:rounded-r-full transition-all duration-500"></div>';
    }).join('');

    const rows = counts.map(([label, n], i) => {
      const color = KAT_COLORS[i % KAT_COLORS.length];
      return '<button type="button" data-filter-field="kategori" data-filter-val="' + esc(label) + '" class="chart-row flex items-center justify-between gap-3">' +
        '<span class="flex items-center gap-2.5 min-w-0">' +
          '<span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:' + color + '"></span>' +
          '<span class="text-sm font-medium truncate">' + esc(label) + '</span>' +
        '</span>' +
        '<span class="flex items-center gap-2 shrink-0 tabular-nums">' +
          '<span class="text-xs text-slate-500 dark:text-slate-400">' + fmtPct(n, total) + '</span>' +
          '<span class="text-sm font-bold min-w-[2.25rem] text-right">' + n.toLocaleString('id-ID') + '</span>' +
        '</span>' +
      '</button>';
    }).join('');

    container.innerHTML =
      '<div class="flex h-2.5 w-full rounded-full overflow-hidden gap-0.5 mb-3 bg-slate-100 dark:bg-white/[0.06]">' + segs + '</div>' +
      '<div class="space-y-0.5">' + rows + '</div>';
  }

  function renderKondisiChart(container, counts, total) {
    const meta = $('#chartKondisiMeta');
    const order = ['Baik', 'Rusak Ringan', 'Rusak Berat'];
    const sorted = counts.slice().sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return b[1] - a[1];
    });
    const baik = sorted.find(([l]) => l === 'Baik');
    if (meta) meta.textContent = baik && total ? fmtPct(baik[1], total) + ' baik' : '';

    container.innerHTML = '';
    if (!sorted.length) {
      container.innerHTML = '<p class="text-sm text-slate-500 dark:text-slate-400">Belum ada data.</p>';
      return;
    }

    const r = 38;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    const arcs = sorted.map(([label, n], i) => {
      const frac = total ? n / total : 0;
      const len = Math.max(frac > 0 ? 1.5 : 0, frac * circ);
      const color = KONDISI_COLORS[label] || KAT_COLORS[i % KAT_COLORS.length];
      const svg = '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="11" ' +
        'stroke-dasharray="' + len.toFixed(2) + ' ' + circ.toFixed(2) + '" ' +
        'stroke-dashoffset="' + (-offset).toFixed(2) + '" stroke-linecap="butt"></circle>';
      offset += frac * circ;
      return svg;
    }).join('');

    const legend = sorted.map(([label, n], i) => {
      const color = KONDISI_COLORS[label] || KAT_COLORS[i % KAT_COLORS.length];
      return '<button type="button" data-filter-field="kondisi" data-filter-val="' + esc(label) + '" class="chart-row flex items-center justify-between gap-2 !py-1.5">' +
        '<span class="flex items-center gap-2 min-w-0">' +
          '<span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:' + color + '"></span>' +
          '<span class="text-sm font-medium truncate">' + esc(label) + '</span>' +
        '</span>' +
        '<span class="flex items-center gap-2 shrink-0 tabular-nums">' +
          '<span class="text-xs text-slate-500 dark:text-slate-400">' + fmtPct(n, total) + '</span>' +
          '<span class="text-sm font-bold min-w-[2rem] text-right">' + n.toLocaleString('id-ID') + '</span>' +
        '</span>' +
      '</button>';
    }).join('');

    container.innerHTML =
      '<div class="flex items-center gap-4">' +
        '<div class="relative w-24 h-24 sm:w-28 sm:h-28 shrink-0">' +
          '<svg viewBox="0 0 100 100" class="w-full h-full -rotate-90">' +
            '<circle cx="50" cy="50" r="' + r + '" fill="none" class="donut-track" stroke-width="11"></circle>' +
            arcs +
          '</svg>' +
          '<div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">' +
            '<span class="text-base sm:text-lg font-extrabold leading-none tabular-nums">' + total.toLocaleString('id-ID') + '</span>' +
            '<span class="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">aset</span>' +
          '</div>' +
        '</div>' +
        '<div class="flex-1 min-w-0 space-y-0.5">' + legend + '</div>' +
      '</div>';
  }

  function renderLokasiChart(counts, total) {
    lastLokasiCounts = counts;
    lastLokasiTotal = total;
    const container = $('#chartLokasi');
    const meta = $('#chartLokasiMeta');
    const toggleBtn = $('#btnLokasiToggle');
    const limit = 10;

    if (meta) {
      meta.textContent = counts.length
        ? counts.length + ' lokasi terdaftar · klik untuk lihat aset'
        : '';
    }
    if (toggleBtn) {
      const hasMore = counts.length > limit;
      toggleBtn.classList.toggle('hidden', !hasMore);
      if (hasMore) {
        toggleBtn.textContent = lokasiExpanded
          ? 'Ringkas'
          : 'Lihat semua (' + counts.length + ')';
      }
    }

    container.innerHTML = '';
    if (!counts.length) {
      container.innerHTML = '<p class="text-sm text-slate-500 dark:text-slate-400">Belum ada data.</p>';
      return;
    }

    const visible = lokasiExpanded ? counts : counts.slice(0, limit);
    const max = counts[0][1] || 1;
    const itemsHtml = visible.map(([label, n], i) => {
      const barPct = max ? Math.max(4, Math.round((n / max) * 100)) : 0;
      const isTop = i < 3;
      const fillColor = isTop ? '#9f1239' : '#be123c';
      const fillOpacity = isTop ? '1' : '0.58';
      return '<button type="button" data-filter-field="lokasi" data-filter-val="' + esc(label) + '" class="chart-row lokasi-item !p-2.5">' +
        '<div class="flex items-center justify-between gap-2 mb-2">' +
          '<span class="flex items-center gap-2 min-w-0">' +
            '<span class="lokasi-rank' + (isTop ? ' lokasi-rank--top' : '') + '">' + (i + 1) + '</span>' +
            '<span class="text-xs sm:text-[13px] font-semibold truncate">' + esc(label) + '</span>' +
          '</span>' +
          '<span class="flex items-baseline gap-1.5 shrink-0 tabular-nums">' +
            '<span class="text-xs sm:text-sm font-bold">' + n.toLocaleString('id-ID') + '</span>' +
            '<span class="text-[10px] text-slate-500 dark:text-slate-400">' + fmtPct(n, total) + '</span>' +
          '</span>' +
        '</div>' +
        '<div class="chart-track">' +
          '<div class="chart-fill" style="width:' + barPct + '%;background:' + fillColor + ';opacity:' + fillOpacity + '"></div>' +
        '</div>' +
      '</button>';
    }).join('');

    container.innerHTML = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">' + itemsHtml + '</div>';
  }

  function renderAlerts(items) {
    const alerts = [];
    items.forEach((a) => {
      const d = daysUntil(a.garansi_sampai);
      if (a.kondisi === 'Rusak Berat') alerts.push({ a: a, text: 'Rusak berat', tone: 'danger' });
      if (a.status === 'Maintenance') alerts.push({ a: a, text: 'Maintenance', tone: 'warning' });
      if (d !== null && d >= 0 && d <= APP_CONFIG.WARRANTY_ALERT_DAYS) {
        alerts.push({ a: a, text: 'Garansi ' + d + ' hari lagi', tone: 'info' });
      }
    });

    const ul = $('#alertList');
    ul.innerHTML = '';
    if (!alerts.length) {
      ul.innerHTML = '<li class="py-3 text-sm text-slate-500 dark:text-slate-400">Tidak ada hal yang perlu perhatian.</li>';
      return;
    }
    alerts.slice(0, 20).forEach((item) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<button type="button" data-kode="' + esc(item.a.kode_aset) + '" class="w-full text-left py-3 px-1 flex items-center justify-between gap-3 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50">' +
          '<span class="min-w-0">' +
            '<span class="block font-medium truncate">' + esc(item.a.nama_aset) + '</span>' +
            '<span class="block text-xs font-mono text-slate-500 dark:text-slate-400">' + esc(item.a.kode_aset) + '</span>' +
          '</span>' +
          '<span class="badge badge-' + item.tone + ' shrink-0">' + esc(item.text) + '</span>' +
        '</button>';
      ul.appendChild(li);
    });
  }

  async function openStatModal(kind) {
    const titleEl = $('#statModalTitle');
    const subEl = $('#statModalSubtitle');
    const ul = $('#statModalList');
    titleEl.textContent = kind === 'rusak' ? 'Aset rusak' : 'Aset masih bergaransi';
    subEl.textContent = 'Memuat data...';
    ul.innerHTML = '<li class="skeleton h-14 my-2"></li>';
    UI.openModal('statDetailModal');
    UI.icons();

    let items;
    try {
      items = await getAllAssets();
    } catch (err) {
      UI.closeModal('statDetailModal');
      handleError(err);
      return;
    }

    ul.innerHTML = '';
    if (kind === 'rusak') {
      const rows = items
        .filter((a) => a.kondisi === 'Rusak Berat' || a.kondisi === 'Rusak Ringan')
        .sort((a, b) => (a.kondisi === b.kondisi ? String(a.nama_aset).localeCompare(String(b.nama_aset)) : a.kondisi === 'Rusak Berat' ? -1 : 1));
      const berat = rows.filter((a) => a.kondisi === 'Rusak Berat').length;
      const ringan = rows.length - berat;
      subEl.textContent = rows.length
        ? rows.length + ' aset (' + berat + ' rusak berat · ' + ringan + ' rusak ringan)'
        : 'Semua aset dalam kondisi baik';
      if (!rows.length) {
        ul.innerHTML = '<li class="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Tidak ada aset dengan kondisi rusak saat ini.</li>';
        return;
      }
      rows.forEach((a) => {
        const tone = a.kondisi === 'Rusak Berat' ? 'danger' : 'warning';
        const li = document.createElement('li');
        li.innerHTML =
          '<button type="button" data-kode="' + esc(a.kode_aset) + '" class="w-full text-left py-3 px-1.5 flex items-center justify-between gap-3 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50">' +
            '<span class="min-w-0">' +
              '<span class="block font-medium truncate">' + esc(a.nama_aset) + '</span>' +
              '<span class="block text-xs text-slate-500 dark:text-slate-400"><span class="font-mono">' + esc(a.kode_aset) + '</span>' + (a.lokasi ? ' · ' + esc(a.lokasi) : '') + '</span>' +
            '</span>' +
            '<span class="badge badge-' + tone + ' shrink-0">' + esc(a.kondisi) + '</span>' +
          '</button>';
        ul.appendChild(li);
      });
    } else {
      const rows = items
        .map((a) => ({ a: a, days: daysUntil(a.garansi_sampai) }))
        .filter((x) => x.days !== null && x.days >= 0)
        .sort((x, y) => x.days - y.days);
      const soon = rows.filter((x) => x.days <= APP_CONFIG.WARRANTY_ALERT_DAYS).length;
      subEl.textContent = rows.length
        ? rows.length + ' aset bergaransi aktif' + (soon ? ' (' + soon + ' akan habis ≤ ' + APP_CONFIG.WARRANTY_ALERT_DAYS + ' hari)' : '')
        : 'Tidak ada garansi aktif';
      if (!rows.length) {
        ul.innerHTML = '<li class="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Belum ada aset dengan garansi yang masih aktif.</li>';
        return;
      }
      rows.forEach(({ a, days }) => {
        const tone = days <= APP_CONFIG.WARRANTY_ALERT_DAYS ? 'warning' : 'success';
        const label = days === 0 ? 'Hari ini' : days + ' hari lagi';
        const tgl = formatDate(toDateValue(a.garansi_sampai));
        const li = document.createElement('li');
        li.innerHTML =
          '<button type="button" data-kode="' + esc(a.kode_aset) + '" class="w-full text-left py-3 px-1.5 flex items-center justify-between gap-3 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50">' +
            '<span class="min-w-0">' +
              '<span class="block font-medium truncate">' + esc(a.nama_aset) + '</span>' +
              '<span class="block text-xs text-slate-500 dark:text-slate-400"><span class="font-mono">' + esc(a.kode_aset) + '</span>' + (a.lokasi ? ' · ' + esc(a.lokasi) : '') + ' · s.d. ' + esc(tgl) + '</span>' +
            '</span>' +
            '<span class="badge badge-' + tone + ' shrink-0">' + esc(label) + '</span>' +
          '</button>';
        ul.appendChild(li);
      });
    }
  }

  /* ==========================================================
   * 8. DAFTAR ASET
   * ========================================================== */

  function populateFilters() {
    const m = state.master || {};
    const L = state.list;
    fillSelect($('#filterKategori'), m.kategori || [], 'Semua', L.kategori);
    fillSelect($('#filterLokasi'), m.lokasi || [], 'Semua', L.lokasi);
    fillSelect($('#filterKondisi'), m.kondisi || [], 'Semua', L.kondisi);
    fillSelect($('#filterStatus'), m.status || [], 'Semua', L.status);
  }

  function fillSelect(sel, values, placeholder, current) {
    if (!sel) return;
    const list = values.slice();
    if (current && list.indexOf(current) === -1) list.push(current);
    sel.innerHTML = '';
    const first = document.createElement('option');
    first.value = '';
    first.textContent = placeholder;
    sel.appendChild(first);
    list.forEach((v) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      sel.appendChild(o);
    });
    sel.value = current || '';
  }

  function isAllAssetsSelected() {
    const L = state.list;
    if (!L.total) return false;
    const cap = Math.min(L.total, APP_CONFIG.LABEL_MAX);
    return L.selected.size >= cap || (L.total <= L.items.length && L.items.length > 0 && L.items.every((a) => L.selected.has(a.kode_aset)));
  }

  function syncListControls() {
    const L = state.list;
    $('#searchInput').value = L.q;
    $('#sortBy').value = L.sortBy;
    $('#sortDir').value = L.sortDir;
    $('#filterDeleted').checked = L.includeDeleted;
    $('#filterDeletedWrap').classList.toggle('hidden', !isAdmin());
    $('#listSelectBar').classList.toggle('hidden', !L.selectMode);
    $('#btnSelectMode').querySelector('span').textContent = L.selectMode ? 'Selesai memilih' : 'Pilih untuk label';
    $('#selectCount').textContent = L.selected.size;
    const btnAll = $('#btnSelectAll');
    if (btnAll) {
      const lbl = btnAll.querySelector('.btn-label');
      if (lbl && !btnAll.classList.contains('is-loading')) {
        lbl.textContent = isAllAssetsSelected() ? 'Batal pilih semua' : 'Pilih semua';
      }
      btnAll.disabled = L.total === 0;
    }
  }

  async function loadList() {
    populateFilters();
    syncListControls();
    const L = state.list;
    const reqId = ++listReq;

    $('#assetListSkeleton').classList.remove('hidden');
    $('#assetList').classList.add('hidden');
    $('#emptyList').classList.add('hidden');

    try {
      const res = await Api.listAssets({
        q: L.q,
        kategori: L.kategori,
        lokasi: L.lokasi,
        kondisi: L.kondisi,
        status: L.status,
        sortBy: L.sortBy,
        sortDir: L.sortDir,
        page: L.page,
        pageSize: APP_CONFIG.PAGE_SIZE,
        includeDeleted: L.includeDeleted
      });
      if (reqId !== listReq) return;

      const d = res.data;
      L.page = d.page;
      L.totalPages = d.totalPages;
      L.total = d.total;
      L.items = d.items;

      syncListControls();
      renderAssetList();
      $('#listCount').textContent = d.total.toLocaleString('id-ID') + ' aset';
      $('#emptyList').classList.toggle('hidden', d.items.length > 0);
      renderPagination();
    } catch (err) {
      if (reqId === listReq) handleError(err);
    } finally {
      if (reqId === listReq) {
        $('#assetListSkeleton').classList.add('hidden');
        $('#assetList').classList.remove('hidden');
      }
    }
  }

  function renderAssetList() {
    const ul = $('#assetList');
    const L = state.list;
    ul.innerHTML = '';
    L.items.forEach((a) => {
      const sel = L.selected.has(a.kode_aset);
      const li = document.createElement('li');
      const checkbox = L.selectMode
        ? '<span class="mt-1 grid place-items-center w-5 h-5 rounded border shrink-0 ' +
            (sel ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-300 dark:border-slate-600') + '">' +
            (sel ? '<i data-lucide="check" class="w-3.5 h-3.5"></i>' : '') +
          '</span>'
        : '';
      const thumb = a.foto_url
        ? '<img class="asset-thumb" src="' + esc(a.foto_url) + '" alt="" loading="lazy" />'
        : '<div class="asset-thumb grid place-items-center text-slate-400"><i data-lucide="image" class="w-6 h-6"></i></div>';
      const deleted = a.is_deleted ? '<span class="badge badge-danger">Dihapus</span>' : '';

      li.innerHTML =
        '<article class="asset-item ' + (sel ? 'is-selected' : '') + '" data-kode="' + esc(a.kode_aset) + '" tabindex="0" role="button">' +
          checkbox + thumb +
          '<div class="min-w-0 flex-1">' +
            '<p class="font-mono text-xs text-slate-500 dark:text-slate-400">' + esc(a.kode_aset) + '</p>' +
            '<p class="font-semibold truncate">' + esc(a.nama_aset) + '</p>' +
            '<p class="text-sm text-slate-500 dark:text-slate-400 truncate">' + esc(a.kategori) + ' · ' + esc(a.lokasi) + '</p>' +
            '<div class="flex flex-wrap gap-1.5 mt-2">' + conditionBadge(a.kondisi) + statusBadge(a.status) + deleted + '</div>' +
          '</div>' +
        '</article>';
      ul.appendChild(li);
    });
    UI.icons();
  }

  function renderPagination() {
    const L = state.list;
    const nav = $('#pagination');
    nav.classList.toggle('hidden', L.totalPages <= 1);
    $('#pageInfo').textContent = 'Halaman ' + L.page + ' dari ' + L.totalPages;
    $('#btnPrev').disabled = L.page <= 1;
    $('#btnNext').disabled = L.page >= L.totalPages;
  }

  function toggleSelect(kode) {
    const sel = state.list.selected;
    if (sel.has(kode)) sel.delete(kode);
    else sel.add(kode);
    syncListControls();
    renderAssetList();
  }

  function exportWorkbookXlsx(sheets, filename) {
    if (!window.XLSX || !XLSX.utils) {
      UI.toast('Library Excel belum dimuat. Periksa koneksi internet lalu muat ulang.', 'error');
      return false;
    }
    const thinBorder = { style: 'thin', color: { rgb: '475569' } };
    const allBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
    const headerStyle = {
      fill: { fgColor: { rgb: 'BAE6FD' } },
      font: { bold: true, color: { rgb: '0F172A' } },
      alignment: { vertical: 'center' },
      border: allBorders
    };
    const bodyStyle = {
      alignment: { vertical: 'center' },
      border: allBorders
    };

    const wb = XLSX.utils.book_new();
    sheets.forEach((s) => {
      const ws = XLSX.utils.aoa_to_sheet(s.rows);
      const colWidths = [];
      const rowCount = s.rows.length;
      const colCount = s.rows.reduce((m, r) => Math.max(m, r.length), 0);

      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < colCount; c++) {
          const val = s.rows[r][c];
          const len = String(val === null || val === undefined ? '' : val).length;
          colWidths[c] = Math.min(48, Math.max(colWidths[c] || 10, len + 3));

          const addr = XLSX.utils.encode_cell({ r: r, c: c });
          if (!ws[addr]) ws[addr] = { t: 's', v: '' };
          ws[addr].s = r === 0 ? headerStyle : bodyStyle;
        }
      }
      ws['!cols'] = colWidths.map((wch) => ({ wch: wch }));
      XLSX.utils.book_append_sheet(wb, ws, String(s.name || 'Sheet1').slice(0, 31));
    });
    XLSX.writeFile(wb, filename);
    return true;
  }

  async function exportAssetsExcel() {
    const L = state.list;
    const btn = $('#btnExportAssetsExcel');
    UI.setBtnLoading(btn, true, 'Menyiapkan...');
    try {
      let page = 1;
      let totalPages = 1;
      const all = [];
      do {
        const res = await Api.listAssets({
          q: L.q,
          kategori: L.kategori,
          lokasi: L.lokasi,
          kondisi: L.kondisi,
          status: L.status,
          sortBy: L.sortBy,
          sortDir: L.sortDir,
          page: page,
          pageSize: APP_CONFIG.PAGE_SIZE_MAX,
          includeDeleted: L.includeDeleted
        });
        all.push(...(res.data.items || []));
        totalPages = res.data.totalPages || 1;
        page++;
      } while (page <= totalPages);

      if (!all.length) {
        UI.toast('Tidak ada data aset untuk diekspor.', 'warning');
        return;
      }

      const rows = [[
        'Kode Aset', 'Nama Aset', 'Kategori', 'Merek', 'Model', 'Serial Number',
        'Lokasi', 'Penanggung Jawab', 'Tanggal Perolehan', 'Harga Perolehan (Rp)',
        'Garansi Sampai', 'Kondisi', 'Status', 'Keterangan', 'Terakhir Diubah', 'Diubah Oleh'
      ]];
      all.forEach((a) => {
        rows.push([
          a.kode_aset || '',
          a.nama_aset || '',
          a.kategori || '',
          a.merek || '',
          a.model || '',
          a.serial_number || '',
          a.lokasi || '',
          a.penanggung_jawab || '',
          toDateValue(a.tanggal_perolehan),
          a.harga_perolehan !== '' && a.harga_perolehan !== undefined && a.harga_perolehan !== null ? Number(a.harga_perolehan) || 0 : '',
          toDateValue(a.garansi_sampai),
          a.kondisi || '',
          a.status || '',
          a.keterangan || '',
          formatDateTime(a.updated_at),
          a.updated_by || ''
        ]);
      });

      const stamp = new Date().toLocaleDateString('en-CA', { timeZone: APP_CONFIG.TZ });
      if (exportWorkbookXlsx([{ name: 'Daftar Aset', rows: rows }], 'Daftar_Aset_' + stamp + '.xlsx')) {
        UI.toast(all.length + ' aset diekspor ke Excel.', 'success');
      }
    } catch (err) {
      handleError(err);
    } finally {
      UI.setBtnLoading(btn, false);
    }
  }

  function bindListEvents() {
    const L = state.list;

    $('#searchInput').addEventListener('input', debounce((e) => {
      L.q = e.target.value.trim();
      L.page = 1;
      loadList();
    }, 300));

    const filterMap = {
      filterKategori: 'kategori', filterLokasi: 'lokasi',
      filterKondisi: 'kondisi', filterStatus: 'status',
      sortBy: 'sortBy', sortDir: 'sortDir'
    };
    Object.keys(filterMap).forEach((id) => {
      $('#' + id).addEventListener('change', (e) => {
        L[filterMap[id]] = e.target.value;
        L.page = 1;
        loadList();
      });
    });

    $('#filterDeleted').addEventListener('change', (e) => {
      if (!isAdmin()) return;
      L.includeDeleted = e.target.checked;
      L.page = 1;
      loadList();
    });

    $('#btnFilterToggle').addEventListener('click', (e) => {
      const panel = $('#filterPanel');
      const open = panel.classList.toggle('hidden') === false;
      e.currentTarget.setAttribute('aria-expanded', String(open));
    });

    $('#btnFilterReset').addEventListener('click', () => {
      Object.assign(L, { kategori: '', lokasi: '', kondisi: '', status: '', sortBy: 'updated_at', sortDir: 'desc', includeDeleted: false, page: 1 });
      loadList();
    });

    $('#btnPrev').addEventListener('click', () => { if (L.page > 1) { L.page--; loadList(); } });
    $('#btnNext').addEventListener('click', () => { if (L.page < L.totalPages) { L.page++; loadList(); } });

    $('#btnExportAssetsExcel').addEventListener('click', exportAssetsExcel);
    $('#btnSelectMode').addEventListener('click', () => {
      L.selectMode = !L.selectMode;
      if (!L.selectMode) L.selected.clear();
      syncListControls();
      renderAssetList();
    });
    $('#btnSelectAll').addEventListener('click', async () => {
      if (!L.items.length && L.total === 0) return;
      if (isAllAssetsSelected()) {
        L.selected.clear();
        syncListControls();
        renderAssetList();
        return;
      }

      if (L.total <= L.items.length) {
        L.items.forEach((a) => L.selected.add(a.kode_aset));
        syncListControls();
        renderAssetList();
        return;
      }

      const btn = $('#btnSelectAll');
      UI.setBtnLoading(btn, true, 'Memilih...');
      try {
        let page = 1;
        let totalPages = 1;
        const collected = [];
        do {
          const res = await Api.listAssets({
            q: L.q,
            kategori: L.kategori,
            lokasi: L.lokasi,
            kondisi: L.kondisi,
            status: L.status,
            sortBy: L.sortBy,
            sortDir: L.sortDir,
            page: page,
            pageSize: APP_CONFIG.PAGE_SIZE_MAX,
            includeDeleted: L.includeDeleted
          });
          collected.push(...res.data.items);
          totalPages = res.data.totalPages;
          page++;
        } while (page <= totalPages && collected.length < APP_CONFIG.LABEL_MAX);

        collected.slice(0, APP_CONFIG.LABEL_MAX).forEach((a) => L.selected.add(a.kode_aset));
        if (L.total > APP_CONFIG.LABEL_MAX) {
          UI.toast('Maksimal ' + APP_CONFIG.LABEL_MAX + ' aset dipilih sekaligus untuk cetak label.', 'warning', 4500);
        }
        syncListControls();
        renderAssetList();
      } catch (err) {
        handleError(err);
      } finally {
        UI.setBtnLoading(btn, false);
        syncListControls();
      }
    });
    $('#btnSelectCancel').addEventListener('click', () => {
      L.selectMode = false;
      L.selected.clear();
      syncListControls();
      renderAssetList();
    });
    $('#btnLabelSelected').addEventListener('click', () => {
      if (!L.selected.size) return UI.toast('Pilih minimal satu aset.', 'warning');
      state.labelPrefill = Array.from(L.selected);
      L.selectMode = false;
      L.selected.clear();
      go('label');
    });

    const list = $('#assetList');
    list.addEventListener('click', (e) => {
      const card = e.target.closest('.asset-item');
      if (!card) return;
      if (L.selectMode) toggleSelect(card.dataset.kode);
      else go('asset/' + encodeURIComponent(card.dataset.kode));
    });
    list.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const card = e.target.closest('.asset-item');
      if (card) card.click();
    });
  }

  /* ==========================================================
   * 9. DETAIL ASET
   * ========================================================== */

  async function loadDetail(kode) {
    state.detail.kode = kode;
    UI.setLoading(true, 'Memuat detail aset...');
    try {
      const res = await Api.getAsset(kode);
      state.detail.asset = res.data.asset;
      state.detail.documents = res.data.documents || [];
      renderDetail();
    } catch (err) {
      if (err.code === 'NOT_FOUND' || err.code === 'DELETED') {
        UI.toast(err.message, 'warning', 4500);
        redirect('list');
      } else {
        handleError(err);
        redirect('list');
      }
    } finally {
      UI.setLoading(false);
    }
  }

  function reloadDetail() {
    invalidateCache();
    if (state.currentView === 'asset' && state.detail.kode) loadDetail(state.detail.kode);
  }

  function dlItem(label, value) {
    return '<div><dt class="text-xs text-slate-500 dark:text-slate-400">' + esc(label) + '</dt>' +
      '<dd class="font-medium break-words">' + value + '</dd></div>';
  }

  function renderDetail() {
    const a = state.detail.asset;
    const deleted = !!a.is_deleted;
    const editable = canEdit() && !deleted;

    $('#detailKode').textContent = a.kode_aset;
    $('#detailNama').textContent = a.nama_aset;
    $('#detailDeletedBadge').classList.toggle('hidden', !deleted);

    const foto = $('#detailFoto');
    const fotoEmpty = $('#detailFotoEmpty');
    if (a.foto_url) {
      foto.src = a.foto_url;
      foto.classList.remove('hidden');
      fotoEmpty.classList.add('hidden');
    } else {
      foto.removeAttribute('src');
      foto.classList.add('hidden');
      fotoEmpty.classList.remove('hidden');
    }

    $('#detailKondisi').className = 'badge ' + ({ 'Baik': 'badge-success', 'Rusak Ringan': 'badge-warning', 'Rusak Berat': 'badge-danger' }[a.kondisi] || 'badge-neutral');
    $('#detailKondisi').textContent = a.kondisi || '-';
    $('#detailStatus').className = 'badge ' + ({ 'Aktif': 'badge-info', 'Dipinjam': 'badge-warning', 'Maintenance': 'badge-warning', 'Dihapusbukukan': 'badge-neutral' }[a.status] || 'badge-neutral');
    $('#detailStatus').textContent = a.status || '-';

    const garansiEl = $('#detailGaransi');
    const d = daysUntil(a.garansi_sampai);
    if (d === null) {
      garansiEl.classList.add('hidden');
    } else {
      garansiEl.classList.remove('hidden');
      if (d < 0) {
        garansiEl.className = 'badge badge-danger';
        garansiEl.textContent = 'Garansi habis';
      } else if (d <= APP_CONFIG.WARRANTY_ALERT_DAYS) {
        garansiEl.className = 'badge badge-warning';
        garansiEl.textContent = 'Garansi ' + d + ' hari lagi';
      } else {
        garansiEl.className = 'badge badge-info';
        garansiEl.textContent = 'Garansi s.d. ' + formatDate(a.garansi_sampai);
      }
    }

    $('#detailInfo').innerHTML = [
      dlItem('Kategori', esc(a.kategori || '-')),
      dlItem('Lokasi', esc(a.lokasi || '-')),
      dlItem('Merek', esc(a.merek || '-')),
      dlItem('Model', esc(a.model || '-')),
      dlItem('Serial number', '<span class="font-mono">' + esc(a.serial_number || '-') + '</span>'),
      dlItem('Penanggung jawab', esc(a.penanggung_jawab || '-')),
      dlItem('Tanggal perolehan', esc(formatDate(a.tanggal_perolehan))),
      dlItem('Harga perolehan', esc(rupiah(a.harga_perolehan))),
      dlItem('Garansi sampai', esc(d === null ? '-' : formatDate(toDateValue(a.garansi_sampai)))),
      dlItem('Sisa garansi', esc(d === null ? '-' : d < 0 ? 'Sudah habis (' + (-d) + ' hari lalu)' : d === 0 ? 'Berakhir hari ini' : d + ' hari lagi')),
      dlItem('Terakhir diubah', esc(formatDateTime(a.updated_at) + ' · ' + (a.updated_by || '-'))),
      dlItem('Keterangan', esc(a.keterangan || '-'))
    ].join('');

    $('#btnEdit').classList.toggle('hidden', !editable);
    $('#btnRestore').classList.toggle('hidden', !(isAdmin() && deleted));
    $('#btnFotoKamera').classList.toggle('hidden', !editable);
    $('#btnFotoGaleri').classList.toggle('hidden', !editable);
    $('#btnAddDoc').classList.toggle('hidden', !editable);

    renderDocs(state.detail.documents);
    UI.icons();
  }

  function docIcon(jenis) {
    return { Foto: 'image', Nota: 'receipt', Garansi: 'shield-check', Manual: 'book-open', BAST: 'file-signature' }[jenis] || 'file';
  }

  function renderDocs(docs) {
    const ul = $('#docList');
    ul.innerHTML = '';
    $('#docEmpty').classList.toggle('hidden', docs.length > 0);
    const editable = canEdit() && !state.detail.asset.is_deleted;

    docs.forEach((d) => {
      const li = document.createElement('li');
      li.className = 'py-3 flex items-center gap-3';
      li.innerHTML =
        '<span class="grid place-items-center w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0">' +
          '<i data-lucide="' + docIcon(d.jenis) + '" class="w-5 h-5"></i>' +
        '</span>' +
        '<div class="min-w-0 flex-1">' +
          '<p class="font-medium truncate">' + esc(d.nama_dokumen) + '</p>' +
          '<p class="text-xs text-slate-500 dark:text-slate-400">' + esc(d.jenis) + ' · ' + esc(formatDateTime(d.uploaded_at)) + ' · ' + esc(d.uploaded_by) + '</p>' +
        '</div>' +
        '<a href="' + esc(d.file_url) + '" target="_blank" rel="noopener" class="btn-ghost !px-2">Buka</a>' +
        (editable
          ? '<button type="button" class="icon-btn text-red-600 dark:text-red-400" data-action="delete-doc" data-id="' + esc(d.id) + '" aria-label="Hapus dokumen"><i data-lucide="trash-2" class="w-4 h-4"></i></button>'
          : '');
      ul.appendChild(li);
    });
    UI.icons();
  }

  async function onDeleteDoc(id) {
    const ok = await UI.confirmDialog({
      title: 'Hapus dokumen?',
      message: 'Berkas akan dipindahkan ke sampah Google Drive.',
      okText: 'Ya, hapus',
      danger: true
    });
    if (!ok) return;
    UI.setLoading(true, 'Menghapus dokumen...');
    try {
      const res = await Api.deleteDocument(id);
      UI.toast(res.message, 'success');
      reloadDetail();
    } catch (err) {
      handleError(err);
    } finally {
      UI.setLoading(false);
    }
  }

  async function onRestoreAsset() {
    UI.setLoading(true, 'Memulihkan aset...');
    try {
      const res = await Api.restoreAsset(state.detail.kode);
      UI.toast(res.message, 'success');
      reloadDetail();
    } catch (err) {
      handleError(err);
    } finally {
      UI.setLoading(false);
    }
  }

  function openUpload(opts) {
    if (!window.UploadTools || typeof UploadTools.open !== 'function') {
      UI.toast('Modul unggah belum tersedia.', 'error');
      return;
    }
    UploadTools.open(Object.assign({
      kodeAset: state.detail.kode,
      onUploaded: () => reloadDetail()
    }, opts));
  }

  /* ==========================================================
   * 10. FORM ASET (TAMBAH / EDIT)
   * ========================================================== */

  function fillMasterSelects(form, asset) {
    const m = state.master || {};
    fillSelect(form.elements.kategori, m.kategori || [], 'Pilih kategori...', asset ? asset.kategori : '');
    fillSelect(form.elements.lokasi, m.lokasi || [], 'Pilih lokasi...', asset ? asset.lokasi : '');
    fillSelect(form.elements.kondisi, m.kondisi || [], 'Pilih kondisi...', asset ? asset.kondisi : '');
    fillSelect(form.elements.status, m.status || [], 'Pilih status...', asset ? asset.status : '');
  }

  // Server bisa mengirim tanggal sebagai ISO penuh; input[type=date] hanya menerima yyyy-mm-dd.
  function toDateValue(v) {
    if (!v) return '';
    const s = String(v).trim();
    if (isDateStr(s)) return s;
    const d = new Date(s.replace(' ', 'T'));
    return isNaN(d) ? '' : d.toLocaleDateString('en-CA', { timeZone: APP_CONFIG.TZ });
  }

  function fillFormFromAsset(form, a) {
    ['nama_aset', 'merek', 'model', 'serial_number', 'penanggung_jawab',
     'tanggal_perolehan', 'garansi_sampai', 'keterangan', 'kode_aset'].forEach((n) => {
      form.elements[n].value = a[n] === undefined || a[n] === null ? '' : a[n];
    });
    form.elements.tanggal_perolehan.value = toDateValue(a.tanggal_perolehan);
    form.elements.garansi_sampai.value = toDateValue(a.garansi_sampai);
    form.elements.harga_perolehan.value = formatMoney(a.harga_perolehan);
    form.elements.updated_at.value = a.updated_at || '';
    updateKeteranganCount();
  }

  function updateKeteranganCount() {
    const form = $('#formAsset');
    $('#fKeteranganCount').textContent = form.elements.keterangan.value.length;
  }

  function onMoneyInput(e) {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 15);
    e.target.value = digits ? Number(digits).toLocaleString('id-ID') : '';
  }

  async function loadForm(r) {
    const form = $('#formAsset');
    form.reset();
    clearErrors(form);
    showFormError('formError', '');
    $('#addLokasiBox').classList.add('hidden');
    $('#inputNewLokasi').value = '';
    state.form.dirty = false;
    fillMasterSelects(form, null);

    if (r.param === 'new') {
      state.form.mode = 'new';
      state.form.kode = null;
      state.form.asset = null;
      const kode = state.form.prefill || '';
      state.form.prefill = null;

      form.elements.kode_aset.value = kode;
      $('#formTitle').textContent = 'Tambah aset';
      $('#formSubtitle').textContent = kode
        ? 'Kode diambil dari hasil scan. Lengkapi data aset.'
        : 'Kode aset dibuat otomatis saat disimpan.';
      $('#btnDeleteAsset').classList.add('hidden');
      $('#btnFormScanKode').classList.remove('hidden');
      updateKeteranganCount();
      UI.icons();
      return;
    }

    state.form.mode = 'edit';
    state.form.kode = r.sub;
    UI.setLoading(true, 'Memuat data aset...');
    try {
      const res = await Api.getAsset(r.sub);
      const a = res.data.asset;
      state.form.asset = a;
      fillMasterSelects(form, a);
      fillFormFromAsset(form, a);
      $('#formTitle').textContent = 'Edit aset';
      $('#formSubtitle').textContent = a.kode_aset;
      $('#btnFormScanKode').classList.add('hidden');
      $('#btnDeleteAsset').classList.toggle('hidden', !isAdmin());
      state.form.dirty = false;
      UI.icons();
    } catch (err) {
      handleError(err);
      redirect('list');
    } finally {
      UI.setLoading(false);
    }
  }

  function collectAssetPayload(form) {
    const v = (n) => String(form.elements[n].value || '').trim();
    return {
      nama_aset: v('nama_aset'),
      kategori: v('kategori'),
      merek: v('merek'),
      model: v('model'),
      serial_number: v('serial_number'),
      lokasi: v('lokasi'),
      penanggung_jawab: v('penanggung_jawab'),
      tanggal_perolehan: v('tanggal_perolehan'),
      harga_perolehan: v('harga_perolehan').replace(/\D/g, ''),
      kondisi: v('kondisi'),
      status: v('status'),
      garansi_sampai: v('garansi_sampai'),
      keterangan: v('keterangan')
    };
  }

  function validateAsset(form, p) {
    let ok = true;
    const required = [
      ['nama_aset', 'Nama aset wajib diisi.'],
      ['kategori', 'Kategori wajib dipilih.'],
      ['lokasi', 'Lokasi wajib dipilih.'],
      ['kondisi', 'Kondisi wajib dipilih.'],
      ['status', 'Status wajib dipilih.']
    ];
    required.forEach(([field, msg]) => {
      if (!p[field]) { setFieldError(form, field, msg); ok = false; }
    });
    if (p.nama_aset.length > 150) { setFieldError(form, 'nama_aset', 'Nama maksimal 150 karakter.'); ok = false; }
    if (p.serial_number.length > 80) { setFieldError(form, 'serial_number', 'Serial number maksimal 80 karakter.'); ok = false; }
    if (p.tanggal_perolehan && !UI.isDateStr(p.tanggal_perolehan)) {
      setFieldError(form, 'tanggal_perolehan', 'Tanggal tidak valid.'); ok = false;
    }
    if (p.garansi_sampai && !UI.isDateStr(p.garansi_sampai)) {
      setFieldError(form, 'garansi_sampai', 'Tanggal tidak valid.'); ok = false;
    }
    if (p.tanggal_perolehan && p.garansi_sampai && p.garansi_sampai < p.tanggal_perolehan) {
      setFieldError(form, 'garansi_sampai', 'Garansi tidak boleh sebelum tanggal perolehan.'); ok = false;
    }
    if (p.harga_perolehan.length > 15) {
      setFieldError(form, 'harga_perolehan', 'Harga terlalu besar.'); ok = false;
    }
    return ok;
  }

  async function onSubmitAsset(e) {
    e.preventDefault();
    const form = $('#formAsset');
    clearErrors(form);
    showFormError('formError', '');

    const payload = collectAssetPayload(form);
    if (!validateAsset(form, payload)) {
      UI.toast('Periksa kembali isian yang belum lengkap.', 'error');
      return;
    }

    const btn = $('#btnSaveAsset');
    UI.setBtnLoading(btn, true, 'Menyimpan...');
    try {
      if (state.form.mode === 'new') {
        const kode = String(form.elements.kode_aset.value || '').trim();
        if (kode) payload.kode_aset = kode;
        const res = await Api.createAsset(payload);
        invalidateCache();
        state.form.dirty = false;
        UI.toast(res.message, 'success');
        go('asset/' + encodeURIComponent(res.data.kode_aset));
      } else {
        payload.kode_aset = state.form.kode;
        payload.updated_at = form.elements.updated_at.value;
        const res = await Api.updateAsset(payload);
        invalidateCache();
        state.form.dirty = false;
        UI.toast(res.message, 'success');
        go('asset/' + encodeURIComponent(state.form.kode));
      }
    } catch (err) {
      if (err.code === 'VALIDATION' && /serial/i.test(err.message)) {
        setFieldError(form, 'serial_number', err.message);
      }
      showFormError('formError', err.message);
      if (err.code === 'CONFLICT') UI.toast(err.message, 'error', 6000);
    } finally {
      UI.setBtnLoading(btn, false);
    }
  }

  function needsLeaveConfirm() {
    return state.currentView === 'form' && state.form.dirty;
  }

  async function confirmLeave() {
    if (!needsLeaveConfirm()) return true;
    return UI.confirmDialog({
      title: 'Tinggalkan halaman?',
      message: 'Perubahan yang belum disimpan akan hilang.',
      okText: 'Ya, tinggalkan',
      danger: true
    });
  }

  async function leaveForm() {
    if (!(await confirmLeave())) return;
    state.form.dirty = false;
    if (state.form.mode === 'edit' && state.form.kode) {
      go('asset/' + encodeURIComponent(state.form.kode));
    } else {
      go('list');
    }
  }

  async function onDeleteAsset() {
    const kode = state.form.kode;
    if (!kode) return;
    const ok = await UI.confirmDialog({
      title: 'Hapus aset ' + kode + '?',
      message: 'Aset akan disembunyikan dari daftar. Admin masih dapat memulihkannya.',
      okText: 'Ya, hapus',
      danger: true
    });
    if (!ok) return;
    UI.setLoading(true, 'Menghapus aset...');
    try {
      const res = await Api.deleteAsset(kode);
      invalidateCache();
      state.form.dirty = false;
      UI.toast(res.message, 'success');
      go('list');
    } catch (err) {
      handleError(err);
    } finally {
      UI.setLoading(false);
    }
  }

  /* ==========================================================
   * 11. SCAN QR
   * ========================================================== */

  function needModule(name, fn) {
    if (window[name] && typeof window[name][fn] === 'function') return true;
    UI.toast('Fitur ' + name + ' belum tersedia.', 'error');
    return false;
  }

  function onOpenScan() {
    if (!needModule('Scanner', 'open')) return;
    Scanner.open({ onDecode: (text) => handleScanResult(text, { fromForm: false }) });
  }

  /**
   * Hasil scan (atau input manual kode):
   * - Kode terdaftar   -> buka detail (mode lihat/edit).
   * - Belum terdaftar  -> form tambah dengan kode terisi dari hasil scan.
   */
  async function handleScanResult(raw, opts) {
    const options = opts || {};
    const kode = normalizeKode(raw);
    if (!kode) {
      UI.toast('Kode ini bukan kode aset yang valid.', 'error');
      return false;
    }
    if (window.Scanner && typeof Scanner.close === 'function') Scanner.close();

    UI.setLoading(true, 'Mencari aset...');
    try {
      await Api.getAsset(kode);
    } catch (err) {
      UI.setLoading(false);
      if (err.code === 'NOT_FOUND') return onScanUnregistered(kode, options);
      if (err.code === 'DELETED') {
        UI.toast(err.message, 'warning', 5000);
        return false;
      }
      handleError(err);
      return false;
    }
    UI.setLoading(false);

    if (!(await confirmLeave())) return false;
    state.form.dirty = false;
    UI.toast('Aset ' + kode + ' ditemukan.', 'success', 2000);
    go('asset/' + encodeURIComponent(kode));
    return true;
  }

  async function onScanUnregistered(kode, opts) {
    if (!canEdit()) {
      UI.toast('Kode ' + kode + ' belum terdaftar. Hubungi Operator untuk mendaftarkannya.', 'warning', 5000);
      return false;
    }

    if (opts.fromForm && state.form.mode === 'new') {
      $('#fKodeAset').value = kode;
      $('#formSubtitle').textContent = 'Kode diambil dari hasil scan. Lengkapi data aset.';
      UI.toast('Kode ' + kode + ' dipasang pada form.', 'success');
      return true;
    }

    if (!(await confirmLeave())) return false;
    state.form.prefill = kode;
    UI.toast('Kode ' + kode + ' belum terdaftar. Lengkapi data aset.', 'info', 4000);
    if (location.hash === '#/form/new') route();
    else go('form/new');
    return true;
  }

  /* ==========================================================
   * 12. CETAK LABEL
   * ========================================================== */

  function parseCodes(text) {
    const tokens = String(text || '').split(/[\n,;\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
    const valid = [];
    const invalid = [];
    tokens.forEach((c) => (APP_CONFIG.KODE_PATTERN.test(c) ? valid : invalid).push(c));
    return { valid: Array.from(new Set(valid)), invalid: invalid };
  }

  function updateLabelCount() {
    const { valid, invalid } = parseCodes($('#labelInput').value);
    let text = valid.length + ' label';
    if (invalid.length) text += ' · ' + invalid.length + ' format tidak valid';
    $('#labelCount').textContent = text;
  }

  function syncLabelSizeUI() {
    if (!window.QRTools || typeof QRTools.getPrintConfig !== 'function') return;
    const cfg = QRTools.getPrintConfig();
    const spec = QRTools.getPrintSpec();
    $('#labelSizeInfo').textContent = 'QR ' + spec.qrMm + ' mm · ' + spec.cols + ' kolom · ' + spec.perPage + ' label/A4';
    $('#labelCustomSizeBox').classList.toggle('hidden', cfg.preset !== 'custom');
    $('#labelQrMm').value = String(cfg.qrMm || spec.qrMm);
    $('#labelQrMmNum').value = String(cfg.qrMm || spec.qrMm);
    $('#labelCols').value = String(cfg.cols || 0);
    $$('#labelSizePreset [data-size-preset]').forEach((b) => {
      const active = b.dataset.sizePreset === cfg.preset;
      b.className = (active ? 'btn-primary' : 'btn-secondary') + ' !min-h-[38px] !px-3 text-xs';
    });
  }

  let lastPreviewAssets = null;

  function loadLabel() {
    if (state.labelPrefill) {
      $('#labelInput').value = state.labelPrefill.join('\n');
      state.labelPrefill = null;
    }
    syncLabelSizeUI();
    updateLabelCount();
    UI.icons();
  }

  /** Mengubah isi textarea menjadi daftar aset. Kode yang tidak ditemukan diberi peringatan. */
  async function resolveLabelAssets() {
    const { valid, invalid } = parseCodes($('#labelInput').value);
    if (invalid.length) {
      UI.toast('Format tidak valid: ' + invalid.slice(0, 5).join(', '), 'warning', 5000);
    }
    if (!valid.length) {
      UI.toast('Masukkan minimal satu kode aset.', 'warning');
      return null;
    }
    if (valid.length > APP_CONFIG.LABEL_MAX) {
      UI.toast('Maksimal ' + APP_CONFIG.LABEL_MAX + ' label sekali cetak.', 'warning');
      return null;
    }

    UI.setLoading(true, 'Menyiapkan label...');
    try {
      const wasCached = !!(assetCache && Date.now() - assetCacheAt < 60000);
      const buildMap = (list) => new Map(
        list.map((a) => [String(a.kode_aset || '').trim().toUpperCase(), a])
      );
      let map = buildMap(await getAllAssets());
      if (wasCached && valid.some((c) => !map.has(c))) {
        invalidateCache();
        map = buildMap(await getAllAssets());
      }
      const found = [];
      const missing = [];
      valid.forEach((c) => (map.has(c) ? found.push(map.get(c)) : missing.push(c)));
      if (missing.length) {
        UI.toast('Tidak ditemukan atau sudah dihapus: ' + missing.join(', '), 'warning', 6000);
      }
      return found;
    } catch (err) {
      handleError(err);
      return null;
    } finally {
      UI.setLoading(false);
    }
  }

  async function onLabelPreview() {
    const assets = await resolveLabelAssets();
    if (!assets) return;
    lastPreviewAssets = assets;
    if (!assets.length) {
      $('#labelPreview').innerHTML = '';
      return;
    }
    if (!window.QRTools || typeof QRTools.renderLabelSheet !== 'function') {
      UI.toast('Modul QR belum tersedia.', 'error');
      return;
    }
    QRTools.renderLabelSheet($('#labelPreview'), assets);
    UI.icons();
  }

  async function onLabelPrint() {
    const assets = await resolveLabelAssets();
    if (!assets || !assets.length) return;
    if (!window.QRTools || typeof QRTools.printLabelSheet !== 'function') {
      UI.toast('Modul QR belum tersedia.', 'error');
      return;
    }
    QRTools.printLabelSheet(assets);
  }

  /* ==========================================================
   * 13. STOCK OPNAME
   * ========================================================== */

  function opnameStatusBadge(s) {
    const map = {
      'Sesuai': 'badge-success',
      'Rusak': 'badge-warning',
      'Dipindahkan': 'badge-info',
      'Pemusnahan': 'badge-danger',
      'Hilang': 'badge-danger',
      'Salah Lokasi': 'badge-info',
      'Belum Dicek': 'badge-neutral'
    };
    return '<span class="badge ' + (map[s] || 'badge-neutral') + '">' + esc(s || 'Belum Dicek') + '</span>';
  }

  async function loadOpname(sessionId) {
    const m = state.master || {};
    fillSelect($('#opnameLokasi'), m.lokasi || [], 'Semua lokasi', '');
    if (sessionId) {
      return openOpnameSession(sessionId);
    }
    $('#opnameSessionsPanel').classList.remove('hidden');
    $('#opnameDetailPanel').classList.add('hidden');
    state.opname.current = null;
    state.opname.items = [];

    const listEl = $('#opnameSessionList');
    listEl.innerHTML = '<div class="card text-sm text-slate-500 dark:text-slate-400">Memuat daftar sesi opname...</div>';
    try {
      const res = await Api.listOpname();
      state.opname.sessions = Array.isArray(res.data) ? res.data : [];
      renderOpnameSessions();
    } catch (err) {
      listEl.innerHTML =
        '<div class="card text-sm space-y-2">' +
          '<p class="font-semibold text-red-600 dark:text-red-400">Belum terhubung ke sheet Stock Opname</p>' +
          '<p class="text-slate-500 dark:text-slate-400">' + esc(err && err.message ? err.message : 'Pastikan skrip Stock Opname sudah ditambahkan ke Google Apps Script Anda.') + '</p>' +
        '</div>';
    }
  }

  function renderOpnameSessions() {
    const el = $('#opnameSessionList');
    const list = state.opname.sessions;
    if (!list.length) {
      el.innerHTML = '<div class="card text-center py-10 text-sm text-slate-500 dark:text-slate-400">Belum ada sesi Stock Opname. Klik <strong>Mulai opname</strong> untuk membuat audit baru.</div>';
      return;
    }
    el.innerHTML = list.map((s) => {
      const done = s.status === 'Selesai';
      const badge = done
        ? '<span class="badge badge-success">Selesai</span>'
        : '<span class="badge badge-warning">Berlangsung</span>';
      const checked = Number(s.total_checked || 0);
      const total = Number(s.total_target || 0);
      const pct = total > 0 ? Math.round((checked / total) * 100) : 0;
      return '<article class="card cursor-pointer hover:border-brand-500/40 transition-colors" data-opname-id="' + esc(s.id) + '">' +
        '<div class="flex items-start justify-between gap-3">' +
          '<div class="min-w-0">' +
            '<div class="flex items-center gap-2">' +
              '<h3 class="font-semibold truncate">' + esc(s.nama) + '</h3>' +
              badge +
            '</div>' +
            '<p class="text-xs text-slate-500 dark:text-slate-400 mt-1">' +
              esc(s.lokasi || 'Semua lokasi') + ' · ' + esc(formatDateTime(s.created_at)) + ' · ' + esc(s.created_by || '-') +
            '</p>' +
          '</div>' +
          '<div class="text-right shrink-0">' +
            '<p class="font-mono text-sm font-bold">' + checked + '/' + total + '</p>' +
            '<p class="text-xs text-slate-500 dark:text-slate-400">' + pct + '% dicek</p>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');
    UI.icons();
  }

  async function onCreateOpname(e) {
    e.preventDefault();
    const nama = $('#opnameNama').value.trim();
    const lokasi = $('#opnameLokasi').value;
    if (!nama) {
      UI.toast('Nama sesi opname wajib diisi.', 'warning');
      $('#opnameNama').focus();
      return;
    }
    const btn = $('#btnCreateOpname');
    UI.setBtnLoading(btn, true, 'Menyiapkan...');
    try {
      const res = await Api.createOpname({ nama: nama, lokasi: lokasi });
      $('#formNewOpname').reset();
      $('#formNewOpname').classList.add('hidden');
      UI.toast('Sesi Stock Opname dibuat.', 'success');
      if (res.data && res.data.id) {
        go('opname/' + encodeURIComponent(res.data.id));
      } else {
        loadOpname();
      }
    } catch (err) {
      handleError(err);
    } finally {
      UI.setBtnLoading(btn, false);
    }
  }

  function opnameDraftKey(id) {
    return 'aset_opname_draft_' + id;
  }

  function loadOpnameDrafts(id) {
    try {
      const raw = localStorage.getItem(opnameDraftKey(id));
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === 'object' ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function saveOpnameDrafts(id, drafts) {
    try {
      const keys = Object.keys(drafts || {});
      if (!keys.length) localStorage.removeItem(opnameDraftKey(id));
      else localStorage.setItem(opnameDraftKey(id), JSON.stringify(drafts));
    } catch (_) {}
  }

  function safeHttpUrl(u) {
    const s = String(u || '').trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  let opnameAssetMap = new Map();
  let previewPhotoKode = '';

  function getOpnameFoto(kode, directUrl) {
    const direct = safeHttpUrl(directUrl);
    if (direct) return direct;
    const matched = opnameAssetMap.get(String(kode || '').trim().toUpperCase());
    return matched ? safeHttpUrl(matched.foto_url) : '';
  }

  function openOpnamePhotoUpload(kode) {
    if (!kode) return;
    openUpload({
      kodeAset: kode,
      jenisDefault: 'Foto',
      onUploaded: (doc) => {
        const newUrl = doc && doc.file_url ? doc.file_url : '';
        if (newUrl) {
          const upper = String(kode).trim().toUpperCase();
          const cached = opnameAssetMap.get(upper);
          if (cached) cached.foto_url = newUrl;
          else opnameAssetMap.set(upper, { kode_aset: kode, foto_url: newUrl });
          state.opname.items.forEach((it) => {
            if (sameKode(it.kode_aset, kode)) it.foto_url = newUrl;
          });
        }
        invalidateCache();
        renderOpnameDetail();
      }
    });
  }

  function openOpnamePhotoPreview(kode) {
    const item = state.opname.items.find((i) => sameKode(i.kode_aset, kode));
    const url = getOpnameFoto(kode, item && item.foto_url);
    if (!url) return;
    previewPhotoKode = item ? item.kode_aset : kode;
    $('#imgPreviewTitle').textContent = (item && item.nama_aset) ? item.nama_aset : 'Foto barang';
    $('#imgPreviewMeta').textContent = previewPhotoKode + (item && item.lokasi_sistem ? ' · ' + item.lokasi_sistem : '');
    $('#imgPreviewEl').src = url;
    const isFinished = !state.opname.current || state.opname.current.status === 'Selesai';
    $('#imgPreviewActions').classList.toggle('hidden', isFinished || !canEdit());
    UI.openModal('imgPreviewModal');
    UI.icons();
  }

  async function openOpnameSession(id) {
    $('#opnameSessionsPanel').classList.add('hidden');
    $('#opnameDetailPanel').classList.remove('hidden');
    state.opname.filter = '';
    UI.setLoading(true, 'Memuat data Stock Opname...');
    try {
      const [res, allAssets] = await Promise.all([
        Api.getOpname(id),
        getAllAssets().catch(() => [])
      ]);
      opnameAssetMap = new Map(
        (allAssets || []).map((a) => [String(a.kode_aset || '').trim().toUpperCase(), a])
      );
      state.opname.current = res.data.session;
      const items = (Array.isArray(res.data.items) ? res.data.items : []).map((it) => {
        const master = opnameAssetMap.get(String(it.kode_aset || '').trim().toUpperCase());
        return Object.assign({}, it, {
          foto_url: it.foto_url || (master && master.foto_url) || ''
        });
      });
      const drafts = state.opname.current.status === 'Selesai' ? {} : loadOpnameDrafts(id);
      state.opname.drafts = drafts;
      Object.keys(drafts).forEach((k) => {
        const d = drafts[k];
        const idx = items.findIndex((i) => sameKode(i.kode_aset, d.kode_aset));
        if (idx >= 0) {
          const orig = items[idx]._orig || {
            status_opname: items[idx].status_opname,
            catatan: items[idx].catatan,
            lokasi_sistem: items[idx].lokasi_sistem
          };
          items[idx] = Object.assign({}, items[idx], {
            _orig: orig,
            status_opname: d.status_opname,
            catatan: d.catatan,
            lokasi_sistem: d.lokasiBaru || orig.lokasi_sistem
          });
        } else {
          const master = opnameAssetMap.get(String(d.kode_aset || '').trim().toUpperCase());
          items.unshift({
            kode_aset: d.kode_aset,
            nama_aset: d.nama_aset || (master && master.nama_aset) || '(Temuan baru)',
            lokasi_sistem: d.lokasiBaru || (master && master.lokasi) || '-',
            foto_url: (master && master.foto_url) || '',
            status_opname: d.status_opname,
            catatan: d.catatan || '',
            _isNewDraft: true
          });
        }
      });
      state.opname.items = items;
      renderOpnameDetail();
    } catch (err) {
      handleError(err);
      go('opname');
    } finally {
      UI.setLoading(false);
    }
  }

  function renderOpnameDetail() {
    const s = state.opname.current;
    if (!s) return;
    const items = state.opname.items;
    const isFinished = s.status === 'Selesai';

    $('#opnameDetailTitle').textContent = s.nama;
    const badge = $('#opnameDetailBadge');
    badge.className = 'badge ' + (isFinished ? 'badge-success' : 'badge-warning');
    badge.textContent = s.status;
    $('#opnameDetailMeta').textContent = (s.lokasi || 'Semua lokasi') + ' · Dibuat ' + formatDateTime(s.created_at) + ' oleh ' + (s.created_by || '-');

    $('#opnameActionBar').classList.toggle('hidden', isFinished || !canEdit());
    $('#btnOpnameFinish').classList.toggle('hidden', isFinished || !canEdit());
    const draftEntries = Object.values(state.opname.drafts || {}).sort((a, b) => (b.stagedAt || 0) - (a.stagedAt || 0));
    const draftCount = draftEntries.length;
    const btnSave = $('#btnOpnameSave');
    if (btnSave) {
      btnSave.classList.toggle('hidden', isFinished || !canEdit() || draftCount === 0);
      const lbl = btnSave.querySelector('.btn-label');
      if (lbl) lbl.textContent = 'Input semua (' + draftCount + ')';
    }

    const queueCard = $('#opnameQueueCard');
    if (queueCard) {
      const showQueue = !isFinished && canEdit() && draftCount > 0;
      queueCard.classList.toggle('hidden', !showQueue);
      if (showQueue) {
        $('#opnameQueueBadge').textContent = draftCount + ' aset';
        $('#opnameQueueSubmitLabel').textContent = 'Input semua (' + draftCount + ')';
        const statusOpts = ['Sesuai', 'Rusak', 'Dipindahkan', 'Pemusnahan', 'Salah Lokasi'];
        $('#opnameQueueList').innerHTML = draftEntries.map((d) => {
          const matched = items.find((i) => sameKode(i.kode_aset, d.kode_aset));
          const nama = (matched && matched.nama_aset) || d.nama_aset || '(Temuan baru)';
          const lok = d.lokasiBaru
            ? 'Pindah → ' + d.lokasiBaru
            : ((matched && matched.lokasi_sistem) ? matched.lokasi_sistem : '');
          const qFoto = getOpnameFoto(d.kode_aset, matched && matched.foto_url);
          const qThumb = qFoto
            ? '<img src="' + esc(qFoto) + '" alt="" loading="lazy" class="w-10 h-10 rounded-xl object-cover shrink-0 border border-[var(--border)] bg-slate-100 dark:bg-slate-800" />'
            : '<span class="w-10 h-10 rounded-xl grid place-items-center shrink-0 border border-[var(--border)] bg-[var(--surface-muted)] text-slate-400"><i data-lucide="image" class="w-4 h-4"></i></span>';
          const optsHtml = statusOpts.map((st) =>
            '<option value="' + esc(st) + '"' + (d.status_opname === st ? ' selected' : '') + '>' + esc(st) + '</option>'
          ).join('');
          return '<li class="py-2.5 flex items-center justify-between gap-2.5">' +
            '<div class="flex items-center gap-2.5 min-w-0">' +
              qThumb +
              '<div class="min-w-0">' +
                '<p class="font-medium truncate">' + esc(nama) + '</p>' +
                '<p class="text-xs text-slate-500 dark:text-slate-400 truncate"><span class="font-mono">' + esc(d.kode_aset) + '</span>' + (lok ? ' · ' + esc(lok) : '') + '</p>' +
              '</div>' +
            '</div>' +
            '<div class="flex items-center gap-1.5 shrink-0">' +
              '<select data-queue-status="' + esc(d.kode_aset) + '" class="input !min-h-[32px] !py-1 !pl-2.5 !pr-7 !w-auto text-xs">' + optsHtml + '</select>' +
              '<button type="button" data-queue-remove="' + esc(d.kode_aset) + '" class="icon-btn !w-8 !h-8 text-slate-400 hover:text-red-500" aria-label="Hapus dari kumpulan">' +
                '<i data-lucide="x" class="w-4 h-4"></i>' +
              '</button>' +
            '</div>' +
          '</li>';
        }).join('');
      }
    }

    const sesuai = items.filter((i) => i.status_opname === 'Sesuai').length;
    const masalah = items.filter((i) => ['Rusak', 'Dipindahkan', 'Pemusnahan', 'Salah Lokasi', 'Hilang'].includes(i.status_opname)).length;
    const belum = items.filter((i) => !i.status_opname || i.status_opname === 'Belum Dicek').length;

    $('#opStatTotal').textContent = String(items.length);
    $('#opStatSesuai').textContent = String(sesuai);
    $('#opStatMasalah').textContent = String(masalah);
    $('#opStatBelum').textContent = String(belum);

    $$('#opnameFilterTabs button').forEach((b) => {
      const active = (b.dataset.opfilter || '') === state.opname.filter;
      b.className = (active ? 'btn-primary' : 'btn-secondary') + ' !min-h-[34px] !px-3 text-xs';
    });

    const filtered = state.opname.filter
      ? items.filter((i) => (i.status_opname || 'Belum Dicek') === state.opname.filter)
      : items;

    const listEl = $('#opnameItemList');
    if (!filtered.length) {
      listEl.innerHTML = '<div class="card text-center py-8 text-sm text-slate-500 dark:text-slate-400">Tidak ada aset pada filter ini.</div>';
      return;
    }

    listEl.innerHTML = filtered.map((item) => {
      const st = item.status_opname || 'Belum Dicek';
      const editable = !isFinished && canEdit();
      const fotoUrl = getOpnameFoto(item.kode_aset, item.foto_url);
      const thumbHtml = fotoUrl
        ? '<button type="button" data-op-preview="' + esc(item.kode_aset) + '" class="relative group shrink-0 rounded-[14px] overflow-hidden cursor-pointer" title="Klik untuk perbesar foto">' +
            '<img class="asset-thumb !w-16 !h-16 sm:!w-[72px] sm:!h-[72px]" src="' + esc(fotoUrl) + '" alt="' + esc(item.nama_aset || '') + '" loading="lazy" />' +
            '<span class="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity grid place-items-center text-white">' +
              '<i data-lucide="zoom-in" class="w-4 h-4"></i>' +
            '</span>' +
          '</button>'
        : (editable
          ? '<button type="button" data-op-photo="' + esc(item.kode_aset) + '" class="asset-thumb !w-16 !h-16 sm:!w-[72px] sm:!h-[72px] flex flex-col items-center justify-center gap-1 text-slate-400 hover:text-brand-600 dark:hover:text-brand-400 hover:border-brand-500/40 transition-colors cursor-pointer" title="Tambah foto barang">' +
              '<i data-lucide="camera" class="w-5 h-5"></i>' +
              '<span class="text-[10px] font-semibold leading-none">+ Foto</span>' +
            '</button>'
          : '<div class="asset-thumb !w-16 !h-16 sm:!w-[72px] sm:!h-[72px] grid place-items-center text-slate-400"><i data-lucide="image" class="w-5 h-5"></i></div>');

      const controls = editable
        ? '<div class="flex flex-wrap items-center gap-1.5 mt-3 pt-3 border-t border-slate-200/70 dark:border-white/[0.06]">' +
            '<button type="button" data-op-status="Sesuai" data-kode="' + esc(item.kode_aset) + '" class="' + (st === 'Sesuai' ? 'btn-primary' : 'btn-secondary') + ' !min-h-[32px] !px-2.5 text-xs">Sesuai</button>' +
            '<button type="button" data-op-status="Rusak" data-kode="' + esc(item.kode_aset) + '" class="' + (st === 'Rusak' ? 'btn-primary' : 'btn-secondary') + ' !min-h-[32px] !px-2.5 text-xs">Rusak</button>' +
            '<button type="button" data-op-status="Dipindahkan" data-kode="' + esc(item.kode_aset) + '" class="' + (st === 'Dipindahkan' ? 'btn-primary' : 'btn-secondary') + ' !min-h-[32px] !px-2.5 text-xs">Dipindahkan</button>' +
            '<button type="button" data-op-status="Pemusnahan" data-kode="' + esc(item.kode_aset) + '" class="' + (st === 'Pemusnahan' ? 'btn-danger' : 'btn-secondary') + ' !min-h-[32px] !px-2.5 text-xs">Pemusnahan</button>' +
            '<div class="ml-auto flex items-center gap-1">' +
              '<button type="button" data-op-photo="' + esc(item.kode_aset) + '" class="btn-ghost !min-h-[32px] !px-2.5 text-xs" title="' + (fotoUrl ? 'Ganti foto barang' : 'Tambah foto barang') + '">' +
                '<i data-lucide="camera" class="w-3.5 h-3.5"></i><span>' + (fotoUrl ? 'Foto' : '+ Foto') + '</span>' +
              '</button>' +
              '<button type="button" data-op-note="' + esc(item.kode_aset) + '" class="btn-ghost !min-h-[32px] !px-2.5 text-xs">Catatan</button>' +
            '</div>' +
          '</div>'
        : '';

      return '<div class="card !p-4">' +
        '<div class="flex items-start justify-between gap-3">' +
          '<div class="flex items-start gap-3 min-w-0">' +
            thumbHtml +
            '<div class="min-w-0">' +
              '<p class="font-mono text-xs text-slate-500 dark:text-slate-400">' + esc(item.kode_aset) + '</p>' +
              '<p class="font-semibold truncate">' + esc(item.nama_aset) + '</p>' +
              '<p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Lokasi sistem: ' + esc(item.lokasi_sistem || '-') + '</p>' +
              (item.catatan ? '<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">Catatan: ' + esc(item.catatan) + '</p>' : '') +
            '</div>' +
          '</div>' +
          '<div class="text-right shrink-0">' +
            opnameStatusBadge(st) +
            (state.opname.drafts[String(item.kode_aset || '').trim().toUpperCase()]
              ? '<span class="block text-[10px] font-semibold text-amber-600 dark:text-amber-400 mt-1">Belum disimpan</span>'
              : (item.checked_at ? '<p class="text-[11px] text-slate-400 mt-1">' + esc(formatDateTime(item.checked_at)) + '</p>' : '')) +
          '</div>' +
        '</div>' +
        controls +
      '</div>';
    }).join('');
    UI.icons();
  }

  async function syncAssetFromOpname(kode, statusOpname, extra) {
    try {
      const res = await Api.getAsset(kode);
      const a = res.data && res.data.asset;
      if (!a) return false;
      const patch = {};
      if (statusOpname === 'Sesuai') {
        if (a.kondisi !== 'Baik') patch.kondisi = 'Baik';
      } else if (statusOpname === 'Rusak') {
        if (a.kondisi !== 'Rusak Berat') patch.kondisi = 'Rusak Ringan';
      } else if (statusOpname === 'Dipindahkan' && extra && extra.lokasiBaru) {
        patch.lokasi = extra.lokasiBaru;
      } else if (statusOpname === 'Pemusnahan') {
        patch.status = 'Dihapusbukukan';
        patch.kondisi = 'Rusak Berat';
      }

      if (!Object.keys(patch).length) return true;

      const toDateInput = (v) => {
        if (!v) return '';
        const s = String(v).trim();
        if (isDateStr(s)) return s;
        const d = new Date(s);
        return isNaN(d) ? '' : d.toLocaleDateString('en-CA', { timeZone: APP_CONFIG.TZ });
      };

      const payload = Object.assign({
        kode_aset: a.kode_aset,
        nama_aset: a.nama_aset || '',
        kategori: a.kategori || '',
        merek: a.merek || '',
        model: a.model || '',
        serial_number: a.serial_number || '',
        lokasi: a.lokasi || '',
        penanggung_jawab: a.penanggung_jawab || '',
        tanggal_perolehan: toDateInput(a.tanggal_perolehan),
        harga_perolehan: a.harga_perolehan === undefined || a.harga_perolehan === null ? '' : String(a.harga_perolehan).replace(/\D/g, ''),
        kondisi: a.kondisi || '',
        status: a.status || '',
        garansi_sampai: toDateInput(a.garansi_sampai),
        keterangan: a.keterangan || '',
        updated_at: a.updated_at || ''
      }, patch);

      await Api.updateAsset(payload);
      invalidateCache();
      return true;
    } catch (_) {
      return false;
    }
  }

  function stageOpnameStatus(kode, statusOpname, catatan, extra) {
    const s = state.opname.current;
    if (!s || s.status === 'Selesai') return;
    const upper = String(kode || '').trim().toUpperCase();
    const cleanCatatan = catatan || '';
    const idx = state.opname.items.findIndex((i) => sameKode(i.kode_aset, kode));
    const existing = idx >= 0 ? state.opname.items[idx] : null;
    const realKode = existing ? existing.kode_aset : kode;
    const orig = existing
      ? (existing._orig || {
          status_opname: existing.status_opname,
          catatan: existing.catatan,
          lokasi_sistem: existing.lokasi_sistem
        })
      : null;

    const prevDraft = state.opname.drafts[upper];
    const masterForNew = !existing ? opnameAssetMap.get(upper) : null;
    const resolvedNama = existing ? (existing.nama_aset || '') : ((masterForNew && masterForNew.nama_aset) || '(Temuan baru)');
    state.opname.drafts[upper] = {
      kode_aset: realKode,
      nama_aset: resolvedNama,
      status_opname: statusOpname,
      catatan: cleanCatatan,
      lokasiBaru: extra && extra.lokasiBaru ? extra.lokasiBaru : '',
      stagedAt: (extra && extra.bumpTime) || !prevDraft ? Date.now() : (prevDraft.stagedAt || Date.now())
    };
    saveOpnameDrafts(s.id, state.opname.drafts);

    if (idx >= 0) {
      state.opname.items[idx] = Object.assign({}, existing, {
        _orig: orig,
        status_opname: statusOpname,
        catatan: cleanCatatan,
        lokasi_sistem: (extra && extra.lokasiBaru) ? extra.lokasiBaru : orig.lokasi_sistem
      });
    } else {
      state.opname.items.unshift({
        kode_aset: realKode,
        nama_aset: resolvedNama,
        lokasi_sistem: (extra && extra.lokasiBaru) ? extra.lokasiBaru : ((masterForNew && masterForNew.lokasi) || '-'),
        foto_url: (masterForNew && masterForNew.foto_url) || '',
        status_opname: statusOpname,
        catatan: cleanCatatan,
        _isNewDraft: true
      });
    }
    renderOpnameDetail();
  }

  function unstageOpnameDraft(kode) {
    const s = state.opname.current;
    if (!s || s.status === 'Selesai') return;
    const upper = String(kode || '').trim().toUpperCase();
    if (!state.opname.drafts[upper]) return;
    delete state.opname.drafts[upper];
    saveOpnameDrafts(s.id, state.opname.drafts);

    const idx = state.opname.items.findIndex((i) => sameKode(i.kode_aset, kode));
    if (idx >= 0) {
      const cur = state.opname.items[idx];
      if (cur._isNewDraft) {
        state.opname.items.splice(idx, 1);
      } else if (cur._orig) {
        state.opname.items[idx] = Object.assign({}, cur, cur._orig);
        delete state.opname.items[idx]._orig;
      }
    }
    renderOpnameDetail();
  }

  async function onClearOpnameDrafts() {
    const keys = Object.keys(state.opname.drafts || {});
    if (!keys.length) return;
    const ok = await UI.confirmDialog({
      title: 'Kosongkan kumpulan scan?',
      message: keys.length + ' aset yang sudah dikumpulkan (belum diinput ke database) akan dibatalkan.',
      okText: 'Ya, kosongkan',
      danger: true
    });
    if (!ok) return;
    keys.forEach((k) => unstageOpnameDraft(k));
    UI.toast('Daftar kumpulan dikosongkan.', 'info');
  }

  async function flushOpnameSequential(entries) {
    const s = state.opname.current;
    for (let i = 0; i < entries.length; i++) {
      const [key, d] = entries[i];
      $('#loadingText').textContent = 'Menyimpan ke database (' + (i + 1) + '/' + entries.length + ')...';
      const res = await Api.saveOpnameItem({
        opname_id: s.id,
        kode_aset: d.kode_aset,
        status_opname: d.status_opname,
        catatan: d.catatan
      });
      const updated = res.data || {};
      const synced = await syncAssetFromOpname(d.kode_aset, d.status_opname, { lokasiBaru: d.lokasiBaru });
      if (synced && d.lokasiBaru) updated.lokasi_sistem = d.lokasiBaru;

      const idx = state.opname.items.findIndex((item) => sameKode(item.kode_aset, d.kode_aset));
      if (idx >= 0) state.opname.items[idx] = updated;
      else if (res.data) state.opname.items.unshift(updated);

      delete state.opname.drafts[key];
      saveOpnameDrafts(s.id, state.opname.drafts);
    }
  }

  async function flushOpnameDrafts(opts) {
    const s = state.opname.current;
    if (!s) return null;
    const finish = !!(opts && opts.finish);
    const entries = Object.entries(state.opname.drafts || {});
    if (!entries.length) {
      if (finish) {
        const res = await Api.finishOpname(s.id);
        return res.data;
      }
      return null;
    }

    const batchPayload = entries.map(([, d]) => ({
      kode_aset: d.kode_aset,
      status_opname: d.status_opname,
      catatan: d.catatan || '',
      lokasi_baru: d.lokasiBaru || ''
    }));

    try {
      $('#loadingText').textContent = 'Menyimpan ' + entries.length + ' data sekaligus...';
      const res = await Api.saveOpnameBatch({
        opname_id: s.id,
        items: batchPayload,
        finish: finish
      });
      const data = res.data || {};
      const updatedItems = Array.isArray(data.items) ? data.items : [];
      updatedItems.forEach((updated) => {
        const idx = state.opname.items.findIndex((item) => sameKode(item.kode_aset, updated.kode_aset));
        if (idx >= 0) state.opname.items[idx] = updated;
        else state.opname.items.unshift(updated);
      });
      state.opname.items.forEach((it) => { delete it._orig; delete it._isNewDraft; });
      state.opname.drafts = {};
      saveOpnameDrafts(s.id, {});
      invalidateCache();
      return data.session || null;
    } catch (err) {
      // Fallback otomatis jika Code.gs di Apps Script belum ditambah action saveOpnameBatch
      if (err && (err.code === 'NOT_FOUND' || /tidak dikenal/i.test(err.message || ''))) {
        UI.toast('Apps Script belum versi terbaru (batch belum aktif), menyimpan satu per satu...', 'warning', 5000);
        await flushOpnameSequential(entries);
        if (finish) {
          const fin = await Api.finishOpname(s.id);
          return fin.data;
        }
        return null;
      }
      throw err;
    }
  }

  async function onSaveOpnameDrafts() {
    const entries = Object.keys(state.opname.drafts || {});
    if (!entries.length) return;
    UI.setLoading(true, 'Menyimpan ke database...');
    try {
      await flushOpnameDrafts();
      renderOpnameDetail();
      UI.toast('Semua pilihan opname disimpan ke database.', 'success');
    } catch (err) {
      handleError(err);
      renderOpnameDetail();
    } finally {
      UI.setLoading(false);
    }
  }

  let pendingMoveItem = null;

  function openOpnameMoveModal(item) {
    pendingMoveItem = item;
    const m = state.master || {};
    fillSelect($('#opnameMoveLokasi'), m.lokasi || [], 'Pilih lokasi baru...', item.lokasi_sistem || '');
    $('#opnameMoveAssetInfo').textContent = item.kode_aset + ' · ' + (item.nama_aset || '') + ' (lokasi saat ini: ' + (item.lokasi_sistem || '-') + ')';
    $('#opnameMoveCustomLokasi').value = '';
    $('#opnameMoveNote').value = '';
    UI.openModal('opnameMoveModal');
    $('#opnameMoveLokasi').focus();
  }

  async function handleOpnameScan(rawText, opts) {
    const fromScanner = !!(opts && opts.fromScanner);
    const kode = normalizeKode(rawText);
    if (!kode) {
      if (!fromScanner) UI.toast('Format kode aset tidak valid: ' + rawText, 'error');
      return { duplicate: true, message: 'Format kode tidak valid' };
    }

    const s = state.opname.current;
    if (!s) return null;

    const upper = kode.toUpperCase();
    const existingDraft = state.opname.drafts && state.opname.drafts[upper];
    if (existingDraft) {
      const total = Object.keys(state.opname.drafts).length;
      const msg = existingDraft.kode_aset + ' sudah ada di kumpulan (' + existingDraft.status_opname + ')';
      if (!fromScanner) UI.toast(msg, 'info', 1600);
      return { duplicate: true, count: total, message: msg };
    }

    const item = state.opname.items.find((i) => sameKode(i.kode_aset, kode));
    let msg;
    if (item) {
      stageOpnameStatus(item.kode_aset, 'Sesuai', item.catatan || '', { bumpTime: true });
      msg = '✓ ' + item.kode_aset + (item.nama_aset ? ' · ' + item.nama_aset : '') + ' (Sesuai)';
      if (!fromScanner) UI.toast(item.kode_aset + ' masuk kumpulan (Sesuai).', 'success', 1500);
    } else {
      stageOpnameStatus(kode, 'Salah Lokasi', 'Ditemukan saat opname ' + (s.lokasi || 'lokasi ini'), { bumpTime: true });
      msg = '⚠ ' + kode + ' masuk kumpulan (Salah Lokasi)';
      if (!fromScanner) UI.toast(kode + ' masuk kumpulan (Salah Lokasi).', 'warning', 1800);
    }
    return { duplicate: false, count: Object.keys(state.opname.drafts).length, message: msg };
  }

  async function onFinishOpname() {
    const s = state.opname.current;
    if (!s) return;
    const draftCount = Object.keys(state.opname.drafts || {}).length;
    const hasDestroy = state.opname.items.some((i) => i.status_opname === 'Pemusnahan');
    const ok = await UI.confirmDialog({
      title: 'Selesaikan Stock Opname?',
      message: (draftCount > 0 ? draftCount + ' pilihan baru akan diproses dan disimpan ke database. ' : '') +
        (hasDestroy ? 'Aset bertanda Pemusnahan akan diubah menjadi Dihapusbukukan. ' : '') +
        'Setelah diselesaikan, hasil audit tidak dapat diubah lagi.',
      okText: 'Proses & Selesaikan',
      danger: hasDestroy
    });
    if (!ok) return;
    UI.setLoading(true, draftCount > 0 ? 'Menyimpan ke database...' : 'Menyelesaikan sesi opname...');
    try {
      const updatedSession = await flushOpnameDrafts({ finish: true });
      if (updatedSession) state.opname.current = updatedSession;
      else state.opname.current.status = 'Selesai';
      state.opname.items.forEach((it) => { delete it._orig; delete it._isNewDraft; });
      state.opname.drafts = {};
      saveOpnameDrafts(s.id, {});
      renderOpnameDetail();
      UI.toast('Stock Opname selesai dan semua data tersimpan di database.', 'success');
    } catch (err) {
      handleError(err);
      renderOpnameDetail();
    } finally {
      UI.setLoading(false);
    }
  }

  function buildOpnameExportRows() {
    const rows = [['Kode Aset', 'Nama Aset', 'Lokasi Sistem', 'Status Opname', 'Catatan', 'Waktu Cek', 'Petugas']];
    state.opname.items.forEach((i) => {
      rows.push([
        i.kode_aset || '',
        i.nama_aset || '',
        i.lokasi_sistem || '',
        i.status_opname || 'Belum Dicek',
        i.catatan || '',
        i.checked_at ? formatDateTime(i.checked_at) : '',
        i.checked_by || ''
      ]);
    });
    return rows;
  }

  function exportOpnameExcel() {
    const s = state.opname.current;
    if (!s) return;
    const summaryRows = [
      ['Informasi Sesi', 'Keterangan'],
      ['Nama Sesi', s.nama || ''],
      ['Lokasi Target', s.lokasi || 'Semua lokasi'],
      ['Status Sesi', s.status || ''],
      ['Dibuat', formatDateTime(s.created_at)],
      ['Dibuat Oleh', s.created_by || '-'],
      ['Total Target', state.opname.items.length],
      ['Sudah Dicek', state.opname.items.filter((i) => i.status_opname && i.status_opname !== 'Belum Dicek').length]
    ];
    const safeName = String(s.nama || 'opname').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (exportWorkbookXlsx([
      { name: 'Hasil Opname', rows: buildOpnameExportRows() },
      { name: 'Ringkasan', rows: summaryRows }
    ], 'StockOpname_' + safeName + '.xlsx')) {
      UI.toast('Laporan Excel diunduh.', 'success');
    }
  }

  function exportOpnameCsv() {
    const s = state.opname.current;
    if (!s) return;
    const rows = buildOpnameExportRows();
    const csv = rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'StockOpname_' + String(s.nama || 'opname').replace(/[^a-zA-Z0-9_-]/g, '_') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    UI.toast('Laporan CSV diunduh.', 'success');
  }

  /* ==========================================================
   * 14. AKUN, GANTI PASSWORD, ADMIN, AUDIT LOG
   * ========================================================== */

  const ROLE_INFO = {
    Admin: { badge: 'badge-info', desc: 'Akses penuh (kelola aset, pengguna & riwayat)' },
    Operator: { badge: 'badge-warning', desc: 'Tambah & ubah aset, dokumen, serta stock opname' },
    Viewer: { badge: 'badge-neutral', desc: 'Hanya dapat melihat data aset' }
  };
  const AUDIT_PAGE_SIZE = 10;
  let accountUsers = [];
  let auditRows = [];
  let auditPage = 1;

  function loadAccount() {
    const info = ROLE_INFO[state.user.role] || { desc: state.user.role };
    $('#accountInfo').textContent =
      state.user.nama + ' · @' + state.user.username + ' · Aktif · ' + state.user.role + ' — ' + info.desc;
    $('#adminSection').classList.toggle('hidden', !isAdmin());
    if (isAdmin()) {
      loadUsers();
      loadAudit();
    }
    UI.icons();
  }

  async function loadUsers() {
    const ul = $('#userList');
    ul.innerHTML = '<li class="skeleton h-14"></li>';
    try {
      const res = await Api.listUsers();
      accountUsers = Array.isArray(res.data) ? res.data : [];
      const aktifCount = accountUsers.filter((u) => u.aktif).length;
      const nonaktifCount = accountUsers.length - aktifCount;
      $('#userSummary').textContent =
        accountUsers.length + ' akun · ' + aktifCount + ' aktif · ' + nonaktifCount + ' tidak aktif';
      renderUsers();
    } catch (err) {
      if (err && (err.code === 'NOT_FOUND' || /tidak dikenal/i.test(err.message || ''))) {
        $('#userSummary').textContent = '';
        ul.innerHTML =
          '<li class="text-slate-500 dark:text-slate-400">Perbarui & deploy ulang <code>Code.gs</code> di Google Apps Script (Version: New version) untuk menampilkan daftar pengguna.</li>';
        return;
      }
      ul.innerHTML = '';
      handleError(err);
    }
  }

  function renderUsers() {
    const ul = $('#userList');
    const filter = $('#userStatusFilter').value;
    const rows = accountUsers
      .filter((u) => (filter === 'aktif' ? u.aktif : filter === 'nonaktif' ? !u.aktif : true))
      .slice()
      .sort((a, b) => (a.aktif === b.aktif ? String(a.nama).localeCompare(String(b.nama)) : a.aktif ? -1 : 1));

    ul.innerHTML = '';
    if (!rows.length) {
      ul.innerHTML = '<li class="text-slate-500 dark:text-slate-400">Tidak ada pengguna untuk filter ini.</li>';
      return;
    }

    rows.forEach((u) => {
      const info = ROLE_INFO[u.role] || { badge: 'badge-neutral', desc: 'Peran khusus' };
      const isMe = state.user && String(u.username).toLowerCase() === String(state.user.username).toLowerCase();
      const li = document.createElement('li');
      li.className = 'pb-3 border-b border-slate-200 dark:border-slate-800 last:border-0 last:pb-0';
      li.innerHTML =
        '<div class="flex flex-wrap items-center justify-between gap-2">' +
          '<div class="min-w-0">' +
            '<span class="font-semibold">' + esc(u.nama) + '</span> ' +
            '<span class="font-mono text-xs text-slate-500 dark:text-slate-400">@' + esc(u.username) + (isMe ? ' (Anda)' : '') + '</span>' +
          '</div>' +
          '<div class="flex items-center gap-1.5 shrink-0">' +
            '<span class="badge ' + info.badge + '">' + esc(u.role) + '</span>' +
            '<span class="badge ' + (u.aktif ? 'badge-success' : 'badge-danger') + '">' + (u.aktif ? 'Aktif' : 'Tidak aktif') + '</span>' +
          '</div>' +
        '</div>' +
        '<p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Peran: ' + esc(info.desc) + '</p>';
      ul.appendChild(li);
    });
  }

  async function onChangePassword(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const oldPw = form.elements.oldPassword.value;
    const newPw = form.elements.newPassword.value;
    const confirmPw = form.elements.confirmPassword.value;

    let ok = true;
    if (!oldPw) { setFieldError(form, 'oldPassword', 'Password lama wajib diisi.'); ok = false; }
    if (newPw.length < 8 || newPw.length > 128) { setFieldError(form, 'newPassword', 'Password harus 8–128 karakter.'); ok = false; }
    else if (!/[A-Za-z]/.test(newPw) || !/\d/.test(newPw)) { setFieldError(form, 'newPassword', 'Password harus mengandung huruf dan angka.'); ok = false; }
    if (newPw !== confirmPw) { setFieldError(form, 'confirmPassword', 'Konfirmasi password tidak sama.'); ok = false; }
    if (!ok) return;

    const btn = $('#btnChangePassword');
    UI.setBtnLoading(btn, true, 'Menyimpan...');
    try {
      const res = await Api.changePassword(oldPw, newPw);
      form.reset();
      UI.toast(res.message, 'success');
    } catch (err) {
      if (err.code === 'INVALID_CREDENTIALS') setFieldError(form, 'oldPassword', err.message);
      else if (err.code === 'VALIDATION') setFieldError(form, 'newPassword', err.message);
      else handleError(err);
    } finally {
      UI.setBtnLoading(btn, false);
    }
  }

  async function onCreateUser(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const data = {
      username: form.elements.username.value.trim().toLowerCase(),
      nama: form.elements.nama.value.trim(),
      role: form.elements.role.value,
      password: form.elements.password.value
    };

    let ok = true;
    if (!/^[a-z0-9_.]{3,30}$/.test(data.username)) { setFieldError(form, 'username', '3–30 karakter: huruf kecil, angka, titik, atau garis bawah.'); ok = false; }
    if (!data.nama) { setFieldError(form, 'nama', 'Nama wajib diisi.'); ok = false; }
    if (!data.password) { setFieldError(form, 'password', 'Password awal wajib diisi.'); ok = false; }
    if (!ok) return;

    const btn = $('#btnCreateUser');
    UI.setBtnLoading(btn, true, 'Menyimpan...');
    try {
      const res = await Api.createUser(data);
      form.reset();
      UI.toast(res.message, 'success');
      loadUsers();
    } catch (err) {
      if (err.code === 'DUPLICATE') setFieldError(form, 'username', err.message);
      else if (err.code === 'VALIDATION') setFieldError(form, 'password', err.message);
      else handleError(err);
    } finally {
      UI.setBtnLoading(btn, false);
    }
  }

  async function loadAudit() {
    const kode = $('#auditKode').value.trim().toUpperCase();
    const ul = $('#auditList');
    $('#auditPagination').classList.add('hidden');
    ul.innerHTML = '<li class="skeleton h-14"></li>';
    try {
      // shortcut: paginasi dilakukan di sisi klien dari maks 500 entri terbaru, ubah ke server-side bila log > 1000 baris
      const res = await Api.listAuditLog({ kode_aset: kode, limit: 500 });
      auditRows = Array.isArray(res.data) ? res.data : [];
      auditPage = 1;
      renderAuditPage();
    } catch (err) {
      ul.innerHTML = '';
      handleError(err);
    }
  }

  function describeAuditDetail(aksi, detail) {
    if (aksi === 'UPDATE') {
      try {
        const changes = JSON.parse(detail);
        return Object.keys(changes).map((field) => {
          const c = changes[field];
          return field + ': ' + (c.dari || '-') + ' → ' + (c.ke || '-');
        }).join('\n');
      } catch (_) { /* bukan JSON, tampilkan apa adanya */ }
    }
    return detail || '';
  }

  function renderAuditPage() {
    const ol = $('#auditList');
    const nav = $('#auditPagination');
    ol.innerHTML = '';
    if (!auditRows.length) {
      nav.classList.add('hidden');
      ol.innerHTML = '<li class="text-slate-500 dark:text-slate-400">Belum ada riwayat.</li>';
      return;
    }

    const totalPages = Math.max(1, Math.ceil(auditRows.length / AUDIT_PAGE_SIZE));
    if (auditPage > totalPages) auditPage = totalPages;
    if (auditPage < 1) auditPage = 1;

    const start = (auditPage - 1) * AUDIT_PAGE_SIZE;
    const pageRows = auditRows.slice(start, start + AUDIT_PAGE_SIZE);

    pageRows.forEach((r) => {
      const li = document.createElement('li');
      li.className = 'pb-3 border-b border-slate-200 dark:border-slate-800 last:border-0';
      li.innerHTML =
        '<div class="flex justify-between gap-2">' +
          '<span class="font-semibold">' + esc(r.aksi) + (r.kode_aset ? ' · <span class="font-mono">' + esc(r.kode_aset) + '</span>' : '') + '</span>' +
          '<span class="text-xs text-slate-500 dark:text-slate-400 shrink-0">' + esc(formatDateTime(r.timestamp)) + '</span>' +
        '</div>' +
        '<p class="text-xs text-slate-500 dark:text-slate-400">' + esc(r.user) + '</p>' +
        '<p class="text-xs whitespace-pre-wrap break-words mt-1">' + esc(describeAuditDetail(r.aksi, r.detail)) + '</p>';
      ol.appendChild(li);
    });

    nav.classList.toggle('hidden', totalPages <= 1);
    $('#auditPageInfo').textContent = 'Halaman ' + auditPage + ' dari ' + totalPages;
    $('#btnAuditPrev').disabled = auditPage <= 1;
    $('#btnAuditNext').disabled = auditPage >= totalPages;
  }

  /* ==========================================================
   * 14. BINDING EVENT & BOOT
   * ========================================================== */

  function bindEvents() {
    $('#formLogin').addEventListener('submit', onLogin);
    $('#btnTogglePassword').addEventListener('click', togglePasswordVisibility);
    $('#btnTheme').addEventListener('click', toggleTheme);
    const btnLoginTheme = $('#btnLoginTheme');
    if (btnLoginTheme) btnLoginTheme.addEventListener('click', toggleTheme);
    $('#btnLogout').addEventListener('click', onLogout);

    $$('.nav-item').forEach((b) => {
      b.addEventListener('click', async () => {
        if (state.currentView === 'form' && !(await confirmLeave())) return;
        go(b.dataset.nav);
      });
    });
    // Desktop nav items in header
    $$('.nav-item-desktop').forEach((b) => {
      b.addEventListener('click', async () => {
        if (b.dataset.nav === 'scan') { onOpenScan(); return; }
        if (state.currentView === 'form' && !(await confirmLeave())) return;
        go(b.dataset.nav);
      });
    });
    $('#btnScan').addEventListener('click', onOpenScan);
    $('#btnAddAsset').addEventListener('click', () => {
      state.form.prefill = null;
      go('form/new');
    });

    // Beranda
    $('#btnHomeRefresh').addEventListener('click', () => { invalidateCache(); loadHome(); });
    $('#cardStatRusak').addEventListener('click', () => openStatModal('rusak'));
    $('#cardStatGaransi').addEventListener('click', () => openStatModal('garansi'));
    $('#btnStatModalClose').addEventListener('click', () => UI.closeModal('statDetailModal'));
    $('#statModalList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-kode]');
      if (!btn) return;
      UI.closeModal('statDetailModal');
      go('asset/' + encodeURIComponent(btn.dataset.kode));
    });
    $('#alertList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-kode]');
      if (btn) go('asset/' + encodeURIComponent(btn.dataset.kode));
    });
    ['#chartKategori', '#chartKondisi', '#chartLokasi'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-filter-field]');
        if (!btn) return;
        filterListByChart(btn.dataset.filterField, btn.dataset.filterVal);
      });
    });
    const btnLokToggle = $('#btnLokasiToggle');
    if (btnLokToggle) {
      btnLokToggle.addEventListener('click', () => {
        lokasiExpanded = !lokasiExpanded;
        renderLokasiChart(lastLokasiCounts, lastLokasiTotal);
      });
    }

    // Daftar
    bindListEvents();

    // Detail
    $('#btnDetailBack').addEventListener('click', () => go('list'));
    $('#btnEdit').addEventListener('click', () => go('form/edit/' + encodeURIComponent(state.detail.kode)));
    $('#btnShowQr').addEventListener('click', () => {
      if (!needModule('QRTools', 'openQrModal')) return;
      QRTools.openQrModal(state.detail.asset);
    });
    $('#btnRestore').addEventListener('click', onRestoreAsset);
    $('#btnFotoKamera').addEventListener('click', () => openUpload({ jenisDefault: 'Foto', source: 'camera' }));
    $('#btnFotoGaleri').addEventListener('click', () => openUpload({ jenisDefault: 'Foto', source: 'gallery' }));
    $('#btnAddDoc').addEventListener('click', () => openUpload({ jenisDefault: 'Nota' }));
    $('#docList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="delete-doc"]');
      if (btn) onDeleteDoc(btn.dataset.id);
    });

    // Form
    const formAsset = $('#formAsset');
    formAsset.addEventListener('submit', onSubmitAsset);
    formAsset.addEventListener('input', () => { state.form.dirty = true; });
    formAsset.addEventListener('change', () => { state.form.dirty = true; });
    $('#fHarga').addEventListener('input', onMoneyInput);
    $('#fKeterangan').addEventListener('input', updateKeteranganCount);
    $('#btnFormBack').addEventListener('click', leaveForm);
    $('#btnFormCancel').addEventListener('click', leaveForm);
    $('#btnDeleteAsset').addEventListener('click', onDeleteAsset);
    $('#btnFormScanKode').addEventListener('click', () => {
      if (!needModule('Scanner', 'open')) return;
      Scanner.open({ onDecode: (text) => handleScanResult(text, { fromForm: true }) });
    });

    // Tambah lokasi baru inline di form aset
    const toggleAddLokasi = (show) => {
      const box = $('#addLokasiBox');
      const input = $('#inputNewLokasi');
      box.classList.toggle('hidden', !show);
      if (show) {
        input.value = '';
        input.focus();
      }
    };
    const commitNewLokasi = () => {
      const input = $('#inputNewLokasi');
      const val = input.value.trim();
      if (!val) {
        UI.toast('Nama lokasi tidak boleh kosong.', 'warning');
        input.focus();
        return;
      }
      saveCustomLocation(val);
      const sel = $('#fLokasi');
      const list = (state.master && state.master.lokasi) ? state.master.lokasi : [val];
      const matched = list.find((x) => x.toLowerCase() === val.toLowerCase()) || val;
      fillSelect(sel, list, 'Pilih lokasi...', matched);
      state.form.dirty = true;
      toggleAddLokasi(false);
      UI.toast('Lokasi "' + matched + '" ditambahkan.', 'success');
    };
    $('#btnToggleAddLokasi').addEventListener('click', () => {
      const hidden = $('#addLokasiBox').classList.contains('hidden');
      toggleAddLokasi(hidden);
    });
    $('#btnCancelNewLokasi').addEventListener('click', () => toggleAddLokasi(false));
    $('#btnSaveNewLokasi').addEventListener('click', commitNewLokasi);
    $('#inputNewLokasi').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitNewLokasi();
      } else if (e.key === 'Escape') {
        toggleAddLokasi(false);
      }
    });

    // Label
    $('#labelInput').addEventListener('input', updateLabelCount);
    $('#btnLabelGenerate').addEventListener('click', onLabelPreview);
    $('#btnLabelPrint').addEventListener('click', onLabelPrint);
    const updateLabelPrintCfg = (patch) => {
      if (!window.QRTools || typeof QRTools.setPrintConfig !== 'function') return;
      QRTools.setPrintConfig(patch);
      syncLabelSizeUI();
      if (lastPreviewAssets && lastPreviewAssets.length && $('#labelPreview').children.length) {
        QRTools.renderLabelSheet($('#labelPreview'), lastPreviewAssets);
      }
    };
    $('#labelSizePreset').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-size-preset]');
      if (!btn) return;
      updateLabelPrintCfg({ preset: btn.dataset.sizePreset });
    });
    $('#labelQrMm').addEventListener('input', (e) => {
      updateLabelPrintCfg({ preset: 'custom', qrMm: e.target.value });
    });
    $('#labelQrMmNum').addEventListener('change', (e) => {
      updateLabelPrintCfg({ preset: 'custom', qrMm: e.target.value });
    });
    $('#labelCols').addEventListener('change', (e) => {
      updateLabelPrintCfg({ preset: 'custom', cols: e.target.value });
    });

    // Stock Opname
    $('#btnHomeOpname').addEventListener('click', () => go('opname'));
    $('#btnOpnameRefresh').addEventListener('click', () => loadOpname());
    $('#btnOpnameToggleNew').addEventListener('click', () => {
      const form = $('#formNewOpname');
      form.classList.toggle('hidden');
      if (!form.classList.contains('hidden')) $('#opnameNama').focus();
    });
    $('#btnCancelNewOpname').addEventListener('click', () => $('#formNewOpname').classList.add('hidden'));
    $('#formNewOpname').addEventListener('submit', onCreateOpname);
    $('#opnameSessionList').addEventListener('click', (e) => {
      const card = e.target.closest('[data-opname-id]');
      if (card) go('opname/' + encodeURIComponent(card.dataset.opnameId));
    });
    $('#btnOpnameBack').addEventListener('click', () => go('opname'));
    $('#btnOpnameSave').addEventListener('click', onSaveOpnameDrafts);
    $('#btnOpnameQueueSubmit').addEventListener('click', onSaveOpnameDrafts);
    $('#btnOpnameQueueClear').addEventListener('click', onClearOpnameDrafts);
    $('#btnOpnameFinish').addEventListener('click', onFinishOpname);
    $('#btnOpnameExportExcel').addEventListener('click', exportOpnameExcel);
    $('#btnOpnameExport').addEventListener('click', exportOpnameCsv);
    $('#btnOpnameScan').addEventListener('click', () => {
      if (!needModule('Scanner', 'open')) return;
      Scanner.open({
        continuous: true,
        initialCount: Object.keys(state.opname.drafts || {}).length,
        onDecode: handleOpnameScan
      });
    });
    $('#formOpnameManual').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#opnameManualKode');
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      const tokens = val.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
      tokens.forEach((tok) => handleOpnameScan(tok));
      input.focus();
    });
    $('#opnameQueueList').addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-queue-remove]');
      if (rmBtn) unstageOpnameDraft(rmBtn.dataset.queueRemove);
    });
    $('#opnameQueueList').addEventListener('change', (e) => {
      const sel = e.target.closest('[data-queue-status]');
      if (!sel) return;
      const kode = sel.dataset.queueStatus;
      const nextStatus = sel.value;
      const existing = state.opname.items.find((i) => sameKode(i.kode_aset, kode));
      if (nextStatus === 'Dipindahkan') {
        openOpnameMoveModal(existing || { kode_aset: kode, nama_aset: '', lokasi_sistem: '-' });
        return;
      }
      stageOpnameStatus(kode, nextStatus, existing ? existing.catatan : '');
    });
    $('#opnameFilterTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-opfilter]');
      if (!btn) return;
      state.opname.filter = btn.dataset.opfilter || '';
      renderOpnameDetail();
    });
    $('#opnameItemList').addEventListener('click', (e) => {
      const prevBtn = e.target.closest('[data-op-preview]');
      if (prevBtn) {
        openOpnamePhotoPreview(prevBtn.dataset.opPreview);
        return;
      }
      const photoBtn = e.target.closest('[data-op-photo]');
      if (photoBtn) {
        openOpnamePhotoUpload(photoBtn.dataset.opPhoto);
        return;
      }
      const stBtn = e.target.closest('[data-op-status]');
      if (stBtn) {
        const kode = stBtn.dataset.kode;
        const nextStatus = stBtn.dataset.opStatus;
        const existing = state.opname.items.find((i) => sameKode(i.kode_aset, kode));
        if (nextStatus === 'Dipindahkan') {
          openOpnameMoveModal(existing || { kode_aset: kode, nama_aset: '', lokasi_sistem: '-' });
          return;
        }
        stageOpnameStatus(kode, nextStatus, existing ? existing.catatan : '');
        return;
      }
      const noteBtn = e.target.closest('[data-op-note]');
      if (noteBtn) {
        const kode = noteBtn.dataset.opNote;
        const existing = state.opname.items.find((i) => sameKode(i.kode_aset, kode));
        const note = prompt('Catatan untuk ' + kode + ':', existing ? (existing.catatan || '') : '');
        if (note !== null) {
          stageOpnameStatus(kode, existing ? (existing.status_opname || 'Sesuai') : 'Sesuai', note.trim());
        }
      }
    });
    const closeMoveModal = () => {
      const hadPending = !!pendingMoveItem;
      pendingMoveItem = null;
      UI.closeModal('opnameMoveModal');
      if (hadPending) renderOpnameDetail();
    };
    $('#btnOpnameMoveClose').addEventListener('click', closeMoveModal);
    $('#btnImgPreviewClose').addEventListener('click', () => UI.closeModal('imgPreviewModal'));
    $('#btnImgPreviewReplace').addEventListener('click', () => {
      const kode = previewPhotoKode;
      UI.closeModal('imgPreviewModal');
      if (kode) openOpnamePhotoUpload(kode);
    });
    $('#btnOpnameMoveCancel').addEventListener('click', closeMoveModal);
    $('#formOpnameMove').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!pendingMoveItem) return;
      const customLoc = $('#opnameMoveCustomLokasi').value.trim();
      const selLoc = $('#opnameMoveLokasi').value.trim();
      const lokasiBaru = customLoc || selLoc;
      if (!lokasiBaru) {
        UI.toast('Pilih atau ketik lokasi baru.', 'warning');
        $('#opnameMoveLokasi').focus();
        return;
      }
      if (customLoc) saveCustomLocation(customLoc);
      const noteText = $('#opnameMoveNote').value.trim();
      const catatan = 'Dipindahkan ke ' + lokasiBaru + (noteText ? ' · ' + noteText : '');
      const kode = pendingMoveItem.kode_aset;
      closeMoveModal();
      stageOpnameStatus(kode, 'Dipindahkan', catatan, { lokasiBaru: lokasiBaru });
    });

    // Akun
    $('#formPassword').addEventListener('submit', onChangePassword);
    $('#formCreateUser').addEventListener('submit', onCreateUser);
    $('#userStatusFilter').addEventListener('change', renderUsers);
    $('#btnAuditLoad').addEventListener('click', loadAudit);
    $('#auditKode').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); loadAudit(); }
    });
    $('#btnAuditPrev').addEventListener('click', () => {
      if (auditPage > 1) { auditPage--; renderAuditPage(); }
    });
    $('#btnAuditNext').addEventListener('click', () => {
      const totalPages = Math.ceil(auditRows.length / AUDIT_PAGE_SIZE);
      if (auditPage < totalPages) { auditPage++; renderAuditPage(); }
    });

    // Modal konfirmasi
    $('#btnConfirmOk').addEventListener('click', () => {
      settleConfirm(true);
      UI.closeModal('confirmModal');
    });
    $('#btnConfirmCancel').addEventListener('click', () => {
      settleConfirm(false);
      UI.closeModal('confirmModal');
    });
    document.addEventListener('modal:closed', (e) => {
      if (e.detail.id === 'confirmModal') settleConfirm(false);
      if (e.detail.id === 'opnameMoveModal' && pendingMoveItem) {
        pendingMoveItem = null;
        renderOpnameDetail();
      }
    });

    // Tutup modal dengan klik latar belakang dan tombol Escape
    $$('.modal').forEach((m) => {
      m.addEventListener('click', (e) => { if (e.target === m) UI.closeModal(m.id); });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = $$('.modal.is-open');
      if (open.length) UI.closeModal(open[open.length - 1].id);
    });

    // Router, sesi, dan proteksi perubahan belum tersimpan
    window.addEventListener('hashchange', route);
    window.addEventListener('auth:expired', onAuthExpired);
    window.addEventListener('beforeunload', (e) => {
      if (needsLeaveConfirm()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function boot() {
    bindEvents();
    applyTheme(document.documentElement.classList.contains('dark'));
    UI.icons();

    if (!Api.isConfigured()) {
      booted = true;
      showLogin();
      showFormError('loginError', 'Aplikasi belum dikonfigurasi. Isi API_URL di js/config.js dengan URL Web App Apps Script.');
      return;
    }

    if (Api.getToken()) {
      try {
        const res = await Api.me();
        state.user = res.data;
        loadMasterQuietly();
      } catch (_) {
        clearSession();
      }
    }

    booted = true;
    route();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();