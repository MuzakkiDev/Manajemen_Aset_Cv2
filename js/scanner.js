/* js/scanner.js
 * Scan QR memakai html5-qrcode.
 * - Minta izin kamera, ganti kamera depan/belakang, senter bila didukung
 * - Fallback input manual bila kamera ditolak atau tidak tersedia
 * - Kontrak: Scanner.open({ mode: 'lookup' | 'form', onCode(kode) }), Scanner.close()
 */
(function () {
  'use strict';

  const C = window.APP_CONFIG || APP_CONFIG;
  const UI = window.UI;
  const $ = (sel) => document.querySelector(sel);

  const state = {
    html5: null,
    cameras: [],
    cameraIndex: 0,
    running: false,
    starting: false,
    torchOn: false,
    handled: false,
    continuous: false,
    batchCount: 0,
    lastCode: '',
    lastCodeAt: 0,
    onCode: null,
    mode: 'lookup',
    openSeq: 0
  };

  let audioCtx = null;
  function playBeep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.08);
    } catch (_) { }
  }

  function updateBatchUI(count, lastText) {
    const bar = $('#scanBatchBar');
    if (!bar) return;
    bar.classList.toggle('hidden', !state.continuous);
    if (!state.continuous) return;
    if (typeof count === 'number') state.batchCount = count;
    const cntEl = $('#scanBatchCount');
    const lastEl = $('#scanBatchLast');
    if (cntEl) cntEl.textContent = state.batchCount + ' terkumpul';
    if (lastEl && lastText) lastEl.textContent = lastText;
  }

  function setStatus(text, isError) {
    const el = $('#scanStatus');
    el.textContent = text;
    el.classList.toggle('text-red-600', !!isError);
    el.classList.toggle('dark:text-red-400', !!isError);
  }

  function showManualFallback(message, allowRetry) {
    $('#formManualKode').classList.remove('hidden');
    $('#btnScanRetry').classList.toggle('hidden', !allowRetry);
    if (message) setStatus(message, true);
  }

  /** Ekstrak kode aset dari teks QR. Terima kode mentah atau URL aplikasi berisi #/asset/KODE */
  function extractCode(text) {
    const raw = String(text || '').trim();
    const hashMatch = raw.match(/#\/asset\/([^/?#\s]+)/i);
    const candidate = (hashMatch ? decodeURIComponent(hashMatch[1]) : raw).trim().toUpperCase();
    return C.KODE_PATTERN.test(candidate) ? candidate : '';
  }

  async function stopCamera() {
    state.running = false;
    state.torchOn = false;
    if (state.html5) {
      try {
        if (state.html5.isScanning) await state.html5.stop();
      } catch (e) { /* kamera sudah berhenti */ }
      try {
        state.html5.clear();
      } catch (e) { /* elemen sudah dibersihkan */ }
    }
    state.html5 = null;
  }

  function resetButtons() {
    $('#btnScanSwitch').classList.add('hidden');
    $('#btnScanTorch').classList.add('hidden');
    $('#btnScanTorch').setAttribute('aria-pressed', 'false');
    $('#btnScanRetry').classList.add('hidden');
  }

  async function handleDecoded(text) {
    if (!state.continuous && state.handled) return;
    const code = extractCode(text);
    if (!code) {
      setStatus('QR ini bukan kode aset. Coba QR lain.', true);
      return;
    }

    if (state.continuous) {
      const now = Date.now();
      if (code === state.lastCode && now - state.lastCodeAt < 1800) return;
      state.lastCode = code;
      state.lastCodeAt = now;

      const cb = state.onCode;
      const res = typeof cb === 'function' ? await cb(code, { fromScanner: true }) : null;
      const isDup = !!(res && res.duplicate);
      if (!isDup) {
        playBeep();
        try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { }
      }
      const nextCount = res && typeof res.count === 'number' ? res.count : (state.batchCount + (isDup ? 0 : 1));
      const msg = (res && res.message) ? res.message : (isDup ? code + ' sudah ada di kumpulan' : '✓ ' + code + ' masuk kumpulan');
      updateBatchUI(nextCount, msg);
      setStatus(msg, false);
      return;
    }

    state.handled = true;
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { }
    const cb = state.onCode;
    await close();
    if (typeof cb === 'function') cb(code);
  }

  async function startCamera(cameraId) {
    if (typeof Html5Qrcode === 'undefined') {
      showManualFallback('Pemindai belum dimuat. Periksa koneksi, atau masukkan kode secara manual.');
      return false;
    }
    if (state.starting) return false;
    state.starting = true;

    await stopCamera();
    const seq = state.openSeq;
    const html5 = new Html5Qrcode('qrReader', { verbose: false });
    state.html5 = html5;

    const config = {
      fps: 10,
      qrbox: function (w, h) {
        const side = Math.floor(Math.min(w, h) * 0.7);
        return { width: side, height: side };
      },
      aspectRatio: 1.0
    };
    const source = cameraId ? cameraId : { facingMode: 'environment' };

    try {
      await html5.start(source, config, handleDecoded, function () { /* frame tanpa QR: abaikan */ });
      if (seq !== state.openSeq) {
        await stopCamera();
        return false;
      }
      state.running = true;
      state.starting = false;
      setStatus('Arahkan kamera ke QR code');
      refreshTorchButton();
      return true;
    } catch (err) {
      state.starting = false;
      await stopCamera();
      const rawErr = String((err && (err.name || err.message)) || err || '');
      const inIframe = (function () { try { return window.self !== window.top; } catch (_) { return true; } })();
      if (/NotAllowed|Permission|denied/i.test(rawErr)) {
        const msg = inIframe
          ? 'Kamera diblokir oleh iframe domain ini (butuh allow="camera" di iframe). Gunakan tombol "Foto QR" atau kode manual.'
          : 'Izin kamera ditolak. Aktifkan izin kamera di pengaturan browser, atau pakai Foto QR / kode manual.';
        showManualFallback(msg, !inIframe);
      } else if (/NotFound|DevicesNotFound/i.test(rawErr)) {
        showManualFallback('Kamera tidak ditemukan di perangkat ini. Pakai Foto QR atau kode manual.', false);
      } else if (/NotReadable|TrackStartError/i.test(rawErr)) {
        showManualFallback('Kamera sedang dipakai aplikasi lain. Tutup aplikasi lain lalu Coba kamera, atau pakai Foto QR.', true);
      } else {
        showManualFallback('Kamera tidak dapat dibuka (' + (rawErr.slice(0, 40) || 'error') + '). Pakai Foto QR atau kode manual.', true);
      }
      return false;
    }
  }

  async function loadCameras() {
    try {
      const list = await Html5Qrcode.getCameras();
      state.cameras = Array.isArray(list) ? list : [];
    } catch (e) {
      state.cameras = [];
    }
    $('#btnScanSwitch').classList.toggle('hidden', state.cameras.length < 2);
  }

  async function switchCamera() {
    if (state.cameras.length < 2) return;
    state.cameraIndex = (state.cameraIndex + 1) % state.cameras.length;
    const cam = state.cameras[state.cameraIndex];
    setStatus('Mengganti kamera...');
    await startCamera(cam.id);
  }

  function refreshTorchButton() {
    let supported = false;
    try {
      const track = state.html5 && state.html5.getRunningTrackCameraCapabilities
        ? state.html5.getRunningTrackCameraCapabilities()
        : null;
      supported = !!(track && track.torchFeature && track.torchFeature().isSupported());
    } catch (e) {
      supported = false;
    }
    $('#btnScanTorch').classList.toggle('hidden', !supported);
  }

  async function toggleTorch() {
    if (!state.html5) return;
    try {
      state.torchOn = !state.torchOn;
      const feature = state.html5.getRunningTrackCameraCapabilities().torchFeature();
      await feature.apply(state.torchOn);
      $('#btnScanTorch').setAttribute('aria-pressed', String(state.torchOn));
    } catch (e) {
      state.torchOn = false;
      UI.toast('Senter tidak dapat dinyalakan di perangkat ini.', 'warning');
    }
  }

  async function startLiveCamera() {
    $('#formManualKode').classList.add('hidden');
    $('#btnScanRetry').classList.add('hidden');
    $('#scanStatus').classList.remove('text-red-600', 'dark:text-red-400');
    setStatus('Meminta izin kamera...');

    const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!window.isSecureContext && !isLocal) {
      showManualFallback('Kamera live butuh HTTPS (sekarang dibuka lewat HTTP). Pakai tombol "Foto QR" atau kode manual.', false);
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showManualFallback('Browser ini tidak mendukung kamera live. Pakai tombol "Foto QR" atau kode manual.', false);
      return;
    }

    const seq = state.openSeq;
    // Langsung panggil startCamera dulu agar browser HP memunculkan popup izin kamera dalam gesture tap
    const started = await startCamera(null);
    if (!started || seq !== state.openSeq) return;

    await loadCameras();
    if (seq !== state.openSeq) return;
    $('#btnScanTorch').classList.toggle('hidden', !supportsTorch());
  }

  async function scanFromFile(file) {
    if (!file) return;
    if (typeof Html5Qrcode === 'undefined') {
      UI.toast('Pemindai belum dimuat. Periksa koneksi.', 'error');
      return;
    }
    setStatus('Membaca QR dari foto...');
    $('#scanStatus').classList.remove('text-red-600', 'dark:text-red-400');
    await stopCamera();
    try {
      const reader = new Html5Qrcode('qrReader', { verbose: false });
      const text = await reader.scanFile(file, false);
      try { reader.clear(); } catch (_) { }
      await handleDecoded(text);
      if (state.continuous && $('#scanModal').classList.contains('is-open')) {
        await startLiveCamera();
      }
    } catch (_) {
      showManualFallback('QR tidak terbaca pada foto tersebut. Coba foto lebih dekat/jelas atau masukkan kode manual.', true);
    }
  }

  async function open(opts) {
    const o = opts || {};
    state.mode = o.mode === 'form' ? 'form' : 'lookup';
    state.continuous = !!o.continuous;
    state.batchCount = typeof o.initialCount === 'number' ? o.initialCount : 0;
    state.lastCode = '';
    state.lastCodeAt = 0;
    state.onCode = typeof o.onDecode === 'function' ? o.onDecode : (typeof o.onCode === 'function' ? o.onCode : null);
    state.handled = false;
    state.openSeq++;

    $('#scanTitle').textContent = state.continuous
      ? 'Scan & kumpulkan aset'
      : (state.mode === 'form' ? 'Scan kode aset' : 'Scan QR aset');
    updateBatchUI(state.batchCount, 'Arahkan kamera ke QR satu per satu — kamera tetap menyala.');
    $('#formManualKode').classList.add('hidden');
    $('#manualKode').value = '';
    $('#manualKode').classList.remove('is-invalid');
    const errEl = $('#formManualKode [data-err="manualKode"]');
    if (errEl) errEl.textContent = '';
    $('#inputScanFile').value = '';
    resetButtons();
    UI.openModal('scanModal');

    await startLiveCamera();
  }

  function supportsTorch() {
    try {
      const cap = state.html5.getRunningTrackCameraCapabilities();
      return !!(cap && cap.torchFeature && cap.torchFeature().isSupported());
    } catch (e) {
      return false;
    }
  }

  async function close() {
    state.openSeq++;
    state.onCode = null;
    await stopCamera();
    UI.closeModal('scanModal');
  }

  async function submitManual(e) {
    e.preventDefault();
    const input = $('#manualKode');
    const errEl = $('#formManualKode [data-err="manualKode"]');
    const raw = input.value.trim().toUpperCase();
    if (!C.KODE_PATTERN.test(raw)) {
      input.classList.add('is-invalid');
      if (errEl) errEl.textContent = 'Format kode tidak valid (contoh: AST-2026-0001).';
      input.focus();
      return;
    }
    input.classList.remove('is-invalid');
    if (errEl) errEl.textContent = '';
    if (state.continuous) {
      input.value = '';
      await handleDecoded(raw);
      input.focus();
      return;
    }
    state.handled = true;
    const cb = state.onCode;
    await close();
    if (typeof cb === 'function') cb(raw);
  }

  function bindEvents() {
    $('#btnScanClose').addEventListener('click', close);
    const btnDone = $('#btnScanDone');
    if (btnDone) btnDone.addEventListener('click', close);
    $('#btnScanSwitch').addEventListener('click', switchCamera);
    $('#btnScanTorch').addEventListener('click', toggleTorch);
    $('#btnScanRetry').addEventListener('click', startLiveCamera);
    $('#btnScanFile').addEventListener('click', () => $('#inputScanFile').click());
    $('#inputScanFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) scanFromFile(f);
    });
    $('#formManualKode').addEventListener('submit', submitManual);
  }

  window.Scanner = Object.freeze({ open: open, close: close });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }
})();