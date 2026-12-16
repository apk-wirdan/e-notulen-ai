# E-Notulen AI — Multi-Instansi Pemerintah & Perusahaan (Cloudflare Workers + D1 Edition)

Sistem manajemen notula rapat berbasis AI sesuai **Tata Naskah Dinas (Permendagri Nomor 1 Tahun 2023)** yang telah diaudit, diperbaiki seluruh bug & celah keamanannya, dimigrasikan ke **Cloudflare Workers + D1 SQLite**, serta mendukung **kustomisasi Nama Pemerintah/Perusahaan & Logo khusus role Super Admin**.

---

## Fitur Utama & Perbaikan
- **Kustomisasi Instansi / Perusahaan & Logo (Khusus Super Admin)**: Menu **Instansi & Logo** memungkinkan Super Admin mengubah Nama Pemerintah/Perusahaan, Nama OPD/Unit Default, Alamat Kop Surat, Subjudul Login, serta mengunggah/mereset Logo resmi (otomatis tampil di Login, Sidebar, dan Kop Surat Cetak A4).
- **Login Murni Email + Password (Tanpa Login Cepat)**: Dropdown login cepat telah dihapus total. Login menggunakan Email + Password (PBKDF2-SHA256) dengan token sesi HMAC-SHA256 dan validasi role (`Super Admin`, `Administrator`, `Pimpinan`, `Notulis`) di sisi server.
- **Anti-XSS & Input Aman**: Seluruh data yang dirender ke DOM, form editor, dan halaman cetak sudah melalui `escapeHtml`.
- **Gemini AI Diperbaiki**: Menggunakan model resmi `gemini-2.5-flash` (dapat diubah dari menu Pengaturan AI) dan mengirim API Key lewat HTTP header `x-goog-api-key`.
- **Database D1 SQLite Atomik**: Menggunakan `ON CONFLICT DO UPDATE`, `ON DELETE CASCADE`, dukungan lampiran gambar maupun PDF/DOCX, serta penyimpanan edit transkrip manual & fallback.
- **Perekam Suara & Cetak Resmi**: Auto-deteksi MIME type (`audio/webm` / `audio/mp4` untuk Safari/iOS), timer popup aktif dengan *cleanup* mikrofon, format tanggal cetak baku Indonesia, dan filter otomatis `NIP. -`.

---

## Panduan Deploy 100% via Browser (Tanpa PowerShell / Tanpa CLI)

### Langkah 1 — Upload Proyek ke GitHub
1. Buat repository baru di [github.com](https://github.com) (misalnya `e-notulen-ai`).
2. Ekstrak file ZIP ini, lalu upload seluruh isinya (`wrangler.jsonc`, `package.json`, `schema.sql`, `README.md`, `.gitignore`, `src/`, dan `public/`) lewat menu **uploading an existing file** di GitHub.
3. Klik **Commit changes**.

### Langkah 2 — Buat Database D1 di Cloudflare Dashboard
1. Buka [dash.cloudflare.com](https://dash.cloudflare.com) → **Storage & Databases** → **D1 SQL Database** → **Create** (beri nama `e-notulen-db`).
2. Salin **Database ID** yang tampil.
3. Buka tab **Console**, tempel seluruh isi `schema.sql`, lalu klik **Execute** (membuat tabel sekaligus memigrasikan data lama dari `E-NOTULEN.xlsx`).

### Langkah 3 — Update `database_id` di GitHub & Deploy ke Cloudflare Workers
1. Edit `wrangler.jsonc` di GitHub, ganti `"GANTI_DENGAN_DATABASE_ID_D1_ANDA"` dengan Database ID D1 Anda, lalu commit.
2. Di Cloudflare Dashboard → **Compute (Workers)** → **Workers & Pages** → **Create** → **Import a repository** → pilih repository GitHub Anda → **Save and Deploy**.

---

## Akun Login Bawaan (Default)
| Email | Role | Password Default |
|---|---|---|
| `wiradiansyahwira@gmail.com` | **Super Admin** | `Kepahiang2026!` |
| `wiradiansyah@kepahiangkab.go.id` | **Super Admin** | `Kepahiang2026!` |
| `sekda@kepahiangkab.go.id` | Pimpinan | `Kepahiang2026!` |
| `bkd@kepahiangkab.go.id` | Pimpinan | `Kepahiang2026!` |
| `notulis@kepahiangkab.go.id` | Notulis | `Kepahiang2026!` |

> **Penting:** Segera ubah password default melalui menu **Ganti Password** setelah login pertama.
