/* Absensi & Laporan Tim — DoneForFlow (backend nyata).
   Semua data dari server per klien (SQLite); Tidak ada penyimpanan data di browser.
   PIN karyawan diverifikasi server; dashboard/rekap/laporan/tim terkunci login owner. */
(function () {
  "use strict";
  var OWNER_VIEWS = ["owner", "rekap", "laporan", "tim"];
  var boot = null;            // /api/bootstrap
  var ownerAuthed = false;
  var currentView = "absen";
  var pendingView = "owner";
  var shiftFilter = "semua";
  var period = "7";
  var range = null; // {from,to} rentang tanggal kustom rekap
  var modalEmp = null, pinBuffer = "", pinToken = null, modalToday = null;
  var reportData = null;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join("").toUpperCase();
  }
  function toMin(hm) { var p = hm.split(":"); return (+p[0]) * 60 + (+p[1]); }
  function fmtHours(min) {
    if (!min) return "0 jam";
    var h = Math.floor(min / 60), m = min % 60;
    return h + " jam" + (m ? " " + m + " mnt" : "");
  }
  function fmtDay(dateKey) {
    return new Date(dateKey + "T12:00:00Z").toLocaleDateString("id-ID",
      { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  }

  async function api(path, opts) {
    opts = opts || {};
    var res = await fetch(path, {
      method: opts.method || "GET",
      headers: Object.assign({ "Content-Type": "application/json" },
        opts.token ? { Authorization: "Bearer " + opts.token } : {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      var err = new Error((data && data.error && data.error.message) || "Server bermasalah. Coba lagi ya.");
      err.status = res.status; err.code = data && data.error && data.error.code;
      throw err;
    }
    return data;
  }

  var toastTimer = null;
  function toast(html) {
    var t = $("#toast");
    t.innerHTML = html;
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add("hidden"); }, 4200);
  }

  /* ---------- navigasi + gate owner ---------- */
  function showView(view) {
    if (OWNER_VIEWS.indexOf(view) >= 0 && !ownerAuthed) {
      pendingView = view;
      view = "login";
    }
    currentView = view;
    $$(".view").forEach(function (v) { v.classList.add("hidden"); });
    var el = $("#view-" + view);
    if (el) el.classList.remove("hidden");
    $$("[data-view]").forEach(function (b) {
      b.classList.toggle("on", b.dataset.view === view ||
        (view === "login" && b.dataset.view === pendingView));
    });
    window.scrollTo({ top: 0 });
    renderCurrent();
  }
  $$("[data-view]").forEach(function (b) {
    b.addEventListener("click", function () { showView(b.dataset.view); });
  });
  $$("[data-nav]").forEach(function (b) {
    b.addEventListener("click", function (ev) { ev.preventDefault(); showView(b.dataset.nav); });
  });

  function renderCurrent() {
    if (!boot) return;
    if (currentView === "absen") renderAbsen();
    else if (currentView === "owner") renderOwner();
    else if (currentView === "rekap") renderRekap();
    else if (currentView === "laporan") renderLaporan();
    else if (currentView === "tim") renderTim();
    else if (currentView === "paket") renderPaket();
  }
  function ownerError(e) {
    if (e.status === 401) { ownerAuthed = false; syncAuthUi(); showView(pendingView); }
    else toast(esc(e.message));
  }

  /* ---------- bootstrap ---------- */
  async function loadBootstrap() {
    boot = await api("/api/bootstrap");
    ownerAuthed = !!boot.owner_authenticated;
    $("#brandName").textContent = boot.brand;
    $("#brandKind").textContent = boot.brand_kind || "Absensi karyawan";
    $("#outletChip").textContent = boot.outlet + " · absensi karyawan";
    var banner = $("#demoBanner");
    if (boot.demo) {
      banner.innerHTML = "DEMO TEMPLATE — nama bisnis, karyawan, dan nomor WhatsApp adalah contoh. " +
        "Coba check-in-nya (PIN demo <b>1234</b>); data tersimpan di server demo, bukan di browser kamu.";
      banner.classList.remove("hidden");
      $("#pinHint").classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
      $("#pinHint").classList.add("hidden");
    }
    $("#resetDemo").classList.toggle("hidden", !boot.demo);
    syncAuthUi();
    tickClock();
  }
  function syncAuthUi() {
    $("#logoutBtn").classList.toggle("hidden", !ownerAuthed);
  }

  /* ---------- jam (timezone bisnis dari server) ---------- */
  function tzNow() {
    var parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: boot ? boot.timezone : "Asia/Jakarta",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date());
    var o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return o;
  }
  function tickClock() {
    if (!boot) return;
    var o = tzNow();
    var dateLabel = new Date().toLocaleDateString("id-ID", {
      timeZone: boot.timezone, weekday: "long", day: "numeric", month: "long", year: "numeric",
    });
    $("#clockDate").textContent = dateLabel;
    try {
      var tz = new Intl.DateTimeFormat("id-ID", { timeZone: boot.timezone, timeZoneName: "long" })
        .formatToParts(new Date()).filter(function (p) { return p.type === "timeZoneName"; })[0];
      if (tz) $("#clockNote").textContent = tz.value;
    } catch (e) {}
    $("#clockTime").textContent = o.hour + ":" + o.minute + ":" + o.second;
    var h = +o.hour;
    $("#greeting").textContent = h < 11 ? "Selamat pagi, tim!" : h < 15 ? "Selamat siang, tim!" :
      h < 19 ? "Selamat sore, tim!" : "Selamat malam, tim!";
    var nowMin = h * 60 + (+o.minute);
    var label = "Di luar jam shift — absensi tetap bisa dicatat.";
    var pct = 0;
    Object.keys(boot.shifts).forEach(function (k) {
      var sh = boot.shifts[k];
      if (nowMin >= toMin(sh.start) && nowMin <= toMin(sh.end)) {
        pct = Math.round((nowMin - toMin(sh.start)) / (toMin(sh.end) - toMin(sh.start)) * 100);
        label = "Shift " + sh.label + " berjalan · " + sh.start + "–" + sh.end + " · " + pct + "%";
      }
    });
    $("#clockBarFill").style.width = pct + "%";
    $("#clockShift").textContent = label;
  }

  /* ---------- absen ---------- */
  $$("[data-shift-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      shiftFilter = b.dataset.shiftFilter;
      $$("[data-shift-filter]").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderAbsen();
    });
  });
  function renderAbsen() {
    var st = boot.stats;
    $("#heroStats").innerHTML =
      '<div class="stat"><b>' + st.hadir + "/" + st.total + '</b><span>sudah hadir</span></div>' +
      '<div class="stat"><b>' + st.terlambat + '</b><span>terlambat</span></div>' +
      '<div class="stat"><b>' + st.belum + '</b><span>belum check-in</span></div>' +
      '<div class="stat"><b>' + st.izin_sakit + '</b><span>izin / sakit / cuti</span></div>';
    var emps = boot.employees.filter(function (e) {
      return shiftFilter === "semua" || e.shift === shiftFilter;
    });
    $("#empGrid").innerHTML = emps.length ? emps.map(function (e) {
      var sh = boot.shifts[e.shift], s = e.today;
      return '<button class="emp-card" data-emp="' + e.id + '" aria-label="Absen ' + esc(e.name) + '">' +
        '<span class="emp-top"><span class="avatar" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
        '<span><span class="emp-name">' + esc(e.name) + '</span><br><span class="emp-role">' +
        esc(e.role) + " · Shift " + sh.label + "</span></span></span>" +
        '<span class="emp-meta"><span class="pill ' + s.key + '">' + esc(s.label) + "</span>" +
        '<span class="emp-time">' + sh.start + "–" + sh.end + "</span></span></button>";
    }).join("") : '<p class="empty">Tidak ada karyawan aktif di shift ini.</p>';
    $$("#empGrid [data-emp]").forEach(function (card) {
      card.addEventListener("click", function () { openModal(card.dataset.emp); });
    });
  }

  /* ---------- modal PIN (verifikasi server) ---------- */
  function openModal(empId) {
    modalEmp = boot.employees.filter(function (e) { return e.id === empId; })[0];
    if (!modalEmp) return;
    pinBuffer = ""; pinToken = null; modalToday = modalEmp.today;
    $("#pinError").classList.add("hidden");
    $("#pinBlock").classList.remove("hidden");
    $("#actionBlock").classList.add("hidden");
    $("#actionNote").value = "";
    var av = $("#modalAvatar");
    av.textContent = initials(modalEmp.name);
    av.style.setProperty("--h", modalEmp.hue);
    $("#modalName").textContent = modalEmp.name;
    var sh = boot.shifts[modalEmp.shift];
    $("#modalMeta").textContent = modalEmp.role + " · Shift " + sh.label + " " + sh.start + "–" + sh.end;
    renderModalStatus();
    renderPinDots();
    $("#modalBackdrop").classList.remove("hidden");
  }
  function renderModalStatus() {
    var s = modalToday;
    $("#modalStatus").innerHTML = '<span class="pill ' + s.key + '">' + esc(s.label) + "</span>" +
      (s.record && s.record.note ? ' <span class="sub">“' + esc(s.record.note) + "”</span>" : "");
  }
  function closeModal() { $("#modalBackdrop").classList.add("hidden"); modalEmp = null; pinToken = null; }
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
  var pinBusy = false;
  async function pressDigit(d) {
    if (pinBusy) return;
    if (d === "clear") pinBuffer = "";
    else if (d === "back") pinBuffer = pinBuffer.slice(0, -1);
    else if (pinBuffer.length < 6) pinBuffer += d;
    renderPinDots();
    // PIN demo/produksi 4 digit: verifikasi otomatis di 4 digit.
    if (pinBuffer.length === 4) {
      pinBusy = true;
      try {
        var out = await api("/api/attendance/pin", { method: "POST",
          body: { employee_id: modalEmp.id, pin: pinBuffer } });
        pinToken = out.token;
        modalToday = out.today;
        renderModalStatus();
        $("#pinError").classList.add("hidden");
        $("#pinBlock").classList.add("hidden");
        $("#actionBlock").classList.remove("hidden");
        renderActions();
      } catch (e) {
        var errEl = $("#pinError");
        errEl.textContent = e.message;
        errEl.classList.remove("hidden");
        pinBuffer = "";
        setTimeout(renderPinDots, 250);
      } finally { pinBusy = false; }
    }
  }
  $$("#pinPad button").forEach(function (b) {
    b.addEventListener("click", function () { pressDigit(b.dataset.digit); });
  });

  function renderActions() {
    var s = modalToday, now = boot.now_hm, html = "";
    if (!s.record) {
      html += '<button class="action-btn in" data-action="in">Check-in sekarang <small>' + now + "</small></button>" +
        '<button class="action-btn leave" data-action="izin">Izin hari ini <small>kabari owner</small></button>' +
        '<button class="action-btn sick" data-action="sakit">Sakit hari ini <small>semoga lekas sembuh</small></button>' +
        '<button class="action-btn cuti" data-action="cuti">Cuti hari ini <small>sudah disetujui owner</small></button>';
    } else if (s.record.status === "hadir" && !s.record.check_out) {
      html += '<button class="action-btn out" data-action="out">Check-out / pulang <small>' + now + "</small></button>" +
        '<p class="sub" style="margin:0">Sudah check-in pukul ' + s.record.check_in +
        (s.key === "telat" ? " (terlambat " + s.record.late_min + " menit)" : " (tepat waktu)") + ".</p>";
    } else {
      html += '<p class="sub" style="margin:0">Absensi hari ini sudah lengkap: ' + esc(s.label) +
        ". Kalau ada yang keliru, hubungi supervisor/owner untuk koreksi.</p>";
    }
    $("#actionGrid").innerHTML = html;
    $$("#actionGrid [data-action]").forEach(function (b) {
      b.addEventListener("click", function () { doAction(b.dataset.action); });
    });
  }
  function getGeo() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        function (pos) { resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }); },
        function () { resolve(null); },
        { timeout: 4000, maximumAge: 60000 });
    });
  }
  async function doAction(action) {
    try {
      var geo = null, geoWanted = (action === "in" || action === "out") && $("#geoToggle").checked;
      if (geoWanted) geo = await getGeo();
      var out = await api("/api/attendance/action", { method: "POST", token: pinToken,
        body: { action: action, note: $("#actionNote").value.trim(), geo: geo } });
      toast(esc(out.message) + (geo ? " 📍 Lokasi terlampir." :
        geoWanted ? " (Lokasi tidak terlampir — izin lokasi mati/ditolak.)" : ""));
      closeModal();
      await loadBootstrap();
      renderCurrent();
    } catch (e) { toast(esc(e.message)); }
  }

  /* ---------- login owner ---------- */
  $("#loginForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var err = $("#loginError");
    err.classList.add("hidden");
    try {
      await api("/api/owner/login", { method: "POST",
        body: { password: $("#loginPassword").value } });
      $("#loginPassword").value = "";
      ownerAuthed = true;
      syncAuthUi();
      toast("Selamat datang, owner. Dashboard terbuka.");
      showView(pendingView);
    } catch (e) {
      err.textContent = e.message;
      err.classList.remove("hidden");
    }
  });
  $("#logoutBtn").addEventListener("click", async function () {
    try { await api("/api/owner/logout", { method: "POST", body: {} }); } catch (e) {}
    ownerAuthed = false;
    syncAuthUi();
    toast("Sudah logout. Dashboard owner terkunci lagi.");
    showView("absen");
  });

  /* ---------- dashboard owner ---------- */
  async function renderOwner() {
    try {
      var d = await api("/api/owner/dashboard");
      var k = d.kpi;
      var pct = k.total ? Math.round(k.hadir / k.total * 100) : 0;
      $("#ownerSub").textContent = "Ringkasan hari ini · " + d.outlet + " (data server, sinkron semua perangkat).";
      $("#kpiGrid").innerHTML =
        '<div class="kpi accent"><b>' + k.hadir + "/" + k.total + '</b><span>hadir hari ini</span>' +
          '<p class="kpi-note">' + pct + "% dari tim aktif sudah masuk</p></div>" +
        '<div class="kpi"><b>' + k.terlambat + '</b><span>terlambat</span>' +
          '<p class="kpi-note">lebih dari toleransi ' + d.tolerance_min + " menit</p></div>" +
        '<div class="kpi"><b>' + k.belum + '</b><span>belum check-in</span>' +
          '<p class="kpi-note">termasuk yang shift-nya belum mulai</p></div>' +
        '<div class="kpi"><b>' + fmtHours(k.work_minutes) + '</b><span>jam kerja tercatat</span>' +
          '<p class="kpi-note">' + k.pulang + " orang sudah check-out</p></div>";
      $("#weekBars").innerHTML = d.week.map(function (w) {
        return '<div class="bar-col' + (w.is_today ? " today" : "") + '">' +
          '<span class="bar-val">' + w.pct + '%</span>' +
          '<div class="bar-track"><div class="bar-fill" style="height:' + w.pct + '%"></div></div>' +
          '<span class="bar-day">' + (w.is_today ? "Hari ini" :
            new Date(w.date + "T12:00:00Z").toLocaleDateString("id-ID", { timeZone: "UTC", weekday: "short" })) +
          "</span></div>";
      }).join("");
      $("#missingList").innerHTML = d.missing.length ? d.missing.map(function (e) {
        var msg = encodeURIComponent("Halo " + e.name.split(" ")[0] + ", mengingatkan check-in shift " +
          e.shift_label + " (" + e.shift_start + ") di " + boot.brand + " ya. Terima kasih!");
        var wa = e.phone ? '<a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/' +
          e.phone + "?text=" + msg + '">Ingatkan via WA</a>' : "";
        return '<li><span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
          '<span class="grow"><b>' + esc(e.name) + "</b><small>" + esc(e.role) + " · Shift " +
          e.shift_label + " mulai " + e.shift_start + "</small></span>" + wa + "</li>";
      }).join("") : '<li class="empty">Semua karyawan aktif sudah tercatat hari ini. 🎉</li>';
      $("#activityList").innerHTML = d.activity.map(function (r) {
        var what = r.status !== "hadir" ? ({ sakit: "Sakit", cuti: "Cuti", izin: "Izin" }[r.status] || r.status) :
          r.check_out ? "Pulang " + r.check_out + " (masuk " + r.check_in + ")" :
          "Check-in " + r.check_in + (r.late_min > boot.tolerance_min ? " · terlambat " + r.late_min + " mnt" : "");
        var loc = r.in_location || r.out_location;
        var locLink = loc ? ' <a target="_blank" rel="noopener" href="https://www.google.com/maps?q=' +
          loc.lat + "," + loc.lng + '">📍 lokasi</a>' : "";
        return '<li><span class="avatar sm" style="--h:' + r.hue + '">' + initials(r.name) + "</span>" +
          '<span class="grow"><b>' + esc(r.name) + "</b><small>" + esc(what) + locLink + "</small></span>" +
          '<span class="sub">' + (r.date === boot.today ? "Hari ini" : fmtDay(r.date)) + "</span></li>";
      }).join("") || '<li class="empty">Belum ada aktivitas absensi.</li>';
    } catch (e) { ownerError(e); }
  }

  /* ---------- rekap ---------- */
  $$("[data-period]").forEach(function (b) {
    b.addEventListener("click", function () {
      period = b.dataset.period; range = null;
      $$("[data-period]").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderRekap();
    });
  });
  function rekapQuery() {
    return range ? "from=" + range.from + "&to=" + range.to
      : "period=" + encodeURIComponent(period);
  }
  async function renderRekap() {
    try {
      var r = await api("/api/owner/rekap?" + rekapQuery());
      $("#rekapTable tbody").innerHTML = r.rows.map(function (row) {
        return "<tr><td><b>" + esc(row.employee.name) + "</b><br><small class=\"sub\">" +
          esc(row.employee.role) + "</small></td>" +
          "<td>" + boot.shifts[row.employee.shift].label + "</td>" +
          '<td class="num">' + row.hadir + "</td><td>" + row.terlambat + "× (" + row.late_minutes + " mnt)</td><td>" +
          row.izin + "</td><td>" + row.sakit + "</td><td>" + row.cuti + "</td><td>" + row.tanpa_catatan + "</td>" +
          '<td class="num">' + fmtHours(row.work_minutes) + "</td><td>" + fmtHours(row.overtime_minutes) + "</td><td>" +
          (row.avg_check_in || "—") + "</td></tr>";
      }).join("");
      $("#rekapNote").textContent = "Periode " + r.label + " (" + r.from + " s.d. " + r.to +
        ", " + r.days + " hari kalender). Lembur = jam kerja di atas durasi shift (belum potong istirahat). " +
        "Tanpa catatan termasuk hari libur/tutup outlet.";
      $("#todayList").innerHTML = r.today_detail.map(function (row) {
        var e = row.employee, s = row;
        var detail = s.record && s.record.check_in
          ? "Masuk " + s.record.check_in + (s.record.check_out
            ? " · Pulang " + s.record.check_out + " · " + fmtHours(s.record.work_minutes)
            : " · masih bekerja")
          : s.record && s.record.note ? esc(s.record.note)
          : "Shift " + boot.shifts[e.shift].label + " " + boot.shifts[e.shift].start;
        var loc = s.record && (s.record.in_location || s.record.out_location);
        if (loc) detail += ' · <a target="_blank" rel="noopener" href="https://www.google.com/maps?q=' +
          loc.lat + "," + loc.lng + '">📍 lokasi</a>';
        return '<li><span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
          '<span class="grow"><b>' + esc(e.name) + "</b><small>" + detail + "</small></span>" +
          '<span class="pill ' + s.key + '">' + esc(s.label) + "</span></li>";
      }).join("");
      $("#correctEmp").innerHTML = boot.employees.map(function (e) {
        return '<option value="' + e.id + '">' + esc(e.name) + " (" + esc(e.role) + ")</option>";
      }).join("");
      var cf = $("#correctForm");
      if (!cf.date.value) cf.date.value = boot.today;
      renderAudit();
    } catch (e) { ownerError(e); }
  }
  $("#exportCsv").addEventListener("click", function () {
    window.location.href = "/api/owner/export.csv?" + rekapQuery();
    toast("CSV rekap diunduh dari server — siap dibuka di Excel/Google Sheets.");
  });

  $("#rangeForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var f = ev.target;
    if (!f.from.value || !f.to.value || f.from.value > f.to.value) {
      toast("Rentang tanggal tidak valid — tanggal awal harus sebelum/sama dengan tanggal akhir.");
      return;
    }
    range = { from: f.from.value, to: f.to.value };
    $$("[data-period]").forEach(function (x) { x.classList.remove("on"); });
    renderRekap();
  });

  /* koreksi absensi beralasan + riwayat audit */
  async function renderAudit() {
    try {
      var d = await api("/api/owner/audit?limit=30");
      $("#auditList").innerHTML = d.audit.length ? d.audit.map(function (a) {
        var when = new Date(a.at).toLocaleString("id-ID", { timeZone: boot.timezone,
          day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
        var label = { "attendance.correct": "Koreksi absensi", "owner.login": "Login owner",
          "owner.login.failed": "Login owner gagal", "attendance.in": "Check-in",
          "attendance.out": "Check-out", "attendance.izin": "Izin", "attendance.sakit": "Sakit",
          "attendance.cuti": "Cuti", "attendance.pin.failed": "PIN salah",
          "employee.create": "Karyawan ditambah", "employee.update": "Karyawan diubah",
          "employee.pin_reset": "PIN direset", "employee.activate": "Karyawan diaktifkan",
          "employee.deactivate": "Karyawan dinonaktifkan", "settings.update": "Pengaturan shift diubah",
          "export.csv": "Ekspor CSV", "export.json": "Ekspor data",
          "event.attendance.daily.created": "Event laporan harian", "demo.reset": "Reset demo"
        }[a.action] || a.action;
        return '<li><span class="grow"><b>' + esc(label) + '</b><small>' +
          esc(a.actor) + " · " + when + (a.detail ? " · " + esc(a.detail) : "") + "</small></span></li>";
      }).join("") : '<li class="empty">Belum ada aktivitas tercatat.</li>';
    } catch (e) { /* audit gagal dimuat tidak menghalangi rekap */ }
  }
  $("#correctForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var f = ev.target, err = $("#correctError");
    err.classList.add("hidden");
    try {
      var out = await api("/api/owner/attendance/correct", { method: "POST", body: {
        employee_id: f.employee_id.value, date: f.date.value, status: f.status.value,
        check_in: f.check_in.value || null, check_out: f.check_out.value || null,
        note: f.note.value.trim(),
      } });
      toast("Koreksi tersimpan & tercatat di audit.");
      f.note.value = "";
      await loadBootstrap(); renderRekap(); renderAudit();
    } catch (e) {
      err.textContent = e.message;
      err.classList.remove("hidden");
    }
  });

  /* ---------- laporan ---------- */
  async function renderLaporan() {
    try {
      reportData = await api("/api/owner/report");
      $("#reportPreview").innerHTML = esc(reportData.text)
        .replace(/\*([^*]+)\*/g, "<b>$1</b>").replace(/_([^_]+)_/g, "<i>$1</i>");
      $("#waBrand").textContent = boot.brand;
      $("#reportMeta").textContent = "Tujuan: " + reportData.owner_name + " (+" +
        reportData.owner_whatsapp + ")" + (reportData.demo ? " — nomor contoh di demo ini." : ".");
      $("#sendWa").href = "https://wa.me/" + reportData.owner_whatsapp +
        "?text=" + encodeURIComponent(reportData.text);
    } catch (e) { ownerError(e); }
  }
  $("#copyReport").addEventListener("click", function () {
    if (!reportData) return;
    var text = reportData.text;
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

  /* ---------- kelola tim ---------- */
  async function renderTim() {
    try {
      var d = await api("/api/owner/employees");
      $("#shiftSelect").innerHTML = Object.keys(boot.shifts).map(function (k) {
        var sh = boot.shifts[k];
        return '<option value="' + k + '">' + sh.label + " (" + sh.start + "–" + sh.end + ")</option>";
      }).join("");
      $("#shiftFields").innerHTML = Object.keys(boot.shifts).map(function (k) {
        var sh = boot.shifts[k];
        return '<div class="shift-row" data-shift-key="' + k + '">' +
          '<label>Nama shift<input name="label" value="' + esc(sh.label) + '"></label>' +
          '<label>Mulai<input name="start" type="time" value="' + sh.start + '"></label>' +
          '<label>Selesai<input name="end" type="time" value="' + sh.end + '"></label></div>';
      }).join("");
      $("#shiftForm").toleranceMin.value = boot.tolerance_min;
      var active = d.employees.filter(function (e) { return e.active; }).length;
      $("#teamCount").textContent = "(" + active + " aktif dari " + d.employees.length + ")";
      $("#teamList").innerHTML = d.employees.map(function (e) {
        return '<li class="' + (e.active ? "" : "inactive") + '">' +
          '<span class="avatar sm" style="--h:' + e.hue + '">' + initials(e.name) + "</span>" +
          '<span class="grow"><b>' + esc(e.name) + "</b><small>" + esc(e.role) + " · Shift " +
          boot.shifts[e.shift].label + " · PIN tersimpan ter-hash di server</small></span>" +
          '<button class="switch-btn" data-pin="' + e.id + '" data-name="' + esc(e.name) + '">Reset PIN</button>' +
          '<button class="switch-btn' + (e.active ? "" : " off") + '" data-toggle="' + e.id + '">' +
          (e.active ? "Aktif" : "Nonaktif") + "</button></li>";
      }).join("");
      $$("#teamList [data-toggle]").forEach(function (b) {
        b.addEventListener("click", async function () {
          var emp = d.employees.filter(function (x) { return x.id === b.dataset.toggle; })[0];
          try {
            await api("/api/owner/employees/" + emp.id, { method: "PATCH", body: { active: !emp.active } });
            toast(emp.active ? "<b>" + esc(emp.name) + "</b> dinonaktifkan — tidak tampil di halaman absen."
              : "<b>" + esc(emp.name) + "</b> diaktifkan lagi.");
            await loadBootstrap(); renderTim();
          } catch (e) { ownerError(e); }
        });
      });
      $$("#teamList [data-pin]").forEach(function (b) {
        b.addEventListener("click", async function () {
          var pin = window.prompt("PIN baru untuk " + b.dataset.name + " (tepat 4 digit angka):");
          if (pin === null) return;
          try {
            await api("/api/owner/employees/" + b.dataset.pin, { method: "PATCH", body: { pin: pin.trim() } });
            toast("PIN <b>" + esc(b.dataset.name) + "</b> diganti. Sampaikan PIN baru secara pribadi ya.");
          } catch (e) { toast(esc(e.message)); }
        });
      });
    } catch (e) { ownerError(e); }
  }
  $("#addEmpForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var f = ev.target, err = $("#addEmpError");
    err.classList.add("hidden");
    try {
      var out = await api("/api/owner/employees", { method: "POST", body: {
        name: f.name.value.trim(), role: f.role.value.trim(), shift: f.shift.value,
        pin: f.pin.value.trim(), phone: f.phone.value.trim(),
      } });
      f.reset();
      toast("<b>" + esc(out.employee.name) + "</b> ditambahkan ke tim — langsung bisa check-in pakai PIN-nya.");
      await loadBootstrap(); renderTim();
    } catch (e) {
      err.textContent = e.message;
      err.classList.remove("hidden");
    }
  });
  $("#shiftForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var f = ev.target, err = $("#shiftError");
    err.classList.add("hidden");
    var shifts = {};
    $$("#shiftFields [data-shift-key]").forEach(function (row) {
      shifts[row.dataset.shiftKey] = {
        label: row.querySelector('[name="label"]').value.trim(),
        start: row.querySelector('[name="start"]').value,
        end: row.querySelector('[name="end"]').value,
      };
    });
    try {
      await api("/api/owner/settings", { method: "PUT", body: {
        toleranceMin: +f.toleranceMin.value, shifts: shifts } });
      toast("Jam shift & toleransi tersimpan — berlaku untuk check-in berikutnya.");
      await loadBootstrap(); renderTim();
    } catch (e) {
      err.textContent = e.message;
      err.classList.remove("hidden");
    }
  });
  $("#resetDemo").addEventListener("click", async function () {
    try {
      await api("/api/owner/demo/reset", { method: "POST", body: {} });
      await loadBootstrap(); renderTim();
      toast("Data demo diatur ulang ke tim contoh awal (di server).");
    } catch (e) { ownerError(e); }
  });

  /* ---------- paket ---------- */
  function renderPaket() {
    var msg = encodeURIComponent("Halo DoneForFlow, saya mau tanya paket Absensi & Laporan Tim " +
      "(setup Rp499rb + Rp199rb/bln). Bisnis saya: … Jumlah karyawan: …");
    $("#ctaWa").href = "https://wa.me/" + boot.sales_whatsapp + "?text=" + msg;
  }

  /* ---------- init ---------- */
  (async function init() {
    try {
      await loadBootstrap();
    } catch (e) {
      toast("Tidak bisa terhubung ke server absensi. Muat ulang halaman ya.");
      return;
    }
    setInterval(tickClock, 1000);
    setInterval(async function () { // sinkron antar perangkat
      try { await loadBootstrap(); if (currentView === "absen") renderAbsen(); } catch (e) {}
    }, 60000);
    renderAbsen();
  })();
})();
