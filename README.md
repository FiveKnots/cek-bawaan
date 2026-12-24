# Cek Bawaan

Web mobile-first independen untuk memperkirakan pungutan Bea Masuk, PPN, PPh Impor, kuota Cukai (BKC), kewajiban registrasi IMEI, dan status Barang Dilarang/Dibatasi (Lartas) atas barang bawaan penumpang dari luar negeri ke Indonesia — **sebelum** belanja atau mendarat.

> **Penafian:** Produk ini adalah alat bantu **estimasi**, bukan pengganti deklarasi resmi di [All Indonesia](https://allindonesia.imigrasi.go.id/), tidak terafiliasi dengan DJBC/Kemenkeu, dan tidak menetapkan nilai pabean.

## Fitur Utama

- **Kalkulator Pungutan Terverifikasi** (`PMK 203/PMK.04/2017 jo. PMK 34/2025`, `PMK 131/2024`, `UU PPh Ps. 22`):
  - 4 profil penumpang: Penumpang Umum (FOB USD 500), Jemaah Haji Reguler (bebas penuh), Jemaah Haji Khusus (FOB USD 2.500), dan Penerima Hadiah Lomba/Penghargaan WNI (bebas penuh bersyarat).
  - Pembeda **Barang Pribadi** vs **Non-Pribadi / Jastip** (tanpa pembebasan, BM flat 10%, PPN, dan PPh 5% ber-NPWP atau 10% tanpa NPWP).
  - Dukungan PPN 12% × DPP 11/12 (efektif 11% non-mewah) dan PPN 12% penuh untuk barang mewah objek PPnBM.
  - 19 mata uang asing resmi sesuai **Kurs Pajak Kemenkeu (KMK No. 61/MK/EF.2/2026)** (termasuk satuan per 100 untuk JPY) + IDR.
  - Pembulatan resmi CEISA 4.0 (Bea Masuk dibulatkan ke atas ribuan penuh, Nilai Impor, PPN, dan DPP PPh 22).
- **Kalkulator Cukai BKC Proporsional** (`PMK 82/2024 jo. PMK 34/2026`): MMEA 1L (21+) dan seluruh jenis hasil tembakau termasuk rokok elektrik padat/cair/pod (18+), lengkap dengan peringatan pemusnahan kelebihan.
- **Pengingat IMEI Otomatis** (`PER-13/BC/2021 jo. PER-7/BC/2023`, `Permendag 16/2025`): muncul saat memilih HP/Tablet, memantau batas 2 unit, dan mendukung simulasi daftar di bandara vs setelah keluar bandara (≤ 60 hari tanpa pembebasan).
- **Pengecek Barang Dilarang & Dibatasi (Lartas)** dengan pencarian kata sehari-hari + filter status + tautan ke INSW.
- **Simpan & Bagikan Simulasi**: salin tautan shareable (`?s=...`), salin ringkasan teks WhatsApp, atau unduh gambar PNG kartu ringkasan (100% client-side, tanpa server & tanpa data pribadi).
- **Dwibahasa (ID / EN)** dan **Pembaruan Data Tanpa Ubah Kode** melalui `data/rules.json` atau Google Sheets + Apps Script dengan cache `localStorage`.

## Menjalankan Lokal & Uji Otomatis

Tidak memerlukan build step (HTML, CSS, dan ES Modules statis):

```bash
# Jalankan unit test rumus (18 kasus uji)
node --test tests/calculator.test.mjs

# Jalankan server statis lokal
npx --yes serve . -l 4173
# atau
python3 -m http.server 4173
```

## Deploy ke Netlify

Repositori sudah dilengkapi [`netlify.toml`](./netlify.toml). Cukup hubungkan repo ini ke Netlify dengan publish directory `.` (tanpa build command).

## Menghubungkan Google Sheets (Opsional)

1. Buat Google Sheet dengan tab `Meta`, `Kurs`, `Tarif`, dan `Changelog` sesuai komentar di [`scripts/google-apps-script.gs`](./scripts/google-apps-script.gs).
2. Deploy sebagai Web App di Google Apps Script (`Who has access: Anyone`).
3. Masukkan URL Web App ke `DEFAULT_SHEETS_ENDPOINT` di [`js/config.js`](./js/config.js) atau langsung uji melalui tab **Aturan & Kurs** di aplikasi.

## Referensi Verifikasi Aturan

Lihat ringkasan lengkap crosscheck regulasi terhadap draf PRD di [`docs/REGULATORY_CROSSCHECK.md`](./docs/REGULATORY_CROSSCHECK.md).