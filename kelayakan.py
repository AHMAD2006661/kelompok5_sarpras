"""
Inti machine learning: membaca dataset, membuat fitur, memberi label,
melatih Random Forest, dan memuat model.

Alurnya sama persis dengan notebook Colab
`klasifikasi_kelayakan_sd_random_forest.ipynb`, sehingga model .pkl dari
Colab bisa langsung dipakai di sini (selama versi scikit-learn-nya sama).
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import (GridSearchCV, StratifiedKFold,
                                     cross_val_predict, cross_val_score,
                                     train_test_split)

log = logging.getLogger("kelayakan")

BASE_DIR = Path(__file__).resolve().parent
DATA_PATH = BASE_DIR / "data" / "kelayakan-pendidikan-indonesia.csv"
MODEL_PATH = BASE_DIR / "model" / "model_rf_kelayakan_sd.pkl"
METRICS_PATH = BASE_DIR / "model" / "metrics.json"

RANDOM_STATE = 42
URUTAN_LABEL = ["Layak", "Cukup Layak", "Kurang Layak"]

# Skor kelayakan = %baik + 0,7 x %rusak ringan + 0,4 x %rusak sedang (rusak berat = 0)
BOBOT_RINGAN, BOBOT_SEDANG = 0.7, 0.4
BATAS_LAYAK, BATAS_CUKUP = 70, 62
STANDAR_KELAS_PER_SEKOLAH = 6

FITUR = [
    "pct_baik", "pct_rusak_ringan", "pct_rusak_sedang", "pct_rusak_berat",
    "kelas_per_sekolah", "layak_pakai_per_sekolah",
]
NAMA_FITUR = {
    "pct_baik": "% ruang kelas baik",
    "pct_rusak_ringan": "% rusak ringan",
    "pct_rusak_sedang": "% rusak sedang",
    "pct_rusak_berat": "% rusak berat",
    "kelas_per_sekolah": "Ruang kelas per sekolah",
    "layak_pakai_per_sekolah": "Ruang kelas layak pakai per sekolah",
}

KOLOM_ASLI = {
    "Provinsi": "provinsi",
    "Sekolah": "sekolah",
    "Siswa": "siswa",
    "Rombongan Belajar": "rombel",
    "Ruang kelas(baik)": "kelas_baik",
    "Ruang kelas(rusak ringan)": "kelas_rusak_ringan",
    "Ruang kelas(rusak sedang)": "kelas_rusak_sedang",
    "Ruang kelas(rusak berat)": "kelas_rusak_berat",
}
KOLOM_KELAS = ["kelas_baik", "kelas_rusak_ringan", "kelas_rusak_sedang", "kelas_rusak_berat"]

PARAM_GRID = {
    "n_estimators": [100, 300],
    "max_depth": [None, 3, 5],
    "min_samples_leaf": [1, 2],
}


# --------------------------------------------------------------------------- data
def bersihkan_nama(nama: str) -> str:
    """'Prov. D.K.I. Jakarta' -> 'DKI Jakarta', 'Prov. D.I. Yogyakarta' -> 'DI Yogyakarta'."""
    n = str(nama).replace("Prov. ", "").strip()
    return n.replace("D.K.I.", "DKI").replace("D.I.", "DI").strip()


def hitung_fitur(sekolah, baik, ringan, sedang, berat) -> dict:
    total = baik + ringan + sedang + berat
    return {
        "pct_baik": baik / total * 100,
        "pct_rusak_ringan": ringan / total * 100,
        "pct_rusak_sedang": sedang / total * 100,
        "pct_rusak_berat": berat / total * 100,
        "kelas_per_sekolah": total / sekolah,
        "layak_pakai_per_sekolah": (baik + ringan) / sekolah,
    }


def hitung_skor(pct_baik, pct_ringan, pct_sedang):
    return pct_baik + BOBOT_RINGAN * pct_ringan + BOBOT_SEDANG * pct_sedang


def beri_label(skor: float) -> str:
    if skor >= BATAS_LAYAK:
        return "Layak"
    if skor >= BATAS_CUKUP:
        return "Cukup Layak"
    return "Kurang Layak"


def muat_dataset(path: Path = DATA_PATH) -> pd.DataFrame:
    df = pd.read_csv(path)
    df = df.loc[:, ~df.columns.astype(str).str.startswith("Unnamed")]
    hilang = [k for k in KOLOM_ASLI if k not in df.columns]
    if hilang:
        raise ValueError(f"Kolom berikut tidak ada di dataset: {hilang}")
    df = df.rename(columns=KOLOM_ASLI)
    df = df[df["provinsi"].astype(str).str.strip().str.lower() != "luar negeri"].copy()
    df["provinsi"] = df["provinsi"].map(bersihkan_nama)
    angka = ["sekolah", "siswa", "rombel"] + KOLOM_KELAS
    df[angka] = df[angka].apply(pd.to_numeric, errors="coerce")
    df = df.dropna(subset=["sekolah"] + KOLOM_KELAS).reset_index(drop=True)

    df["total_kelas"] = df[KOLOM_KELAS].sum(axis=1)
    fitur = df.apply(lambda r: hitung_fitur(r.sekolah, r.kelas_baik, r.kelas_rusak_ringan,
                                            r.kelas_rusak_sedang, r.kelas_rusak_berat), axis=1)
    df = pd.concat([df, pd.DataFrame(list(fitur))], axis=1)
    df["skor_kelayakan"] = hitung_skor(df.pct_baik, df.pct_rusak_ringan, df.pct_rusak_sedang)
    df["label"] = df["skor_kelayakan"].apply(beri_label)
    return df


# -------------------------------------------------------------------------- model
def latih(df: pd.DataFrame | None = None) -> tuple[dict, dict]:
    """Melatih ulang persis seperti notebook. Mengembalikan (paket_model, metrik)."""
    df = muat_dataset() if df is None else df
    X, y = df[FITUR], df["label"]

    X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.2, stratify=y, random_state=RANDOM_STATE)
    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
    grid = GridSearchCV(RandomForestClassifier(class_weight="balanced", random_state=RANDOM_STATE),
                        PARAM_GRID, cv=cv, scoring="accuracy", n_jobs=-1)
    grid.fit(X_tr, y_tr)
    akurasi_uji = float((grid.best_estimator_.predict(X_te) == y_te).mean())

    rf = RandomForestClassifier(class_weight="balanced", random_state=RANDOM_STATE, **grid.best_params_)
    skor_cv = cross_val_score(rf, X, y, cv=cv, scoring="accuracy")
    pred_cv = cross_val_predict(rf, X, y, cv=cv)

    model = RandomForestClassifier(class_weight="balanced", random_state=RANDOM_STATE, **grid.best_params_)
    model.fit(X, y)

    paket = {"model": model, "fitur": FITUR, "label": URUTAN_LABEL,
             "sklearn_version": sklearn.__version__, "params": grid.best_params_}
    metrik = {
        "algoritma": "Random Forest",
        "parameter": grid.best_params_,
        "akurasi_cv_mean": float(skor_cv.mean()),
        "akurasi_cv_std": float(skor_cv.std()),
        "akurasi_cv_fold": [float(s) for s in skor_cv],
        "akurasi_uji": akurasi_uji,
        "jumlah_uji": int(len(y_te)),
        "jumlah_data": int(len(y)),
        "cv_sesuai": int((pred_cv == y.values).sum()),
        "cv_meleset": [df.loc[i, "provinsi"] for i in np.where(pred_cv != y.values)[0]],
        "importance": {f: float(v) for f, v in zip(FITUR, model.feature_importances_)},
        "sebaran_label": y.value_counts().reindex(URUTAN_LABEL).fillna(0).astype(int).to_dict(),
        "sklearn_version": sklearn.__version__,
        "dilatih_pada": datetime.now().isoformat(timespec="seconds"),
    }
    return paket, metrik


def simpan(paket: dict, metrik: dict) -> None:
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(paket, MODEL_PATH)
    METRICS_PATH.write_text(json.dumps(metrik, indent=2, ensure_ascii=False), encoding="utf-8")


def muat_atau_latih() -> tuple[dict, dict]:
    """Memakai model .pkl yang ada. Kalau tidak ada, rusak, atau dibuat dengan
    versi scikit-learn yang berbeda, model dilatih ulang dari CSV (hasilnya sama)."""
    alasan = None
    if MODEL_PATH.exists():
        try:
            import warnings
            with warnings.catch_warnings(record=True) as peringatan:
                warnings.simplefilter("always")
                paket = joblib.load(MODEL_PATH)
            # scikit-learn memberi InconsistentVersionWarning kalau .pkl (misalnya dari Colab)
            # dibuat dengan versi lain; model seperti itu bisa salah prediksi, jadi dilatih ulang.
            beda_versi = [w for w in peringatan if w.category.__name__ == "InconsistentVersionWarning"]
            if not isinstance(paket, dict) or "model" not in paket:
                paket = {"model": paket, "fitur": FITUR, "label": URUTAN_LABEL}
            versi = paket.get("sklearn_version")
            if beda_versi:
                alasan = f"model dibuat dengan versi scikit-learn lain ({beda_versi[0].message})"
            elif list(paket.get("fitur", FITUR)) != FITUR:
                alasan = "urutan fitur di model berbeda dengan aplikasi"
            elif versi and versi != sklearn.__version__:
                alasan = f"model dibuat dengan scikit-learn {versi}, terpasang {sklearn.__version__}"
            elif getattr(paket["model"], "n_features_in_", len(FITUR)) != len(FITUR):
                alasan = "jumlah fitur model tidak cocok"
        except Exception as e:  # noqa: BLE001
            alasan = f"gagal membuka model ({e.__class__.__name__})"
    else:
        alasan = "file model belum ada"

    if alasan:
        log.warning("Melatih ulang model: %s", alasan)
        paket, metrik = latih()
        simpan(paket, metrik)
        return paket, metrik

    if METRICS_PATH.exists():
        metrik = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
    else:
        _, metrik = latih()
        METRICS_PATH.write_text(json.dumps(metrik, indent=2, ensure_ascii=False), encoding="utf-8")
    return paket, metrik


def prediksi_df(model, X: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, list]:
    proba = model.predict_proba(X[FITUR])
    kelas = list(model.classes_)
    pred = np.array(kelas)[proba.argmax(axis=1)]
    return pred, proba, kelas
