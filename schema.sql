-- ============================================================================
-- E-NOTULEN AI — SKEMA DATABASE CLOUDFLARE D1 (SQLite) & MIGRASI DATA
-- Tempel seluruh isi file ini ke Cloudflare Dashboard -> D1 -> Console -> Execute
-- Password default akun migrasi: Kepahiang2026! (segera ubah setelah login)
-- ============================================================================

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  nama TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Notulis',
  jabatan TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Aktif',
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meetings (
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
);

CREATE TABLE IF NOT EXISTS minutes (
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
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL,
  tipe TEXT DEFAULT 'Foto Dokumentasi',
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  keterangan TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);

-- Pengaturan Default AI & Identitas Instansi/Perusahaan (Dapat diubah Super Admin)
INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('gemini_model', 'gemini-2.5-flash', '2026-12-16T00:00:00.000Z');
INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('org_header_name', 'PEMERINTAH KABUPATEN KEPAHIANG', '2026-12-16T00:00:00.000Z');
INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('org_subtitle', 'Pemerintah Kabupaten Kepahiang • Tata Naskah Dinas', '2026-12-16T00:00:00.000Z');
INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('org_default_opd', 'Badan Keuangan Daerah Kabupaten Kepahiang', '2026-12-16T00:00:00.000Z');
INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('org_address', 'Komplek Perkantoran Pemerintah Kabupaten Kepahiang, Provinsi Bengkulu', '2026-12-16T00:00:00.000Z');

-- Migrasi Data Users dari E-NOTULEN.xlsx (Admin utama dinaikkan menjadi Super Admin)
INSERT OR IGNORE INTO users (id, email, nama, role, jabatan, status, password_hash, created_at) VALUES ('USR-01', 'wiradiansyahwira@gmail.com', 'Wiradiansyah, S.Kom', 'Super Admin', 'Admin Sistem / Analis', 'Aktif', 'pbkdf2$a1b2c3d4e5f60718293a4b5c6d7e8f90$a959d317810794ec0e8dba09f05770a80b4eda0b2b2173ed8454e1d5db2a55ea', '2026-10-29T06:51:41.073Z');
INSERT OR IGNORE INTO users (id, email, nama, role, jabatan, status, password_hash, created_at) VALUES ('USR-02', 'sekda@kepahiangkab.go.id', 'Dr. H. Hartono, M.Si', 'Pimpinan', 'Sekretaris Daerah', 'Aktif', 'pbkdf2$a1b2c3d4e5f60718293a4b5c6d7e8f90$a959d317810794ec0e8dba09f05770a80b4eda0b2b2173ed8454e1d5db2a55ea', '2026-10-29T06:51:41.073Z');
INSERT OR IGNORE INTO users (id, email, nama, role, jabatan, status, password_hash, created_at) VALUES ('USR-03', 'bkd@kepahiangkab.go.id', 'Kepala Badan Keuangan Daerah', 'Pimpinan', 'Kepala BKD', 'Aktif', 'pbkdf2$a1b2c3d4e5f60718293a4b5c6d7e8f90$a959d317810794ec0e8dba09f05770a80b4eda0b2b2173ed8454e1d5db2a55ea', '2026-10-29T06:51:41.073Z');
INSERT OR IGNORE INTO users (id, email, nama, role, jabatan, status, password_hash, created_at) VALUES ('USR-04', 'notulis@kepahiangkab.go.id', 'Staf Notulis Rapat', 'Notulis', 'Staf Sekretariat', 'Aktif', 'pbkdf2$a1b2c3d4e5f60718293a4b5c6d7e8f90$a959d317810794ec0e8dba09f05770a80b4eda0b2b2173ed8454e1d5db2a55ea', '2026-10-29T06:51:41.073Z');
INSERT OR IGNORE INTO users (id, email, nama, role, jabatan, status, password_hash, created_at) VALUES ('USR-05', 'wiradiansyah@kepahiangkab.go.id', 'Wira Diansyah, S.Kom', 'Super Admin', 'Super Admin Utama', 'Aktif', 'pbkdf2$a1b2c3d4e5f60718293a4b5c6d7e8f90$a959d317810794ec0e8dba09f05770a80b4eda0b2b2173ed8454e1d5db2a55ea', '2026-12-16T00:00:00.000Z');

-- Migrasi Data Meetings dari E-NOTULEN.xlsx
INSERT OR IGNORE INTO meetings (id, nama_opd, nomor_undangan, judul_rapat, tanggal, waktu_mulai, waktu_selesai, tempat, pimpinan_nama, pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip, catatan_sementara, status, created_at) VALUES ('MTG-1001', 'Sekretariat Daerah Kabupaten Kepahiang', '005/142/SETDA/2026', 'Rapat Koordinasi Evaluasi Sistem Pemerintahan Berbasis Elektronik (SPBE)', '2026-10-28', '09:00', 'Selesai', 'Ruang Rapat Utama Sekretariat Daerah', 'Dr. H. Hartono, M.Si', 'Sekretaris Daerah', '19720410 199803 1 004', 'Wiradiansyah, S.Kom', '19900101 202012 1 001', 'Fokus pada integrasi portal layanan publik dan penertiban tata naskah dinas elektronik.', 'Selesai', '2026-10-28T10:46:23.309Z');
INSERT OR IGNORE INTO meetings (id, nama_opd, nomor_undangan, judul_rapat, tanggal, waktu_mulai, waktu_selesai, tempat, pimpinan_nama, pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip, catatan_sementara, status, created_at) VALUES ('MTG-1793259457766', 'Badan Keuangan Daerah Kabupaten Kepahiang', '-', 'Rapat TAPD', '2026-10-29', '09:00', 'Selesai', 'Ruang Rapat BKD / Setda', 'Dr. H. Hartono, M.Si', 'Sekretaris Daerah', '19720410 199803 1 004', 'Wira Diansyah, S.Kom', '19900101 202012 1 001', 'Membahas APBD Perubahan 2026', 'Selesai', '2026-10-29T07:37:37.766Z');
INSERT OR IGNORE INTO meetings (id, nama_opd, nomor_undangan, judul_rapat, tanggal, waktu_mulai, waktu_selesai, tempat, pimpinan_nama, pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip, catatan_sementara, status, created_at) VALUES ('MTG-1793277322086', 'Badan Keuangan Daerah Kabupaten Kepahiang', '008/123/BKD/KPH/2026', 'Rapa pengendalian inflasi daerah 2026', '2026-10-29', '09:00', 'Selesai', 'Auditorium pemkab kepahianh', 'Zurdi Nata', 'BUPATI KEPAHIANG', '', 'Wira Diansyah, S.Kom', '198912112022031006', 'Rapat pengendalian inflasi', 'Draft', '2026-10-29T12:35:22.086Z');
INSERT OR IGNORE INTO meetings (id, nama_opd, nomor_undangan, judul_rapat, tanggal, waktu_mulai, waktu_selesai, tempat, pimpinan_nama, pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip, catatan_sementara, status, created_at) VALUES ('MTG-1794557620045', 'Badan Keuangan Daerah Kabupaten Kepahiang', '-', 'Rapat agenda RAPBD 2027', '2026-11-13', '09:00', 'Selesai', 'Ruang Rapat BKD / Setda', 'Jono Antoni S,Sos., MM., CGRE., FRMP., CGRS', 'Sekretaris Daerah', '19720410 199803 1 004', 'Wira Diansyah, S.Kom', '19900101 202012 1 001', 'Rapat agenda RAPBD 2027', 'Draft', '2026-11-13T08:13:40.045Z');
INSERT OR IGNORE INTO meetings (id, nama_opd, nomor_undangan, judul_rapat, tanggal, waktu_mulai, waktu_selesai, tempat, pimpinan_nama, pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip, catatan_sementara, status, created_at) VALUES ('MTG-1794801908656', 'Badan Keuangan Daerah Kabupaten Kepahiang', '-', 'Rapat pembahasan RAPBD Tahun 2027', '2026-11-16', '10:30', 'Selesai', 'Ruang Rapat BKD / Setda', 'Igor Gerogori', 'Ketua DPRD Kab. KEPAHIANG', '', 'Wira Diansyah, S.Kom', '19900101 202012 1 001', 'Rapat pembahasan RAPBD 2027 Bersama Dewan dan team TAPD', 'Draft', '2026-11-16T04:05:08.656Z');
INSERT OR IGNORE INTO meetings (id, nama_opd, nomor_undangan, judul_rapat, tanggal, waktu_mulai, waktu_selesai, tempat, pimpinan_nama, pimpinan_jabatan, pimpinan_nip, notulis_nama, notulis_nip, catatan_sementara, status, created_at) VALUES ('MTG-1796712032472', 'kemendagri', '-', 'Koordinasi nasional', '2026-12-08', '09:00', 'Selesai', 'di jakarta', '-', 'deputi keuangan daerah', '19720410 199803 1 004', 'Wira Diansyah, S.Kom', '19900101 202012 1 001', '', 'Draft', '2026-12-08T06:40:32.472Z');

-- Migrasi Data Minutes dari E-NOTULEN.xlsx
INSERT OR IGNORE INTO minutes (id, meeting_id, audio_meta, kata_pembukaan, pembahasan_json, kesimpulan_json, tindak_lanjut_json, transkrip_json, updated_at) VALUES ('MIN-1793185627494', 'MTG-1001', 'https://drive.google.com/file/d/1BuGZcEh4PZL3290F8Oy8utycdm_nxUVX/preview', 'Rapat dibuka secara resmi oleh Dr. H. Hartono, M.Si sesuai jadwal undangan dengan agenda utama membahas Rapat Koordinasi Evaluasi Sistem Pemerintahan Berbasis Elektronik (SPBE). Pimpinan rapat menyampaikan pengantar mengenai urgensi koordinasi lintas bidang serta ketepatan waktu penyampaian laporan.', '[{"pembicara":"Dr. H. Hartono, M.Si","topik":"Arahan Kebijakan & Evaluasi Pelaksanaan","uraian":"Menegaskan agar seluruh rangkaian kegiatan terkait Rapat Koordinasi Evaluasi Sistem Pemerintahan Berbasis Elektronik (SPBE) dilaksanakan secara akuntabel dan berpedoman pada ketentuan Tata Naskah Dinas (Permendagri Nomor 1 Tahun 2023).","timestamp":"00:40"},{"pembicara":"Perwakilan Peserta / Kepala Bidang Teknis","topik":"Paparan Progres & Sinkronisasi Data","uraian":"Menyampaikan bahwa kesiapan berkas administrasi dan verifikasi lapangan telah berjalan sesuai jadwal, serta siap diintegrasikan ke dalam laporan utama.","timestamp":"03:55"}]', '["Menyepakati langkah percepatan tindak lanjut atas agenda Rapat Koordinasi Evaluasi Sistem Pemerintahan Berbasis Elektronik (SPBE) secara terkoordinasi.","Seluruh dokumen bukti pelaksanaan rapat (Undangan, Daftar Hadir, Notula, dan Dokumentasi Foto) diarsipkan secara tertib untuk kebutuhan pemeriksaan/SPJ."]', '[{"instruksi":"Menyelesaikan rekapitulasi matriks tindak lanjut dan kelengkapan administrasi kegiatan.","penanggung_jawab":"Kasubbag / Tim Teknis Terkait","batas_waktu":"5 Hari Kerja"},{"instruksi":"Melakukan pengesahan dan distribusi Notula Rapat kepada seluruh peserta.","penanggung_jawab":"Notulis / Sekretariat","batas_waktu":"H+1 Rapat"}]', '[{"waktu":"00:10","pembicara":"Dr. H. Hartono, M.Si","teks":"Assalamualaikum warahmatullahi wabarakatuh, selamat pagi Bapak/Ibu sekalian. Dengan mengucapkan bismillahirrahmanirrahim, rapat membahas Rapat Koordinasi Evaluasi Sistem Pemerintahan Berbasis Elektronik (SPBE) kita buka."},{"waktu":"03:55","pembicara":"Perwakilan Peserta","teks":"Izin melaporkan pimpinan, untuk kesiapan data teknis di lapangan saat ini sudah mencapai tahap finalisasi."}]', '2026-10-28T11:07:07.494Z');
INSERT OR IGNORE INTO minutes (id, meeting_id, audio_meta, kata_pembukaan, pembahasan_json, kesimpulan_json, tindak_lanjut_json, transkrip_json, updated_at) VALUES ('MIN-1793272880674', 'MTG-1793259457766', 'https://drive.google.com/file/d/1TJAYQ6TO2KMDS5KxDtxVjWc8PJYNfiQF/preview', 'Rapat dibuka dengan ucapan salam serta puji dan syukur ke hadirat Allah SWT atas nikmat yang telah dilimpahkan, serta selawat dan salam yang dicurahkan kepada junjungan Nabi Muhammad SAW. Acara dilanjutkan dengan penyampaian pengantar pembahasan terkait pengenalan kecerdasan buatan (Artificial Intelligence/AI).', '[{"pembicara":"Dr. H. Hartono, M.Si","timestamp":"00:35","uraian":"Pimpinan rapat membuka sesi dengan memaparkan konsep dasar mengenai AI (Artificial Intelligence), yang didefinisikan sebagai sistem kecerdasan buatan yang dirancang dan dikembangkan oleh manusia guna mendukung berbagai kebutuhan dan penyelesaian tugas.","topik":"Pengenalan dan Definisi Kecerdasan Buatan (Artificial Intelligence / AI)"}]', '["AI (Artificial Intelligence) merupakan bentuk kecerdasan buatan yang diciptakan dan dikembangkan oleh manusia untuk memfasilitasi berbagai proses serta pekerjaan."]', '[{"batas_waktu":"Segera","penanggung_jawab":"Tim Teknis / Perangkat Daerah Terkait","instruksi":"Melakukan pendalaman materi dan eksplorasi implementasi teknologi kecerdasan buatan (AI) untuk mendukung efisiensi pelaksanaan tugas pemerintahan daerah."}]', '[{"waktu":"00:00","pembicara":"Dr. H. Hartono, M.Si","teks":"Assalamualaikum warahmatullahi wabarakatuh."},{"waktu":"00:05","pembicara":"Dr. H. Hartono, M.Si","teks":"Pertama-tama kita panjatkan puji dan syukur atas hadirat Allah Subhanahu Wa Ta''ala yang mana telah memberi kita nikmat kebahagiaan pada saat ini."},{"waktu":"00:16","pembicara":"Dr. H. Hartono, M.Si","teks":"Dan tak lupa pula kita selawat beriring salam kepada junjungan kita Nabi Muhammad Shallallahu Alaihi Wasallam yang telah memberi kita jalan, dari jalan yang gelap menuju arah jalan yang terang-benderang saat ini."},{"waktu":"00:35","pembicara":"Dr. H. Hartono, M.Si","teks":"Pertama-tama kita akan membahas tentang apa itu AI. AI itu adalah kecerdasan buatan yang dibuat oleh manusia."},{"waktu":"00:47","pembicara":"Dr. H. Hartono, M.Si","teks":"Demikian pembahasan kita saat ini, saya akhiri, wabillahi taufiq wal hidayah, wassalamu''alaikum warahmatullahi wabarakatuh."}]', '2026-10-29T11:21:20.674Z');
INSERT OR IGNORE INTO minutes (id, meeting_id, audio_meta, kata_pembukaan, pembahasan_json, kesimpulan_json, tindak_lanjut_json, transkrip_json, updated_at) VALUES ('MIN-1793327048942', 'MTG-1793277322086', 'https://drive.google.com/file/d/1LBwq6E3b5AWwdLwSHya6pB3RpjM-M2De/preview', 'Rapat dibuka dengan pembahasan mengenai antisipasi selisih perhitungan anggaran menjelang penutupan tahapan penyusunan APBD Perubahan serta evaluasi terhadap realisasi belanja pegawai/gaji pada Organisasi Perangkat Daerah (OPD).', '[{"pembicara":"Pembicara","uraian":"Disampaikan kekhawatiran mengenai adanya asumsi selisih perhitungan anggaran. Dikhawatirkan saat penutupan tahapan penyusunan APBD Perubahan masih ditemukan kekurangan-kekurangan alokasi yang berpotensi memicu permasalahan baru di masa mendatang.","timestamp":"00:01","topik":"Antisipasi Selisih Perhitungan pada Penyusunan APBD Perubahan"},{"topik":"Evaluasi Data Realisasi Gaji OPD melalui SIPD","timestamp":"00:22","uraian":"Berdasarkan hasil koordinasi dengan Saudara Aan dan penarikan data dari SIPD terkait realisasi gaji, terindikasi adanya ketidaksesuaian atau kendala perhitungan pada beberapa OPD yang memerlukan pencermatan lebih lanjut.","pembicara":"Pembicara"}]', '["Perlu dilakukan verifikasi dan rekonsiliasi perhitungan anggaran secara cermat sebelum tahapan penyusunan APBD Perubahan ditutup agar tidak meninggalkan defisit atau masalah penganggaran di kemudian hari.","Data realisasi belanja gaji pada SIPD untuk beberapa OPD perlu disinkronkan dan divalidasi kembali guna memastikan ketepatan alokasi kebutuhan riil."]', '[{"instruksi":"Melakukan penelusuran dan rekonsiliasi data belanja gaji per OPD melalui SIPD bersama tim anggaran dan Saudara Aan.","penanggung_jawab":"Tim Anggaran Pemerintah Daerah (TAPD) / Bidang Anggaran BKD","batas_waktu":"Sebelum penutupan tahapan APBD Perubahan"},{"penanggung_jawab":"OPD terkait dan BKD","instruksi":"Memastikan tidak ada kekurangan alokasi belanja wajib sebelum penetapan tahapan APBD Perubahan final.","batas_waktu":"Segera"}]', '[{"waktu":"00:00","pembicara":"Pembicara","teks":"...berasumsi itu terjadi selisih perhitungan, sehingga nanti ditakutkan ketika kita tutup tahapan penyusunan APBD Perubahan, masih terdapat kekurangan-kekurangan."},{"waktu":"00:15","pembicara":"Pembicara","teks":"Nanti itu akan menjadi masalah baru ke depan. Itu satu."},{"waktu":"00:21","pembicara":"Pembicara","teks":"Satu lagi kemarin sudah koordinasi dengan Saudara Aan juga, kami mengindikasi bahwa beberapa OPD itu..."},{"waktu":"00:36","pembicara":"Pembicara","teks":"...melihat dari realisasi, kami menarik data dari SIPD ya, realisasi gaji. Ternyata ada..."}]', '2026-10-30T02:24:08.942Z');
INSERT OR IGNORE INTO minutes (id, meeting_id, audio_meta, kata_pembukaan, pembahasan_json, kesimpulan_json, tindak_lanjut_json, transkrip_json, updated_at) VALUES ('MIN-1794802871486', 'MTG-1794801908656', '', 'Rapat pembahasan RAPBD 2027 bersama anggota dewan dan team TAPD', '[{"topik":"","pembicara":"K","timestamp":"00:00","uraian":""}]', '[]', '[]', '[]', '2026-11-16T04:21:11.486Z');
INSERT OR IGNORE INTO minutes (id, meeting_id, audio_meta, kata_pembukaan, pembahasan_json, kesimpulan_json, tindak_lanjut_json, transkrip_json, updated_at) VALUES ('MIN-1796713828404', 'MTG-1796712032472', '', '', '[]', '[]', '[]', '[]', '2026-12-08T07:10:28.404Z');
