/* Sarpras SD: peta prediksi kelayakan ruang kelas SD */
(() => {
  "use strict";

  // ------------------------------------------------------------------ data
  const DATA = JSON.parse(document.getElementById("data-awal").textContent);
  const MODEL = JSON.parse(document.getElementById("data-model").textContent);
  const PROV = DATA.provinsi;
  const BY_ID = Object.fromEntries(PROV.map((p) => [p.id, p]));
  const BY_GEO = Object.fromEntries(PROV.map((p) => [p.nama_geo, p]));
  const ATURAN = MODEL.aturan;
  const LABELS = MODEL.label; // ["Layak", "Cukup Layak", "Kurang Layak"]

  const STATUS = {
    "Layak": { cls: "layak", color: "#2f6fe4" },
    "Cukup Layak": { cls: "cukup", color: "#ee9b2a" },
    "Kurang Layak": { cls: "kurang", color: "#e5484d" },
  };
  const KONDISI = [
    { key: "baik", nama: "Baik", seg: "c-baik", sw: "sw--baik", color: "var(--baik)" },
    { key: "rusak_ringan", nama: "Rusak ringan", seg: "c-ringan", sw: "sw--ringan", color: "var(--ringan)" },
    { key: "rusak_sedang", nama: "Rusak sedang", seg: "c-sedang", sw: "sw--sedang", color: "var(--sedang)" },
    { key: "rusak_berat", nama: "Rusak berat", seg: "c-berat", sw: "sw--berat", color: "var(--berat)" },
  ];
  // Provinsi yang terlalu kecil untuk diklik di zoom awal diberi penanda + label
  const PENANDA_KECIL = { "dki-jakarta": "top", "di-yogyakarta": "bottom" };

  const state = { selected: null, filter: "semua", sort: { key: "skor", dir: 1 }, q: "", simSource: null };

  // --------------------------------------------------------------- helpers
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const nf = (n, d = 0) => (n == null || isNaN(n) ? "–" : Number(n).toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const t1 = (n) => Math.floor(n * 10 + 1e-9) / 10; // skor dipotong 1 desimal agar tidak "melompati" batas
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const pct = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? nf(v, 0) : nf(v, 1)); // 100 -> "100", 86.84 -> "86,8"
  const ICON = {
    close: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    pointer: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 7-6 2-2 6z"/></svg>',
    chart: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-7"/></svg>',
  };

  function chip(label) {
    const s = STATUS[label];
    return `<span class="chip chip--${s.cls}"><i></i>${esc(label)}</span>`;
  }

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (el.hidden = true), 2600);
  }

  // ------------------------------------------------------- reusable blocks
  function probRows(peluang) {
    return `<div class="prob">${LABELS.map((l) => {
      const v = peluang[l] || 0;
      return `<div class="prob__row"><span><i class="sw sw--${STATUS[l].cls}"></i>${esc(l)}</span>
        <div class="prob__track" role="img" aria-label="${esc(l)} ${nf(v, 1)} persen"><div class="prob__fill" style="width:${v}%;background:${STATUS[l].color}"></div></div>
        <b>${nf(v, 1)}%</b></div>`;
    }).join("")}</div>`;
  }

  function gauge(skor) {
    const lo = 40, hi = 100, span = hi - lo;
    const pos = (v) => clamp(((v - lo) / span) * 100, 0, 100);
    const x = pos(skor);
    const shift = x > 92 ? "-100%" : x < 8 ? "0" : "-50%";
    return `<div class="gauge" role="img" aria-label="Skor kelayakan ${nf(t1(skor), 1)} dari 100">
      <span class="gauge__value" style="left:${x}%;transform:translateX(${shift})">${nf(t1(skor), 1)}</span>
      <div class="gauge__track">
        <span class="z-kurang" style="width:${pos(ATURAN.batas_cukup)}%"></span>
        <span class="z-cukup" style="width:${pos(ATURAN.batas_layak) - pos(ATURAN.batas_cukup)}%"></span>
        <span class="z-layak" style="flex:1"></span>
      </div>
      <span class="gauge__marker" style="left:${x}%"></span>
    </div>
    <div class="gauge__scale" aria-hidden="true">
      <span style="left:0">${lo}</span><span style="left:${pos(ATURAN.batas_cukup)}%">${ATURAN.batas_cukup}</span>
      <span style="left:${pos(ATURAN.batas_layak)}%">${ATURAN.batas_layak}</span><span style="left:100%">${hi}</span>
    </div>`;
  }

  function segbar(persen) {
    return `<div class="segbar" role="img" aria-label="${KONDISI.map((k) => `${k.nama} ${nf(persen[k.key], 1)} persen`).join(", ")}">${KONDISI.map((k) => {
      const v = persen[k.key];
      return v > 0 ? `<span class="${k.seg}" style="flex:${v} 1 0">${v >= 9 ? nf(v, 1) + "%" : ""}</span>` : "";
    }).join("")}</div>`;
  }

  function kondisiList(kelas, persen) {
    return `<ul class="kondisi">${KONDISI.map((k) =>
      `<li><i class="sw ${k.sw}"></i><span>${k.nama}</span><b>${nf(kelas[k.key])}</b><em>${nf(persen[k.key], 1)}%</em></li>`).join("")}</ul>`;
  }

  function thinBar(persen) {
    return `<div class="thin" aria-hidden="true">${KONDISI.map((k) => `<span style="flex:${persen[k.key]} 1 0;background:${k.color}"></span>`).join("")}</div>`;
  }

  function targetHtml(t) {
    if (!t) return `<div class="target">Skor sudah memenuhi batas <b>Layak</b> (${ATURAN.batas_layak} ke atas).</div>`;
    const nama = { rusak_berat: "rusak berat", rusak_sedang: "rusak sedang", rusak_ringan: "rusak ringan" };
    const bagian = Object.entries(t.perbaikan).map(([k, n]) => `${nf(n)} ruang kelas ${nama[k]}`);
    const teks = bagian.length > 1 ? bagian.slice(0, -1).join(", ") + " dan " + bagian.slice(-1) : bagian[0];
    return `<div class="target">Agar naik ke <b>${esc(t.target_label)}</b> (skor ${t.target_skor}), perlu memperbaiki sekitar <b>${teks}</b> menjadi baik.
      <br><small style="color:var(--ink-3)">Perkiraan dari rumus skor.</small></div>`;
  }

  function verdict(label, keyakinan, judul = "Prediksi Random Forest") {
    const s = STATUS[label];
    return `<div class="verdict verdict--${s.cls}">
      <span class="verdict__label">${esc(judul)}</span>
      <div class="verdict__main"><span class="verdict__dot" aria-hidden="true"></span>${esc(label)}</div>
      <div class="verdict__conf"><b>${nf(keyakinan, 1)}%</b><small>keyakinan</small></div>
    </div>`;
  }

  function stat(label, value, extra = "") {
    return `<div class="stat"><span>${label}</span><b>${value}</b>${extra}</div>`;
  }

  function layakPakaiStat(v) {
    const ok = v >= ATURAN.standar_kelas;
    return stat("Layak pakai per sekolah", nf(v, 1), `<small class="${ok ? "ok" : "warn"}">${ok ? "memenuhi" : "di bawah"} standar ${ATURAN.standar_kelas}</small>`);
  }

  // -------------------------------------------------------------- filters
  function renderFilters() {
    const items = [["semua", "Semua provinsi", PROV.length]].concat(LABELS.map((l) => [l, l, DATA.ringkasan[l]]));
    $("#filters").innerHTML = items.map(([k, lab, n]) =>
      `<button type="button" class="filter${k === "semua" ? " filter--semua" : ""}" data-filter="${esc(k)}" aria-pressed="${state.filter === k}">
        ${k === "semua" ? "" : `<i class="sw sw--${STATUS[k].cls}"></i>`}<span>${esc(lab)}</span><b>${n}</b></button>`).join("");
    $$("#filters .filter").forEach((b) => b.addEventListener("click", () => setFilter(b.dataset.filter)));
  }

  function setFilter(f) {
    state.filter = state.filter === f && f !== "semua" ? "semua" : f;
    renderFilters();
    restyleMap();
    renderTable();
  }

  // ------------------------------------------------------------------ map
  let map = null, geoLayer = null;
  const layerById = {}, markerById = {};

  function styleFor(p) {
    if (!p) return { fillColor: "#cfd8e6", fillOpacity: 0.7, color: "#ffffff", weight: 0.8 };
    const sel = state.selected === p.id;
    const dim = !sel && state.filter !== "semua" && p.prediksi !== state.filter;
    return {
      fillColor: dim ? "#cfd7e3" : STATUS[p.prediksi].color,
      fillOpacity: dim ? 0.55 : sel ? 1 : 0.86,
      color: sel ? "#131a33" : "#ffffff",
      weight: sel ? 2.6 : 0.9,
      opacity: 1,
    };
  }

  function markerStyle(p) {
    const sel = state.selected === p.id;
    const dim = !sel && state.filter !== "semua" && p.prediksi !== state.filter;
    return { radius: sel ? 9 : 7, fillColor: dim ? "#cfd7e3" : STATUS[p.prediksi].color, fillOpacity: 1, color: sel ? "#131a33" : "#ffffff", weight: sel ? 3 : 2 };
  }

  function tipHtml(p) {
    return `<b>${esc(p.nama)}</b><span><i class="sw sw--${STATUS[p.prediksi].cls}"></i>${esc(p.prediksi)}, skor ${nf(t1(p.skor), 1)}</span>`;
  }

  function restyleMap() {
    if (!map) return;
    Object.entries(layerById).forEach(([id, layer]) => layer.setStyle(styleFor(BY_ID[id])));
    Object.entries(markerById).forEach(([id, m]) => m.setStyle(markerStyle(BY_ID[id])));
    if (state.selected && layerById[state.selected]) layerById[state.selected].bringToFront();
    Object.values(markerById).forEach((m) => m.bringToFront());
  }

  function fitIndonesia(animate = true) {
    if (!map || !geoLayer) return;
    map.fitBounds(geoLayer.getBounds(), { paddingTopLeft: [16, 70], paddingBottomRight: [16, 16], animate });
  }

  function flyTo(id) {
    const layer = layerById[id];
    if (!map || !layer) return;
    map.flyToBounds(layer.getBounds(), { paddingTopLeft: [40, 90], paddingBottomRight: [40, 40], maxZoom: 6.5, duration: 0.7 });
  }

  function initMap() {
    if (!window.L) return showMapError();
    map = L.map("map", { zoomControl: false, zoomSnap: 0.1, zoomDelta: 0.5, minZoom: 3, maxZoom: 9, wheelPxPerZoomLevel: 120 });
    L.control.zoom({ position: "topright", zoomInTitle: "Perbesar", zoomOutTitle: "Perkecil" }).addTo(map);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    map.attributionControl.addAttribution('Batas wilayah: <a href="https://github.com/denyherianto/indonesia-geojson-topojson-maps-with-38-provinces" target="_blank" rel="noopener">denyherianto</a>, CC BY 4.0');
    map.setView([-2.5, 118], 5);

    fetch(window.GEO_URL)
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then((geo) => {
        geoLayer = L.geoJSON(geo, {
          style: (f) => styleFor(BY_GEO[f.properties.PROVINSI]),
          onEachFeature: (f, layer) => {
            const p = BY_GEO[f.properties.PROVINSI];
            if (!p) return;
            layerById[p.id] = layer;
            layer.bindTooltip(tipHtml(p), { sticky: true, direction: "top", offset: [0, -10], className: "tip" });
            layer.on({
              mouseover: () => { if (state.selected !== p.id) layer.setStyle({ weight: 2, color: "#131a33" }); },
              mouseout: () => { layer.setStyle(styleFor(p)); if (state.selected && layerById[state.selected]) layerById[state.selected].bringToFront(); },
              click: () => select(p.id),
            });
          },
        }).addTo(map);

        Object.entries(PENANDA_KECIL).forEach(([id, arah]) => {
          const p = BY_ID[id], layer = layerById[id];
          if (!p || !layer) return;
          const m = L.circleMarker(layer.getBounds().getCenter(), markerStyle(p)).addTo(map);
          m.bindTooltip(esc(p.nama), { permanent: true, direction: arah, offset: arah === "top" ? [0, -8] : [0, 8], className: "map-label", interactive: true });
          m.on("click", () => select(p.id));
          m.on("mouseover", () => m.setStyle({ weight: 3, color: "#131a33" }));
          m.on("mouseout", () => m.setStyle(markerStyle(p)));
          markerById[id] = m;
        });

        fitIndonesia(false);
        map.setMaxBounds(geoLayer.getBounds().pad(0.4));
        const hilang = PROV.filter((p) => !layerById[p.id]).map((p) => p.nama);
        if (hilang.length) console.warn("Provinsi tidak ditemukan di GeoJSON:", hilang);
        restyleMap();
      })
      .catch((err) => { console.error("Gagal memuat GeoJSON:", err); showMapError(); });
  }

  function showMapError() { $("#map-error").hidden = false; }

  function renderMapLegend() {
    $("#map-legend").innerHTML = `<h4>Prediksi kelayakan</h4><ul>${LABELS.map((l) =>
      `<li><i class="sw sw--${STATUS[l].cls}"></i>${esc(l)}<b>${DATA.ringkasan[l]}</b></li>`).join("")}</ul>`;
  }

  // ---------------------------------------------------------------- panel
  function panelNasional() {
    const n = DATA.nasional;
    const kurang = PROV.filter((p) => p.prediksi === "Kurang Layak").sort((a, b) => a.skor - b.skor);
    return `<div class="p-head"><div><h2>Ringkasan nasional</h2><p>${PROV.length} provinsi, ${nf(n.sekolah)} sekolah</p></div></div>
      <div class="empty-hint">${ICON.pointer}<span>Klik provinsi di peta, atau pilih lewat daftar di kiri atas peta, untuk melihat prediksinya.</span></div>
      <div class="block"><div class="stats">
        ${stat("Ruang kelas", nf(n.total_kelas))}
        ${stat("Siswa", nf(n.siswa))}
        ${stat("Skor nasional", nf(t1(n.skor), 1), `<small style="color:var(--ink-2)">${esc(n.label_aturan.toLowerCase())}</small>`)}
        ${layakPakaiStat(n.layak_pakai_per_sekolah)}
      </div></div>
      <div class="block"><h3>Kondisi ruang kelas nasional</h3>${segbar(n.persen)}${kondisiList(n.kelas, n.persen)}</div>
      <div class="block"><h3>Perlu perhatian <small>prediksi kurang layak</small></h3>
        <ul class="watch">${kurang.map((p) => `<li><button type="button" data-pick="${p.id}"><b>${esc(p.nama)}</b><span class="skor">skor ${nf(t1(p.skor), 1)}</span>${chip(p.prediksi)}</button></li>`).join("")}</ul>
      </div>`;
  }

  function panelProvinsi(p) {
    const beda = p.label_aturan !== p.prediksi
      ? `<p class="note">Menurut rumus skor, provinsi ini masuk <b>${esc(p.label_aturan)}</b>. Model memprediksi <b>${esc(p.prediksi)}</b> karena skornya dekat batas kategori.</p>` : "";
    return `<div class="p-head"><div><h2>${esc(p.nama)}</h2><p>${esc(p.wilayah)}, ${nf(p.sekolah)} sekolah</p></div>
        <button type="button" class="icon-btn" data-close aria-label="Tutup detail ${esc(p.nama)}">${ICON.close}</button></div>
      ${verdict(p.prediksi, p.keyakinan)}
      <div class="block"><h3>Peluang tiap kategori</h3>${probRows(p.peluang)}</div>
      <div class="block"><h3>Skor kelayakan <small>dari rumus kondisi kelas</small></h3>${gauge(p.skor)}${beda}</div>
      <div class="block"><div class="stats">
        ${stat("Sekolah", nf(p.sekolah))}${stat("Ruang kelas", nf(p.total_kelas))}
        ${stat("Siswa", nf(p.siswa))}${layakPakaiStat(p.layak_pakai_per_sekolah)}
      </div></div>
      <div class="block"><h3>Kondisi ruang kelas</h3>${segbar(p.persen)}${kondisiList(p.kelas, p.persen)}</div>
      <div class="block">${targetHtml(p.target)}
        <button type="button" class="btn btn--full" data-sim="${p.id}" style="margin-top:12px">${ICON.chart}Simulasikan perbaikan</button></div>`;
  }

  function renderPanel() {
    const panel = $("#panel");
    const p = state.selected ? BY_ID[state.selected] : null;
    panel.innerHTML = p ? panelProvinsi(p) : panelNasional();
    panel.scrollTop = 0;
    $$("[data-pick]", panel).forEach((b) => b.addEventListener("click", () => select(b.dataset.pick, { fly: true })));
    const close = $("[data-close]", panel);
    if (close) close.addEventListener("click", () => clearSelection());
    const sim = $("[data-sim]", panel);
    if (sim) sim.addEventListener("click", () => kirimKeSimulasi(sim.dataset.sim));
  }

  // -------------------------------------------------------------- select
  function select(id, opts = {}) {
    if (!BY_ID[id]) return;
    state.selected = id;
    $("#pilih-provinsi").value = id;
    restyleMap();
    renderPanel();
    $$("#tabel tbody tr").forEach((tr) => tr.classList.toggle("is-selected", tr.dataset.id === id));
    if (opts.fly) flyTo(id);
    if (opts.scroll) $("#peta").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function clearSelection() {
    state.selected = null;
    $("#pilih-provinsi").value = "";
    restyleMap();
    renderPanel();
    $$("#tabel tbody tr.is-selected").forEach((tr) => tr.classList.remove("is-selected"));
  }

  // ---------------------------------------------------------------- table
  function sortRows(rows) {
    const { key, dir } = state.sort;
    const ord = (l) => LABELS.indexOf(l);
    return rows.sort((a, b) => {
      let c;
      if (key === "nama") c = a.nama.localeCompare(b.nama, "id");
      else if (key === "prediksi") c = ord(a.prediksi) - ord(b.prediksi) || b.skor - a.skor;
      else c = a[key] - b[key];
      return c * dir;
    });
  }

  function renderTable() {
    const q = state.q;
    const rows = sortRows(PROV.filter((p) =>
      (state.filter === "semua" || p.prediksi === state.filter) && (!q || p.nama.toLowerCase().includes(q))));
    $("#tabel tbody").innerHTML = rows.map((p) => `
      <tr tabindex="0" data-id="${p.id}" class="${p.id === state.selected ? "is-selected" : ""}" aria-label="${esc(p.nama)}, prediksi ${esc(p.prediksi)}">
        <td class="prov"><b>${esc(p.nama)}</b><small>${esc(p.wilayah)}</small></td>
        <td class="num">${nf(p.sekolah)}</td>
        <td class="num">${nf(p.total_kelas)}</td>
        <td>${thinBar(p.persen)}</td>
        <td class="num ${p.layak_pakai_per_sekolah < ATURAN.standar_kelas ? "below" : ""}">${nf(p.layak_pakai_per_sekolah, 1)}</td>
        <td class="num skor">${nf(t1(p.skor), 1)}</td>
        <td>${chip(p.prediksi)}<span class="conf">${nf(p.keyakinan, 0)}%</span></td>
      </tr>`).join("");
    $("#tabel-kosong").hidden = rows.length > 0;
    const filtered = state.filter !== "semua" || q;
    $("#tabel-info").textContent = filtered
      ? `Menampilkan ${rows.length} dari ${PROV.length} provinsi${state.filter !== "semua" ? ` dengan prediksi ${state.filter.toLowerCase()}` : ""}. Klik baris untuk melihatnya di peta.`
      : `Hasil prediksi untuk ${PROV.length} provinsi. Klik baris untuk melihatnya di peta.`;
    $$("#tabel thead th").forEach((th) => {
      const b = $("button", th);
      if (!b) return;
      if (b.dataset.sort === state.sort.key) th.setAttribute("aria-sort", state.sort.dir === 1 ? "ascending" : "descending");
      else th.removeAttribute("aria-sort");
    });
  }

  function initTable() {
    $("#legend-kondisi").innerHTML = KONDISI.map((k) => `<span><i class="sw ${k.sw}"></i>${k.nama}</span>`).join("")
      + `<span style="margin-left:auto;color:var(--ink-3)">Angka merah: kurang dari ${ATURAN.standar_kelas} ruang kelas layak pakai per sekolah</span>`;
    $$("#tabel thead button").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.sort;
      state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: 1 };
      renderTable();
    }));
    const tbody = $("#tabel tbody");
    const pilih = (tr) => tr && select(tr.dataset.id, { fly: true, scroll: true });
    tbody.addEventListener("click", (e) => pilih(e.target.closest("tr")));
    tbody.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pilih(e.target.closest("tr")); } });
    let t;
    $("#cari").addEventListener("input", (e) => {
      clearTimeout(t);
      t = setTimeout(() => { state.q = e.target.value.trim().toLowerCase(); renderTable(); }, 120);
    });
  }

  // -------------------------------------------------------------- selects
  function initSelects() {
    const opts = [...PROV].sort((a, b) => a.nama.localeCompare(b.nama, "id"))
      .map((p) => `<option value="${p.id}">${esc(p.nama)}</option>`).join("");
    $("#pilih-provinsi").insertAdjacentHTML("beforeend", opts);
    $("#sim-sumber").insertAdjacentHTML("beforeend", opts);
    $("#pilih-provinsi").addEventListener("change", (e) => (e.target.value ? select(e.target.value, { fly: true }) : clearSelection()));
    $("#reset-peta").addEventListener("click", () => { clearSelection(); fitIndonesia(true); });
  }

  // ------------------------------------------------------------ simulasi
  const FIELDS = [["sekolah", "#f-sekolah"], ["baik", "#f-baik"], ["rusak_ringan", "#f-ringan"], ["rusak_sedang", "#f-sedang"], ["rusak_berat", "#f-berat"]];

  function isiForm(id) {
    const p = BY_ID[id];
    if (!p) return;
    state.simSource = id;
    $("#sim-sumber").value = id;
    $("#f-sekolah").value = p.sekolah;
    $("#f-baik").value = p.kelas.baik;
    $("#f-ringan").value = p.kelas.rusak_ringan;
    $("#f-sedang").value = p.kelas.rusak_sedang;
    $("#f-berat").value = p.kelas.rusak_berat;
    clearErrors();
  }

  function kirimKeSimulasi(id) {
    isiForm(id);
    $("#simulasi").scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => $("#f-berat").focus({ preventScroll: true }), 500);
    toast(`Data ${BY_ID[id].nama} sudah dimasukkan ke form simulasi.`);
  }

  function clearErrors() {
    $$("#form-sim [data-err]").forEach((e) => (e.textContent = ""));
    $$("#form-sim input").forEach((i) => i.removeAttribute("aria-invalid"));
    $("#form-msg").hidden = true;
  }

  function showErrors(fields, msg) {
    Object.entries(fields || {}).forEach(([k, v]) => {
      const e = $(`#form-sim [data-err="${k}"]`);
      if (e) e.textContent = v;
      const f = FIELDS.find(([key]) => key === k);
      if (f) $(f[1]).setAttribute("aria-invalid", "true");
    });
    if (msg) { $("#form-msg").textContent = msg; $("#form-msg").hidden = false; }
    const first = FIELDS.find(([k]) => fields && fields[k]);
    if (first) $(first[1]).focus();
  }

  function validasi(v) {
    const err = {};
    const nama = { sekolah: "Jumlah sekolah", baik: "Ruang kelas baik", rusak_ringan: "Rusak ringan", rusak_sedang: "Rusak sedang", rusak_berat: "Rusak berat" };
    FIELDS.forEach(([k]) => {
      const x = v[k];
      if (x === "" || !Number.isFinite(Number(x)) || Number(x) < 0 || !Number.isInteger(Number(x))) err[k] = `${nama[k]} harus bilangan bulat 0 atau lebih.`;
    });
    if (!err.sekolah && Number(v.sekolah) < 1) err.sekolah = "Jumlah sekolah minimal 1.";
    const total = ["baik", "rusak_ringan", "rusak_sedang", "rusak_berat"].reduce((s, k) => s + (Number(v[k]) || 0), 0);
    if (!Object.keys(err).length && total < 1) err.baik = "Isi minimal satu ruang kelas.";
    return err;
  }

  function simPlaceholder() {
    $("#sim-hasil").innerHTML = `<div class="sim__placeholder">${ICON.chart}<p>Isi form lalu tekan <b>Hitung prediksi</b>. Hasilnya muncul di sini.</p></div>`;
  }

  function renderSimResult(r) {
    const src = state.simSource ? BY_ID[state.simSource] : null;
    let compare = "";
    if (src) {
      const sama = FIELDS.every(([k]) => (k === "sekolah" ? src.sekolah : src.kelas[k]) === r.input[k]);
      compare = `<p class="compare">${sama ? "Data asli" : "Dibandingkan data asli"} <b>${esc(src.nama)}</b>: ${chip(src.prediksi)} skor ${nf(t1(src.skor), 1)}${sama ? "" : ` &rarr; ${chip(r.prediksi)} skor ${nf(t1(r.skor), 1)}`}</p>`;
    }
    const beda = r.label_aturan !== r.prediksi
      ? `<p class="note">Menurut rumus skor, data ini masuk <b>${esc(r.label_aturan)}</b>. Model memprediksi <b>${esc(r.prediksi)}</b> karena skornya dekat batas kategori.</p>` : "";
    const f = r.fitur;
    $("#sim-hasil").innerHTML = `
      ${verdict(r.prediksi, r.keyakinan, "Hasil prediksi Random Forest")}
      ${compare}
      <div class="block"><h3>Peluang tiap kategori</h3>${probRows(r.peluang)}</div>
      <div class="block"><h3>Skor kelayakan <small>dari rumus kondisi kelas</small></h3>${gauge(r.skor)}${beda}</div>
      <div class="block"><div class="stats">
        ${stat("% ruang kelas baik", nf(f.pct_baik, 1) + "%")}${stat("% rusak berat", nf(f.pct_rusak_berat, 1) + "%")}
        ${stat("Ruang kelas per sekolah", nf(f.kelas_per_sekolah, 1))}${layakPakaiStat(f.layak_pakai_per_sekolah)}
      </div></div>
      <div class="block">${targetHtml(r.target)}</div>`;
  }

  function initSim() {
    simPlaceholder();
    $("#sim-sumber").addEventListener("change", (e) => {
      if (e.target.value) isiForm(e.target.value);
      else state.simSource = null;
    });
    const form = $("#form-sim");
    form.addEventListener("reset", () => {
      state.simSource = null;
      setTimeout(() => { clearErrors(); simPlaceholder(); }, 0);
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearErrors();
      const v = Object.fromEntries(FIELDS.map(([k, s]) => [k, $(s).value.trim()]));
      const err = validasi(v);
      if (Object.keys(err).length) return showErrors(err, "Periksa kembali isian yang ditandai.");
      const btn = $("#btn-hitung");
      btn.disabled = true;
      btn.textContent = "Menghitung...";
      try {
        const res = await fetch("/api/prediksi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)]))),
        });
        const data = await res.json();
        if (!res.ok) return showErrors(data.fields, data.error || "Prediksi gagal dihitung.");
        renderSimResult(data);
        if (window.matchMedia("(max-width: 820px)").matches) $("#sim-hasil").scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (err2) {
        showErrors({}, "Server tidak dapat dihubungi. Pastikan app.py masih berjalan, lalu coba lagi.");
      } finally {
        btn.disabled = false;
        btn.textContent = "Hitung prediksi";
      }
    });
  }

  // ---------------------------------------------------------------- model
  function renderModel() {
    const m = MODEL;
    const p = m.parameter || {};
    const maxImp = Math.max(...m.importance_nama.map((x) => x.nilai));
    const tgl = m.dilatih_pada ? new Date(m.dilatih_pada).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "–";
    $("#model-grid").innerHTML = `
      <div class="card">
        <h3>Kinerja model</h3>
        <dl class="kv">
          <div><dt>Akurasi validasi silang (5-fold)</dt><dd>${pct(m.akurasi_cv_mean * 100)}%<small>± ${nf(m.akurasi_cv_std * 100, 1)} poin</small></dd></div>
          <div><dt>Akurasi per fold</dt><dd style="font-weight:600">${m.akurasi_cv_fold.map((x) => pct(x * 100)).join(" / ")}</dd></div>
          <div><dt>Akurasi data uji</dt><dd>${pct(m.akurasi_uji * 100)}%<small>hanya ${m.jumlah_uji} provinsi</small></dd></div>
          <div><dt>Prediksi validasi silang sesuai label</dt><dd>${m.cv_sesuai} dari ${m.jumlah_data}</dd></div>
          <div><dt>Parameter</dt><dd style="font-weight:600">${p.n_estimators} pohon, kedalaman ${p.max_depth == null ? "bebas" : p.max_depth}<small>min. ${p.min_samples_leaf} data per daun</small></dd></div>
          <div><dt>Dilatih</dt><dd style="font-weight:600">${tgl}<small>scikit-learn ${esc(m.sklearn_version || "-")}</small></dd></div>
        </dl>
      </div>
      <div class="card">
        <h3>Fitur paling berpengaruh</h3>
        <div class="fi">${m.importance_nama.map((x) => `<div class="fi__row"><span>${esc(x.nama)}</span>
          <div><span class="fi__bar" style="width:${(x.nilai / maxImp) * 80}%"></span><b>${nf(x.nilai, 2)}</b></div></div>`).join("")}</div>
      </div>
      <div class="card method">
        <h3>Cara label dibuat</h3>
        <div class="formula">Skor = % baik + ${nf(ATURAN.bobot_ringan, 1)} × % rusak ringan + ${nf(ATURAN.bobot_sedang, 1)} × % rusak sedang</div>
        <div class="thresholds">
          <div>${chip("Layak")}<b>skor ${ATURAN.batas_layak} ke atas</b></div>
          <div>${chip("Cukup Layak")}<b>${ATURAN.batas_cukup} sampai di bawah ${ATURAN.batas_layak}</b></div>
          <div>${chip("Kurang Layak")}<b>di bawah ${ATURAN.batas_cukup}</b></div>
        </div>
        <p>Rusak berat diberi bobot 0 karena tidak aman dipakai belajar. Standar minimal ${ATURAN.standar_kelas} ruang kelas layak pakai per sekolah dipakai sebagai pembanding.</p>
        <p>Label dihitung dari kondisi kelas yang juga menjadi fitur, jadi model pada dasarnya mempelajari ulang rumus ini. Provinsi yang skornya dekat batas bisa diprediksi berbeda${m.cv_meleset && m.cv_meleset.length ? `; di validasi silang hal ini terjadi pada ${m.cv_meleset.map(esc).join(", ")}` : ""}.</p>
      </div>`;
  }

  // ----------------------------------------------------------------- init
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.selected && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) clearSelection();
  });

  renderFilters();
  renderMapLegend();
  initSelects();
  initTable();
  renderTable();
  renderPanel();
  initSim();
  renderModel();
  initMap();
})();
