const AuthUI = {
  role: "SISWA",
  config: {},
  busy: false,

  async init() {
    const res = await ApiClient.call("getPublicConfig", {}, { loadingText: "Menghubungkan ke server..." });
    if (res.status === "ok") {
      this.config = res.config;
      document.getElementById("school-name").textContent = res.config.Nama_Sekolah || "CBT ONLINE";
      if (res.config.Logo_URL) document.getElementById("school-logo").src = res.config.Logo_URL;
    }
  },

  switchRole(r) {
    this.role = r;
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.role === r));
    document.getElementById("token-box").classList.toggle("hidden", r !== "SISWA");
    document.getElementById("btn-login").textContent = r === "SISWA" ? "Mulai Ujian" : `Masuk ${r}`;
  },

  async handleLogin(e) {
    e.preventDefault();
    if (this.busy) return;
    this.busy = true;
    try {
      const username = document.getElementById("login-user").value.trim();
      const password = document.getElementById("login-pass").value;
      const token = document.getElementById("login-token").value.trim().toUpperCase();

      if (this.role === "SISWA") {
        const res = await ApiClient.call("loginSiswa", { username, password, token }, { loadingText: "Memeriksa jadwal & token..." });
        if (res.is_locked || res.status === "locked") return document.getElementById("locked-modal").classList.remove("hidden");
        if (res.status !== "ok") return alert(res.message);
        ExamEngine.start(res);
      } else {
        const res = await ApiClient.call("loginStaff", { role: this.role, username, password }, { loadingText: "Login..." });
        if (res.status !== "ok") return alert(res.message);
        DashboardUI.init(res.role, res.user, this.config);
      }
    } finally {
      this.busy = false;
    }
  }
};

const ExamEngine = {
  payload: null, questions: [], idx: 0, answers: {}, delta: {},
  offsetMs: 0, endMs: 0, tTimer: null, tSave: null, done: false,

  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },

  start(p) {
    this.payload = p;
    this.answers = p.session.saved_answers || {};
    this.questions = [...this.shuffle(p.soal.filter(q => q.Tipe === "PG")), ...this.shuffle(p.soal.filter(q => q.Tipe !== "PG"))];
    this.offsetMs = new Date(p.session.server_now).getTime() - Date.now();
    this.endMs = new Date(p.session.expected_end_at).getTime();

    document.getElementById("view-login").classList.add("hidden");
    document.getElementById("view-exam").classList.remove("hidden");
    document.getElementById("exam-mapel").textContent = p.mapel.Nama_Mapel;
    document.getElementById("exam-siswa").textContent = `(${p.siswa.Nama} - ${p.siswa.Kelas} ${p.siswa.Jurusan})`;

    this.enterFullscreen();
    this.bindAntiCheat();
    this.renderQ(0);
    this.startLoops();
  },

  enterFullscreen() { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); },
  resumeFullscreen() { document.getElementById("violation-modal").classList.add("hidden"); this.enterFullscreen(); },

  bindAntiCheat() {
    const warn = async (reason) => {
      if (this.done) return;
      const res = await ApiClient.call("syncExamState", { session_id: this.payload.session.session_id, answers_delta: this.delta, add_violation: true }, { silent: true });
      this.delta = {};
      if (res.is_locked || res.status === "locked") {
        this.done = true;
        clearInterval(this.tTimer); clearInterval(this.tSave);
        document.getElementById("violation-modal").classList.add("hidden");
        document.getElementById("locked-modal").classList.remove("hidden");
        return;
      }
      document.getElementById("violation-msg").textContent = reason;
      document.getElementById("viol-cur").textContent = res.violation_count;
      document.getElementById("viol-max").textContent = res.max_violations;
      document.getElementById("violation-modal").classList.remove("hidden");
    };

    document.addEventListener("visibilitychange", () => { if (document.hidden) warn("Berpindah tab atau meminimalkan layar."); });
    window.addEventListener("blur", () => warn("Jendela kehilangan fokus."));
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && !this.done) warn("Keluar dari layar penuh."); });
  },

  startLoops() {
    this.tTimer = setInterval(() => {
      const rem = Math.max(0, Math.floor((this.endMs - (Date.now() + this.offsetMs)) / 1000));
      const h = String(Math.floor(rem / 3600)).padStart(2, "0");
      const m = String(Math.floor((rem % 3600) / 60)).padStart(2, "0");
      const s = String(rem % 60).padStart(2, "0");
      document.getElementById("exam-timer").textContent = `${h}:${m}:${s}`;
      if (rem <= 0 && !this.done) this.submitNow(true);
    }, 1000);

    this.tSave = setInterval(async () => {
      if (this.done || !Object.keys(this.delta).length) return;
      const d = { ...this.delta }; this.delta = {};
      const res = await ApiClient.call("syncExamState", { session_id: this.payload.session.session_id, answers_delta: d, add_violation: false }, { silent: true });
      if (res && res.server_now) this.offsetMs = new Date(res.server_now).getTime() - Date.now();
      if (res && res.is_locked) { this.done = true; document.getElementById("locked-modal").classList.remove("hidden"); }
    }, CBT_CONFIG.AUTO_SAVE_INTERVAL_MS);
  },

  renderQ(i) {
    this.idx = i;
    const q = this.questions[i];
    document.getElementById("q-no").textContent = `Soal ${i + 1}/${this.questions.length}`;
    document.getElementById("q-tipe").textContent = q.Tipe;
    document.getElementById("q-teks").textContent = q.Pertanyaan;

    const wrap = document.getElementById("q-img-wrap");
    if (q.Gambar_URL) { document.getElementById("q-img").src = q.Gambar_URL; wrap.classList.remove("hidden"); }
    else wrap.classList.add("hidden");

    const box = document.getElementById("q-opsi"); box.innerHTML = "";
    const cur = this.answers[q.ID] || "";
    if (q.Tipe === "PG") {
      ["A", "B", "C", "D", "E"].forEach(k => {
        if (!q["Opsi_" + k]) return;
        const div = document.createElement("div");
        div.className = "opt" + (cur === k ? " selected" : "");
        div.innerHTML = `<b>${k}.</b> <span>${q["Opsi_" + k]}</span>`;
        div.onclick = () => this.setAns(q.ID, k, true);
        box.appendChild(div);
      });
    } else {
      const ta = document.createElement("textarea");
      ta.rows = 5; ta.value = cur;
      ta.oninput = e => this.setAns(q.ID, e.target.value, false);
      box.appendChild(ta);
    }

    document.getElementById("btn-prev").disabled = i === 0;
    const last = i === this.questions.length - 1;
    document.getElementById("btn-next").classList.toggle("hidden", last);
    document.getElementById("btn-finish").classList.toggle("hidden", !last);
    this.renderGrid();
  },

  setAns(id, val, rerender) {
    this.answers[id] = val; this.delta[id] = val;
    if (rerender) this.renderQ(this.idx); else this.renderGrid();
  },

  renderGrid() {
    const g = document.getElementById("q-grid"); g.innerHTML = "";
    this.questions.forEach((q, i) => {
      const b = document.createElement("button");
      const ans = Boolean(this.answers[q.ID] && String(this.answers[q.ID]).trim());
      b.className = `q-btn ${ans ? "answered" : ""} ${i === this.idx ? "active" : ""}`;
      b.textContent = i + 1;
      b.onclick = () => this.renderQ(i);
      g.appendChild(b);
    });
  },

  prev() { if (this.idx > 0) this.renderQ(this.idx - 1); },
  next() { if (this.idx < this.questions.length - 1) this.renderQ(this.idx + 1); },
  confirmSubmit() { if (confirm("Kumpulkan jawaban ujian sekarang?")) this.submitNow(false); },

  async submitNow(auto) {
    if (this.done) return;
    this.done = true; clearInterval(this.tTimer); clearInterval(this.tSave);
    const res = await ApiClient.call("submitExam", { session_id: this.payload.session.session_id, username: this.payload.siswa.Username, kode_mapel: this.payload.mapel.Kode_Mapel, answers: this.answers }, { loadingText: auto ? "Waktu habis! Mengirim..." : "Mengumpulkan..." });
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.getElementById("view-exam").classList.add("hidden");
    document.getElementById("view-result").classList.remove("hidden");
    const s = res.summary || {};
    document.getElementById("res-nama").textContent = "Nama: " + (s.Nama_Siswa || "");
    document.getElementById("res-mapel").textContent = "Mapel: " + (s.Nama_Mapel || "");
    document.getElementById("res-benar").textContent = s.Benar_PG ?? 0;
    document.getElementById("res-salah").textContent = s.Salah_PG ?? 0;
    document.getElementById("res-esai").textContent = s.Status_Esai || "-";
    let cd = 60;
    setInterval(() => { cd--; document.getElementById("res-cd").textContent = cd; if (cd <= 0) location.reload(); }, 1000);
  }
};

const DashboardUI = {
  role: "", user: null, data: {}, menu: "",

  async init(role, user, cfg) {
    this.role = role; this.user = user;
    document.getElementById("view-login").classList.add("hidden");
    document.getElementById("view-dashboard").classList.remove("hidden");
    document.getElementById("dash-school").textContent = cfg.Nama_Sekolah || "CBT";
    document.getElementById("dash-role").textContent = `${user.Nama} (${role})`;
    await this.reloadData();
    this.buildNav();
  },

  async reloadData() {
    const res = await ApiClient.call("getAdminData", { role: this.role, username: this.user.Username }, { loadingText: "Memuat data..." });
    if (res.status === "ok") this.data = res;
  },

  buildNav() {
    const menus = this.role === "GURU"
      ? [{ id: "soal", label: "Bank Soal" }, { id: "hasil", label: "Rekap & PDF" }]
      : [
          { id: "sekolah", label: "Sekolah & Akun" },
          { id: "kj", label: "Kelas & Jurusan" },
          { id: "guru", label: "Data Guru" },
          { id: "siswa", label: "Data Siswa" },
          { id: "mapel", label: "Mata Pelajaran" },
          { id: "jadwal", label: "Jadwal Ujian" },
          { id: "soal", label: "Bank Soal" },
          { id: "kartu-peserta", label: "Kartu Peserta" },
          { id: "kartu-pengawas", label: "Kartu Pengawas" },
          { id: "hasil", label: "Hasil & PDF" }
        ];
    const nav = document.getElementById("dash-nav"); nav.innerHTML = "";
    menus.forEach((m, i) => {
      const b = document.createElement("button");
      b.className = "m-btn" + (i === 0 ? " active" : "");
      b.textContent = m.label;
      b.onclick = () => { document.querySelectorAll(".m-btn").forEach(x => x.classList.remove("active")); b.classList.add("active"); this.openMenu(m.id); };
      nav.appendChild(b);
    });
    this.openMenu(menus[0].id);
  },

  makeKode(nama) {
    const w = nama.trim().toUpperCase().replace(/[^A-Z\s]/g, "").split(/\s+/).filter(Boolean);
    let p = "MPL";
    if (w.length >= 3) p = w[0][0] + w[1][0] + w[2][0];
    else if (w.length === 2) p = w[0].slice(0, 2) + w[1][0];
    else if (w.length === 1) p = w[0].slice(0, 3).padEnd(3, "X");
    const n = (this.data.mapel || []).filter(m => String(m.Kode_Mapel).startsWith(p)).length + 1;
    return `${p}-${String(n).padStart(2, "0")}`;
  },

  makeToken() {
    const c = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    return Array.from({ length: 3 }, () => c[Math.floor(Math.random() * c.length)]).join("");
  },

  openMenu(id) {
    this.menu = id;
    const main = document.getElementById("dash-main");
    if (id === "sekolah") {
      main.innerHTML = `<div class="card"><h3>Sekolah & Akun Admin</h3>
        <div class="form-group"><label>Nama Sekolah</label><input id="c-nama" value="${this.data.config.Nama_Sekolah || ""}" /></div>
        <div class="form-group"><label>Upload Logo</label><input type="file" id="c-logo" accept="image/*" /></div>
        <button class="btn btn-primary" onclick="DashboardUI.saveSekolah()">Simpan Sekolah</button><hr/>
        <div class="form-group"><label>Username Admin</label><input id="a-user" value="${this.user.Username}" /></div>
        <div class="form-group"><label>Password Admin Baru</label><input type="password" id="a-pass" /></div>
        <button class="btn btn-success" onclick="DashboardUI.saveAdmin()">Simpan Akun</button></div>`;
    } else if (id === "mapel") {
      const kj = (this.data.kelasJurusan || []).map(x => `<option value="${x.Kelas}|${x.Jurusan}">${x.Kelas} ${x.Jurusan}</option>`).join("");
      const gr = (this.data.guru || []).map(x => `<option value="${x.Username}">${x.Nama}</option>`).join("");
      const rows = (this.data.mapel || []).map(m => `<tr><td>${m.Kode_Mapel}</td><td>${m.Nama_Mapel}</td><td>${m.Kelas} ${m.Jurusan}</td><td>${m.Guru_Username}</td><td><button class="btn btn-danger btn-sm" onclick="DashboardUI.del('Mapel','${m.ID}')">Hapus</button></td></tr>`).join("");
      main.innerHTML = `<div class="card"><h3>Mata Pelajaran</h3>
        <input id="m-nama" placeholder="Nama Mapel" oninput="document.getElementById('m-kode').value=DashboardUI.makeKode(this.value)" />
        <input id="m-kode" placeholder="Kode Otomatis" readonly style="margin-top:6px" />
        <select id="m-kj" style="margin-top:6px">${kj}</select><select id="m-guru" style="margin-top:6px">${gr}</select>
        <button class="btn btn-primary" style="margin-top:8px" onclick="DashboardUI.addMapel()">Tambah</button>
        <table><thead><tr><th>Kode</th><th>Mapel</th><th>Target</th><th>Guru</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    } else if (id === "jadwal") {
      const mp = (this.data.mapel || []).map(m => `<option value="${m.Kode_Mapel}">${m.Kode_Mapel} - ${m.Nama_Mapel}</option>`).join("");
      const rows = (this.data.jadwal || []).map(j => `<tr><td>${j.Kode_Mapel}</td><td>${j.Tanggal}</td><td>${j.Jam_Mulai}-${j.Jam_Selesai}</td><td>${j.Durasi_Menit}m</td><td>${j.Max_Peringatan}x</td><td><b>${j.Token}</b></td><td><button class="btn btn-secondary btn-sm" onclick="DashboardUI.regenToken('${j.ID}')">Acak</button> <button class="btn btn-danger btn-sm" onclick="DashboardUI.del('Jadwal','${j.ID}')">Hapus</button></td></tr>`).join("");
      const locked = (this.data.sessions || []).map(s => `<tr><td>${s.Username}</td><td>${s.Kode_Mapel}</td><td><button class="btn btn-success btn-sm" onclick="DashboardUI.unlock('${s.Session_ID}')">Buka Kunci</button></td></tr>`).join("");
      main.innerHTML = `<div class="card"><h3>Jadwal Ujian</h3>
        <select id="j-mp">${mp}</select>
        <input type="date" id="j-tgl" style="margin-top:6px" />
        <input type="time" id="j-mulai" value="07:30" style="margin-top:6px" />
        <input type="time" id="j-selesai" value="09:30" style="margin-top:6px" />
        <input type="number" id="j-dur" value="90" placeholder="Durasi menit" style="margin-top:6px" />
        <input type="number" id="j-max" value="3" placeholder="Max peringatan" style="margin-top:6px" />
        <button class="btn btn-primary" style="margin-top:8px" onclick="DashboardUI.addJadwal()">Simpan Jadwal</button>
        <table><thead><tr><th>Mapel</th><th>Tanggal</th><th>Jam</th><th>Durasi</th><th>Max</th><th>Token</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table>
        ${locked ? `<h4 style="color:red;margin-top:1rem">Sesi Terkunci</h4><table><tbody>${locked}</tbody></table>` : ""}</div>`;
    } else if (id === "soal") {
      const mp = (this.data.mapel || []).map(m => `<option value="${m.Kode_Mapel}" data-t="${m.Kelas} ${m.Jurusan}">${m.Kode_Mapel} - ${m.Nama_Mapel}</option>`).join("");
      main.innerHTML = `<div class="card"><h3>Bank Soal</h3>
        <select id="s-mp" onchange="DashboardUI.renderSoalList()">${mp}</select> <span id="s-badge" class="badge"></span>
        <div style="margin:10px 0"><input type="file" id="s-doc" accept=".doc,.docx,.rtf" /><button class="btn btn-success btn-sm" style="margin-top:4px" onclick="DashboardUI.importDoc()">Import DOC</button></div>
        <select id="s-tipe"><option value="PG">PG</option><option value="ESAI">ESAI</option></select>
        <textarea id="s-tanya" placeholder="Pertanyaan" style="margin-top:6px"></textarea>
        <input type="file" id="s-img" accept="image/*" style="margin-top:6px" />
        <input id="o-a" placeholder="Opsi A" style="margin-top:6px" /><input id="o-b" placeholder="Opsi B" style="margin-top:4px" />
        <input id="o-c" placeholder="Opsi C" style="margin-top:4px" /><input id="o-d" placeholder="Opsi D" style="margin-top:4px" />
        <input id="o-e" placeholder="Opsi E" style="margin-top:4px" />
        <select id="o-kunci" style="margin-top:6px"><option value="A">Kunci A</option><option value="B">Kunci B</option><option value="C">Kunci C</option><option value="D">Kunci D</option><option value="E">Kunci E</option></select>
        <button class="btn btn-primary" style="margin-top:8px" onclick="DashboardUI.addSoal()">Simpan Soal</button>
        <div id="s-list"></div></div>`;
      this.renderSoalList();
    } else if (id === "kartu-peserta") {
      const cards = (this.data.siswa || []).map(s => {
        const jd = (this.data.jadwal || []).filter(j => { const m = (this.data.mapel || []).find(x => x.Kode_Mapel === j.Kode_Mapel); return m && m.Kelas === s.Kelas && m.Jurusan === s.Jurusan; });
        return `<div class="id-card"><b>${this.data.config.Nama_Sekolah || ""}</b> — Kartu Peserta<br/>Nama: <b>${s.Nama}</b> (${s.Kelas} ${s.Jurusan})<br/>User: <b>${s.Username}</b> | Pass: <b>${s.Password}</b><table><tr><th>Tgl</th><th>Jam</th><th>Mapel</th></tr>${jd.map(j => `<tr><td>${j.Tanggal}</td><td>${j.Jam_Mulai}-${j.Jam_Selesai}</td><td>${j.Kode_Mapel}</td></tr>`).join("")}</table></div>`;
      }).join("");
      main.innerHTML = `<div class="card"><button class="btn btn-primary no-print" onclick="window.print()">Cetak Kartu Peserta</button><div class="cards-grid">${cards}</div></div>`;
    } else if (id === "kartu-pengawas") {
      const grp = {};
      (this.data.jadwal || []).forEach(j => { (grp[j.Tanggal] = grp[j.Tanggal] || []).push(j); });
      const cards = Object.entries(grp).map(([tgl, arr]) => `<div class="id-card"><b>Token Pengawas — ${tgl}</b><table><tr><th>Jam</th><th>Mapel</th><th>Token</th></tr>${arr.map(j => `<tr><td>${j.Jam_Mulai}-${j.Jam_Selesai}</td><td>${j.Kode_Mapel}</td><td><b>${j.Token}</b></td></tr>`).join("")}</table></div>`).join("");
      main.innerHTML = `<div class="card"><button class="btn btn-primary no-print" onclick="window.print()">Cetak Kartu Pengawas</button><div class="cards-grid">${cards}</div></div>`;
    } else if (id === "hasil") {
      const rows = (this.data.hasil || []).map(h => `<tr><td>${h.Waktu_Submit}</td><td>${h.Nama_Siswa}</td><td>${h.Kelas} ${h.Jurusan}</td><td>${h.Nama_Mapel}</td><td>${h.Benar_PG}</td><td>${h.Salah_PG}</td><td>${h.Status_Esai}</td></tr>`).join("");
      main.innerHTML = `<div class="card"><button class="btn btn-secondary no-print" onclick="DashboardUI.reloadData().then(()=>DashboardUI.openMenu('hasil'))">Refresh</button> <button class="btn btn-primary no-print" onclick="window.print()">Cetak PDF</button><table><thead><tr><th>Waktu</th><th>Siswa</th><th>Kelas</th><th>Mapel</th><th>Benar</th><th>Salah</th><th>Esai</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    } else {
      const map = {
        kj: { sheet: "KelasJurusan", key: "kelasJurusan", fields: ["Kelas", "Jurusan"] },
        guru: { sheet: "Guru", key: "guru", fields: ["NIP", "Nama", "Username", "Password"] },
        siswa: { sheet: "Siswa", key: "siswa", fields: ["NIS", "Nama", "Kelas", "Jurusan", "Username", "Password"] }
      }[id];
      const inputs = map.fields.map(f => `<input id="f-${f}" placeholder="${f}" style="margin-right:6px;margin-bottom:6px" />`).join("");
      const rows = (this.data[map.key] || []).map(r => `<tr>${map.fields.map(f => `<td>${r[f] || ""}</td>`).join("")}<td><button class="btn btn-danger btn-sm" onclick="DashboardUI.del('${map.sheet}','${r.ID}')">Hapus</button></td></tr>`).join("");
      main.innerHTML = `<div class="card"><h3>${map.sheet}</h3>${inputs}<button class="btn btn-primary" onclick='DashboardUI.saveCrud("${map.sheet}",${JSON.stringify(map.fields)})'>Simpan</button><table><thead><tr>${map.fields.map(f => `<th>${f}</th>`).join("")}<th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }
  },

  async saveCrud(sheetName, fields) {
    const record = {}; fields.forEach(f => record[f] = document.getElementById("f-" + f).value.trim());
    await ApiClient.call("saveRecord", { sheetName, record });
    await this.reloadData(); this.openMenu(this.menu);
  },

  async saveSekolah() {
    const rec = { Nama_Sekolah: document.getElementById("c-nama").value.trim() };
    const f = document.getElementById("c-logo").files[0];
    if (f) { const up = await ApiClient.call("uploadFile", { base64Data: await this.toB64(f), mimeType: f.type, fileName: f.name }); if (up.url) rec.Logo_URL = up.url; }
    await ApiClient.call("saveRecord", { sheetName: "Config", record: rec });
    await this.reloadData(); alert("Tersimpan!");
  },

  async saveAdmin() {
    await ApiClient.call("saveRecord", { sheetName: "Admin", record: { ID: this.user.ID, Nama: this.user.Nama, Username: document.getElementById("a-user").value.trim(), Password: document.getElementById("a-pass").value } });
    alert("Akun diperbarui. Silakan login ulang."); location.reload();
  },

  async addMapel() {
    const [Kelas, Jurusan] = document.getElementById("m-kj").value.split("|");
    await ApiClient.call("saveRecord", { sheetName: "Mapel", record: { Kode_Mapel: document.getElementById("m-kode").value, Nama_Mapel: document.getElementById("m-nama").value.trim(), Kelas, Jurusan, Guru_Username: document.getElementById("m-guru").value } });
    await this.reloadData(); this.openMenu("mapel");
  },

  async addJadwal() {
    await ApiClient.call("saveRecord", { sheetName: "Jadwal", record: { Kode_Mapel: document.getElementById("j-mp").value, Tanggal: document.getElementById("j-tgl").value, Jam_Mulai: document.getElementById("j-mulai").value, Jam_Selesai: document.getElementById("j-selesai").value, Durasi_Menit: document.getElementById("j-dur").value, Max_Peringatan: document.getElementById("j-max").value, Token: this.makeToken() } });
    await this.reloadData(); this.openMenu("jadwal");
  },

  async regenToken(id) {
    const item = this.data.jadwal.find(x => x.ID === id); if (!item) return;
    item.Token = this.makeToken();
    await ApiClient.call("saveRecord", { sheetName: "Jadwal", record: item });
    await this.reloadData(); this.openMenu("jadwal");
  },

  async unlock(session_id) { await ApiClient.call("unlockSession", { session_id }); await this.reloadData(); this.openMenu("jadwal"); },

  renderSoalList() {
    const sel = document.getElementById("s-mp"); if (!sel || !sel.options[sel.selectedIndex]) return;
    document.getElementById("s-badge").textContent = "Target: " + sel.options[sel.selectedIndex].dataset.t;
    const rows = (this.data.bankSoal || []).filter(q => q.Kode_Mapel === sel.value).map((q, i) => `<tr><td>${i + 1}</td><td>${q.Tipe}</td><td>${q.Pertanyaan}</td><td>${q.Kunci_PG || "-"}</td><td><button class="btn btn-danger btn-sm" onclick="DashboardUI.del('BankSoal','${q.ID}')">Hapus</button></td></tr>`).join("");
    document.getElementById("s-list").innerHTML = `<table><thead><tr><th>No</th><th>Tipe</th><th>Soal</th><th>Kunci</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table>`;
  },

  async addSoal() {
    let imgUrl = ""; const f = document.getElementById("s-img").files[0];
    if (f) { const up = await ApiClient.call("uploadFile", { base64Data: await this.toB64(f), mimeType: f.type, fileName: f.name }); if (up.url) imgUrl = up.url; }
    const tipe = document.getElementById("s-tipe").value;
    await ApiClient.call("saveRecord", { sheetName: "BankSoal", record: { Kode_Mapel: document.getElementById("s-mp").value, Tipe: tipe, Pertanyaan: document.getElementById("s-tanya").value.trim(), Gambar_URL: imgUrl, Opsi_A: document.getElementById("o-a").value, Opsi_B: document.getElementById("o-b").value, Opsi_C: document.getElementById("o-c").value, Opsi_D: document.getElementById("o-d").value, Opsi_E: document.getElementById("o-e").value, Kunci_PG: tipe === "PG" ? document.getElementById("o-kunci").value : "" } });
    await this.reloadData(); this.renderSoalList();
  },

  async importDoc() {
    const f = document.getElementById("s-doc").files[0]; if (!f) return alert("Pilih file dulu.");
    const items = await DocQuestionParser.parseFile(f);
    await ApiClient.call("importSoalBatch", { kode_mapel: document.getElementById("s-mp").value, items });
    await this.reloadData(); this.renderSoalList(); alert(`Berhasil impor ${items.length} soal.`);
  },

  async del(sheetName, id) { if (!confirm("Hapus?")) return; await ApiClient.call("deleteRecord", { sheetName, id }); await this.reloadData(); this.openMenu(this.menu); },

  toB64(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); }); }
};

window.addEventListener("DOMContentLoaded", () => AuthUI.init());