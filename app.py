"""
Sarpras SD: peta prediksi kelayakan ruang kelas SD per provinsi.

Jalankan:   python app.py
Lalu buka:  http://127.0.0.1:5000
"""
from __future__ import annotations

import logging
import math
import os

import pandas as pd
from flask import Flask, jsonify, render_template, request

import kelayakan as K

logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(message)s")
log = logging.getLogger("sarpras")

app = Flask(__name__)
app.json.ensure_ascii = False
app.json.sort_keys = False

# Nama provinsi di dataset -> nama di GeoJSON (yang lain sudah sama persis)
NAMA_GEO = {"DI Yogyakarta": "Daerah Istimewa Yogyakarta"}

WILAYAH = {
    "Sumatera": ["Aceh", "Sumatera Utara", "Sumatera Barat", "Riau", "Jambi", "Sumatera Selatan",
                 "Bengkulu", "Lampung", "Kepulauan Bangka Belitung", "Kepulauan Riau"],
    "Jawa": ["DKI Jakarta", "Jawa Barat", "Jawa Tengah", "DI Yogyakarta", "Jawa Timur", "Banten"],
    "Bali dan Nusa Tenggara": ["Bali", "Nusa Tenggara Barat", "Nusa Tenggara Timur"],
    "Kalimantan": ["Kalimantan Barat", "Kalimantan Tengah", "Kalimantan Selatan", "Kalimantan Timur",
                   "Kalimantan Utara"],
    "Sulawesi": ["Sulawesi Utara", "Sulawesi Tengah", "Sulawesi Selatan", "Sulawesi Tenggara",
                 "Gorontalo", "Sulawesi Barat"],
    "Maluku": ["Maluku", "Maluku Utara"],
    "Papua": ["Papua", "Papua Barat", "Papua Barat Daya", "Papua Selatan", "Papua Tengah",
              "Papua Pegunungan"],
}
WILAYAH_DARI_PROV = {p: w for w, ps in WILAYAH.items() for p in ps}


def slug(nama: str) -> str:
    return "".join(c if c.isalnum() else "-" for c in nama.lower()).strip("-")


def target_perbaikan(skor: float, total: int, ringan: int, sedang: int, berat: int) -> dict | None:
    """Perkiraan jumlah ruang kelas yang perlu diperbaiki menjadi 'baik' agar skor
    mencapai batas kategori berikutnya. Dihitung dari rumus skor, bukan dari model."""
    if skor >= K.BATAS_LAYAK:
        return None
    target, nama = (K.BATAS_LAYAK, "Layak") if skor >= K.BATAS_CUKUP else (K.BATAS_CUKUP, "Cukup Layak")
    kurang = (target - skor) * total / 100  # poin x ruang kelas yang dibutuhkan
    rencana, sisa = {}, kurang
    # memperbaiki rusak berat -> baik menambah 1 poin-kelas, sedang -> 0,6, ringan -> 0,3
    for kunci, jumlah, naik in (("rusak_berat", berat, 1.0), ("rusak_sedang", sedang, 1 - K.BOBOT_SEDANG),
                                ("rusak_ringan", ringan, 1 - K.BOBOT_RINGAN)):
        if sisa <= 1e-9:
            break
        n = min(jumlah, math.ceil(sisa / naik - 1e-9))
        if n > 0:
            rencana[kunci] = int(n)
            sisa -= n * naik
    return {"target_label": nama, "target_skor": target, "perbaikan": rencana,
            "total": int(sum(rencana.values()))}


def peluang_dict(proba_row, kelas) -> dict:
    return {lab: round(float(proba_row[kelas.index(lab)]) * 100, 1) if lab in kelas else 0.0
            for lab in K.URUTAN_LABEL}


def bangun_data(df: pd.DataFrame, model) -> dict:
    pred, proba, kelas = K.prediksi_df(model, df)
    rows = []
    for i, r in df.iterrows():
        rows.append({
            "id": slug(r.provinsi),
            "nama": r.provinsi,
            "nama_geo": NAMA_GEO.get(r.provinsi, r.provinsi),
            "wilayah": WILAYAH_DARI_PROV.get(r.provinsi, "-"),
            "sekolah": int(r.sekolah),
            "siswa": int(r.siswa) if pd.notna(r.siswa) else None,
            "rombel": int(r.rombel) if pd.notna(r.rombel) else None,
            "kelas": {"baik": int(r.kelas_baik), "rusak_ringan": int(r.kelas_rusak_ringan),
                      "rusak_sedang": int(r.kelas_rusak_sedang), "rusak_berat": int(r.kelas_rusak_berat)},
            "total_kelas": int(r.total_kelas),
            "persen": {"baik": round(r.pct_baik, 2), "rusak_ringan": round(r.pct_rusak_ringan, 2),
                       "rusak_sedang": round(r.pct_rusak_sedang, 2), "rusak_berat": round(r.pct_rusak_berat, 2)},
            "kelas_per_sekolah": round(r.kelas_per_sekolah, 2),
            "layak_pakai_per_sekolah": round(r.layak_pakai_per_sekolah, 2),
            "skor": round(float(r.skor_kelayakan), 2),
            "label_aturan": r.label,
            "prediksi": str(pred[i]),
            "peluang": peluang_dict(proba[i], kelas),
            "keyakinan": round(float(proba[i].max()) * 100, 1),
            "target": target_perbaikan(r.skor_kelayakan, int(r.total_kelas), int(r.kelas_rusak_ringan),
                                       int(r.kelas_rusak_sedang), int(r.kelas_rusak_berat)),
        })

    tot = {k: int(df[c].sum()) for k, c in zip(["baik", "rusak_ringan", "rusak_sedang", "rusak_berat"], K.KOLOM_KELAS)}
    total_kelas = sum(tot.values())
    persen = {k: round(v / total_kelas * 100, 2) for k, v in tot.items()}
    skor_nas = K.hitung_skor(persen["baik"], persen["rusak_ringan"], persen["rusak_sedang"])
    return {
        "provinsi": rows,
        "ringkasan": {lab: int(sum(1 for r in rows if r["prediksi"] == lab)) for lab in K.URUTAN_LABEL},
        "nasional": {
            "sekolah": int(df.sekolah.sum()), "siswa": int(df.siswa.sum()), "total_kelas": total_kelas,
            "kelas": tot, "persen": persen, "skor": round(skor_nas, 2), "label_aturan": K.beri_label(skor_nas),
            "layak_pakai_per_sekolah": round((tot["baik"] + tot["rusak_ringan"]) / int(df.sekolah.sum()), 2),
        },
    }


def info_model(metrik: dict) -> dict:
    return {
        **metrik,
        "importance_nama": [{"fitur": f, "nama": K.NAMA_FITUR[f], "nilai": round(v, 3)}
                            for f, v in sorted(metrik["importance"].items(), key=lambda x: -x[1])],
        "aturan": {"bobot_ringan": K.BOBOT_RINGAN, "bobot_sedang": K.BOBOT_SEDANG,
                   "batas_layak": K.BATAS_LAYAK, "batas_cukup": K.BATAS_CUKUP,
                   "standar_kelas": K.STANDAR_KELAS_PER_SEKOLAH},
        "label": K.URUTAN_LABEL,
    }


# ------------------------------------------------------------------ startup
PAKET, METRIK = K.muat_atau_latih()
MODEL = PAKET["model"]
DF = K.muat_dataset()
DATA = bangun_data(DF, MODEL)
MODEL_INFO = info_model(METRIK)
log.info("Model siap: %d provinsi, akurasi validasi silang %.1f%%",
         len(DATA["provinsi"]), METRIK["akurasi_cv_mean"] * 100)


# ------------------------------------------------------------------- routes
@app.get("/")
def index():
    return render_template("index.html", data=DATA, model=MODEL_INFO)


@app.get("/api/provinsi")
def api_provinsi():
    return jsonify(DATA)


@app.get("/api/provinsi/<pid>")
def api_provinsi_detail(pid):
    for r in DATA["provinsi"]:
        if r["id"] == pid:
            return jsonify(r)
    return jsonify({"error": "Provinsi tidak ditemukan."}), 404


@app.get("/api/model")
def api_model():
    return jsonify(MODEL_INFO)


FIELD_PREDIKSI = {
    "sekolah": "Jumlah sekolah",
    "baik": "Ruang kelas baik",
    "rusak_ringan": "Ruang kelas rusak ringan",
    "rusak_sedang": "Ruang kelas rusak sedang",
    "rusak_berat": "Ruang kelas rusak berat",
}


@app.post("/api/prediksi")
def api_prediksi():
    body = request.get_json(silent=True) or {}
    nilai, salah = {}, {}
    for f, nama in FIELD_PREDIKSI.items():
        v = body.get(f)
        try:
            if v is None or str(v).strip() == "":
                raise ValueError
            x = float(str(v).replace(".", "").replace(",", ".")) if isinstance(v, str) else float(v)
            if not math.isfinite(x) or x < 0 or x != int(x):
                raise ValueError
            if x > 10_000_000:
                salah[f] = f"{nama} terlalu besar."
                continue
            nilai[f] = int(x)
        except (ValueError, TypeError):
            salah[f] = f"{nama} harus berupa bilangan bulat 0 atau lebih."
    if "sekolah" in nilai and nilai["sekolah"] < 1:
        salah["sekolah"] = "Jumlah sekolah minimal 1."
    total = sum(nilai.get(k, 0) for k in ("baik", "rusak_ringan", "rusak_sedang", "rusak_berat"))
    if not salah and total < 1:
        salah["baik"] = "Isi minimal satu ruang kelas."
    if salah:
        return jsonify({"error": "Periksa kembali isian form.", "fields": salah}), 400

    fitur = K.hitung_fitur(nilai["sekolah"], nilai["baik"], nilai["rusak_ringan"],
                           nilai["rusak_sedang"], nilai["rusak_berat"])
    X = pd.DataFrame([fitur])[K.FITUR]
    pred, proba, kelas = K.prediksi_df(MODEL, X)
    skor = K.hitung_skor(fitur["pct_baik"], fitur["pct_rusak_ringan"], fitur["pct_rusak_sedang"])
    return jsonify({
        "input": nilai,
        "prediksi": str(pred[0]),
        "peluang": peluang_dict(proba[0], kelas),
        "keyakinan": round(float(proba[0].max()) * 100, 1),
        "skor": round(float(skor), 2),
        "label_aturan": K.beri_label(skor),
        "fitur": {k: round(v, 2) for k, v in fitur.items()},
        "target": target_perbaikan(skor, total, nilai["rusak_ringan"], nilai["rusak_sedang"], nilai["rusak_berat"]),
    })


@app.errorhandler(404)
def not_found(e):
    if request.path.startswith("/api/"):
        return jsonify({"error": "Alamat API tidak ditemukan."}), 404
    return render_template("index.html", data=DATA, model=MODEL_INFO), 404


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", 5000))
    print(f"\n  Sarpras SD berjalan di http://{host}:{port}\n")
    app.run(host=host, port=port, debug=False)
