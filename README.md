# Sarpras SD: Peta Prediksi Kelayakan Ruang Kelas SD

Aplikasi web (Python + Flask) yang menampilkan peta 38 provinsi Indonesia. Klik sebuah provinsi
(misalnya DKI Jakarta) untuk melihat prediksi model **Random Forest**: **Layak**, **Cukup Layak**,
atau **Kurang Layak**, beserta peluang tiap kategori dan kondisi ruang kelasnya.

## Fitur

- **Peta interaktif 38 provinsi.** Warna sesuai prediksi; arahkan kursor untuk ringkasan, klik untuk detail.
  DKI Jakarta dan DI Yogyakarta diberi penanda karena wilayahnya kecil di peta.
- **Panel detail.** Berisi prediksi dan tingkat keyakinan, peluang tiap kategori, skor kelayakan,
  jumlah sekolah, ruang kelas, siswa, ruang kelas layak pakai per sekolah, kondisi ruang kelas, dan
  perkiraan jumlah ruang kelas yang perlu diperbaiki untuk naik kategori.
- **Filter kategori.** Tersedia di atas peta dan berlaku juga untuk tabel.
- **Tabel semua provinsi.** Bisa diurutkan dan dicari; klik baris untuk melihatnya di peta.
- **Simulasi prediksi.** Isi angka sendiri, atau ambil data provinsi lalu ubah, misalnya untuk melihat
  dampak memperbaiki ruang kelas rusak berat.
- **Info model.** Berisi akurasi validasi silang, akurasi data uji, fitur paling berpengaruh, dan cara label dibuat.
- **Tampilan responsif.** Bisa dibuka di laptop dan HP, dan tetap berjalan tanpa internet
  (font, Leaflet, dan peta disimpan lokal).

## Struktur folder

```
sarpras-sd-web/
├── app.py                 # server Flask + API
├── kelayakan.py           # data, fitur, label, training, pemuatan model (sama dengan notebook Colab)
├── train_model.py         # melatih ulang model dari CSV
├── requirements.txt
├── data/
│   └── kelayakan-pendidikan-indonesia.csv
├── model/
│   ├── model_rf_kelayakan_sd.pkl   # model Random Forest yang sudah dilatih
│   └── metrics.json                # akurasi, parameter, feature importance
├── notebook/
│   └── klasifikasi_kelayakan_sd_random_forest.ipynb   # notebook Colab (training)
├── templates/index.html
└── static/
    ├── css/style.css
    ├── js/app.js
    ├── geo/indonesia-38-provinsi.geojson
    ├── fonts/  img/  vendor/leaflet/
```

## Cara menjalankan

Butuh **Python 3.9 atau lebih baru**.

**Windows (Command Prompt / PowerShell)**

```bat
cd sarpras-sd-web
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

**macOS / Linux**

```bash
cd sarpras-sd-web
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python3 app.py
```

Lalu buka **http://127.0.0.1:5000** di browser. Untuk menghentikan server, tekan `Ctrl + C`.

> Saat pertama dijalankan, kalau versi scikit-learn di komputer Anda berbeda dengan versi yang dipakai
> untuk membuat `model_rf_kelayakan_sd.pkl`, aplikasi otomatis melatih ulang model dari CSV
> (sekitar 10–30 detik) lalu menyimpannya. Hasilnya sama karena alur dan `random_state` sama.

## Memakai model dari Google Colab

1. Jalankan notebook `klasifikasi_kelayakan_sd_random_forest.ipynb` di Colab (Runtime → Run all).
2. Salin file `model_rf_kelayakan_sd.pkl` hasil unduhan ke folder `model/` (timpa file lama).
3. Jalankan `python app.py`.

Supaya model Colab dipakai apa adanya, versi scikit-learn di komputer harus sama dengan di Colab.
Cek di Colab dengan `import sklearn; print(sklearn.__version__)`, lalu pasang versi yang sama, misalnya
`pip install scikit-learn==1.6.1`. Kalau versinya berbeda, aplikasi akan melatih ulang model secara otomatis.

## Melatih ulang atau mengganti dataset

```bash
python train_model.py
```

Untuk memakai data tahun lain, ganti `data/kelayakan-pendidikan-indonesia.csv` dengan file yang punya
kolom sama (`Provinsi`, `Sekolah`, `Siswa`, `Rombongan Belajar`, `Ruang kelas(baik)`,
`Ruang kelas(rusak ringan)`, `Ruang kelas(rusak sedang)`, `Ruang kelas(rusak berat)`), lalu jalankan
`python train_model.py` dan mulai ulang `app.py`.

Bobot skor dan batas kategori ada di bagian atas `kelayakan.py` (`BOBOT_RINGAN`, `BOBOT_SEDANG`,
`BATAS_LAYAK`, `BATAS_CUKUP`). Kalau diubah, ubah juga di notebook supaya keduanya tetap sama.

## API

| Metode | Alamat | Isi |
|---|---|---|
| GET | `/api/provinsi` | Data, prediksi, dan peluang 38 provinsi + ringkasan nasional |
| GET | `/api/provinsi/<id>` | Detail satu provinsi, contoh `/api/provinsi/dki-jakarta` |
| GET | `/api/model` | Akurasi, parameter, feature importance, aturan label |
| POST | `/api/prediksi` | Prediksi data baru |

Contoh `POST /api/prediksi`:

```bash
curl -X POST http://127.0.0.1:5000/api/prediksi \
  -H "Content-Type: application/json" \
  -d '{"sekolah": 1200, "baik": 3100, "rusak_ringan": 2600, "rusak_sedang": 2300, "rusak_berat": 1400}'
```

Jawaban berisi `prediksi`, `peluang` tiap kategori (%), `keyakinan`, `skor`, `label_aturan`, fitur
turunan, dan `target` perbaikan.

## Cara kerja model

- **Fitur (6):** % ruang kelas baik, % rusak ringan, % rusak sedang, % rusak berat, ruang kelas per
  sekolah, dan ruang kelas layak pakai (baik + rusak ringan) per sekolah.
- **Label:** skor = % baik + 0,7 × % rusak ringan + 0,4 × % rusak sedang. Layak ≥ 70, Cukup Layak 62–69,9,
  Kurang Layak < 62.
- **Model:** Random Forest (`class_weight="balanced"`), parameter dipilih dengan GridSearchCV.
  Hasilnya 300 pohon, kedalaman maksimum 3, minimal 2 data per daun.
- **Evaluasi:** akurasi validasi silang 5-fold 86,8% (± 12,0). Akurasi data uji 100% hanya dari 8 provinsi,
  jadi hasil validasi silang yang lebih bisa dipercaya.
- **Catatan:** label dihitung dari fitur yang sama, sehingga model mempelajari ulang rumus skor.
  Provinsi yang skornya dekat batas kategori bisa diprediksi berbeda dari label rumusnya (misalnya
  Kalimantan Selatan dan Kepulauan Bangka Belitung); panel detail menjelaskannya.
- Prediksi berlaku di tingkat **provinsi**, bukan per sekolah.

## Menjalankan untuk banyak pengguna (deploy)

`python app.py` memakai server pengembangan Flask. Untuk dipakai banyak orang:

```bash
pip install waitress
waitress-serve --host=0.0.0.0 --port=5000 app:app      # Windows / semua OS
# atau di Linux:
pip install gunicorn
gunicorn -w 2 -b 0.0.0.0:5000 app:app
```

Aplikasi juga bisa diunggah ke layanan seperti PythonAnywhere atau Render (arahkan WSGI ke `app:app`).

## Atribusi

- Batas wilayah 38 provinsi: [Indonesia GeoJSON & TopoJSON Maps (38 Provinces)](https://github.com/denyherianto/indonesia-geojson-topojson-maps-with-38-provinces)
  oleh denyherianto, lisensi [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), dipakai tanpa perubahan.
- Peta: [Leaflet](https://leafletjs.com) 1.9.4 (BSD-2-Clause).
- Font: Plus Jakarta Sans oleh Tokotype (SIL Open Font License).
