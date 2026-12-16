/**
 * ============================================================================
 * E-NOTULEN AI — MULTI-INSTANSI / PEMERINTAH / PERUSAHAAN
 * Backend: Cloudflare Workers + D1 SQLite + Gemini API (v2.1 Super Admin)
 * ============================================================================
 */

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const ALLOWED_ROLES = new Set(['Super Admin', 'Administrator', 'Pimpinan', 'Notulis']);
const ALLOWED_STATUS = new Set(['Aktif', 'Nonaktif']);
const ALLOWED_MEETING_STATUS = new Set(['Draft', 'Proses', 'Selesai', 'Disahkan']);
const MAX_LOGO_BASE64_CHARS = 700_000;        // ~500 KB image
const MAX_ATTACHMENT_BASE64_CHARS = 950_000;  // ~700 KB per file (aman untuk batas row 1 MB D1)
const MAX_AUDIO_BASE64_CHARS = 20_000_000;    // ~15 MB audio untuk Gemini inline_data

const DEFAULT_BRANDING = {
  org_header_name: 'PEMERINTAH KABUPATEN KEPAHIANG',
  org_subtitle: 'Pemerintah Kabupaten Kepahiang • Tata Naskah Dinas',
  org_default_opd: 'Badan Keuangan Daerah Kabupaten Kepahiang',
  org_address: 'Komplek Perkantoran Pemerintah Kabupaten Kepahiang, Provinsi Bengkulu'
};

let schemaReady = false;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        if (!env.DB) {
          return jsonError(
            'Database D1 (binding "DB") belum terhubung. Cek wrangler.jsonc dan Cloudflare Dashboard.',
            500
          );
        }
        await ensureDatabaseReady(env);
        return await handleApiRequest(request, env, url);
      } catch (err) {
        const status = err.status || 500;
        return jsonError(err.message || 'Terjadi kesalahan internal pada server.', status);
      }
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) return assetRes;
      return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
    }

    return new Response('Static assets binding tidak tersedia.', { status: 500 });
  }
};

// ============================================================================
// 1. INISIALISASI DATABASE D1 OTOMATIS
// ============================================================================
async function ensureDatabaseReady(env) {
  if (schemaReady) return;

  const statements = [
    `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      nama TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Notulis',
      jabatan TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Aktif',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      nama_opd TEXT NOT NULL,
      nomor_undangan TEXT DEFAULT '-',
      judul_rapat TEXT NOT NULL,
      tanggal TEXT NOT NULL,
      waktu_mulai TEXT DEFAULT '09:00',
      waktu_selesai TEXT DEFAULT 'Selesai',
      tempat TEXT DEFAULT '',
      pimpinan_nama TEXT DEFAULT '-',
      pimpinan_jabatan TEXT DEFAULT '-',
      pimpinan_nip TEXT DEFAULT '',
      notulis_nama TEXT DEFAULT '-',
      notulis_nip TEXT DEFAULT '',
      catatan_sementara TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Draft',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS minutes (
      id TEXT PRIMARY KEY,
      meeting_id TEXT UNIQUE NOT NULL,
      audio_meta TEXT DEFAULT '',
      kata_pembukaan TEXT DEFAULT '',
      pembahasan_json TEXT DEFAULT '[]',
      kesimpulan_json TEXT DEFAULT '[]',
      tindak_lanjut_json TEXT DEFAULT '[]',
      transkrip_json TEXT DEFAULT '[]',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      tipe TEXT DEFAULT 'Foto Dokumentasi',
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      keterangan TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
    )`
  ];

  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));

  const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first();
  if (!countRow || countRow.cnt === 0) {
    const defaultHash = await hashPassword('Kepahiang2026!');
    const now = new Date().toISOString();
    const defaultUsers = [
      ['USR-01', 'wiradiansyahwira@gmail.com', 'Wiradiansyah, S.Kom', 'Super Admin', 'Super Admin / Analis Sistem', 'Aktif'],
      ['USR-02', 'wiradiansyah@kepahiangkab.go.id', 'Wira Diansyah, S.Kom', 'Super Admin', 'Super Admin Utama', 'Aktif'],
      ['USR-03', 'sekda@kepahiangkab.go.id', 'Dr. H. Hartono, M.Si', 'Pimpinan', 'Sekretaris Daerah', 'Aktif'],
      ['USR-04', 'bkd@kepahiangkab.go.id', 'Kepala Badan Keuangan Daerah', 'Pimpinan', 'Kepala BKD', 'Aktif'],
      ['USR-05', 'notulis@kepahiangkab.go.id', 'Staf Notulis Rapat', 'Notulis', 'Staf Sekretariat', 'Aktif']
    ];
    await env.DB.batch(
      defaultUsers.map((u) =>
        env.DB.prepare(
          `INSERT OR IGNORE INTO users (id, email, nama, role, jabatan, status, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(u[0], u[1], u[2], u[3], u[4], u[5], defaultHash, now)
      )
    );
  }

  schemaReady = true;
}

// ============================================================================
// 2. ROUTER API
// ============================================================================
async function handleApiRequest(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  // --- Endpoint Publik (hanya branding & logo, TANPA daftar user / login cepat) ---
  if (method === 'GET' && path === '/api/public/bootstrap') {
    const [branding, logoBase64] = await Promise.all([
      getBrandingSettings(env),
      getSetting(env, 'logo_base64', '')
    ]);
    return jsonOk({ branding, logoBase64 });
  }

  if (method === 'POST' && path === '/api/auth/login') {
    const body = await readJsonBody(request);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return jsonError('Email dan password wajib diisi.', 400);
    }

    const user = await env.DB.prepare(
      'SELECT id, email, nama, role, jabatan, status, password_hash FROM users WHERE LOWER(email) = ?'
    )
      .bind(email)
      .first();

    if (!user) {
      return jsonError('Email atau password tidak valid.', 401);
    }
    if (user.status !== 'Aktif') {
      return jsonError('Akun Anda sedang dinonaktifkan oleh Administrator.', 403);
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return jsonError('Email atau password tidak valid.', 401);
    }

    const secret = await getSessionSecret(env);
    const token = await signToken({ sub: user.id, email: user.email, role: user.role }, secret, 60 * 60 * 24 * 7);

    return jsonOk({
      token,
      user: sanitizeUser(user)
    });
  }

  // --- File Lampiran Bertanda Tangan ---
  const attContentMatch = path.match(/^\/api\/attachments\/([^/]+)\/content$/);
  if (method === 'GET' && attContentMatch) {
    const attId = decodeURIComponent(attContentMatch[1]);
    const sig = url.searchParams.get('sig') || '';
    const exp = Number(url.searchParams.get('exp') || 0);
    const secret = await getSessionSecret(env);

    const isValidSig = await verifySignedResource(attId, exp, sig, secret);
    if (!isValidSig) {
      return jsonError('Tautan lampiran tidak valid atau sudah kedaluwarsa.', 403);
    }

    const att = await env.DB.prepare(
      'SELECT file_name, mime_type, data_base64 FROM attachments WHERE id = ?'
    )
      .bind(attId)
      .first();

    if (!att) return jsonError('Lampiran tidak ditemukan.', 404);

    const bytes = base64ToUint8Array(att.data_base64);
    const isDownload = url.searchParams.get('download') === '1';
    const headers = new Headers({
      'Content-Type': att.mime_type || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });
    if (isDownload) {
      const safeName = String(att.file_name || 'lampiran').replace(/["\r\n]/g, '_');
      headers.set('Content-Disposition', `attachment; filename="${safeName}"`);
    }
    return new Response(bytes, { status: 200, headers });
  }

  // --- Semua Endpoint Berikut Wajib Terautentikasi ---
  const authUser = await authenticateRequest(request, env);

  if (method === 'GET' && path === '/api/auth/me') {
    return jsonOk({ user: sanitizeUser(authUser) });
  }

  if (method === 'POST' && path === '/api/auth/change-password') {
    const body = await readJsonBody(request);
    const currentPassword = String(body.current_password || '');
    const newPassword = String(body.new_password || '');

    if (newPassword.length < 6) {
      return jsonError('Password baru minimal 6 karakter.', 400);
    }

    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
      .bind(authUser.id)
      .first();
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return jsonError('Password saat ini salah.', 400);
    }

    const newHash = await hashPassword(newPassword);
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(newHash, authUser.id)
      .run();

    return jsonOk({ message: 'Password berhasil diperbarui!' });
  }

  if (method === 'GET' && path === '/api/app-data') {
    return jsonOk(await buildAppData(env, authUser));
  }

  // --- Manajemen User (Super Admin & Administrator) ---
  if (method === 'POST' && path === '/api/users') {
    requireAdminOrSuper(authUser);
    const body = await readJsonBody(request);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const nama = String(body.nama || '').trim() || cleanEmail.split('@')[0];
    const jabatan = String(body.jabatan || '').trim() || 'Staf / Operator';
    const role = ALLOWED_ROLES.has(body.role) ? body.role : 'Notulis';
    const password = String(body.password || '').trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return jsonError('Alamat email tidak valid.', 400);
    }
    if (role === 'Super Admin' && !isSuperAdmin(authUser)) {
      return jsonError('Hanya Super Admin yang dapat menetapkan role Super Admin.', 403);
    }

    const existing = body.id
      ? await env.DB.prepare('SELECT id, role, status FROM users WHERE id = ?').bind(String(body.id)).first()
      : await env.DB.prepare('SELECT id, role, status FROM users WHERE LOWER(email) = ?').bind(cleanEmail).first();

    if (existing) {
      if (existing.role === 'Super Admin' && !isSuperAdmin(authUser)) {
        return jsonError('Hanya Super Admin yang dapat mengubah akun Super Admin.', 403);
      }
      const nextStatus = ALLOWED_STATUS.has(body.status) ? body.status : existing.status;
      if (existing.id === authUser.id && (role !== authUser.role || nextStatus !== 'Aktif')) {
        return jsonError('Anda tidak dapat menurunkan role atau menonaktifkan akun Anda sendiri.', 400);
      }

      if (password) {
        if (password.length < 6) return jsonError('Password minimal 6 karakter.', 400);
        const hash = await hashPassword(password);
        await env.DB.prepare(
          'UPDATE users SET email = ?, nama = ?, role = ?, jabatan = ?, status = ?, password_hash = ? WHERE id = ?'
        )
          .bind(cleanEmail, nama, role, jabatan, nextStatus, hash, existing.id)
          .run();
      } else {
        await env.DB.prepare(
          'UPDATE users SET email = ?, nama = ?, role = ?, jabatan = ?, status = ? WHERE id = ?'
        )
          .bind(cleanEmail, nama, role, jabatan, nextStatus, existing.id)
          .run();
      }
    } else {
      const initialPass = password || 'Kepahiang2026!';
      if (initialPass.length < 6) return jsonError('Password minimal 6 karakter.', 400);
      const hash = await hashPassword(initialPass);
      const newId = 'USR-' + Date.now();
      const status = ALLOWED_STATUS.has(body.status) ? body.status : 'Aktif';
      await env.DB.prepare(
        `INSERT INTO users (id, email, nama, role, jabatan, status, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(newId, cleanEmail, nama, role, jabatan, status, hash, new Date().toISOString())
        .run();
    }

    return jsonOk(await buildAppData(env, authUser));
  }

  const userPermMatch = path.match(/^\/api\/users\/([^/]+)\/permission$/);
  if (method === 'PATCH' && userPermMatch) {
    requireAdminOrSuper(authUser);
    const userId = decodeURIComponent(userPermMatch[1]);
    const body = await readJsonBody(request);

    const existing = await env.DB.prepare('SELECT id, role, status FROM users WHERE id = ?')
      .bind(userId)
      .first();
    if (!existing) return jsonError('User tidak ditemukan.', 404);

    if ((existing.role === 'Super Admin' || body.role === 'Super Admin') && !isSuperAdmin(authUser)) {
      return jsonError('Hanya Super Admin yang dapat mengelola role Super Admin.', 403);
    }
    if (userId === authUser.id) {
      if ((body.role && body.role !== authUser.role) || (body.status && body.status !== 'Aktif')) {
        return jsonError('Anda tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri.', 400);
      }
    }

    const nextRole = body.role && ALLOWED_ROLES.has(body.role) ? body.role : existing.role;
    const nextStatus = body.status && ALLOWED_STATUS.has(body.status) ? body.status : existing.status;

    await env.DB.prepare('UPDATE users SET role = ?, status = ? WHERE id = ?')
      .bind(nextRole, nextStatus, userId)
      .run();

    return jsonOk(await buildAppData(env, authUser));
  }

  const userDelMatch = path.match(/^\/api\/users\/([^/]+)$/);
  if (method === 'DELETE' && userDelMatch) {
    requireAdminOrSuper(authUser);
    const userId = decodeURIComponent(userDelMatch[1]);
    if (userId === authUser.id) {
      return jsonError('Anda tidak dapat menghapus akun Anda sendiri.', 400);
    }
    const target = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(userId).first();
    if (target?.role === 'Super Admin' && !isSuperAdmin(authUser)) {
      return jsonError('Hanya Super Admin yang dapat menghapus akun Super Admin.', 403);
    }
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
    return jsonOk(await buildAppData(env, authUser));
  }

  // --- CRUD Rapat (Meetings) ---
  if (method === 'POST' && path === '/api/meetings') {
    const body = await readJsonBody(request);
    const judul = String(body.judul_rapat || '').trim();
    if (!judul) return jsonError('Judul rapat wajib diisi.', 400);

    const branding = await getBrandingSettings(env);
    const id = 'MTG-' + Date.now();
    const today = new Date().toISOString().slice(0, 10);

    await env.DB.prepare(
      `INSERT INTO meetings (
        id, nama_opd, nomor_undangan, judul_rapat, tanggal,
        waktu_mulai, waktu_selesai, tempat, pimpinan_nama,
        pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip,
        catatan_sementara, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        String(body.nama_opd || branding.org_default_opd).trim(),
        String(body.nomor_undangan || '-').trim() || '-',
        judul,
        String(body.tanggal || today).trim(),
        String(body.waktu_mulai || '09:00').trim(),
        String(body.waktu_selesai || 'Selesai').trim(),
        String(body.tempat || 'Ruang Rapat Utama').trim(),
        String(body.pimpinan_nama || '-').trim(),
        String(body.pimpinan_jabatan || '-').trim(),
        String(body.pimpinan_nip || '').trim(),
        String(body.notulis_nama || authUser.nama || '-').trim(),
        String(body.notulis_nip || '').trim(),
        String(body.catatan_sementara || '').trim(),
        'Draft',
        new Date().toISOString()
      )
      .run();

    const appData = await buildAppData(env, authUser);
    return jsonOk({ ...appData, createdId: id });
  }

  const meetingMatch = path.match(/^\/api\/meetings\/([^/]+)$/);
  if (method === 'DELETE' && meetingMatch) {
    requireAdminOrSuper(authUser);
    const meetingId = decodeURIComponent(meetingMatch[1]);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM attachments WHERE meeting_id = ?').bind(meetingId),
      env.DB.prepare('DELETE FROM minutes WHERE meeting_id = ?').bind(meetingId),
      env.DB.prepare('DELETE FROM meetings WHERE id = ?').bind(meetingId)
    ]);
    return jsonOk(await buildAppData(env, authUser));
  }

  // --- Proses Audio dengan Gemini AI ---
  const processAudioMatch = path.match(/^\/api\/meetings\/([^/]+)\/process-audio$/);
  if (method === 'POST' && processAudioMatch) {
    const meetingId = decodeURIComponent(processAudioMatch[1]);
    const body = await readJsonBody(request);

    const meeting = await env.DB.prepare('SELECT * FROM meetings WHERE id = ?').bind(meetingId).first();
    if (!meeting) return jsonError('Data rapat tidak ditemukan.', 404);

    const catatan = String(body.catatan_sementara ?? meeting.catatan_sementara ?? '');
    await env.DB.prepare('UPDATE meetings SET catatan_sementara = ? WHERE id = ?')
      .bind(catatan, meetingId)
      .run();

    let base64Audio = String(body.base64_data || '');
    if (base64Audio.includes(',')) {
      base64Audio = base64Audio.split(',')[1];
    }
    if (base64Audio.length > MAX_AUDIO_BASE64_CHARS) {
      return jsonError(
        'Ukuran rekaman audio melebihi batas 15 MB untuk proses langsung. Kompres audio atau pecah per sesi rapat.',
        413
      );
    }

    let cleanMime = String(body.mime_type || 'audio/webm').split(';')[0].trim().toLowerCase();
    if (!cleanMime || cleanMime === 'video/webm' || cleanMime === 'application/octet-stream') {
      cleanMime = 'audio/webm';
    }

    const apiKey = (await getSetting(env, 'gemini_api_key', '')) || String(env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return jsonError('API Key Gemini belum diatur! Hubungi Super Admin / Administrator untuk mengisi Pengaturan AI.', 400);
    }
    const [geminiModel, branding] = await Promise.all([
      getSetting(env, 'gemini_model', DEFAULT_GEMINI_MODEL),
      getBrandingSettings(env)
    ]);

    const aiResult = await callGeminiMultimodalAPI(apiKey, geminiModel || DEFAULT_GEMINI_MODEL, base64Audio, cleanMime, {
      org_header_name: branding.org_header_name,
      judul_rapat: meeting.judul_rapat,
      pimpinan_nama: meeting.pimpinan_nama,
      catatan_sementara: catatan,
      live_speech_text: String(body.live_speech_text || '')
    });

    const now = new Date().toISOString();
    const audioMeta = JSON.stringify({
      file_name: String(body.file_name || `rekaman_${meetingId}.webm`),
      mime_type: cleanMime,
      processed_at: now
    });

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO minutes (
          id, meeting_id, audio_meta, kata_pembukaan,
          pembahasan_json, kesimpulan_json, tindak_lanjut_json,
          transkrip_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meeting_id) DO UPDATE SET
          audio_meta = excluded.audio_meta,
          kata_pembukaan = excluded.kata_pembukaan,
          pembahasan_json = excluded.pembahasan_json,
          kesimpulan_json = excluded.kesimpulan_json,
          tindak_lanjut_json = excluded.tindak_lanjut_json,
          transkrip_json = excluded.transkrip_json,
          updated_at = excluded.updated_at`
      ).bind(
        'MIN-' + Date.now(),
        meetingId,
        audioMeta,
        String(aiResult.kata_pembukaan || ''),
        JSON.stringify(aiResult.pembahasan || []),
        JSON.stringify(aiResult.kesimpulan || []),
        JSON.stringify(aiResult.tindak_lanjut || []),
        JSON.stringify(aiResult.transkrip_lengkap || []),
        now
      ),
      env.DB.prepare('UPDATE meetings SET status = ? WHERE id = ?').bind('Selesai', meetingId)
    ]);

    return jsonOk({
      appData: await buildAppData(env, authUser),
      aiDirectResult: aiResult,
      message: 'Suara berhasil ditranskripsi & dirangkum menjadi Notula resmi!'
    });
  }

  // --- Simpan Perubahan Editor Notulen ---
  const minutesMatch = path.match(/^\/api\/meetings\/([^/]+)\/minutes$/);
  if (method === 'PUT' && minutesMatch) {
    const meetingId = decodeURIComponent(minutesMatch[1]);
    const body = await readJsonBody(request);

    const meeting = await env.DB.prepare('SELECT id FROM meetings WHERE id = ?').bind(meetingId).first();
    if (!meeting) return jsonError('Rapat tidak ditemukan.', 404);

    const existingMin = await env.DB.prepare('SELECT audio_meta, transkrip_json FROM minutes WHERE meeting_id = ?')
      .bind(meetingId)
      .first();

    const transkripJson = Array.isArray(body.transkrip)
      ? JSON.stringify(body.transkrip)
      : existingMin?.transkrip_json || '[]';

    const now = new Date().toISOString();
    const statements = [
      env.DB.prepare(
        `INSERT INTO minutes (
          id, meeting_id, audio_meta, kata_pembukaan,
          pembahasan_json, kesimpulan_json, tindak_lanjut_json,
          transkrip_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meeting_id) DO UPDATE SET
          kata_pembukaan = excluded.kata_pembukaan,
          pembahasan_json = excluded.pembahasan_json,
          kesimpulan_json = excluded.kesimpulan_json,
          tindak_lanjut_json = excluded.tindak_lanjut_json,
          transkrip_json = excluded.transkrip_json,
          updated_at = excluded.updated_at`
      ).bind(
        'MIN-' + Date.now(),
        meetingId,
        existingMin?.audio_meta || '',
        String(body.kata_pembukaan || ''),
        JSON.stringify(Array.isArray(body.pembahasan) ? body.pembahasan : []),
        JSON.stringify(Array.isArray(body.kesimpulan) ? body.kesimpulan : []),
        JSON.stringify(Array.isArray(body.tindak_lanjut) ? body.tindak_lanjut : []),
        transkripJson,
        now
      )
    ];

    const statusRapat = ALLOWED_MEETING_STATUS.has(body.status_rapat) ? body.status_rapat : null;
    if (statusRapat && typeof body.catatan_sementara === 'string') {
      statements.push(
        env.DB.prepare('UPDATE meetings SET status = ?, catatan_sementara = ? WHERE id = ?').bind(
          statusRapat,
          body.catatan_sementara,
          meetingId
        )
      );
    } else if (statusRapat) {
      statements.push(
        env.DB.prepare('UPDATE meetings SET status = ? WHERE id = ?').bind(statusRapat, meetingId)
      );
    } else if (typeof body.catatan_sementara === 'string') {
      statements.push(
        env.DB.prepare('UPDATE meetings SET catatan_sementara = ? WHERE id = ?').bind(
          body.catatan_sementara,
          meetingId
        )
      );
    }

    await env.DB.batch(statements);
    return jsonOk(await buildAppData(env, authUser));
  }

  // --- Lampiran (Attachments) ---
  const attUploadMatch = path.match(/^\/api\/meetings\/([^/]+)\/attachments$/);
  if (method === 'POST' && attUploadMatch) {
    const meetingId = decodeURIComponent(attUploadMatch[1]);
    const body = await readJsonBody(request);

    let b64 = String(body.base64_data || '');
    if (b64.includes(',')) b64 = b64.split(',')[1];
    if (!b64) return jsonError('File lampiran kosong.', 400);
    if (b64.length > MAX_ATTACHMENT_BASE64_CHARS) {
      return jsonError('Ukuran file lampiran melebihi batas 700 KB (batas aman D1 SQLite).', 413);
    }

    const id = 'ATT-' + Date.now();
    await env.DB.prepare(
      `INSERT INTO attachments (id, meeting_id, tipe, file_name, mime_type, data_base64, keterangan, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        meetingId,
        String(body.tipe || 'Foto Dokumentasi').trim(),
        String(body.file_name || 'lampiran.bin').trim(),
        String(body.mime_type || 'application/octet-stream').trim(),
        b64,
        String(body.keterangan || 'Dokumentasi Rapat').trim(),
        new Date().toISOString()
      )
      .run();

    return jsonOk(await buildAppData(env, authUser));
  }

  const attDelMatch = path.match(/^\/api\/attachments\/([^/]+)$/);
  if (method === 'DELETE' && attDelMatch) {
    const attId = decodeURIComponent(attDelMatch[1]);
    await env.DB.prepare('DELETE FROM attachments WHERE id = ?').bind(attId).run();
    return jsonOk(await buildAppData(env, authUser));
  }

  // --- Pengaturan AI (Super Admin & Administrator) ---
  if (method === 'POST' && path === '/api/settings/ai') {
    requireAdminOrSuper(authUser);
    const body = await readJsonBody(request);
    const apiKey = String(body.api_key || '').trim();
    const model = String(body.model || '').trim();

    if (apiKey) await setSetting(env, 'gemini_api_key', apiKey);
    if (model) await setSetting(env, 'gemini_model', model);

    return jsonOk({
      success: true,
      message: 'Pengaturan Gemini AI berhasil disimpan di server Cloudflare D1.'
    });
  }

  // --- Pengaturan Branding Instansi/Perusahaan & Logo (KHUSUS SUPER ADMIN) ---
  if (method === 'POST' && path === '/api/settings/branding') {
    requireSuperAdmin(authUser);
    const body = await readJsonBody(request);

    const org_header_name = String(body.org_header_name || '').trim();
    const org_subtitle = String(body.org_subtitle || '').trim();
    const org_default_opd = String(body.org_default_opd || '').trim();
    const org_address = String(body.org_address || '').trim();

    if (!org_header_name) {
      return jsonError('Nama Pemerintah / Perusahaan tidak boleh kosong.', 400);
    }

    const now = new Date().toISOString();
    const batchOps = [
      env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('org_header_name', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(org_header_name, now),
      env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('org_subtitle', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(org_subtitle || `${org_header_name} • Tata Naskah Dinas`, now),
      env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('org_default_opd', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(org_default_opd || org_header_name, now),
      env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('org_address', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(org_address, now)
    ];

    if (typeof body.logo_base64 === 'string' && body.logo_base64.trim() !== '') {
      const dataUrl = body.logo_base64.trim();
      if (!dataUrl.startsWith('data:image/')) {
        return jsonError('Format gambar logo tidak valid (harus PNG/JPG/WebP).', 400);
      }
      if (dataUrl.length > MAX_LOGO_BASE64_CHARS) {
        return jsonError('Ukuran file logo maksimal 500 KB.', 413);
      }
      batchOps.push(
        env.DB.prepare(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ('logo_base64', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).bind(dataUrl, now)
      );
    }

    await env.DB.batch(batchOps);

    return jsonOk({
      ...(await buildAppData(env, authUser)),
      message: 'Identitas Pemerintah/Perusahaan & Logo berhasil diperbarui!'
    });
  }

  if (method === 'POST' && path === '/api/settings/logo') {
    requireSuperAdmin(authUser);
    const body = await readJsonBody(request);
    const dataUrl = String(body.data_url || '').trim();

    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      return jsonError('Format gambar logo tidak valid (harus PNG/JPG/WebP).', 400);
    }
    if (dataUrl.length > MAX_LOGO_BASE64_CHARS) {
      return jsonError('Ukuran file logo maksimal 500 KB.', 413);
    }

    await setSetting(env, 'logo_base64', dataUrl);
    return jsonOk({
      success: true,
      logoBase64: dataUrl,
      message: 'Logo Instansi/Perusahaan berhasil disimpan permanen di Cloudflare D1!'
    });
  }

  if (method === 'DELETE' && path === '/api/settings/logo') {
    requireSuperAdmin(authUser);
    await env.DB.prepare("DELETE FROM app_settings WHERE key = 'logo_base64'").run();
    return jsonOk({
      ...(await buildAppData(env, authUser)),
      message: 'Logo dikembalikan ke lambang bawaan.'
    });
  }

  return jsonError('Endpoint API tidak ditemukan.', 404);
}

// ============================================================================
// 3. BUILDER DATA APLIKASI & GEMINI MULTIMODAL API
// ============================================================================
async function getBrandingSettings(env) {
  const rows = await env.DB.prepare(
    "SELECT key, value FROM app_settings WHERE key IN ('org_header_name', 'org_subtitle', 'org_default_opd', 'org_address')"
  ).all();
  const map = new Map((rows.results || []).map((r) => [r.key, r.value]));
  return {
    org_header_name: map.get('org_header_name') || DEFAULT_BRANDING.org_header_name,
    org_subtitle: map.get('org_subtitle') || DEFAULT_BRANDING.org_subtitle,
    org_default_opd: map.get('org_default_opd') || DEFAULT_BRANDING.org_default_opd,
    org_address: map.get('org_address') ?? DEFAULT_BRANDING.org_address
  };
}

async function buildAppData(env, authUser) {
  const canManageUsers = isAdminOrSuper(authUser);
  const secret = await getSessionSecret(env);
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24;

  const [usersRes, meetingsRes, minutesRes, attRes, apiKeyVal, modelVal, logoBase64, branding] = await Promise.all([
    canManageUsers
      ? env.DB.prepare('SELECT id, email, nama, role, jabatan, status, created_at FROM users ORDER BY created_at ASC').all()
      : env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first(),
    env.DB.prepare('SELECT * FROM meetings ORDER BY created_at DESC').all(),
    env.DB.prepare('SELECT * FROM minutes').all(),
    env.DB.prepare('SELECT id, meeting_id, tipe, file_name, mime_type, keterangan, created_at FROM attachments ORDER BY created_at ASC').all(),
    getSetting(env, 'gemini_api_key', ''),
    getSetting(env, 'gemini_model', DEFAULT_GEMINI_MODEL),
    getSetting(env, 'logo_base64', ''),
    getBrandingSettings(env)
  ]);

  const minutesByMeeting = new Map();
  for (const m of minutesRes.results || []) {
    minutesByMeeting.set(String(m.meeting_id), {
      id: m.id,
      meeting_id: m.meeting_id,
      audio_meta: safeJsonParse(m.audio_meta, null),
      kata_pembukaan: m.kata_pembukaan || '',
      pembahasan: safeJsonParse(m.pembahasan_json, []),
      kesimpulan: safeJsonParse(m.kesimpulan_json, []),
      tindak_lanjut: safeJsonParse(m.tindak_lanjut_json, []),
      transkrip: safeJsonParse(m.transkrip_json, []),
      updated_at: m.updated_at
    });
  }

  const attByMeeting = new Map();
  for (const a of attRes.results || []) {
    const sig = await signResource(a.id, exp, secret);
    const enrichedAtt = {
      ...a,
      is_image: String(a.mime_type || '').startsWith('image/'),
      file_url: `/api/attachments/${encodeURIComponent(a.id)}/content?exp=${exp}&sig=${sig}`,
      download_url: `/api/attachments/${encodeURIComponent(a.id)}/content?exp=${exp}&sig=${sig}&download=1`
    };
    const key = String(a.meeting_id);
    if (!attByMeeting.has(key)) attByMeeting.set(key, []);
    attByMeeting.get(key).push(enrichedAtt);
  }

  const meetings = (meetingsRes.results || []).map((m) => ({
    ...m,
    minute: minutesByMeeting.get(String(m.id)) || null,
    attachments: attByMeeting.get(String(m.id)) || []
  }));

  return {
    currentUser: sanitizeUser(authUser),
    users: canManageUsers ? usersRes.results || [] : [],
    totalUsers: canManageUsers ? (usersRes.results || []).length : Number(usersRes?.cnt || 0),
    meetings,
    hasApiKey: Boolean(apiKeyVal || env.GEMINI_API_KEY),
    geminiModel: modelVal || DEFAULT_GEMINI_MODEL,
    logoBase64,
    branding
  };
}

async function callGeminiMultimodalAPI(apiKey, modelName, base64Audio, cleanMime, context) {
  const safeModel = encodeURIComponent(modelName || DEFAULT_GEMINI_MODEL);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent`;
  const liveText = context.live_speech_text || '';
  const orgName = context.org_header_name || DEFAULT_BRANDING.org_header_name;

  const systemPrompt = `Anda adalah Notulis Ahli di ${orgName} yang menguasai Tata Naskah Dinas (Permendagri Nomor 1 Tahun 2023) serta standar notula rapat profesional.
Tugas Anda:
1. Dengarkan file audio rekaman rapat ini dengan saksama dan transkripsikan seluruh ucapan di dalam audio menjadi teks Bahasa Indonesia pada bagian "transkrip_lengkap".
2. Susun hasil rapat menjadi "kata_pembukaan", "pembahasan", "kesimpulan", dan "tindak_lanjut" menggunakan bahasa baku yang rapi.

KONTEKS RAPAT:
- Instansi / Perusahaan: ${orgName}
- Judul Rapat: ${context.judul_rapat || 'Rapat Koordinasi'}
- Pimpinan Rapat: ${context.pimpinan_nama || 'Pimpinan Rapat'}
- Catatan Notulis: ${context.catatan_sementara || '-'}
${liveText ? '- Teks Tangkapan Mikrofon Langsung: ' + liveText : ''}

KEMBALIKAN HANYA DALAM FORMAT JSON VALID DENGAN STRUKTUR PERSIS BERIKUT:
{
  "kata_pembukaan": "Narasi pembukaan rapat resmi berdasarkan isi suara...",
  "pembahasan": [
    {
      "pembicara": "Nama / Pimpinan / Pembicara di Audio",
      "topik": "Topik yang dibicarakan di audio",
      "uraian": "Uraian lengkap dalam bahasa baku",
      "timestamp": "00:05"
    }
  ],
  "kesimpulan": [
    "Poin kesimpulan pertama dari pembicaraan di audio"
  ],
  "tindak_lanjut": [
    {
      "instruksi": "Instruksi tindak lanjut dari pembicaraan",
      "penanggung_jawab": "Pihak/Bidang terkait",
      "batas_waktu": "Segera / sesuai pembicaraan"
    }
  ],
  "transkrip_lengkap": [
    {
      "waktu": "00:01",
      "pembicara": "Pembicara",
      "teks": "Kalimat asli yang terdengar di dalam rekaman suara..."
    }
  ]
}`;

  const parts = [];
  if (base64Audio && base64Audio.length > 50) {
    parts.push({ inline_data: { mime_type: cleanMime, data: base64Audio } });
  }
  parts.push({ text: systemPrompt });

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.15,
        responseMimeType: 'application/json'
      }
    })
  });

  const resText = await response.text();
  if (!response.ok) {
    let errMsg = `Gemini API Error (${response.status})`;
    try {
      const errJson = JSON.parse(resText);
      if (errJson?.error?.message) errMsg += `: ${errJson.error.message}`;
    } catch (_) {}
    throw httpError(errMsg, 502);
  }

  const parsed = JSON.parse(resText);
  const rawText = parsed?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw httpError('AI tidak mengembalikan transkrip. Pastikan suara terdengar jelas.', 502);
  }

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
  const finalJson = JSON.parse(cleaned);

  if (!Array.isArray(finalJson.transkrip_lengkap) || finalJson.transkrip_lengkap.length === 0) {
    finalJson.transkrip_lengkap = [
      {
        waktu: '00:00',
        pembicara: context.pimpinan_nama || 'Pembicara',
        teks: liveText || finalJson.kata_pembukaan || 'Rekaman suara telah diproses.'
      }
    ];
  }
  if (!Array.isArray(finalJson.pembahasan) || finalJson.pembahasan.length === 0) {
    finalJson.pembahasan = [
      {
        pembicara: context.pimpinan_nama || 'Pembicara Rapat',
        topik: context.judul_rapat || 'Pokok Pembahasan',
        uraian: finalJson.transkrip_lengkap.map((x) => x.teks).join(' '),
        timestamp: '00:05'
      }
    ];
  }
  if (!Array.isArray(finalJson.kesimpulan)) finalJson.kesimpulan = [];
  if (!Array.isArray(finalJson.tindak_lanjut)) finalJson.tindak_lanjut = [];

  return finalJson;
}

// ============================================================================
// 4. KRIPTOGRAFI, AUTENTIKASI & UTILITAS
// ============================================================================
async function authenticateRequest(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) throw httpError('Sesi login tidak ditemukan. Silakan login kembali.', 401);

  const secret = await getSessionSecret(env);
  const payload = await verifyToken(token, secret);
  if (!payload || !payload.sub) {
    throw httpError('Sesi login tidak valid atau telah berakhir.', 401);
  }

  const user = await env.DB.prepare(
    'SELECT id, email, nama, role, jabatan, status FROM users WHERE id = ?'
  )
    .bind(payload.sub)
    .first();

  if (!user || user.status !== 'Aktif') {
    throw httpError('Akun tidak aktif atau telah dihapus.', 401);
  }
  return user;
}

function isSuperAdmin(user) {
  return Boolean(user && user.role === 'Super Admin');
}

function isAdminOrSuper(user) {
  return Boolean(user && (user.role === 'Super Admin' || user.role === 'Administrator'));
}

function requireSuperAdmin(user) {
  if (!isSuperAdmin(user)) {
    throw httpError('Akses ditolak: Fitur pengaturan Instansi/Perusahaan & Logo khusus untuk Super Admin.', 403);
  }
}

function requireAdminOrSuper(user) {
  if (!isAdminOrSuper(user)) {
    throw httpError('Akses ditolak: Fitur ini hanya untuk Super Admin atau Administrator.', 403);
  }
}

async function getSessionSecret(env) {
  if (env.SESSION_SECRET && String(env.SESSION_SECRET).trim().length >= 16) {
    return String(env.SESSION_SECRET).trim();
  }
  let stored = await getSetting(env, 'session_secret', '');
  if (!stored) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    stored = bytesToHex(bytes);
    await setSetting(env, 'session_secret', stored);
  }
  return stored;
}

async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = hexToBytes(parts[1]);
  const expectedHex = parts[2];

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return timingSafeEqualStr(bytesToHex(new Uint8Array(bits)), expectedHex);
}

async function signToken(payloadObj, secret, ttlSeconds) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({ ...payloadObj, exp: Math.floor(Date.now() / 1000) + ttlSeconds })
  );
  const sig = await hmacSha256Base64Url(`${header}.${payload}`, secret);
  return `${header}.${payload}.${sig}`;
}

async function verifyToken(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = await hmacSha256Base64Url(`${header}.${payload}`, secret);
  if (!timingSafeEqualStr(sig, expectedSig)) return null;
  try {
    const data = JSON.parse(base64UrlDecode(payload));
    if (!data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch (_) {
    return null;
  }
}

async function signResource(resourceId, exp, secret) {
  return hmacSha256Base64Url(`res:${resourceId}:${exp}`, secret);
}

async function verifySignedResource(resourceId, exp, sig, secret) {
  if (!exp || exp < Math.floor(Date.now() / 1000) || !sig) return false;
  const expected = await signResource(resourceId, exp, secret);
  return timingSafeEqualStr(sig, expected);
}

async function hmacSha256Base64Url(message, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function getSetting(env, key, fallback = '') {
  const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first();
  return row ? row.value : fallback;
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(key, value, new Date().toISOString())
    .run();
}

function sanitizeUser(u) {
  return {
    id: u.id,
    email: u.email,
    nama: u.nama,
    role: u.role,
    jabatan: u.jabatan || '',
    status: u.status
  };
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch (_) {
    throw httpError('Payload JSON tidak valid.', 400);
  }
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch (_) {
    return fallback;
  }
}

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };
}

function jsonOk(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() }
  });
}

function jsonError(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() }
  });
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlEncode(str) {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64UrlDecode(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
