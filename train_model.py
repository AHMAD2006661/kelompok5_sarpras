"""
Melatih ulang model Random Forest dari data/kelayakan-pendidikan-indonesia.csv
dan menyimpannya ke folder model/.

Jalankan:  python train_model.py
"""
import logging

from kelayakan import METRICS_PATH, MODEL_PATH, NAMA_FITUR, latih, simpan

logging.basicConfig(level=logging.INFO, format="%(message)s")

if __name__ == "__main__":
    print("Melatih Random Forest (GridSearchCV + validasi silang 5-fold)...")
    paket, m = latih()
    simpan(paket, m)
    print(f"\nParameter terbaik      : {m['parameter']}")
    print(f"Akurasi validasi silang : {m['akurasi_cv_mean']:.3f} ± {m['akurasi_cv_std']:.3f}")
    print(f"Akurasi data uji        : {m['akurasi_uji']:.3f} ({m['jumlah_uji']} provinsi)")
    print(f"Prediksi CV sesuai label: {m['cv_sesuai']} dari {m['jumlah_data']}")
    print("\nFitur paling berpengaruh:")
    for f, v in sorted(m["importance"].items(), key=lambda x: -x[1]):
        print(f"  {NAMA_FITUR[f]:<38} {v:.3f}")
    print(f"\nTersimpan: {MODEL_PATH}\n           {METRICS_PATH}")
