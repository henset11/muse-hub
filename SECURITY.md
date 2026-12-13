# Keamanan Muse Hub

Muse Hub adalah fork dari Muse Switcher (MIT) yang diaudit secara statis pada commit sumber `46ce875` (v1.7.5). Dokumen ini merangkum model ancaman dan cara memakai aplikasi ini dengan aman.

## Yang sudah baik dari upstream

- Tidak ada telemetry/analytics/crash-reporting bawaan.
- Sesi tiap akun terisolasi (data store WebKit / folder WebView2 terpisah per akun).
- Relay jarak jauh benar-benar terenkripsi ujung-ke-ujung (AES-256-GCM); Worker hanya meneruskan frame terenkripsi dan tidak membawa cookie/API key.
- Backup `.musebackup` terenkripsi AES-256-GCM + PBKDF2 dengan salt/nonce acak.
- Semua integrasi eksternal (relay, WebDAV, API, webhook, proxy) opt-in dan mati/kosong secara default.
- Plugin tidak bisa menjalankan JavaScript; auto-approve mati secara default.

## Perbaikan di fork ini

Lihat daftar "Perubahan dari upstream" di README: cek update otomatis mati default, updater/PWA menunjuk repo ini, passphrase backup baru minimum 12 karakter, WebDAV Windows dan Base URL API menolak HTTP publik, peringatan impor backup/plugin/cookie, peringatan relay LAN, verifikasi checksum updater, gerbang konfirmasi CLI grup, dan enkripsi store lokal di bawah.

**Verifikasi checksum update (fail-closed).** Updater Windows dan macOS kini mewajibkan aset pendamping `<nama paket>.sha256` (format sha256sum `"<64 hex>  <nama berkas>"`) di rilis GitHub yang sama. Hash SHA-256 paket yang diunduh dihitung dan dibandingkan sebelum installer dijalankan (Windows) atau sebelum paket diekstrak (macOS). Bila berkas checksum tidak ada, tidak valid, ditujukan untuk berkas lain, atau hash tidak cocok, pembaruan otomatis dibatalkan, berkas unduhan dihapus, dan ketidakcocokan tidak dicoba ulang otomatis. Di macOS atribut quarantine hanya dihapus setelah verifikasi lulus (pada aplikasi hasil ekstraksi dan pada helper penukar versi).

**Gerbang konfirmasi CLI grup (Windows + macOS).** Eksekusi CLI lokal (Claude Code/Codex/dll) dari chat grup kini dibedakan asal pemicunya. Jalan langsung tanpa konfirmasi hanya bila pengguna desktop memintanya eksplisit: menyebut `@NamaCLI`/`@cli`/`@semua`/`@all`, memilih chip target/saluran CLI, atau menekan retry di desktop (`@semua`/`@all` dari desktop dihitung eksplisit karena diketik sengaja). Pemicu lain — pesan desktop tanpa mention/target (CLI ikut default semua anggota), pesan dari HP lewat relay (termasuk yang menyebut `@cli`/`@semua`), dan pemicu agent/tahap lanjutan (review tahap kritik/sintesis, estafet A2A, pengganti failover) — ditahan dan wajib disetujui lewat modal di desktop yang menampilkan grup, agent, perintah ringkas, cuplikan tugas, dan asal pemicu. Pilihan: **Tolak**, **Izinkan sekali**, atau **Percaya grup ini sesi ini** (melewati gerbang berikutnya hanya untuk grup + agent + command/args/folder kerja yang persis sama, hanya di memori, hilang saat aplikasi ditutup). Tidak dijawab dalam 5 menit = ditolak otomatis; penolakan tampil sebagai pesan error grup, perintah tidak dijalankan. Placeholder prompt CLI menerima `{prompt}` maupun `{{prompt}}` di kedua platform.

**Enkripsi store lokal v4 (Windows DPAPI + macOS Keychain).** Seluruh isi `muse-switcher-store.json` (API key, password WebDAV, token + kunci relay, kredensial proxy, akun, grup, pengaturan) kini dienkripsi AES-256-GCM dengan DEK acak 32 byte dan nonce baru tiap save, dalam envelope `{format:"muse-hub-store-v4", version:4, keyWrap, wrappedKey?, iv, tag, ciphertext}`. Di Windows DEK di-wrap `CryptProtectData` (DPAPI scope pengguna saat ini, entropy konstan `muse-hub-store-v4`, tanpa dialog UI) dan hasil wrap disimpan sebagai `wrappedKey`; hanya pengguna Windows yang sama di mesin yang sama yang bisa membukanya. Di macOS DEK disimpan sebagai generic password Keychain (service `com.lucaisgrowing.muse-switcher`, account `store-dek-v4`, akses `AfterFirstUnlockThisDeviceOnly` — tidak ikut iCloud/backup, hanya perangkat ini) dan tidak ada `wrappedKey` di berkas. Save atomik tmp + fsync + rename di kedua platform. Format backup `.musebackup`, export, dan WebDAV tidak berubah.

**Migrasi dari plaintext lama.** Berkas lama tanpa field `format` dimigrasi sekali saat load pertama: disalin ke cadangan sementara `muse-switcher-store.json.pre-v4.bak`, envelope terenkripsi ditulis atomik, lalu diverifikasi dengan mendekripsi ulang + parse sebelum selesai. Cadangan `.pre-v4.bak` (plaintext) dihapus setelah load terenkripsi berikutnya berhasil, jadi ia hanya ada sementara selama satu sesi migrasi — bukan permanen. Bila migrasi gagal di titik mana pun (mis. Keychain/DPAPI menolak), berkas lama dibiarkan utuh dan aplikasi masuk mode terkunci di bawah, bukan menimpa data.

**Mode terkunci (fail-closed).** Bila envelope gagal didekripsi (berkas dari pengguna/mesin lain, DEK Keychain hilang/ditolak, berkas rusak/diubah, format tidak dikenal), aplikasi **tidak** fallback ke store default yang menimpa berkas: persist diblokir, berkas asli tidak disentuh, dan banner pemulihan bahasa Indonesia tampil. Pemulihan: impor backup `.musebackup` atau pull WebDAV yang berhasil (membuat DEK baru dan menggantikan berkas lama), atau reset eksplisit dari banner dengan konfirmasi ganda (menghapus store lama). Perubahan selama terkunci tidak disimpan.

**Batas perlindungan.** Enkripsi ini menutup celah "baca file JSON = dapat semua rahasia" untuk pihak yang hanya memperoleh berkas store (salinan disk, backup folder, sinkronisasi cloud, pengguna lain di mesin yang sama di Windows). Ia **tidak** melindungi dari proses yang berjalan sebagai pengguna yang sama saat aplikasi terbuka (malware di sesi pengguna bisa memanggil DPAPI/Keychain yang sama atau membaca memori aplikasi), tidak menggantikan enkripsi disk (BitLocker/FileVault tetap disarankan), dan membuat berkas store tidak bisa dipindah antar-mesin/pengguna — untuk pindah mesin gunakan backup `.musebackup`/WebDAV. Kehilangan akses DPAPI (profil Windows rusak) atau item Keychain berarti store tidak bisa dibuka; backup terenkripsi adalah jalan pulihnya, jadi buat backup berkala.

**Risiko Keychain + codesign ad-hoc (macOS).** Build macOS saat ini ditandatangani ad-hoc (`codesign --sign -`, tanpa Developer ID/notarisasi). ACL item Keychain terikat identitas kode aplikasi; karena tanda tangan ad-hoc berubah tiap build, macOS bisa meminta izin akses Keychain lagi setelah update/build ulang, dan bila pengguna menolak, aplikasi masuk mode terkunci (data tidak ditimpa; izinkan akses lalu mulai ulang, atau pulihkan dari backup). Signing Developer ID yang stabil akan menghilangkan gesekan ini — masih TODO bersama notarisasi di bawah.

Catatan: checksum **bukan tanda tangan digital**. Ia membuktikan paket unduhan sama persis dengan yang diterbitkan di rilis (melindungi dari unduhan rusak/dialihkan), tetapi siapa pun yang menguasai repo rilis bisa menerbitkan paket dan checksum yang cocok sekaligus. Kepercayaan pada keamanan akun/repo rilis tetap diperlukan; tanda tangan tepercaya + notarisasi tetap TODO di bawah.

## Risiko yang masih ada (TODO pengerasan)

1. **Build tidak ditandatangani tepercaya** (macOS ad-hoc tanpa notarisasi, Windows tanpa code signing). Gatekeeper/SmartScreen akan memperingatkan. TODO: signing + notarisasi.
2. ~~**Rahasia plaintext** di satu file JSON penyimpanan~~ — tertutup oleh enkripsi store v4 (DPAPI/Keychain) di atas. Sisa risikonya: proses sebagai pengguna yang sama saat aplikasi terbuka tetap bisa mengakses rahasia, dan akses Keychain macOS bisa meminta izin ulang karena codesign ad-hoc (lihat di atas).
3. **Relay LAN plaintext (HTTP).** Token pairing dan isi chat bisa disadap di LAN yang sama; pemegang pairing bisa membaca riwayat semua akun, mengirim chat atas nama akun mana pun, dan menyetujui aksi Muse dari jauh. Hanya pakai di jaringan tepercaya/Tailscale.
4. **Worker relay tanpa autentikasi host dan tanpa anti-replay.** Tahu `roomId` saja cukup untuk menendang host (DoS) dan me-replay frame. Deploy Worker sendiri, jangan bagikan QR/link pairing, reset secret bila HP hilang.
5. **Auto-approve rapuh bila diaktifkan** dan meniadakan gerbang persetujuan manusia. Jangan aktifkan.
6. **Impor backup/plugin/cookie = kepercayaan penuh**, termasuk konfigurasi perintah CLI. Perlakukan file tersebut sebagai program, bukan data. Jangan impor dari orang lain.
7. **CLI lokal tetap berkuasa penuh setelah diizinkan.** Gerbang konfirmasi di atas menutup pemicu diam-diam dari relay/agent/implisit, tetapi permintaan eksplisit dari desktop dan grup yang dipercaya sesi ini tetap menjalankan CLI tanpa tanya lagi, dan isi prompt (termasuk konteks/skill grup dan balasan agent lain) tetap tidak tepercaya. Periksa cuplikan tugas di modal, jangan percaya grup berisi CLI di grup yang anggotanya tidak tepercaya, dan batasi izin CLI itu sendiri (folder kerja, mode persetujuan Claude Code/Codex).
8. **Klien tidak resmi**: mengotomatiskan muse.ai berisiko terhadap ketentuan layanan Meta, di luar audit kode ini.

## Rekomendasi pemakaian

1. Build sendiri dari sumber; installer rilis berarti percaya penuh pada binary pembuatnya.
2. Biarkan cek update otomatis mati; update manual setelah membaca changelog. Updater otomatis sudah memverifikasi SHA-256 secara fail-closed, tetapi untuk unduhan manual tetap periksa SHA-256 paket terhadap berkas `.sha256` pendampingnya di rilis.
3. Jangan aktifkan auto-approve.
4. Jangan impor backup/plugin/cookie dari orang lain; passphrase backup buat panjang.
5. Relay biarkan mati bila tidak perlu; bila perlu, LAN tepercaya/Tailscale saja atau Worker deploy sendiri.
6. Jangan simpan API key/password WebDAV bernilai tinggi; gunakan kredensial khusus yang bisa dicabut, WebDAV selalu HTTPS di luar LAN.
7. Buat backup `.musebackup` berkala (passphrase panjang, simpan terpisah): store terenkripsi v4 terikat mesin/pengguna ini, jadi backup adalah satu-satunya jalan pindah mesin atau pulih bila DPAPI/Keychain tidak bisa diakses.
