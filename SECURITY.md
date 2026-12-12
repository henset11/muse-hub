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

Lihat daftar "Perubahan dari upstream" di README: cek update otomatis mati default, updater/PWA menunjuk repo ini, passphrase backup baru minimum 12 karakter, WebDAV Windows dan Base URL API menolak HTTP publik, peringatan impor backup/plugin/cookie, dan peringatan relay LAN.

## Risiko yang masih ada (TODO pengerasan)

1. **Updater tanpa verifikasi tanda tangan/checksum.** Instalasi update tetap butuh klik pengguna, tetapi kepercayaan penuh pada keamanan repo rilis. Di macOS updater juga menghapus atribut quarantine. TODO: verifikasi SHA-256 dari aset rilis sebelum memasang; jangan hapus quarantine.
2. **Build tidak ditandatangani tepercaya** (macOS ad-hoc tanpa notarisasi, Windows tanpa code signing). Gatekeeper/SmartScreen akan memperingatkan. TODO: signing + notarisasi.
3. **Rahasia plaintext** di satu file JSON penyimpanan (API key, password WebDAV, token + kunci relay, kredensial proxy), tanpa Keychain/DPAPI. TODO: pindahkan ke Keychain (macOS) / DPAPI (Windows), permission file 0600.
4. **Relay LAN plaintext (HTTP).** Token pairing dan isi chat bisa disadap di LAN yang sama; pemegang pairing bisa membaca riwayat semua akun, mengirim chat atas nama akun mana pun, dan menyetujui aksi Muse dari jauh. Hanya pakai di jaringan tepercaya/Tailscale.
5. **Worker relay tanpa autentikasi host dan tanpa anti-replay.** Tahu `roomId` saja cukup untuk menendang host (DoS) dan me-replay frame. Deploy Worker sendiri, jangan bagikan QR/link pairing, reset secret bila HP hilang.
6. **Auto-approve rapuh bila diaktifkan** dan meniadakan gerbang persetujuan manusia. Jangan aktifkan.
7. **Impor backup/plugin/cookie = kepercayaan penuh**, termasuk konfigurasi perintah CLI. Perlakukan file tersebut sebagai program, bukan data. Jangan impor dari orang lain.
8. **Pesan grup bisa memicu CLI lokal** (Claude Code/Codex) tanpa konfirmasi, termasuk dari HP ter-pairing dan balasan Muse lain (jalur prompt-injection). Pisahkan grup berisi CLI dari grup biasa.
9. **Klien tidak resmi**: mengotomatiskan muse.ai berisiko terhadap ketentuan layanan Meta, di luar audit kode ini.

## Rekomendasi pemakaian

1. Build sendiri dari sumber; installer rilis berarti percaya penuh pada binary pembuatnya.
2. Biarkan cek update otomatis mati; update manual setelah membaca changelog, dan periksa SHA-256 installer Windows.
3. Jangan aktifkan auto-approve.
4. Jangan impor backup/plugin/cookie dari orang lain; passphrase backup buat panjang.
5. Relay biarkan mati bila tidak perlu; bila perlu, LAN tepercaya/Tailscale saja atau Worker deploy sendiri.
6. Jangan simpan API key/password WebDAV bernilai tinggi; gunakan kredensial khusus yang bisa dicabut, WebDAV selalu HTTPS di luar LAN.
