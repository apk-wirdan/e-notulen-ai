/**
 * ============================================================================
 * E-NOTULEN AI — FRONTEND CLIENT (Cloudflare Workers + D1 Edition v2.1)
 * Role Super Admin (Custom Instansi/Perusahaan & Logo), Tanpa Login Cepat
 * ============================================================================
 */

const TOKEN_KEY = 'enotulen_jwt_token';
const THEME_KEY = 'enotulen_theme';
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;      // 15 MB
const MAX_ATTACHMENT_BYTES = 700 * 1024;       // 700 KB
const MAX_LOGO_BYTES = 500 * 1024;             // 500 KB

const DEFAULT_BRANDING = {
  org_header_name: 'PEMERINTAH KABUPATEN KEPAHIANG',
  org_subtitle: 'Pemerintah Kabupaten Kepahiang • Tata Naskah Dinas',
  org_default_opd: 'Badan Keuangan Daerah Kabupaten Kepahiang',
  org_address: 'Komplek Perkantoran Pemerintah Kabupaten Kepahiang, Provinsi Bengkulu'
};

const STATE = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  currentUser: null,
  users: [],
  totalUsers: 0,
  meetings: [],
  hasApiKey: false,
  geminiModel: 'gemini-2.5-flash',
  logoBase64: '',
  branding: { ...DEFAULT_BRANDING },
  pendingBrandingLogo: '',
  activeMeetingId: null,
  recordedBase64: '',
  recordedMimeType: 'audio/webm',
  recordedFileName: 'rekaman_rapat.webm'
};

let mediaRecorder = null;
let audioChunks = [];
let timerInterval = null;
let secondsElapsed = 0;
let speechRec = null;
let liveTranscriptBuffer = '';
let toastTimer = null;

// ============================================================================
// 0. UTILITAS KEAMANAN (ANTI-XSS), ROLE HELPER & API CLIENT
// ============================================================================
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSuperAdmin() {
  return STATE.currentUser?.role === 'Super Admin';
}

function isAdminOrSuper() {
  const r = STATE.currentUser?.role;
  return r === 'Super Admin' || r === 'Administrator';
}

function formatIndonesianDate(dateStr) {
  if (!dateStr) return '-';
  const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(dateStr);
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatNipLine(nip) {
  const clean = String(nip || '').trim();
  if (!clean || clean === '-' || clean === '0') return '';
  return `NIP. ${escapeHtml(clean)}`;
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (STATE.token) {
    headers['Authorization'] = `Bearer ${STATE.token}`;
  }

  const res = await fetch(url, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = {};
  }

  if (res.status === 401 && !options.skipAuthRedirect) {
    clearSession();
    throw new Error(data.error || 'Sesi login telah berakhir. Silakan login kembali.');
  }
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (HTTP ${res.status})`);
  }
  return data;
}

// ============================================================================
// 1. SENSOR AURORA (THROTTLED RAF), TEMA EYE-COMFORT & BRANDING DINAMIS
// ============================================================================
(function initHolographicAuroraSensor() {
  let hue = 190;
  let rafId = null;
  let lastX = 0;
  let lastY = 0;

  window.addEventListener('mousemove', (e) => {
    if (document.body.classList.contains('theme-light')) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (rafId) return;

    rafId = requestAnimationFrame(() => {
      hue = (hue + 1.5) % 360;
      document.documentElement.style.setProperty('--cursor-x', `${lastX}px`);
      document.documentElement.style.setProperty('--cursor-y', `${lastY}px`);
      document.documentElement.style.setProperty('--dynamic-hue', hue);

      const sidebar = document.getElementById('sidebar');
      if (sidebar) {
        const sRect = sidebar.getBoundingClientRect();
        sidebar.style.setProperty('--sb-mouse-x', `${lastX - sRect.left}px`);
        sidebar.style.setProperty('--sb-mouse-y', `${lastY - sRect.top}px`);
      }

      document.querySelectorAll('.holo-card').forEach((card) => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--card-mouse-x', `${lastX - rect.left}px`);
        card.style.setProperty('--card-mouse-y', `${lastY - rect.top}px`);
      });

      rafId = null;
    });
  }, { passive: true });
})();

function applySavedTheme() {
  const saved = localStorage.getItem(THEME_KEY) || 'dark';
  const isLight = saved === 'light';
  document.body.classList.toggle('theme-light', isLight);
  const icon = document.getElementById('themeToggleIcon');
  const txt = document.getElementById('themeToggleText');
  if (icon) icon.className = isLight ? 'fa-solid fa-moon text-indigo-500 mr-1' : 'fa-solid fa-sun text-amber-400 mr-1';
  if (txt) txt.textContent = isLight ? 'Gelap' : 'Terang';
}

function toggleTheme() {
  const isNowLight = !document.body.classList.contains('theme-light');
  localStorage.setItem(THEME_KEY, isNowLight ? 'light' : 'dark');
  applySavedTheme();
}

function getOrgLogoHtml(interactive = false, customDataUrl = null) {
  const imgSrc = customDataUrl !== null ? customDataUrl : (STATE.logoBase64 || '');
  if (imgSrc && imgSrc.startsWith('data:image/')) {
    const clickAttr = interactive && isSuperAdmin()
      ? 'onclick="openModalBranding()" title="Klik untuk mengubah Instansi & Logo (Super Admin)" class="w-full h-full object-contain drop-shadow-md cursor-pointer"'
      : 'class="w-full h-full object-contain"';
    return `<img src="${escapeHtml(imgSrc)}" alt="Logo Resmi" ${clickAttr}>`;
  }
  const tpl = document.getElementById('kepahiangLogoTemplate');
  return tpl ? tpl.innerHTML : '';
}

function applyBrandingUI() {
  const b = STATE.branding || DEFAULT_BRANDING;
  document.title = `E-Notulen AI — ${b.org_header_name}`;

  const loginSub = document.getElementById('loginOrgSubtitle');
  const sbOrg = document.getElementById('sidebarOrgName');
  const dashBadge = document.getElementById('dashboardOrgBadge');
  const fOpd = document.getElementById('f_nama_opd');

  if (loginSub) loginSub.textContent = b.org_subtitle || b.org_header_name;
  if (sbOrg) sbOrg.textContent = b.org_header_name;
  if (dashBadge) dashBadge.textContent = b.org_header_name;
  if (fOpd && !fOpd.value) fOpd.value = b.org_default_opd || b.org_header_name;

  injectOrgLogos();
}

function injectOrgLogos() {
  const html = getOrgLogoHtml(true);
  if (!html) return;
  document.querySelectorAll('.logo-slot').forEach((slot) => {
    slot.innerHTML = html;
  });
}

function triggerUploadOriginalLogo() {
  if (!isSuperAdmin()) {
    showToast('Hanya Super Admin yang dapat mengganti logo instansi/perusahaan.', true);
    return;
  }
  const input = document.getElementById('hiddenLogoFileInput');
  if (input) input.click();
}

function handleCustomLogoUpload(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > MAX_LOGO_BYTES) {
    showToast('Ukuran logo maksimal 500 KB.', true);
    input.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onloadend = async () => {
    const dataUrl = String(reader.result || '');
    showLoader('Menyimpan Logo Resmi...', 'Menyimpan ke database Cloudflare D1.');
    try {
      const res = await apiFetch('/api/settings/logo', {
        method: 'POST',
        body: JSON.stringify({ data_url: dataUrl })
      });
      STATE.logoBase64 = res.logoBase64 || dataUrl;
      injectOrgLogos();
      showToast(res.message || 'Logo berhasil disimpan!');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      hideLoader();
      input.value = '';
    }
  };
  reader.readAsDataURL(file);
}

// --- Modal Kustomisasi Instansi/Perusahaan & Logo (Khusus Super Admin) ---
function openModalBranding() {
  if (!isSuperAdmin()) {
    showToast('Pengaturan Nama Pemerintah/Perusahaan & Logo khusus untuk role Super Admin.', true);
    return;
  }
  const b = STATE.branding || DEFAULT_BRANDING;
  STATE.pendingBrandingLogo = '';
  document.getElementById('b_org_header_name').value = b.org_header_name || '';
  document.getElementById('b_org_default_opd').value = b.org_default_opd || '';
  document.getElementById('b_org_address').value = b.org_address || '';
  document.getElementById('b_org_subtitle').value = b.org_subtitle || '';
  const fileEl = document.getElementById('b_logo_file');
  if (fileEl) fileEl.value = '';

  updateBrandingLivePreview();
  document.getElementById('modalBranding').classList.remove('hidden');
}

function updateBrandingLivePreview() {
  const h = document.getElementById('b_org_header_name')?.value.trim() || 'NAMA PEMERINTAH / PERUSAHAAN';
  const opd = document.getElementById('b_org_default_opd')?.value.trim() || 'NAMA OPD / UNIT / DIVISI';
  const addr = document.getElementById('b_org_address')?.value.trim() || '-';

  document.getElementById('brandingPreviewHeader').textContent = h.toUpperCase();
  document.getElementById('brandingPreviewOpd').textContent = opd.toUpperCase();
  document.getElementById('brandingPreviewAddress').textContent = addr;

  const previewLogoSrc = STATE.pendingBrandingLogo || STATE.logoBase64 || '';
  document.getElementById('brandingLogoPreview').innerHTML = getOrgLogoHtml(false, previewLogoSrc);
}

function previewBrandingLogoFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > MAX_LOGO_BYTES) {
    showToast('Ukuran logo maksimal 500 KB.', true);
    input.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onloadend = () => {
    STATE.pendingBrandingLogo = String(reader.result || '');
    updateBrandingLivePreview();
  };
  reader.readAsDataURL(file);
}

async function saveBrandingSettings(e) {
  e.preventDefault();
  if (!isSuperAdmin()) {
    showToast('Akses ditolak: Khusus Super Admin.', true);
    return;
  }

  const payload = {
    org_header_name: document.getElementById('b_org_header_name').value.trim(),
    org_default_opd: document.getElementById('b_org_default_opd').value.trim(),
    org_address: document.getElementById('b_org_address').value.trim(),
    org_subtitle: document.getElementById('b_org_subtitle').value.trim()
  };
  if (STATE.pendingBrandingLogo) {
    payload.logo_base64 = STATE.pendingBrandingLogo;
  }

  showLoader('Menyimpan Identitas & Logo...', 'Memperbarui konfigurasi di Cloudflare D1.');
  try {
    const res = await apiFetch('/api/settings/branding', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    STATE.pendingBrandingLogo = '';
    document.getElementById('modalBranding').classList.add('hidden');
    updateAppState(res);
    // Perbarui default OPD di form buat rapat
    const fOpd = document.getElementById('f_nama_opd');
    if (fOpd) fOpd.value = STATE.branding.org_default_opd || STATE.branding.org_header_name;
    // Jika sedang di tampilan cetak, render ulang kop surat langsung
    const printEl = document.getElementById('view-print');
    if (printEl && !printEl.classList.contains('hidden')) openPrintView();
    showToast(res.message || 'Identitas & Logo berhasil diperbarui!');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

async function resetCustomLogo() {
  if (!isSuperAdmin()) return;
  if (!confirm('Kembalikan logo ke lambang bawaan?')) return;
  showLoader('Mereset Logo...', '');
  try {
    const res = await apiFetch('/api/settings/logo', { method: 'DELETE' });
    STATE.pendingBrandingLogo = '';
    STATE.logoBase64 = '';
    const fileEl = document.getElementById('b_logo_file');
    if (fileEl) fileEl.value = '';
    updateAppState(res);
    updateBrandingLivePreview();
    showToast(res.message || 'Logo direset ke bawaan.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

// ============================================================================
// 2. BOOTSTRAP & AUTENTIKASI (TANPA LOGIN CEPAT)
// ============================================================================
window.addEventListener('DOMContentLoaded', async () => {
  applySavedTheme();
  applyBrandingUI();

  const tglInput = document.getElementById('f_tanggal');
  if (tglInput) tglInput.valueAsDate = new Date();

  const badgeTgl = document.getElementById('currentDateBadge');
  if (badgeTgl) {
    badgeTgl.textContent = new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  try {
    const boot = await apiFetch('/api/public/bootstrap', { skipAuthRedirect: true });
    if (boot.branding) STATE.branding = { ...DEFAULT_BRANDING, ...boot.branding };
    if (typeof boot.logoBase64 === 'string') STATE.logoBase64 = boot.logoBase64;
    applyBrandingUI();
  } catch (_) {}

  if (STATE.token) {
    await refreshData(false);
  } else {
    showLoginScreen();
  }
});

function showLoginScreen() {
  document.getElementById('appShell')?.classList.add('hidden');
  const loginEl = document.getElementById('loginScreen');
  if (loginEl) {
    loginEl.classList.remove('hidden');
    loginEl.style.display = 'flex';
  }
}

function showAppShell() {
  const loginEl = document.getElementById('loginScreen');
  if (loginEl) {
    loginEl.classList.add('hidden');
    loginEl.style.display = 'none';
  }
  document.getElementById('appShell')?.classList.remove('hidden');
}

function clearSession() {
  STATE.token = '';
  STATE.currentUser = null;
  STATE.users = [];
  STATE.meetings = [];
  STATE.activeMeetingId = null;
  try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
  showLoginScreen();
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmailInput')?.value.trim() || '';
  const password = document.getElementById('loginPasswordInput')?.value || '';
  const errBox = document.getElementById('loginErrorMsg');
  if (errBox) errBox.classList.add('hidden');

  showLoader('Memverifikasi Akun...', 'Memeriksa kredensial ke Cloudflare D1.');
  try {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      skipAuthRedirect: true,
      body: JSON.stringify({ email, password })
    });

    STATE.token = res.token;
    localStorage.setItem(TOKEN_KEY, res.token);
    document.getElementById('loginPasswordInput').value = '';

    await refreshData(false);
    switchView('dashboard');
    showToast(`Selamat datang, ${res.user.nama} (${res.user.role})!`);
  } catch (err) {
    if (errBox) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  } finally {
    hideLoader();
  }
}

function logoutApp() {
  clearSession();
  showToast('Anda telah keluar dari sistem.');
}

function openModalChangePassword() {
  document.getElementById('cp_current').value = '';
  document.getElementById('cp_new').value = '';
  document.getElementById('modalChangePassword').classList.remove('hidden');
}

async function handleChangePassword(e) {
  e.preventDefault();
  const current_password = document.getElementById('cp_current').value;
  const new_password = document.getElementById('cp_new').value;

  showLoader('Memperbarui Password...', '');
  try {
    const res = await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password })
    });
    document.getElementById('modalChangePassword').classList.add('hidden');
    showToast(res.message || 'Password diperbarui!');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

// ============================================================================
// 3. SINKRONISASI DATA & RENDER UI
// ============================================================================
async function refreshData(showFeedback = false) {
  showLoader('Memuat Data Rapat...', 'Menghubungkan ke Cloudflare D1.');
  try {
    const data = await apiFetch('/api/app-data');
    updateAppState(data);
    showAppShell();
    if (showFeedback) showToast('Data berhasil disinkronkan.');
  } catch (err) {
    showToast(err.message, true);
    if (!STATE.token) showLoginScreen();
  } finally {
    hideLoader();
  }
}

function updateAppState(res) {
  if (res.currentUser) STATE.currentUser = res.currentUser;
  STATE.users = res.users || [];
  STATE.totalUsers = Number(res.totalUsers ?? STATE.users.length);
  STATE.meetings = res.meetings || [];
  STATE.hasApiKey = Boolean(res.hasApiKey);
  if (res.geminiModel) STATE.geminiModel = res.geminiModel;
  if (typeof res.logoBase64 === 'string') STATE.logoBase64 = res.logoBase64;
  if (res.branding) STATE.branding = { ...DEFAULT_BRANDING, ...res.branding };

  applyCurrentUserUI();
  applyBrandingUI();
  renderRegisteredUsersUI();

  const badge = document.getElementById('aiBadgeStatus');
  if (badge) {
    if (STATE.hasApiKey) {
      badge.innerHTML = `<i class="fa-solid fa-bolt mr-1.5 text-cyan-400"></i> ${escapeHtml(STATE.geminiModel)}`;
      badge.className = 'cursor-pointer hidden sm:inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-bold bg-cyan-500/20 border border-cyan-400/40 text-cyan-300';
    } else {
      badge.innerHTML = '<i class="fa-solid fa-key mr-1.5 text-pink-400"></i> Set API Key AI';
      badge.className = 'cursor-pointer hidden sm:inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-bold bg-pink-500/20 border border-pink-400/40 text-pink-300';
    }
  }

  document.getElementById('statTotalRapat').textContent = STATE.meetings.length;
  document.getElementById('statTotalSelesai').textContent = STATE.meetings.filter((m) => m.status !== 'Draft').length;
  document.getElementById('statTotalTL').textContent = STATE.meetings.reduce(
    (acc, m) => acc + (m.minute?.tindak_lanjut?.length || 0),
    0
  );
  document.getElementById('statTotalUsers').textContent = STATE.totalUsers;

  renderRecentMeetingsCard();
  renderMeetingsTable();

  if (STATE.activeMeetingId) {
    const current = STATE.meetings.find((x) => String(x.id) === String(STATE.activeMeetingId));
    if (current) {
      populateWorkspace(current);
    } else {
      STATE.activeMeetingId = null;
    }
  }
}

function applyCurrentUserUI() {
  const u = STATE.currentUser;
  if (!u) return;
  const superAdmin = isSuperAdmin();
  const adminOrSuper = isAdminOrSuper();

  const hName = document.getElementById('headerUserName');
  const hRole = document.getElementById('headerUserRole');
  const wName = document.getElementById('welcomeUserName');
  const fNotulis = document.getElementById('f_notulis_nama');

  if (hName) hName.textContent = u.nama || u.email;
  if (hRole) hRole.textContent = `${u.role} • ${u.email}`;
  if (wName) wName.textContent = u.nama || u.email;
  if (fNotulis && !fNotulis.value) fNotulis.value = u.nama || '';

  const navUsers = document.getElementById('nav-users');
  const navSettings = document.getElementById('nav-settings');
  const navBranding = document.getElementById('nav-branding');
  const btnLogo = document.getElementById('btnPrintChangeLogo');
  const optSuper = document.getElementById('optRoleSuperAdmin');

  if (navUsers) navUsers.style.display = adminOrSuper ? 'flex' : 'none';
  if (navSettings) navSettings.style.display = adminOrSuper ? 'flex' : 'none';
  if (navBranding) navBranding.classList.toggle('hidden', !superAdmin);
  if (btnLogo) btnLogo.classList.toggle('hidden', !superAdmin);
  if (optSuper) optSuper.disabled = !superAdmin;
}

function renderRegisteredUsersUI() {
  const tbody = document.getElementById('usersAccessTableBody');
  if (!tbody) return;
  const selfId = STATE.currentUser?.id;
  const superAdmin = isSuperAdmin();

  tbody.innerHTML = STATE.users.map((u) => {
    const isAktif = u.status !== 'Nonaktif';
    const isSelf = String(u.id) === String(selfId);
    const isProtectedSuper = u.role === 'Super Admin' && !superAdmin;
    const lockRow = isSelf || isProtectedSuper;
    const uid = escapeHtml(u.id);

    return `
      <tr class="hover:bg-white/5 transition">
        <td class="py-4 px-6">
          <div class="font-bold text-cyan-400">${escapeHtml(u.email)}</div>
          <div class="text-xs text-slate-400">ID: ${uid}${isSelf ? ' (Akun Anda)' : ''}</div>
        </td>
        <td class="py-4 px-5">
          <div class="font-bold text-white">${escapeHtml(u.nama)}</div>
          <div class="text-xs text-slate-400">${escapeHtml(u.jabatan || '-')}</div>
        </td>
        <td class="py-4 px-5">
          <select ${lockRow ? 'disabled' : ''} onchange="changeUserPermission('${uid}', this.value, null)" class="holo-input rounded-xl px-3 py-1.5 text-xs font-bold">
            ${superAdmin || u.role === 'Super Admin' ? `<option value="Super Admin" ${u.role === 'Super Admin' ? 'selected' : ''}>Super Admin</option>` : ''}
            <option value="Administrator" ${u.role === 'Administrator' ? 'selected' : ''}>Administrator</option>
            <option value="Pimpinan" ${u.role === 'Pimpinan' ? 'selected' : ''}>Pimpinan</option>
            <option value="Notulis" ${u.role === 'Notulis' ? 'selected' : ''}>Notulis</option>
          </select>
        </td>
        <td class="py-4 px-5">
          <select ${lockRow ? 'disabled' : ''} onchange="changeUserPermission('${uid}', null, this.value)" class="holo-input rounded-xl px-3 py-1.5 text-xs font-bold">
            <option value="Aktif" ${isAktif ? 'selected' : ''}>Aktif</option>
            <option value="Nonaktif" ${!isAktif ? 'selected' : ''}>Nonaktif</option>
          </select>
        </td>
        <td class="py-4 px-6 text-right space-x-1">
          ${isProtectedSuper ? '<span class="text-xs text-slate-500">Terkunci</span>' : `
            <button onclick="editUserRow('${uid}')" class="px-3 py-1.5 rounded-xl bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30 font-bold text-xs">
              <i class="fa-solid fa-pen"></i> Edit
            </button>
            ${isSelf ? '' : `<button onclick="handleDeleteUser('${uid}')" class="p-2 text-pink-400 hover:bg-pink-500/20 rounded-xl"><i class="fa-solid fa-trash"></i></button>`}
          `}
        </td>
      </tr>
    `;
  }).join('');
}

function renderRecentMeetingsCard() {
  const container = document.getElementById('recentMeetingsList');
  if (!container) return;
  const top4 = STATE.meetings.slice(0, 4);

  if (top4.length === 0) {
    container.innerHTML = '<div class="col-span-full text-center text-sm text-slate-400 py-8">Belum ada agenda rapat.</div>';
    return;
  }

  container.innerHTML = top4.map((m) => {
    const isDone = m.status !== 'Draft';
    const pill = isDone
      ? `<span class="px-3 py-1 rounded-xl text-xs font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-400/30">${escapeHtml(m.status)}</span>`
      : `<span class="px-3 py-1 rounded-xl text-xs font-bold bg-purple-500/20 text-purple-300 border border-purple-400/30">Draft</span>`;

    return `
      <div onclick="openWorkspace('${escapeHtml(m.id)}')" class="cursor-pointer p-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-between gap-3 transition">
        <div class="flex items-center space-x-3.5 min-w-0">
          <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-500/30 to-purple-500/30 text-cyan-300 flex items-center justify-center text-lg shrink-0">
            <i class="fa-solid fa-file-lines"></i>
          </div>
          <div class="truncate">
            <div class="font-extrabold text-sm text-white truncate">${escapeHtml(m.judul_rapat)}</div>
            <div class="text-xs text-slate-400 mt-0.5">${escapeHtml(formatIndonesianDate(m.tanggal))} &bull; ${escapeHtml(m.waktu_mulai)} WIB</div>
          </div>
        </div>
        ${pill}
      </div>
    `;
  }).join('');
}

function renderMeetingsTable() {
  const tbody = document.getElementById('meetingsTableBody');
  if (!tbody) return;
  const q = (document.getElementById('searchInput')?.value || '').toLowerCase();
  const statusFilter = document.getElementById('filterStatusSelect')?.value || 'ALL';
  const canDelete = isAdminOrSuper();

  const filtered = STATE.meetings.filter((m) => {
    const matchText =
      String(m.judul_rapat || '').toLowerCase().includes(q) ||
      String(m.nama_opd || '').toLowerCase().includes(q);
    const matchStatus = statusFilter === 'ALL' || m.status === statusFilter;
    return matchText && matchStatus;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-12 text-center text-slate-400 text-sm">Tidak ada agenda rapat yang sesuai.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((m) => {
    const mid = escapeHtml(m.id);
    const badgeClass =
      m.status === 'Draft'
        ? 'bg-purple-500/20 text-purple-300 border border-purple-400/30'
        : 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30';
    const deleteBtn = canDelete
      ? `<button onclick="deleteMeeting('${mid}')" class="p-2 text-pink-400 hover:bg-pink-500/20 rounded-xl" title="Hapus Rapat"><i class="fa-solid fa-trash"></i></button>`
      : '';

    return `
      <tr class="hover:bg-white/5 transition">
        <td class="py-4 px-6">
          <div class="font-bold text-white text-sm">${escapeHtml(m.judul_rapat)}</div>
          <div class="text-xs text-slate-400">${escapeHtml(m.nama_opd)}</div>
        </td>
        <td class="py-4 px-5 text-xs">
          <div class="font-bold text-slate-200">${escapeHtml(formatIndonesianDate(m.tanggal))}</div>
          <div class="text-slate-400">${escapeHtml(m.waktu_mulai)} WIB</div>
        </td>
        <td class="py-4 px-5 text-xs">
          <div class="font-bold text-white">${escapeHtml(m.pimpinan_nama)}</div>
          <div class="text-slate-400">${escapeHtml(m.pimpinan_jabatan || '')}</div>
        </td>
        <td class="py-4 px-5"><span class="px-3 py-1 rounded-xl text-xs font-bold ${badgeClass}">${escapeHtml(m.status)}</span></td>
        <td class="py-4 px-6 text-right space-x-1 whitespace-nowrap">
          <button onclick="openWorkspace('${mid}')" class="px-3 py-1.5 rounded-xl bg-cyan-500/20 text-cyan-300 font-bold text-xs">Detail & AI</button>
          <button onclick="openWorkspaceAndPrint('${mid}')" class="px-3 py-1.5 rounded-xl bg-purple-500/20 text-purple-300 font-bold text-xs" title="Cetak A4"><i class="fa-solid fa-print"></i></button>
          ${deleteBtn}
        </td>
      </tr>
    `;
  }).join('');
}

// ============================================================================
// 4. MANAJEMEN USER (SUPER ADMIN / ADMINISTRATOR)
// ============================================================================
async function handleSaveUserAccess(e) {
  e.preventDefault();
  if (!isAdminOrSuper()) {
    showToast('Hanya Super Admin / Administrator yang dapat mengubah hak akses.', true);
    return;
  }

  const payload = {
    id: document.getElementById('u_id').value || undefined,
    email: document.getElementById('u_email').value,
    nama: document.getElementById('u_nama').value,
    jabatan: document.getElementById('u_jabatan').value,
    role: document.getElementById('u_role').value,
    status: document.getElementById('u_status').value || undefined,
    password: document.getElementById('u_password').value || undefined
  };

  showLoader('Menyimpan Hak Akses...', '');
  try {
    const res = await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
    resetUserForm();
    updateAppState(res);
    showToast('Hak akses berhasil disimpan!');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

function editUserRow(userId) {
  const u = STATE.users.find((x) => String(x.id) === String(userId));
  if (!u) return;
  document.getElementById('u_id').value = u.id;
  document.getElementById('u_status').value = u.status || 'Aktif';
  document.getElementById('u_email').value = u.email;
  document.getElementById('u_nama').value = u.nama;
  document.getElementById('u_jabatan').value = u.jabatan || '';
  document.getElementById('u_role').value = u.role || 'Notulis';
  document.getElementById('u_password').value = '';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function resetUserForm() {
  ['u_id', 'u_status', 'u_email', 'u_nama', 'u_jabatan', 'u_password'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  document.getElementById('u_role').value = 'Notulis';
}

async function changeUserPermission(userId, newRole, newStatus) {
  showLoader('Memperbarui Hak Akses...', '');
  try {
    const res = await apiFetch(`/api/users/${encodeURIComponent(userId)}/permission`, {
      method: 'PATCH',
      body: JSON.stringify({ role: newRole, status: newStatus })
    });
    updateAppState(res);
    showToast('Hak akses diperbarui!');
  } catch (err) {
    showToast(err.message, true);
    renderRegisteredUsersUI();
  } finally {
    hideLoader();
  }
}

async function handleDeleteUser(userId) {
  if (!confirm('Hapus pengguna ini secara permanen?')) return;
  showLoader('Menghapus Pengguna...', '');
  try {
    const res = await apiFetch(`/api/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    updateAppState(res);
    showToast('Pengguna dihapus.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

// ============================================================================
// 5. NAVIGASI SPA & LOADER / TOAST
// ============================================================================
function switchView(viewName) {
  if (viewName === 'users' && !isAdminOrSuper()) {
    showToast('Menu Hak Akses User hanya untuk Super Admin / Administrator.', true);
    return;
  }

  ['dashboard', 'users', 'create', 'list', 'workspace', 'print'].forEach((v) => {
    const el = document.getElementById('view-' + v);
    if (el) {
      el.classList.add('hidden');
      el.style.display = 'none';
    }
  });

  const target = document.getElementById('view-' + viewName);
  if (target) {
    target.classList.remove('hidden');
    target.style.display = 'block';
  }

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.remove('nav-btn-active');
  });
  const activeNav = document.getElementById('nav-' + viewName);
  if (activeNav) activeNav.classList.add('nav-btn-active');
}

function switchWorkspaceTab(tabName) {
  ['notulen', 'transkrip', 'tindaklanjut', 'lampiran'].forEach((t) => {
    const tabEl = document.getElementById('wsTab-' + t);
    const btnEl = document.getElementById('tabBtn-' + t);
    if (tabEl) tabEl.classList.add('hidden');
    if (btnEl) {
      btnEl.className = 'ws-tab-btn px-4 py-2 rounded-lg text-sm font-semibold text-slate-300 hover:text-cyan-400 transition';
    }
  });
  const activeTab = document.getElementById('wsTab-' + tabName);
  const activeBtn = document.getElementById('tabBtn-' + tabName);
  if (activeTab) activeTab.classList.remove('hidden');
  if (activeBtn) {
    activeBtn.className = 'ws-tab-btn px-4 py-2 rounded-lg text-sm font-bold bg-gradient-to-r from-cyan-500 to-purple-600 text-white shadow-sm keep-white transition';
  }
}

function openLatestMeetingWorkspace(defaultTab = 'notulen') {
  if (STATE.meetings.length === 0) {
    showToast('Belum ada agenda rapat. Silakan buat terlebih dahulu.', true);
    switchView('create');
    return;
  }
  openWorkspace(STATE.activeMeetingId || STATE.meetings[0].id, defaultTab);
}

function handleGlobalSearch(keyword) {
  const sInput = document.getElementById('searchInput');
  if (sInput) sInput.value = keyword;
  switchView('list');
  renderMeetingsTable();
}

function showLoader(title, subtitle) {
  document.getElementById('loaderTitle').textContent = title || 'Memproses Data...';
  document.getElementById('loaderSubtitle').textContent = subtitle || 'Mohon tunggu.';
  document.getElementById('globalLoader').classList.remove('hidden');
}

function hideLoader() {
  document.getElementById('globalLoader').classList.add('hidden');
}

function showToast(msg, isError = false) {
  const box = document.getElementById('toastAlert');
  const msgEl = document.getElementById('toastMessage');
  const iconEl = document.getElementById('toastIcon');
  if (!box || !msgEl) return;

  if (toastTimer) clearTimeout(toastTimer);
  msgEl.textContent = msg;
  box.className = isError
    ? 'mx-6 mt-4 p-4 rounded-2xl border border-pink-500/50 bg-pink-950/85 text-pink-200 flex items-center justify-between no-print'
    : 'mx-6 mt-4 p-4 rounded-2xl border border-cyan-500/50 bg-cyan-950/85 text-cyan-200 flex items-center justify-between no-print';
  iconEl.className = isError
    ? 'fa-solid fa-triangle-exclamation text-xl text-pink-400'
    : 'fa-solid fa-circle-check text-xl text-cyan-400';
  box.classList.remove('hidden');

  toastTimer = setTimeout(() => {
    box.classList.add('hidden');
    toastTimer = null;
  }, 6000);
}

function toggleSidebar() {
  document.getElementById('sidebar')?.classList.toggle('sidebar-collapsed');
}

// ============================================================================
// 6. CRUD RAPAT & WORKSPACE EDITOR
// ============================================================================
async function submitNewMeeting(e) {
  e.preventDefault();
  const payload = {
    nama_opd: document.getElementById('f_nama_opd').value,
    nomor_undangan: document.getElementById('f_nomor_undangan').value,
    judul_rapat: document.getElementById('f_judul_rapat').value,
    tanggal: document.getElementById('f_tanggal').value,
    waktu_mulai: document.getElementById('f_waktu_mulai').value,
    waktu_selesai: document.getElementById('f_waktu_selesai').value,
    tempat: document.getElementById('f_tempat').value,
    pimpinan_nama: document.getElementById('f_pimpinan_nama').value,
    pimpinan_jabatan: document.getElementById('f_pimpinan_jabatan').value,
    pimpinan_nip: document.getElementById('f_pimpinan_nip').value,
    notulis_nama: document.getElementById('f_notulis_nama').value,
    notulis_nip: document.getElementById('f_notulis_nip').value,
    catatan_sementara: document.getElementById('f_catatan_sementara').value
  };

  showLoader('Membuat Agenda Rapat...', '');
  try {
    const res = await apiFetch('/api/meetings', { method: 'POST', body: JSON.stringify(payload) });
    document.getElementById('createMeetingForm')?.reset();
    document.getElementById('f_tanggal').valueAsDate = new Date();
    document.getElementById('f_nama_opd').value = STATE.branding.org_default_opd || STATE.branding.org_header_name;
    updateAppState(res);
    const targetId = res.createdId || STATE.meetings[0]?.id;
    if (targetId) openWorkspace(targetId, 'notulen');
    showToast('Agenda rapat berhasil dibuat!');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

async function deleteMeeting(id) {
  if (!confirm('Hapus rapat beserta notulen dan lampirannya secara permanen?')) return;
  showLoader('Menghapus Rapat...', '');
  try {
    const res = await apiFetch(`/api/meetings/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (String(STATE.activeMeetingId) === String(id)) STATE.activeMeetingId = null;
    updateAppState(res);
    showToast('Rapat berhasil dihapus.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

function openWorkspace(meetingId, tab = 'notulen') {
  STATE.activeMeetingId = meetingId;
  STATE.recordedBase64 = '';
  const m = STATE.meetings.find((x) => String(x.id) === String(meetingId));
  if (!m) return;
  populateWorkspace(m);
  switchView('workspace');
  switchWorkspaceTab(tab);
}

function openWorkspaceAndPrint(meetingId) {
  STATE.activeMeetingId = meetingId;
  const m = STATE.meetings.find((x) => String(x.id) === String(meetingId));
  if (!m) return;
  populateWorkspace(m);
  openPrintView();
}

function populateWorkspace(m) {
  document.getElementById('wsJudulRapat').textContent = m.judul_rapat;
  document.getElementById('wsMetaRapat').innerHTML = `
    <span><i class="fa-regular fa-calendar mr-1.5 text-cyan-400"></i> ${escapeHtml(formatIndonesianDate(m.tanggal))} &bull; ${escapeHtml(m.waktu_mulai)} WIB</span>
    <span><i class="fa-solid fa-location-dot mr-1.5 text-pink-400"></i> ${escapeHtml(m.tempat)}</span>
  `;
  document.getElementById('wsCatatanSementara').value = m.catatan_sementara || '';
  document.getElementById('wsStatusRapat').value = m.status || 'Draft';

  const min = m.minute || {};
  document.getElementById('edKataPembukaan').value = min.kata_pembukaan || '';

  const pembContainer = document.getElementById('edPembahasanContainer');
  pembContainer.innerHTML = '';
  const pembList = min.pembahasan?.length ? min.pembahasan : [{ pembicara: '', topik: '', uraian: '', timestamp: '00:00' }];
  pembList.forEach((item) => addPembahasanItem(item));

  const kesContainer = document.getElementById('edKesimpulanContainer');
  kesContainer.innerHTML = '';
  const kesList = min.kesimpulan?.length ? min.kesimpulan : [''];
  kesList.forEach((val) => addKesimpulanItem(val));

  const tlContainer = document.getElementById('edTindakLanjutContainer');
  tlContainer.innerHTML = '';
  const tlList = min.tindak_lanjut?.length ? min.tindak_lanjut : [{ instruksi: '', penanggung_jawab: '', batas_waktu: '' }];
  tlList.forEach((item) => addTindakLanjutItem(item));

  const transEl = document.getElementById('edTranskripLengkap');
  if (transEl) {
    transEl.value = (min.transkrip || [])
      .map((t) => `[${t.waktu || '00:00'}] ${t.pembicara || 'Pembicara'}: "${t.teks || ''}"`)
      .join('\n');
  }

  const gal = document.getElementById('wsAttachmentsGallery');
  if (!m.attachments || m.attachments.length === 0) {
    gal.innerHTML = '<div class="col-span-full text-center text-sm text-slate-400 py-8">Belum ada lampiran dokumentasi.</div>';
  } else {
    gal.innerHTML = m.attachments.map((a) => {
      const preview = a.is_image
        ? `<img src="${escapeHtml(a.file_url)}" alt="${escapeHtml(a.keterangan || a.file_name)}" class="w-full h-40 object-cover">`
        : `<div class="w-full h-40 flex flex-col items-center justify-center bg-slate-800/70 text-cyan-300 p-4 text-center">
             <i class="fa-solid fa-file-pdf text-4xl mb-2"></i>
             <span class="text-xs font-bold break-all">${escapeHtml(a.file_name)}</span>
           </div>`;

      return `
        <div class="border border-white/15 rounded-2xl overflow-hidden bg-slate-900/80 relative group">
          ${preview}
          <div class="p-3 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs font-bold text-white truncate">${escapeHtml(a.keterangan || a.tipe)}</div>
              <div class="text-[11px] text-slate-400 truncate">${escapeHtml(a.tipe)}</div>
            </div>
            <a href="${escapeHtml(a.download_url)}" target="_blank" rel="noopener" class="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-300 text-xs font-bold shrink-0">
              <i class="fa-solid fa-download"></i>
            </a>
          </div>
          <button onclick="deleteAttachment('${escapeHtml(a.id)}')" class="absolute top-2 right-2 bg-rose-600 text-white w-8 h-8 rounded-full text-xs opacity-90 hover:opacity-100 keep-white">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      `;
    }).join('');
  }
}

function addPembahasanItem(data = { pembicara: '', topik: '', uraian: '', timestamp: '00:00' }) {
  const div = document.createElement('div');
  div.className = 'pembahasan-item p-4 rounded-2xl bg-white/5 border border-white/10 space-y-2.5';
  div.innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <input type="text" class="p-pembicara holo-input rounded-xl px-3.5 py-2 text-sm font-bold" placeholder="Pembicara" value="${escapeHtml(data.pembicara || '')}">
      <input type="text" class="p-topik holo-input rounded-xl px-3.5 py-2 text-sm" placeholder="Topik" value="${escapeHtml(data.topik || '')}">
      <div class="flex space-x-1.5">
        <input type="text" class="p-time holo-input flex-1 rounded-xl px-3.5 py-2 text-sm font-mono" value="${escapeHtml(data.timestamp || '00:00')}">
        <button type="button" onclick="this.closest('.pembahasan-item').remove()" class="px-3 text-pink-400 hover:bg-pink-500/10 rounded-xl"><i class="fa-solid fa-xmark"></i></button>
      </div>
    </div>
    <textarea rows="2" class="p-uraian holo-input w-full rounded-xl p-3 text-sm" placeholder="Uraian pembahasan...">${escapeHtml(data.uraian || '')}</textarea>
  `;
  document.getElementById('edPembahasanContainer').appendChild(div);
}

function addKesimpulanItem(val = '') {
  const div = document.createElement('div');
  div.className = 'kesimpulan-item flex space-x-2';
  div.innerHTML = `
    <input type="text" class="k-teks holo-input flex-1 rounded-xl px-4 py-2.5 text-sm" placeholder="Poin kesimpulan..." value="${escapeHtml(val)}">
    <button type="button" onclick="this.closest('.kesimpulan-item').remove()" class="px-3 text-pink-400 hover:bg-pink-500/10 rounded-xl"><i class="fa-solid fa-xmark"></i></button>
  `;
  document.getElementById('edKesimpulanContainer').appendChild(div);
}

function addTindakLanjutItem(data = { instruksi: '', penanggung_jawab: '', batas_waktu: '' }) {
  const div = document.createElement('div');
  div.className = 'tl-item grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-2xl bg-white/5 border border-white/10';
  div.innerHTML = `
    <input type="text" class="tl-instruksi holo-input rounded-xl px-3.5 py-2 text-sm" placeholder="Instruksi tindak lanjut" value="${escapeHtml(data.instruksi || '')}">
    <input type="text" class="tl-pic holo-input rounded-xl px-3.5 py-2 text-sm" placeholder="Penanggung Jawab (PIC)" value="${escapeHtml(data.penanggung_jawab || '')}">
    <div class="flex space-x-1.5">
      <input type="text" class="tl-waktu holo-input flex-1 rounded-xl px-3.5 py-2 text-sm" placeholder="Batas Waktu" value="${escapeHtml(data.batas_waktu || '')}">
      <button type="button" onclick="this.closest('.tl-item').remove()" class="px-3 text-pink-400 hover:bg-pink-500/10 rounded-xl"><i class="fa-solid fa-trash"></i></button>
    </div>
  `;
  document.getElementById('edTindakLanjutContainer').appendChild(div);
}

function parseTranscriptTextarea(raw) {
  return String(raw || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^\[([^\]]+)\]\s*([^:]+):\s*"?(.*?)"?$/);
      if (match) {
        return { waktu: match[1].trim(), pembicara: match[2].trim(), teks: match[3].trim() };
      }
      return { waktu: '00:00', pembicara: 'Pembicara', teks: line };
    });
}

async function saveEditorChanges() {
  if (!STATE.activeMeetingId) return;
  const payload = {
    kata_pembukaan: document.getElementById('edKataPembukaan').value,
    catatan_sementara: document.getElementById('wsCatatanSementara').value,
    pembahasan: Array.from(document.querySelectorAll('.pembahasan-item'))
      .map((el) => ({
        pembicara: el.querySelector('.p-pembicara').value.trim(),
        topik: el.querySelector('.p-topik').value.trim(),
        timestamp: el.querySelector('.p-time').value.trim() || '00:00',
        uraian: el.querySelector('.p-uraian').value.trim()
      }))
      .filter((x) => x.pembicara || x.uraian),
    kesimpulan: Array.from(document.querySelectorAll('.kesimpulan-item .k-teks'))
      .map((el) => el.value.trim())
      .filter(Boolean),
    tindak_lanjut: Array.from(document.querySelectorAll('.tl-item'))
      .map((el) => ({
        instruksi: el.querySelector('.tl-instruksi').value.trim(),
        penanggung_jawab: el.querySelector('.tl-pic').value.trim(),
        batas_waktu: el.querySelector('.tl-waktu').value.trim()
      }))
      .filter((x) => x.instruksi),
    transkrip: parseTranscriptTextarea(document.getElementById('edTranskripLengkap')?.value),
    status_rapat: document.getElementById('wsStatusRapat').value
  };

  showLoader('Menyimpan Notulen...', '');
  try {
    const res = await apiFetch(`/api/meetings/${encodeURIComponent(STATE.activeMeetingId)}/minutes`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    updateAppState(res);
    showToast('Perubahan notulen & transkrip berhasil disimpan!');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

// ============================================================================
// 7. PEREKAM SUARA (CROSS-BROWSER WEBM/MP4) & PROSES GEMINI AI
// ============================================================================
function pickSupportedAudioMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

async function startLiveRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chosenMime = pickSupportedAudioMime();
    mediaRecorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
    audioChunks = [];
    liveTranscriptBuffer = '';

    try {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SR) {
        speechRec = new SR();
        speechRec.lang = 'id-ID';
        speechRec.continuous = true;
        speechRec.interimResults = true;
        speechRec.onresult = (e) => {
          let t = '';
          for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript + ' ';
          liveTranscriptBuffer = t.trim();
        };
        speechRec.start();
      }
    } catch (_) {}

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      if (speechRec) {
        try { speechRec.stop(); } catch (_) {}
      }
      const actualMime = (mediaRecorder.mimeType || chosenMime || 'audio/webm').split(';')[0];
      const ext = actualMime.includes('mp4') ? 'm4a' : actualMime.includes('ogg') ? 'ogg' : 'webm';
      const blob = new Blob(audioChunks, { type: actualMime });

      if (blob.size < 200) {
        showToast('Rekaman terlalu singkat. Coba rekam beberapa detik lebih lama.', true);
        return;
      }
      if (blob.size > MAX_AUDIO_BYTES) {
        showToast('Ukuran rekaman melebihi 15 MB. Pecah rekaman menjadi beberapa sesi.', true);
        return;
      }

      const reader = new FileReader();
      reader.onloadend = () => {
        STATE.recordedBase64 = String(reader.result || '').split(',')[1] || '';
        STATE.recordedMimeType = actualMime;
        STATE.recordedFileName = `rekaman_${Date.now()}.${ext}`;
        submitAudioToAI();
      };
      reader.readAsDataURL(blob);
    };

    mediaRecorder.start(500);
    document.getElementById('btnStartRec').classList.add('hidden');
    document.getElementById('btnStopRec').classList.remove('hidden');
    secondsElapsed = 0;
    const timerEl = document.getElementById('recTimer');
    timerEl.textContent = '00:00';
    timerEl.classList.remove('hidden');
    timerInterval = setInterval(() => {
      secondsElapsed++;
      timerEl.textContent =
        String(Math.floor(secondsElapsed / 60)).padStart(2, '0') + ':' + String(secondsElapsed % 60).padStart(2, '0');
    }, 1000);
  } catch (_) {
    openPopupAudioRecorder();
  }
}

function stopLiveRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
    mediaRecorder.stream.getTracks().forEach((t) => t.stop());
    clearInterval(timerInterval);
    document.getElementById('btnStartRec').classList.remove('hidden');
    document.getElementById('btnStopRec').classList.add('hidden');
    document.getElementById('recTimer').classList.add('hidden');
  }
}

function openPopupAudioRecorder() {
  const popup = window.open('', 'PerekamAudioENotulen', 'width=420,height=340');
  if (!popup) {
    showToast('Izin mikrofon atau pop-up diblokir browser. Gunakan tombol Unggah Audio.', true);
    return;
  }
  const closeScr = '</' + 'script>';
  popup.document.write(
    '<!DOCTYPE html><html><head><title>Perekam Suara E-Notulen</title></head>' +
    '<body style="background:#0f172a;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif">' +
    '<h3>🎙️ Perekam Suara Rapat</h3>' +
    '<div id="t" style="font-size:34px;font-family:monospace;margin:12px">00:00</div>' +
    '<button id="b" onclick="toggleRec()" style="background:#EC4899;color:#fff;padding:12px 24px;border:none;border-radius:12px;font-weight:bold;cursor:pointer">Mulai Rekam</button>' +
    '<p id="err" style="color:#fda4af;font-size:12px;margin-top:10px"></p>' +
    '<script>' +
    'let r,st,c=[],s=0,i,sr,tText="";' +
    'async function toggleRec(){' +
    '  const btn=document.getElementById("b"),tEl=document.getElementById("t"),eEl=document.getElementById("err");' +
    '  if(!r){' +
    '    try{' +
    '      st=await navigator.mediaDevices.getUserMedia({audio:true});' +
    '      r=new MediaRecorder(st); c=[]; s=0; tText="";' +
    '      r.ondataavailable=e=>{if(e.data.size>0)c.push(e.data);};' +
    '      r.onstop=()=>{' +
    '        if(sr)try{sr.stop();}catch(_){}' +
    '        if(st)st.getTracks().forEach(tr=>tr.stop());' +
    '        const mime=(r.mimeType||"audio/webm").split(";")[0];' +
    '        const b=new Blob(c,{type:mime});' +
    '        const rd=new FileReader();' +
    '        rd.onloadend=()=>{window.opener.receiveAudioFromPopup(rd.result,tText,mime);window.close();};' +
    '        rd.readAsDataURL(b);' +
    '      };' +
    '      try{const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(SR){sr=new SR();sr.lang="id-ID";sr.continuous=true;sr.interimResults=true;sr.onresult=e=>{let tx="";for(let j=0;j<e.results.length;j++)tx+=e.results[j][0].transcript+" ";tText=tx.trim();};sr.start();}}catch(_){}' +
    '      r.start(500);' +
    '      i=setInterval(()=>{s++;tEl.textContent=String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");},1000);' +
    '      btn.textContent="Selesai & Proses AI"; btn.style.background="#06B6D4";' +
    '    }catch(err){eEl.textContent="Gagal mengakses mikrofon: "+err.message;}' +
    '  }else{clearInterval(i);r.stop();}' +
    '}' +
    closeScr + '</body></html>'
  );
}

window.receiveAudioFromPopup = function (dataUrl, speechTxt, mime) {
  STATE.recordedBase64 = String(dataUrl || '').split(',')[1] || '';
  STATE.recordedMimeType = mime || 'audio/webm';
  STATE.recordedFileName = `rekaman_${Date.now()}.webm`;
  if (speechTxt) liveTranscriptBuffer = speechTxt;
  submitAudioToAI();
};

function handleAudioFileSelected(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > MAX_AUDIO_BYTES) {
    showToast('Ukuran file audio maksimal 15 MB.', true);
    input.value = '';
    return;
  }

  showLoader('Membaca File Audio...', '');
  const reader = new FileReader();
  reader.onloadend = () => {
    STATE.recordedBase64 = String(reader.result || '').split(',')[1] || '';
    STATE.recordedMimeType = file.type || 'audio/mp3';
    STATE.recordedFileName = file.name;
    liveTranscriptBuffer = '';
    input.value = '';
    submitAudioToAI();
  };
  reader.readAsDataURL(file);
}

async function submitAudioToAI() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    stopLiveRecording();
    return;
  }
  const m = STATE.meetings.find((x) => String(x.id) === String(STATE.activeMeetingId));
  if (!m || !STATE.recordedBase64) return;

  showLoader('AI Sedang Merangkum Rapat...', 'Menyusun Notula sesuai Tata Naskah Dinas.');
  try {
    const res = await apiFetch(`/api/meetings/${encodeURIComponent(m.id)}/process-audio`, {
      method: 'POST',
      body: JSON.stringify({
        catatan_sementara: document.getElementById('wsCatatanSementara').value,
        live_speech_text: liveTranscriptBuffer || '',
        base64_data: STATE.recordedBase64,
        mime_type: STATE.recordedMimeType,
        file_name: STATE.recordedFileName
      })
    });
    if (res.appData) updateAppState(res.appData);
    if (res.aiDirectResult) fillEditorDirectly(res.aiDirectResult);
    switchWorkspaceTab('notulen');
    showToast(res.message || 'Notula berhasil disusun oleh AI!');
  } catch (err) {
    if (liveTranscriptBuffer) {
      fillEditorDirectly({
        kata_pembukaan: liveTranscriptBuffer,
        pembahasan: [{ pembicara: m.pimpinan_nama, topik: m.judul_rapat, uraian: liveTranscriptBuffer, timestamp: '00:05' }],
        kesimpulan: [liveTranscriptBuffer],
        tindak_lanjut: [],
        transkrip_lengkap: [{ waktu: '00:01', pembicara: 'Mikrofon', teks: liveTranscriptBuffer }]
      });
      showToast('AI gagal merespons, teks mikrofon langsung dimasukkan ke editor. Klik "Simpan Notulen" untuk menyimpan!', true);
    } else {
      showToast('Error AI: ' + err.message, true);
    }
  } finally {
    hideLoader();
  }
}

function fillEditorDirectly(ai) {
  if (!ai) return;
  document.getElementById('edKataPembukaan').value = ai.kata_pembukaan || '';
  document.getElementById('wsStatusRapat').value = 'Selesai';

  const pemb = document.getElementById('edPembahasanContainer');
  pemb.innerHTML = '';
  (ai.pembahasan || []).forEach((item) => addPembahasanItem(item));

  const kes = document.getElementById('edKesimpulanContainer');
  kes.innerHTML = '';
  (ai.kesimpulan || []).forEach((val) => addKesimpulanItem(val));

  const tl = document.getElementById('edTindakLanjutContainer');
  tl.innerHTML = '';
  (ai.tindak_lanjut || []).forEach((item) => addTindakLanjutItem(item));

  const tr = document.getElementById('edTranskripLengkap');
  if (tr && ai.transkrip_lengkap) {
    tr.value = ai.transkrip_lengkap
      .map((t) => `[${t.waktu || '00:00'}] ${t.pembicara || 'Pembicara'}: "${t.teks || ''}"`)
      .join('\n');
  }
}

// ============================================================================
// 8. LAMPIRAN & PENGATURAN AI
// ============================================================================
function uploadAttachment() {
  const fileInput = document.getElementById('attFileInput');
  const file = fileInput?.files?.[0];
  if (!file || !STATE.activeMeetingId) {
    showToast('Pilih file lampiran terlebih dahulu.', true);
    return;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    showToast('Ukuran lampiran maksimal 700 KB agar aman disimpan di Cloudflare D1.', true);
    fileInput.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onloadend = async () => {
    showLoader('Mengunggah Lampiran...', '');
    try {
      const res = await apiFetch(`/api/meetings/${encodeURIComponent(STATE.activeMeetingId)}/attachments`, {
        method: 'POST',
        body: JSON.stringify({
          tipe: document.getElementById('attTipe').value,
          keterangan: document.getElementById('attKeterangan').value,
          file_name: file.name,
          mime_type: file.type || 'application/octet-stream',
          base64_data: String(reader.result || '').split(',')[1] || ''
        })
      });
      fileInput.value = '';
      document.getElementById('attKeterangan').value = '';
      updateAppState(res);
      showToast('Lampiran berhasil diunggah!');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      hideLoader();
    }
  };
  reader.readAsDataURL(file);
}

async function deleteAttachment(id) {
  if (!confirm('Hapus lampiran ini?')) return;
  showLoader('Menghapus Lampiran...', '');
  try {
    const res = await apiFetch(`/api/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' });
    updateAppState(res);
    showToast('Lampiran dihapus.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

function openModalApiKey() {
  if (!isAdminOrSuper()) {
    showToast('Pengaturan AI hanya dapat diubah oleh Super Admin / Administrator.', true);
    return;
  }
  document.getElementById('inputGeminiKey').value = '';
  const modelSel = document.getElementById('inputGeminiModel');
  if (modelSel) modelSel.value = STATE.geminiModel || 'gemini-2.5-flash';
  document.getElementById('modalApiKey').classList.remove('hidden');
}

async function saveApiKeyToServer() {
  const api_key = document.getElementById('inputGeminiKey').value.trim();
  const model = document.getElementById('inputGeminiModel').value;

  showLoader('Menyimpan Pengaturan AI...', '');
  try {
    const res = await apiFetch('/api/settings/ai', {
      method: 'POST',
      body: JSON.stringify({ api_key, model })
    });
    document.getElementById('modalApiKey').classList.add('hidden');
    await refreshData(false);
    showToast(res.message || 'Pengaturan AI tersimpan!');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    hideLoader();
  }
}

// ============================================================================
// 9. FORMAT CETAK A4 RESMI (DINAMIS SESUAI BRANDING SUPER ADMIN)
// ============================================================================
function openPrintView() {
  const m = STATE.meetings.find((x) => String(x.id) === String(STATE.activeMeetingId));
  if (!m) return;
  const b = STATE.branding || DEFAULT_BRANDING;
  const min = m.minute || {};
  const pemb = min.pembahasan || [];
  const kes = min.kesimpulan || [];
  const tl = min.tindak_lanjut || [];
  const att = m.attachments || [];
  const imageAtts = att.filter((a) => a.is_image);
  const docAtts = att.filter((a) => !a.is_image);
  const logoHtml = getOrgLogoHtml(false);

  const pimpinanNipLine = formatNipLine(m.pimpinan_nip);
  const notulisNipLine = formatNipLine(m.notulis_nip);

  document.getElementById('printPaperArea').innerHTML = `
    <div class="kop-surat">
      <div class="kop-logo">${logoHtml}</div>
      <div class="kop-teks">
        <p class="kop-pemda">${escapeHtml((b.org_header_name || DEFAULT_BRANDING.org_header_name).toUpperCase())}</p>
        <p class="kop-opd">${escapeHtml((m.nama_opd || b.org_default_opd || '').toUpperCase())}</p>
        ${b.org_address ? `<p class="kop-alamat">${escapeHtml(b.org_address)}</p>` : ''}
      </div>
    </div>

    <div class="judul-naskah">NOTULA</div>

    <table class="meta-naskah">
      <tr><td style="width:28%;">Sidang/Rapat</td><td style="width:2%;">:</td><td>${escapeHtml(m.judul_rapat)}</td></tr>
      <tr><td>Hari/Tanggal</td><td>:</td><td>${escapeHtml(formatIndonesianDate(m.tanggal))}</td></tr>
      <tr><td>Surat Undangan</td><td>:</td><td>${escapeHtml(m.nomor_undangan || '-')}</td></tr>
      <tr><td>Waktu Sidang/Rapat</td><td>:</td><td>Pukul ${escapeHtml(m.waktu_mulai)} WIB s.d. ${escapeHtml(m.waktu_selesai || 'Selesai')}</td></tr>
      <tr><td>Tempat</td><td>:</td><td>${escapeHtml(m.tempat)}</td></tr>
      <tr><td>Pimpinan Sidang/Rapat</td><td>:</td><td><strong>${escapeHtml(m.pimpinan_nama)}</strong> (${escapeHtml(m.pimpinan_jabatan)})</td></tr>
      <tr><td>Pencatat/Notulis</td><td>:</td><td>${escapeHtml(m.notulis_nama)}</td></tr>
      <tr><td>Peserta Sidang/Rapat</td><td>:</td><td>Terlampir pada Daftar Hadir Rapat</td></tr>
    </table>

    <div style="font-weight:bold; margin-top:12px;">1. KATA PEMBUKAAN</div>
    <p style="text-align:justify; margin-top:4px;">${escapeHtml(min.kata_pembukaan || '-')}</p>

    <div style="font-weight:bold; margin-top:12px;">2. PEMBAHASAN</div>
    <ol style="padding-left:22px; list-style-type:decimal;">
      ${pemb.length ? pemb.map((item) => `<li style="margin-bottom:6px; text-align:justify;"><strong>${escapeHtml(item.pembicara)} (${escapeHtml(item.topik)}):</strong><br>${escapeHtml(item.uraian)}</li>`).join('') : '<li>-</li>'}
    </ol>

    <div style="font-weight:bold; margin-top:12px;">3. KESIMPULAN / KEPUTUSAN RAPAT</div>
    <ol style="padding-left:22px; list-style-type:decimal;">
      ${kes.length ? kes.map((k) => `<li style="margin-bottom:4px; text-align:justify;">${escapeHtml(k)}</li>`).join('') : '<li>-</li>'}
    </ol>

    ${tl.length ? `
      <div style="font-weight:bold; margin-top:12px;">4. RENCANA TINDAK LANJUT</div>
      <table class="tl-naskah">
        <thead>
          <tr>
            <th style="width:6%;">No</th>
            <th>Instruksi / Rencana Tindak Lanjut</th>
            <th style="width:28%;">Penanggung Jawab</th>
            <th style="width:20%;">Batas Waktu</th>
          </tr>
        </thead>
        <tbody>
          ${tl.map((t, i) => `
            <tr>
              <td align="center">${i + 1}</td>
              <td>${escapeHtml(t.instruksi)}</td>
              <td>${escapeHtml(t.penanggung_jawab)}</td>
              <td align="center">${escapeHtml(t.batas_waktu)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    ` : ''}

    <table class="ttd-table">
      <tr>
        <td>
          Mengetahui/Mengesahkan,<br>
          <strong>${escapeHtml(m.pimpinan_jabatan)}</strong><br><br><br><br>
          <strong><u>${escapeHtml(m.pimpinan_nama)}</u></strong><br>
          ${pimpinanNipLine}
        </td>
        <td>
          <br>
          <strong>Pencatat / Notulis,</strong><br><br><br><br>
          <strong><u>${escapeHtml(m.notulis_nama)}</u></strong><br>
          ${notulisNipLine}
        </td>
      </tr>
    </table>

    ${(imageAtts.length || docAtts.length) ? `
      <div class="page-break"></div>
      <div class="judul-naskah">LAMPIRAN DOKUMENTASI RAPAT</div>
      ${imageAtts.length ? `
        <div class="foto-lampiran-grid">
          ${imageAtts.map((a) => `
            <div class="foto-lampiran-box">
              <img src="${escapeHtml(a.file_url)}" alt="${escapeHtml(a.keterangan || a.tipe)}">
              <p style="font-size:10pt; font-weight:bold; margin:4px 0 0">${escapeHtml(a.keterangan || a.tipe)}</p>
            </div>
          `).join('')}
        </div>
      ` : ''}
      ${docAtts.length ? `
        <div style="margin-top:16px;">
          <strong>Dokumen Pendukung Terlampir:</strong>
          <ol style="padding-left:22px; list-style-type:decimal; margin-top:6px;">
            ${docAtts.map((a) => `<li>${escapeHtml(a.tipe)} — ${escapeHtml(a.keterangan || a.file_name)} (${escapeHtml(a.file_name)})</li>`).join('')}
          </ol>
        </div>
      ` : ''}
    ` : ''}
  `;

  switchView('print');
}
