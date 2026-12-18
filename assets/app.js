/* Absensi & Laporan Tim — template DoneForFlow.
   Demo: data tersimpan di localStorage browser.
   Produksi: isi apiEndpoint di config.js, setiap aksi absensi
   dikirim sebagai JSON ke server (lihat README.md). */
(function () {
  "use strict";
  var CFG = window.ABSENSI_CONFIG;
  var LS_KEY = "dff-absensi-v1";
  var HUES = [174, 32, 210, 262, 150, 350, 24, 195, 120, 285];

  /* ---------- util ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dateKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function todayKey() { return dateKey(new Date()); }
  function timeOf(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function toMin(hm) { var p = hm.split(":"); return (+p[0]) * 60 + (+p[1]); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join("").toUpperCase();
  }
  function fmtDateLong(d) {
    return d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }
  function fmtHours(min) {
    if (!min) return "0 jam";
    var h = Math.floor(min / 60), m = min % 60;
    return h + " jam" + (m ? " " + m + " mnt" : "");
  }
  /* PRNG deterministik buat data contoh riwayat (stabil antar reload) */
  function rng(seed) {
    var s = seed % 2147483647; if (s <= 0) s += 2147483646;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }

  /* ---------- state ---------- */
  var state = load() || seed();

  function load() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s.employees || !s.records) return null;
      return s;
    } catch (e) { return null; }
  }
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }

  function seed() {
    var employees = CFG.employees.map(function (e, i) {
      return Object.assign({}, e, { active: true, hue: HUES[i % HUES.length] });
    });
    var records = [];
    var rand = rng(20261218);
    var now = new Date();

    /* Riwayat 13 hari ke belakang (contoh) supaya rekap & grafik hidup */
    for (var back = 13; back >= 1; back--) {
      var d = new Date(now); d.setDate(d.getDate() - back);
      var key = dateKey(d);
      employees.forEach(function (emp) {
        var r = rand();
        if (r < 0.08) return; /* libur / tidak terjadwal */
        if (r < 0.13) {
          records.push({ id: key + "-" + emp.id, empId: emp.id, date: key, status: r < 0.105 ? "izin" : "sakit",
            note: "Contoh data demo", in: null, out: null, lateMin: 0 });
          return;
        }
        var sh = CFG.shifts[emp.shift];
        var late = rand() < 0.22 ? 12 + Math.floor(rand() * 33) : Math.floor(rand() * 9) - 4;
        var inMin = toMin(sh.start) + late;
        var outMin = toMin(sh.end) + Math.floor(rand() * 31) - 5;
        records.push({ id: key + "-" + emp.id, empId: emp.id, date: key, status: "hadir",
          in: pad(Math.floor(inMin / 60)) + ":" + pad(inMin % 60),
          out: pad(Math.floor(outMin / 60)) + ":" + pad(outMin % 60),
          lateMin: Math.max(0, late), note: "" });
      });
    }
    /* Hari ini: yang shift-nya sudah mulai sebagian sudah check-in (contoh) */
    var tKey = todayKey(), nowMin = now.getHours() * 60 + now.getMinutes();
    employees.forEach(function (emp, i) {
      var sh = CFG.shifts[emp.shift];
      if (nowMin < toMin(sh.start) + 5) return; /* shift belum mulai */
      if (i === employees.length - 1) return;  /* satu orang belum masuk, biar demo hidup */
      var late = i === 1 ? 24 : Math.floor(rand() * 8) - 3; /* satu contoh terlambat */
      var inMin = toMin(sh.start) + late;
      var rec = { id: tKey + "-" + emp.id, empId: emp.id, date: tKey, status: "hadir",
        in: pad(Math.floor(inMin / 60)) + ":" + pad(inMin % 60), out: null,
        lateMin: Math.max(0, late), note: "" };
      if (nowMin > toMin(sh.end) + 10) { /* shift sudah lewat: contoh sudah pulang */
        var outMin = toMin(sh.end) + 6;
        rec.out = pad(Math.floor(outMin / 60)) + ":" + pad(outMin % 60);
      }
      records.push(rec);
    });

    var s = { employees: employees, records: records };
    try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch (e) {}
    return s;
  }

  /* ---------- turunan data ---------- */
  function activeEmps() { return state.employees.filter(function (e) { return e.active; }); }
  function empById(id) { return state.employees.filter(function (e) { return e.id === id; })[0]; }
  function recordOn(empId, key) {
    return state.records.filter(function (r) { return r.empId === empId && r.date === key; })[0] || null;
  }
  function isLate(rec, emp) {
    return rec && rec.status === "hadir" && rec.lateMin > CFG.toleranceMin;
  }
  function statusOf(emp, key) {
    var rec = recordOn(emp.id, key || todayKey());
    if (!rec) return { key: "belum", label: "Belum check-in", rec: null };
    if (rec.status !== "hadir") {
      var lbl = { izin: "Izin", sakit: "Sakit", cuti: "Cuti" }[rec.status] || rec.status;
      return { key: rec.status, label: lbl + " hari ini", rec: rec };
    }
    if (rec.out) return { key: "pulang", label: "Sudah pulang " + rec.out, rec: rec };
    if (isLate(rec, emp)) return { key: "telat", label: "Terlambat " + rec.lateMin + " mnt", rec: rec };
    return { key: "hadir", label: "Hadir sejak " + rec.in, rec: rec };
  }
  function workMinutes(rec) {
    if (!rec || rec.status !== "hadir" || !rec.in || !rec.out) return 0;
    return Math.max(0, toMin(rec.out) - toMin(rec.in));
  }
  function todayStats() {
    var emps = activeEmps(), hadir = 0, telat = 0, belum = 0, izin = 0, pulang = 0;
    emps.forEach(function (e) {
      var s = statusOf(e);
      if (s.key === "hadir" || s.key === "telat" || s.key === "pulang") hadir++;
      if (s.key === "telat") telat++;
      if (s.key === "belum") belum++;
      if (s.key === "izin" || s.key === "sakit" || s.key === "cuti") izin++;
      if (s.key === "pulang") pulang++;
    });
    return { total: emps.length, hadir: hadir, telat: telat, belum: belum, izin: izin, pulang: pulang };
  }

  /* ---------- kirim ke server produksi (opsional) ---------- */
  function pushToServer(payload) {
    if (!CFG.apiEndpoint) return;
    try {
      fetch(CFG.apiEndpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ brand: CFG.brand, outlet: CFG.outlet, at: new Date().toISOString() }, payload))
      }).catch(function () { /* data lokal tetap tersimpan; sinkron ulang saat pemasangan */ });
    } catch (e) {}
  }

  /* ---------- toast ---------- */
  var toastTimer = null;
  function toast(html) {
    var t = $("#toast");
    t.innerHTML = html;
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add("hidden"); }, 4200);
  }

  /* ---------- navigasi ---------- */
  var currentView = "absen";
  function showView(view) {
    currentView = view;
    $$(".view").forEach(function (v) { v.classList.add("hidden"); });
    var el = $("#view-" + view);
    if (el) el.classList.remove("hidden");
    $$("[data-view]").forEach(function (b) { b.classList.toggle("on", b.dataset.view === view); });
    window.scrollTo({ top: 0 });
    renderAll();
  }
  $$("[data-view]").forEach(function (b) {
    b.addEventListener("click", function () { showView(b.dataset.view); });
  });
  $$("[data-nav]").forEach(function (b) {
    b.addEventListener("click", function (ev) { ev.preventDefault(); showView(b.dataset.nav); });
  });

  /* ---------- jam ---------- */
  function tickClock() {
    var now = new Date();
    $("#clockDate").textContent = fmtDateLong(now);
    try {
      var tz = new Intl.DateTimeFormat("id-ID", { timeZoneName: "long" }).formatToParts(now)
        .filter(function (p) { return p.type === "timeZoneName"; })[0];
      if (tz) $("#clockNote").textContent = tz.value;
    } catch (e) {}
    $("#clockTime").textContent = pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
    var h = now.getHours();
    $("#greeting").textContent = h < 11 ? "Selamat pagi, tim!" : h < 15 ? "Selamat siang, tim!" :
      h < 19 ? "Selamat sore, tim!" : "Selamat malam, tim!";
    /* progres shift yang sedang berjalan (shift terpanjang hari ini) */
    var nowMin = h * 60 + now.getMinutes();
    var label = "Di luar jam shift — absensi tetap bisa dicatat.";
    var pct = 0;
    Object.keys(CFG.shifts).forEach(function (k) {
      var sh = CFG.shifts[k];
      if (nowMin >= toMin(sh.start) && nowMin <= toMin(sh.end)) {
        pct = Math.round((nowMin - toMin(sh.start)) / (toMin(sh.end) - toMin(sh.start)) * 100);
        label = "Shift " + sh.label + " berjalan · " + sh.start + "–" + sh.end + " · " + pct + "%";
      }
    });
    $("#clockBarFill").style.width = pct + "%";
    $("#clockShift").textContent = label;
  }

  /* ---------- render: absen ---------- */
  var shiftFilter = "semua";
  $$("[data-shift-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      shiftFilter = b.dataset.shiftFilter;
      $$("[data-shift-filter]").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderAbsen();
    });
  });

  function renderAbsen() {
    var st = todayStats();
    $("#heroStats").innerHTML =
      '<div class="stat"><b>' + st.hadir + "/" + st.total + '</b><span>sudah hadir</span></div>' +
      '<div class="stat"><b>' + st.telat + '</b><span>terlambat</span></div>' +
      '<div class="stat"><b>' + st.belum + '</b><span>belum check-in</span></div>' +
      '<div class="stat"><b>' + st.izin + '</b><span>izin / sakit</span></div>';

    var emps = activeEmps().filter(function (e) { return shiftFilter === "semua" || e.shift === shiftFilter; });
    $("#empGrid").innerHTML = emps.length ? emps.map(function (e) {
      var s = statusOf(e), sh = CFG.shifts[e.shift];
      var time = sh.start + "–" + sh.end;
      return '<button class="emp-card" data-emp="' + e.id + '" aria-label="Absen ' + esc(e.name) + '">' +
        '<span class="emp-top"><span class="avatar" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
        '<span><span class="emp-name">' + esc(e.name) + '</span><br><span class="emp-role">' +
        esc(e.role) + " · Shift " + sh.label + "</span></span></span>" +
        '<span class="emp-meta"><span class="pill ' + s.key + '">' + esc(s.label) + "</span>" +
        '<span class="emp-time">' + esc(time) + "</span></span></button>";
    }).join("") : '<p class="empty">Tidak ada karyawan aktif di shift ini.</p>';

    $$("#empGrid [data-emp]").forEach(function (card) {
      card.addEventListener("click", function () { openModal(card.dataset.emp); });
    });
  }

  /* ---------- modal PIN + aksi ---------- */
  var modalEmp = null, pinBuffer = "";
  function openModal(empId) {
    modalEmp = empById(empId);
    if (!modalEmp) return;
    pinBuffer = "";
    $("#pinError").classList.add("hidden");
    $("#pinBlock").classList.remove("hidden");
    $("#actionBlock").classList.add("hidden");
    $("#actionNote").value = "";
    var av = $("#modalAvatar");
    av.textContent = initials(modalEmp.name);
    av.style.setProperty("--h", modalEmp.hue);
    $("#modalName").textContent = modalEmp.name;
    var sh = CFG.shifts[modalEmp.shift];
    $("#modalMeta").textContent = modalEmp.role + " · Shift " + sh.label + " " + sh.start + "–" + sh.end;
    var s = statusOf(modalEmp);
    $("#modalStatus").innerHTML = '<span class="pill ' + s.key + '">' + esc(s.label) + "</span>" +
      (s.rec && s.rec.note ? ' <span class="sub">“' + esc(s.rec.note) + "”</span>" : "");
    renderPinDots();
    $("#modalBackdrop").classList.remove("hidden");
  }
  function closeModal() { $("#modalBackdrop").classList.add("hidden"); modalEmp = null; }
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalBackdrop").addEventListener("click", function (e) { if (e.target === this) closeModal(); });
  document.addEventListener("keydown", function (e) {
    if ($("#modalBackdrop").classList.contains("hidden")) return;
    if (e.key === "Escape") closeModal();
    if (!$("#pinBlock").classList.contains("hidden") && /^[0-9]$/.test(e.key)) pressDigit(e.key);
    if (e.key === "Backspace" && !$("#pinBlock").classList.contains("hidden")) pressDigit("back");
  });
  function renderPinDots() {
    $$("#pinDots span").forEach(function (d, i) { d.classList.toggle("filled", i < pinBuffer.length); });
  }
  function pressDigit(d) {
    if (d === "clear") pinBuffer = "";
    else if (d === "back") pinBuffer = pinBuffer.slice(0, -1);
    else if (pinBuffer.length < 4) pinBuffer += d;
    renderPinDots();
    if (pinBuffer.length === 4) {
      if (pinBuffer === String(modalEmp.pin)) {
        $("#pinError").classList.add("hidden");
        $("#pinBlock").classList.add("hidden");
        $("#actionBlock").classList.remove("hidden");
        renderActions();
      } else {
        $("#pinError").classList.remove("hidden");
        pinBuffer = "";
        setTimeout(renderPinDots, 250);
      }
    }
  }
  $$("#pinPad button").forEach(function (b) {
    b.addEventListener("click", function () { pressDigit(b.dataset.digit); });
  });

  function renderActions() {
    var s = statusOf(modalEmp), now = timeOf(new Date());
    var html = "";
    if (!s.rec) {
      html += '<button class="action-btn in" data-action="in">Check-in sekarang <small>' + now + "</small></button>" +
        '<button class="action-btn leave" data-action="izin">Izin hari ini <small>kabari owner</small></button>' +
        '<button class="action-btn sick" data-action="sakit">Sakit hari ini <small>semoga lekas sembuh</small></button>';
    } else if (s.rec.status === "hadir" && !s.rec.out) {
      html += '<button class="action-btn out" data-action="out">Check-out / pulang <small>' + now + "</small></button>" +
        '<p class="sub" style="margin:0">Sudah check-in pukul ' + s.rec.in +
        (isLate(s.rec, modalEmp) ? " (terlambat " + s.rec.lateMin + " menit)" : " (tepat waktu)") + ".</p>";
    } else {
      html += '<p class="sub" style="margin:0">Absensi hari ini sudah lengkap: ' + esc(s.label) +
        ". Kalau ada yang keliru, hubungi supervisor/owner untuk koreksi.</p>";
    }
    $("#actionGrid").innerHTML = html;
    $$("#actionGrid [data-action]").forEach(function (b) {
      b.addEventListener("click", function () { doAction(b.dataset.action); });
    });
  }

  function doAction(action) {
    var now = new Date(), key = todayKey(), note = $("#actionNote").value.trim();
    var rec = recordOn(modalEmp.id, key);
    var name = modalEmp.name.split(" ")[0];
    if (action === "in") {
      if (rec) { toast("Kamu sudah tercatat hari ini."); return; }
      var late = Math.max(0, now.getHours() * 60 + now.getMinutes() - toMin(CFG.shifts[modalEmp.shift].start));
      rec = { id: key + "-" + modalEmp.id, empId: modalEmp.id, date: key, status: "hadir",
        in: timeOf(now), out: null, lateMin: late, note: note };
      state.records.push(rec);
      toast(late > CFG.toleranceMin
        ? "Check-in tercatat, <b>" + esc(name) + "</b> — terlambat " + late + " menit. Tetap semangat ya!"
        : "Check-in tercatat. Selamat bekerja, <b>" + esc(name) + "</b>! ✓");
    } else if (action === "out") {
      if (!rec || rec.status !== "hadir" || rec.out) { toast("Belum ada check-in yang bisa di-check-out."); return; }
      rec.out = timeOf(now);
      if (note) rec.note = note;
      toast("Check-out tercatat pukul <b>" + rec.out + "</b>. Total kerja hari ini " +
        fmtHours(workMinutes(rec)) + ". Hati-hati di jalan, " + esc(name) + "!");
    } else { /* izin / sakit */
      if (rec) { toast("Kamu sudah tercatat hari ini."); return; }
      rec = { id: key + "-" + modalEmp.id, empId: modalEmp.id, date: key, status: action,
        in: null, out: null, lateMin: 0, note: note };
      state.records.push(rec);
      toast(action === "sakit"
        ? "Kabar sakit tercatat & masuk laporan owner. Lekas sembuh, <b>" + esc(name) + "</b>."
        : "Izin tercatat & masuk laporan owner. Terima kasih sudah berkabar, <b>" + esc(name) + "</b>.");
    }
    save();
    pushToServer({ action: action, employee: modalEmp.name, role: modalEmp.role,
      shift: modalEmp.shift, date: key, record: rec });
    closeModal();
    renderAll();
  }

  /* ---------- render: owner ---------- */
  function renderOwner() {
    var st = todayStats();
    var pct = st.total ? Math.round(st.hadir / st.total * 100) : 0;
    var jamHariIni = activeEmps().reduce(function (sum, e) {
      return sum + workMinutes(recordOn(e.id, todayKey()));
    }, 0);
    $("#ownerSub").textContent = "Ringkasan " + fmtDateLong(new Date()) + " · " + CFG.outlet + ".";
    $("#kpiGrid").innerHTML =
      '<div class="kpi accent"><b>' + st.hadir + "/" + st.total + '</b><span>hadir hari ini</span>' +
        '<p class="kpi-note">' + pct + "% dari tim aktif sudah masuk</p></div>" +
      '<div class="kpi"><b>' + st.telat + '</b><span>terlambat</span>' +
        '<p class="kpi-note">lebih dari toleransi ' + CFG.toleranceMin + " menit</p></div>" +
      '<div class="kpi"><b>' + st.belum + '</b><span>belum check-in</span>' +
        '<p class="kpi-note">termasuk yang shift-nya belum mulai</p></div>' +
      '<div class="kpi"><b>' + fmtHours(jamHariIni) + '</b><span>jam kerja tercatat</span>' +
        '<p class="kpi-note">' + st.pulang + " orang sudah check-out</p></div>";

    /* grafik 7 hari */
    var bars = "";
    for (var back = 6; back >= 0; back--) {
      var d = new Date(); d.setDate(d.getDate() - back);
      var key = dateKey(d), emps = activeEmps();
      var hadir = emps.filter(function (e) {
        var r = recordOn(e.id, key); return r && r.status === "hadir";
      }).length;
      var p = emps.length ? Math.round(hadir / emps.length * 100) : 0;
      var day = d.toLocaleDateString("id-ID", { weekday: "short" });
      bars += '<div class="bar-col' + (back === 0 ? " today" : "") + '">' +
        '<span class="bar-val">' + p + '%</span>' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + p + '%"></div></div>' +
        '<span class="bar-day">' + (back === 0 ? "Hari ini" : day) + "</span></div>";
    }
    $("#weekBars").innerHTML = bars;

    /* belum check-in */
    var missing = activeEmps().filter(function (e) { return statusOf(e).key === "belum"; });
    $("#missingList").innerHTML = missing.length ? missing.map(function (e) {
      var sh = CFG.shifts[e.shift];
      var msg = encodeURIComponent("Halo " + e.name.split(" ")[0] + ", mengingatkan check-in shift " +
        sh.label + " (" + sh.start + ") di " + CFG.brand + " ya. Terima kasih!");
      var wa = e.phone ? '<a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/' +
        e.phone + "?text=" + msg + '">Ingatkan via WA</a>' : "";
      return '<li><span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
        '<span class="grow"><b>' + esc(e.name) + "</b><small>" + esc(e.role) + " · Shift " + sh.label +
        " mulai " + sh.start + "</small></span>" + wa + "</li>";
    }).join("") : '<li class="empty">Semua karyawan aktif sudah tercatat hari ini. 🎉</li>';

    /* aktivitas terakhir */
    var acts = state.records.slice().sort(function (a, b) {
      return (b.date + (b.out || b.in || "")).localeCompare(a.date + (a.out || a.in || ""));
    }).slice(0, 8);
    $("#activityList").innerHTML = acts.map(function (r) {
      var e = empById(r.empId); if (!e) return "";
      var what = r.status !== "hadir" ? (r.status === "sakit" ? "Sakit" : "Izin") :
        r.out ? "Pulang " + r.out + " (masuk " + r.in + ")" : "Check-in " + r.in +
        (isLate(r, e) ? " · terlambat " + r.lateMin + " mnt" : "");
      var when = r.date === todayKey() ? "Hari ini" :
        new Date(r.date + "T00:00:00").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" });
      return '<li><span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
        '<span class="grow"><b>' + esc(e.name) + "</b><small>" + esc(what) + "</small></span>" +
        '<span class="sub">' + when + "</span></li>";
    }).join("");
  }

  /* ---------- render: rekap ---------- */
  var period = "7";
  $$("[data-period]").forEach(function (b) {
    b.addEventListener("click", function () {
      period = b.dataset.period;
      $$("[data-period]").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderRekap();
    });
  });
  function periodKeys() {
    var keys = [], now = new Date();
    if (period === "today") return [todayKey()];
    if (period === "month") {
      for (var d = 1; d <= now.getDate(); d++) keys.push(dateKey(new Date(now.getFullYear(), now.getMonth(), d)));
      return keys;
    }
    var n = +period;
    for (var back = n - 1; back >= 0; back--) {
      var dt = new Date(now); dt.setDate(dt.getDate() - back); keys.push(dateKey(dt));
    }
    return keys;
  }
  function rekapRows() {
    var keys = periodKeys();
    return activeEmps().map(function (e) {
      var hadir = 0, telat = 0, izin = 0, jam = 0, inSum = 0, inCount = 0;
      keys.forEach(function (k) {
        var r = recordOn(e.id, k); if (!r) return;
        if (r.status === "hadir") {
          hadir++; jam += workMinutes(r);
          if (isLate(r, e)) telat++;
          if (r.in) { inSum += toMin(r.in); inCount++; }
        } else izin++;
      });
      var avg = inCount ? pad(Math.floor(inSum / inCount / 60)) + ":" + pad(Math.round(inSum / inCount % 60)) : "—";
      return { emp: e, hadir: hadir, telat: telat, izin: izin, jam: jam, avg: avg, days: keys.length };
    });
  }
  function renderRekap() {
    var rows = rekapRows();
    $("#rekapTable tbody").innerHTML = rows.map(function (r) {
      return "<tr><td><b>" + esc(r.emp.name) + "</b><br><small class=\"sub\">" + esc(r.emp.role) + "</small></td>" +
        "<td>" + CFG.shifts[r.emp.shift].label + "</td>" +
        '<td class="num">' + r.hadir + "</td><td>" + r.telat + "×</td><td>" + r.izin + "</td>" +
        '<td class="num">' + fmtHours(r.jam) + "</td><td>" + r.avg + "</td></tr>";
    }).join("");
    var label = { today: "hari ini", "7": "7 hari terakhir", "30": "30 hari terakhir", month: "bulan ini" }[period];
    $("#rekapNote").textContent = "Periode " + label + " (" + rows[0].days + " hari kalender). " +
      "Jam kerja dihitung dari check-in sampai check-out; yang belum check-out belum terhitung.";

    $("#todayList").innerHTML = activeEmps().map(function (e) {
      var s = statusOf(e);
      var detail = s.rec && s.rec.in ? "Masuk " + s.rec.in + (s.rec.out ? " · Pulang " + s.rec.out +
        " · " + fmtHours(workMinutes(s.rec)) : " · masih bekerja") :
        s.rec && s.rec.note ? esc(s.rec.note) : "Shift " + CFG.shifts[e.shift].label + " " + CFG.shifts[e.shift].start;
      return '<li><span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
        '<span class="grow"><b>' + esc(e.name) + "</b><small>" + detail + "</small></span>" +
        '<span class="pill ' + s.key + '">' + esc(s.label) + "</span></li>";
    }).join("");
  }
  $("#exportCsv").addEventListener("click", function () {
    var rows = rekapRows();
    var head = "Nama,Jabatan,Shift,Hadir,Terlambat,Izin/Sakit,Total jam kerja,Rata-rata jam masuk";
    var lines = rows.map(function (r) {
      return [r.emp.name, r.emp.role, CFG.shifts[r.emp.shift].label, r.hadir, r.telat, r.izin,
        (r.jam / 60).toFixed(2).replace(".", ","), r.avg].join(",");
    });
    var csv = "﻿" + head + "\n" + lines.join("\n");
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "rekap-absensi-" + period + "-" + todayKey() + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    toast("CSV rekap terunduh — siap dibuka di Excel/Google Sheets.");
  });

  /* ---------- render: laporan ---------- */
  function reportText() {
    var st = todayStats(), now = new Date();
    var lines = [];
    lines.push("*Laporan Absensi " + CFG.brand + "*");
    lines.push(fmtDateLong(now) + " · " + CFG.outlet);
    lines.push("");
    lines.push("Hadir: *" + st.hadir + " dari " + st.total + " karyawan*" +
      (st.telat ? " (" + st.telat + " terlambat)" : ""));
    var hadirList = [], belumList = [], izinList = [];
    activeEmps().forEach(function (e) {
      var s = statusOf(e);
      if (s.key === "hadir" || s.key === "telat" || s.key === "pulang") {
        hadirList.push("✓ " + e.name + " (" + e.role + ") — masuk " + s.rec.in +
          (s.key === "telat" ? ", terlambat " + s.rec.lateMin + " mnt" : "") +
          (s.rec.out ? ", pulang " + s.rec.out : ""));
      } else if (s.key === "belum") {
        belumList.push("• " + e.name + " (" + e.role + ", shift " + CFG.shifts[e.shift].label +
          " " + CFG.shifts[e.shift].start + ")");
      } else {
        izinList.push("• " + e.name + " — " + s.label.replace(" hari ini", "") +
          (s.rec.note ? ": " + s.rec.note : ""));
      }
    });
    if (hadirList.length) { lines.push(""); lines.push("*Sudah hadir*"); lines.push(hadirList.join("\n")); }
    if (belumList.length) { lines.push(""); lines.push("*Belum check-in*"); lines.push(belumList.join("\n")); }
    if (izinList.length) { lines.push(""); lines.push("*Izin / sakit*"); lines.push(izinList.join("\n")); }
    lines.push("");
    lines.push("_Dikirim otomatis oleh sistem Absensi DoneForFlow pukul " + timeOf(now) + "._");
    return lines.join("\n");
  }
  function renderLaporan() {
    var text = reportText();
    /* pratinjau: *tebal* ala WhatsApp dirender, sisanya teks aman */
    $("#reportPreview").innerHTML = esc(text).replace(/\*([^*]+)\*/g, "<b>$1</b>")
      .replace(/_([^_]+)_/g, "<i>$1</i>");
    $("#waBrand").textContent = CFG.brand;
    $("#reportMeta").textContent = "Tujuan: " + CFG.ownerName + " (+" + CFG.ownerWhatsApp + ") — nomor contoh di demo ini.";
    $("#sendWa").href = "https://wa.me/" + CFG.ownerWhatsApp + "?text=" + encodeURIComponent(text);
  }
  $("#copyReport").addEventListener("click", function () {
    var text = reportText();
    function done() { toast("Teks laporan tersalin — tinggal tempel di WhatsApp."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  });
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    ta.remove();
  }

  /* ---------- render: tim ---------- */
  function renderTim() {
    $("#shiftSelect").innerHTML = Object.keys(CFG.shifts).map(function (k) {
      var sh = CFG.shifts[k];
      return '<option value="' + k + '">' + sh.label + " (" + sh.start + "–" + sh.end + ")</option>";
    }).join("");
    var emps = state.employees;
    $("#teamCount").textContent = "(" + activeEmps().length + " aktif dari " + emps.length + ")";
    $("#teamList").innerHTML = emps.map(function (e) {
      return '<li class="' + (e.active ? "" : "inactive") + '">' +
        '<span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
        '<span class="grow"><b>' + esc(e.name) + "</b><small>" + esc(e.role) + " · Shift " +
        CFG.shifts[e.shift].label + " · PIN ••••</small></span>" +
        '<button class="switch-btn' + (e.active ? "" : " off") + '" data-toggle="' + e.id + '">' +
        (e.active ? "Aktif" : "Nonaktif") + "</button></li>";
    }).join("");
    $$("#teamList [data-toggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        var e = empById(b.dataset.toggle);
        e.active = !e.active;
        save(); renderAll();
        toast(e.active ? "<b>" + esc(e.name) + "</b> diaktifkan lagi." :
          "<b>" + esc(e.name) + "</b> dinonaktifkan — tidak tampil di halaman absen.");
      });
    });
  }
  $("#addEmpForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var f = ev.target, err = $("#addEmpError");
    var name = f.name.value.trim(), role = f.role.value.trim(),
        pin = f.pin.value.trim(), phone = f.phone.value.replace(/[^0-9]/g, "");
    function fail(msg) { err.textContent = msg; err.classList.remove("hidden"); }
    err.classList.add("hidden");
    if (name.length < 3) return fail("Nama karyawan minimal 3 huruf.");
    if (!role) return fail("Jabatan wajib diisi.");
    if (!/^[0-9]{4}$/.test(pin)) return fail("PIN harus tepat 4 digit angka.");
    if (phone && !/^62[0-9]{8,13}$/.test(phone)) return fail("Nomor WhatsApp harus format 62… (cth. 6281234567890).");
    if (state.employees.some(function (e) { return e.name.toLowerCase() === name.toLowerCase() && e.active; }))
      return fail("Nama itu sudah ada di tim aktif.");
    state.employees.push({
      id: "e" + Date.now(), name: name, role: role, shift: f.shift.value, pin: pin,
      phone: phone, active: true, hue: HUES[state.employees.length % HUES.length]
    });
    save(); f.reset(); renderAll();
    toast("<b>" + esc(name) + "</b> ditambahkan ke tim — langsung bisa check-in pakai PIN-nya.");
  });
  $("#resetDemo").addEventListener("click", function () {
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    state = seed();
    renderAll();
    toast("Data demo diatur ulang ke tim contoh awal.");
  });

  /* ---------- paket ---------- */
  function renderPaket() {
    var msg = encodeURIComponent("Halo DoneForFlow, saya mau tanya paket Absensi & Laporan Tim " +
      "(setup Rp499rb + Rp199rb/bln). Bisnis saya: … Jumlah karyawan: …");
    $("#ctaWa").href = "https://wa.me/" + CFG.salesWhatsApp + "?text=" + msg;
  }

  /* ---------- init ---------- */
  function renderAll() {
    renderAbsen(); renderOwner(); renderRekap(); renderLaporan(); renderTim(); renderPaket();
  }
  $("#brandName").textContent = CFG.brand;
  $("#brandKind").textContent = CFG.brandKind;
  $("#outletChip").textContent = CFG.outlet + " · absensi karyawan";
  tickClock();
  setInterval(tickClock, 1000);
  renderAll();
})();
