(function () {
  "use strict";
  /* ---------- util ---------- */
  var $ = function (s) {
    return document.querySelector(s);
  };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[c];
    });
  };
  var pad = function (n) {
    return n < 10 ? "0" + n : "" + n;
  };
  var today = function () {
    return serverNow().date;
  };
  var fmtDate = function (s) {
    var p = String(s).slice(0, 10).split("-");
    return new Date(+p[0], +p[1] - 1, +p[2], 12).toLocaleDateString("id-ID", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };
  var hm = function (m) {
    return pad(Math.floor(m / 60)) + ":" + pad(m % 60);
  };
  var jam = function (a, b) {
    return hm(a) + "–" + hm(b);
  };
  var toMin = function (t) {
    var m = /^(\d{2}):(\d{2})$/.exec(t || "");
    return m ? +m[1] * 60 + +m[2] : null;
  };
  var HARI = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  var isoDay = function (s) {
    var p = s.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2], 12).getDay() || 7;
  };
  var addDays = function (n) {
    var p = today().split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2], 12);
    d.setDate(d.getDate() + n);
    return (
      d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
    );
  };
  var dayText = function (days) {
    if (days.length === 7) return "Setiap hari";
    if (days === "12345") return "Sen–Jum";
    if (days === "123456") return "Sen–Sab";
    return days
      .split("")
      .map(function (d) {
        return HARI[d - 1];
      })
      .join(", ");
  };
  var ruleText = function (l) {
    return (
      dayText(l.days) +
      " · " +
      jam(l.open, l.close) +
      (l.maxDur ? " · maks. " + l.maxDur / 60 + " jam" : "") +
      (l.maxAhead ? " · paling jauh " + l.maxAhead + " hari ke depan" : "")
    );
  };
  var STATUS = ["Dosen", "Mahasiswa"];
  // tiga status yang terlihat: Pending, Disetujui, Selesai (akan & berjalan = Disetujui)
  var BST = {
    menunggu: ["warn", "Pending"],
    akan: ["info", "Disetujui"],
    berjalan: ["info", "Disetujui"],
    selesai: ["good", "Selesai"],
  };
  var stGroup = function (b) {
    return b.st === "menunggu" ? "pending" : b.st === "selesai" ? "selesai" : "disetujui";
  };
  var ST_OPTIONS = [
    ["pending", "Pending"],
    ["disetujui", "Disetujui"],
    ["selesai", "Selesai"],
  ];
  var TYPES = ["Komputer", "Proyektor", "Jaringan", "Printer", "Lainnya"];
  var SEV = { Ringan: "good", Sedang: "warn", Berat: "crit" };
  var STAT = { Baru: "crit", Diproses: "warn", Selesai: "good" };
  var ROLE = { admin: "Admin", user: "User" };
  var pill = function (cls, t) {
    return '<span class="pill ' + cls + '"><i></i>' + esc(t) + "</span>";
  };
  var opts = function (list, sel) {
    return list
      .map(function (o) {
        var v = Array.isArray(o) ? o[0] : o,
          t = Array.isArray(o) ? o[1] : o;
        return (
          '<option value="' +
          esc(v) +
          '"' +
          (String(v) === String(sel) ? " selected" : "") +
          ">" +
          esc(t) +
          "</option>"
        );
      })
      .join("");
  };

  var THEME_KEY = "spacelab_theme";
  function currentTheme() {
    var t = document.documentElement.dataset.theme;
    if (t === "dark" || t === "light") return t;
    return window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  var themeAngle = null;
  // piringan terus berputar searah: terang = matahari di atas, gelap = bulan di atas
  function syncThemeBtn(t, animate) {
    var btn = $("#themeToggle");
    if (!btn) return;
    if (themeAngle === null) themeAngle = t === "dark" ? 180 : 0;
    else if (animate) themeAngle += 180;
    btn.style.setProperty("--rot", themeAngle + "deg");
    btn.dataset.mode = t;
    if (animate) btn.classList.add("anim");
    var label =
      t === "dark" ? "Ganti ke mode terang" : "Ganti ke mode gelap";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-pressed", String(t === "dark"));
  }
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try {
      sessionStorage.setItem(THEME_KEY, t);
    } catch (e) {}
    syncThemeBtn(t, true);
  }
  syncThemeBtn(currentTheme(), false);

  /* ---------- state & API ---------- */
  var EMPTY = function () {
    return {
      ver: 0,
      me: null,
      labs: [],
      bookings: [],
      reports: [],
      users: [],
      slots: [],
      jadwal: [],
      maps: [],
      kendala: [],
      now: null,
    };
  };
  var S = EMPTY(),
    me = null,
    syncVer = 0,
    serverClock = null,
    syncTimer = null,
    tickTimer = null,
    syncInFlight = false,
    syncGen = 0,
    syncFailCount = 0,
    rtOffline = false,
    pendingTableSync = false,
    TAB_ID = Math.random().toString(36).slice(2, 10),
    SYNC_CH_KEY = "spacelab_sync_ping";
  var syncBC =
    typeof BroadcastChannel === "function"
      ? new BroadcastChannel("spacelab_sync")
      : null;

  function serverNow() {
    if (!serverClock) {
      var d = new Date();
      return {
        date:
          d.getFullYear() +
          "-" +
          pad(d.getMonth() + 1) +
          "-" +
          pad(d.getDate()),
        min: d.getHours() * 60 + d.getMinutes(),
        sec: d.getSeconds(),
        crossedDay: false,
      };
    }
    var elapsedSec = Math.max(
      0,
      Math.floor((Date.now() - serverClock.atMs) / 1000),
    );
    var totalSec = serverClock.sec + elapsedSec;
    var min = serverClock.min + Math.floor(totalSec / 60);
    var sec = totalSec % 60;
    if (min >= 1440) {
      return {
        date: serverClock.date,
        min: 1439,
        sec: 59,
        crossedDay: true,
      };
    }
    return {
      date: serverClock.date,
      min: min,
      sec: sec,
      crossedDay: false,
    };
  }
  function updateClock(now) {
    if (!now || typeof now.min !== "number") return;
    serverClock = {
      date: String(now.date || ""),
      min: +now.min,
      sec: typeof now.sec === "number" ? +now.sec : 0,
      ts: typeof now.ts === "number" ? +now.ts : 0,
      atMs: Date.now(),
    };
  }
  function broadcastSync(payload) {
    var msg = Object.assign({ tab: TAB_ID, ts: Date.now() }, payload || {});
    if (syncBC) {
      try {
        syncBC.postMessage(msg);
      } catch (e) {}
    }
    try {
      localStorage.setItem(SYNC_CH_KEY, JSON.stringify(msg));
    } catch (e) {}
  }
  // barang bawaan denah; nama & warnanya bisa diubah admin
  var DEFAULT_TYPES = [
    { id: "t1", name: "Komputer", color: "#2563eb" },
    { id: "t2", name: "Meja", color: "#64748b" },
    { id: "t3", name: "Pintu", color: "#d97706" },
    { id: "t4", name: "Papan", color: "#6366f1" },
    { id: "t5", name: "Lainnya", color: "#475569" },
  ];
  var LEGACY_COLOR = {
    pc: "#2563eb",
    desk: "#64748b",
    door: "#d97706",
    board: "#6366f1",
    other: "#475569",
  };
  function cloneTypes(arr) {
    return (arr && arr.length ? arr : DEFAULT_TYPES).map(function (t) {
      return { id: t.id, name: t.name, color: t.color };
    });
  }
  function safeColor(c) {
    return /^#[0-9a-f]{6}$/i.test(c || "") ? c.toLowerCase() : "#475569";
  }
  function inkFor(hex) {
    var r = parseInt(hex.substr(1, 2), 16),
      g = parseInt(hex.substr(3, 2), 16),
      b = parseInt(hex.substr(5, 2), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? "#0f172a" : "#ffffff";
  }
  var ui,
    tblState = {},
    tblRegistry = {},
    mapDraft = {
      lab: "",
      width: 10,
      height: 6,
      items: [],
      types: cloneTypes(),
      kind: "t1",
      loaded: "",
      rows: 4,
      cols: 5,
    };
  function resetUi() {
    tblState = {};
    tblRegistry = {};
    ui = {
      view: "",
      lab: "",
      date: today(),
      tFrom: "",
      tTo: "",
      purpose: "",
      allBook: false,
      jdwLab: 0,
      jdwWeek: 0,
      repStatus: "",
      statRange: "30",
    };
  }
  resetUi();
  var isAdmin = function () {
    return !!me && me.role === "admin";
  };

  function handleUnauthorized(msg) {
    stopSync();
    me = null;
    S = EMPTY();
    syncVer = 0;
    serverClock = null;
    showAuth("login", msg || "Sesi berakhir. Silakan login kembali.");
  }
  var pendingReq = 0;
  function loaderStep(d) {
    pendingReq = Math.max(0, pendingReq + d);
    var b = document.getElementById("topLoader");
    if (b) b.classList.toggle("on", pendingReq > 0);
  }
  function api(method, path, body, query) {
    var headers = { "Content-Type": "application/json" };
    // InfinityFree memblokir metode DELETE, jadi dikirim sebagai POST
    if (method === "DELETE") {
      headers["X-HTTP-Method-Override"] = "DELETE";
      method = "POST";
    }
    var url = "api.php?r=" + encodeURIComponent(path);
    if (query) {
      Object.keys(query).forEach(function (k) {
        if (query[k] !== undefined && query[k] !== null && query[k] !== "") {
          url +=
            "&" +
            encodeURIComponent(k) +
            "=" +
            encodeURIComponent(String(query[k]));
        }
      });
    }
    // cek otomatis (/sync) berjalan diam-diam, tanpa garis biru
    var senyap = path === "/sync";
    if (!senyap) loaderStep(1);
    return fetch(url, {
      method: method,
      headers: headers,
      cache: "no-store",
      body: method === "POST" ? JSON.stringify(body || {}) : undefined,
    }).then(
      function (r0) {
        if (!senyap) loaderStep(-1);
        return r0;
      },
      function (er) {
        if (!senyap) loaderStep(-1);
        throw er;
      },
    ).then(function (res) {
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (data) {
          if (
            res.status === 401 &&
            ["/login", "/register", "/me"].indexOf(path) < 0
          ) {
            handleUnauthorized("Sesi berakhir. Silakan login kembali.");
          }
          if (!res.ok || !data)
            throw new Error(
              (data && data.error) ||
                "Server tidak memberi jawaban yang benar (" + res.status + ").",
            );
          return data;
        });
    });
  }
  function apiForm(path, form) {
    loaderStep(1);
    return fetch("api.php?r=" + encodeURIComponent(path), {
      method: "POST",
      cache: "no-store",
      body: form,
    }).then(
      function (r0) {
        loaderStep(-1);
        return r0;
      },
      function (er) {
        loaderStep(-1);
        throw er;
      },
    ).then(function (res) {
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (data) {
          if (res.status === 401) {
            handleUnauthorized("Sesi berakhir. Silakan login kembali.");
          }
          if (!res.ok || !data)
            throw new Error((data && data.error) || "Upload gagal.");
          return data;
        });
    });
  }
  function applyState(d, opts) {
    opts = opts || {};
    var prev = S,
      prevMe = me;
    if (d.now) updateClock(d.now);
    if (typeof d.ver === "number") syncVer = d.ver;
    if (d.me) me = d.me;
    S = Object.assign(EMPTY(), d);
    var roleChanged = !!(prevMe && me && prevMe.role !== me.role);
    var hasPrev = !!(prev && prev.ver);
    if (opts.silent && hasPrev) {
      var alerts = diffState(prev, S, prevMe);
      if (roleChanged) {
        alerts.unshift({
          msg: "Peran akun Anda diubah menjadi " + (ROLE[me.role] || me.role) + ".",
          tone: "info",
        });
      }
      if (alerts.length) {
        showRealtimeAlerts(alerts);
      }
    }
    if (opts.silent && !roleChanged) {
      patchView();
    } else {
      render();
    }
    if (!opts.fromBroadcast && syncVer) {
      broadcastSync({ type: "sync", ver: syncVer });
    }
    scheduleTick();
  }
  function refresh(opts) {
    syncGen++;
    var gen = syncGen;
    return api("GET", "/state").then(function (d) {
      if (gen !== syncGen || !me) return;
      applyState(d, opts);
    });
  }
  // kirim perubahan, muat ulang data, tampilkan pesan; hasil null bila gagal
  function act(method, path, body, msg) {
    return api(method, path, body)
      .then(function (r) {
        return refresh({ fromOwnAction: true }).then(function () {
          if (msg) toast(msg);
          return r;
        });
      })
      .catch(function (e) {
        toast(e.message);
        return null;
      });
  }

  /* ---------- bantuan ---------- */
  var labById = function (id) {
    return S.labs.filter(function (l) {
      return l.id === +id;
    })[0];
  };
  var labName = function (id) {
    var l = labById(id);
    return l ? l.name : "-";
  };
  var userById = function (id) {
    return S.users.filter(function (u) {
      return u.id === +id;
    })[0];
  };
  var upcoming = function () {
    return S.bookings.filter(function (b) {
      return b.date >= today();
    });
  };
  var activeCount = function () {
    return S.bookings.filter(function (b) {
      return b.st === "menunggu" || b.st === "akan" || b.st === "berjalan";
    }).length;
  };
  var nowMin = function () {
    return serverNow().min;
  };
  var stTag = function (x) {
    return x.ustatus
      ? '<br><span class="muted small">' + esc(x.ustatus) + "</span>"
      : "";
  };
  var who = function (x) {
    return (
      (isAdmin() && x.uid
        ? '<button class="linkbtn" type="button" data-act="profile" data-id="' +
          x.uid +
          '" title="Lihat detail akun">' +
          esc(x.by) +
          "</button>"
        : esc(x.by)) +
      (x.uid ? "" : ' <span class="muted small">(akun dihapus)</span>') +
      (isAdmin() && x.uid ? stTag(x) : "")
    );
  };
  function toast(msg, tone) {
    var r = $("#toastRoot");
    if (!r) return;
    var el = document.createElement("div");
    el.className = "toast" + (tone ? " toast-" + tone : "");
    el.textContent = msg;
    while (r.children.length >= 3) {
      r.removeChild(r.firstChild);
    }
    r.appendChild(el);
    setTimeout(function () {
      if (el.parentNode === r) r.removeChild(el);
    }, 3600);
  }
  function showRealtimeAlerts(alerts) {
    if (!alerts || !alerts.length) return;
    if (alerts.length > 2) {
      toast(alerts[0].msg + " (+" + (alerts.length - 1) + " pembaruan lain)", alerts[0].tone);
      return;
    }
    alerts.forEach(function (a) {
      toast(a.msg, a.tone);
    });
  }
  function modal(title, html) {
    $("#modalRoot").innerHTML =
      '<div class="scrim" data-act="scrim"><div class="modal" role="dialog" aria-modal="true" style="width:min(520px,100%)"><div class="modal-head"><h2>' +
      esc(title) +
      '</h2><button class="btn sm" type="button" data-act="close">Tutup</button></div>' +
      html +
      "</div></div>";
    var f = $("#modalRoot .modal input, #modalRoot .modal select");
    if (f) f.focus();
  }
  function closeModal() {
    stopQrScanner();
    $("#modalRoot").innerHTML = "";
  }
  function confirmBox(title, text, action, id) {
    modal(
      title,
      "<p>" +
        text +
        '</p><div class="actions"><button class="btn danger" type="button" data-act="' +
        action +
        '" data-id="' +
        id +
        '">Ya, lanjutkan</button><button class="btn" type="button" data-act="close">Batal</button></div>',
    );
  }
  var head = function (t, sub, right) {
    return (
      '<div class="page-head"><div><h1>' +
      t +
      '</h1><p class="sub">' +
      sub +
      "</p></div>" +
      (right || "") +
      "</div>"
    );
  };
  var KPI_ICONS = {
    cal: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    bolt: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
    lab: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    alert: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    clock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  };
  var NAV_ICONS = {
    booking: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    laporan: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    lapor: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    ruang: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    statistik: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    denah: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    akun: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    profil: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  };
  var kpiCard = function (lbl, val, sub, tone, icon) {
    return (
      '<div class="kpi-card' +
      (tone ? " " + tone : "") +
      '"><div class="kpi-body"><div class="kpi-lbl">' +
      esc(lbl) +
      '</div><div class="kpi-val">' +
      esc(val) +
      '</div><div class="kpi-sub">' +
      esc(sub) +
      '</div></div><div class="kpi-ic" aria-hidden="true">' +
      (KPI_ICONS[icon] || KPI_ICONS.lab) +
      "</div></div>"
    );
  };
  var kpiGrid = function (cards) {
    return '<div class="kpi-grid">' + cards.join("") + "</div>";
  };
  function emptyState(title, hint) {
    return (
      '<div class="empty empty-state"><svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 12l9 4 9-4M3 17l9 4 9-4"/></svg><b>' +
      esc(title) +
      "</b>" +
      (hint ? "<span>" + esc(hint) + "</span>" : "") +
      "</div>"
    );
  }
  function getTblState(id) {
    if (!tblState[id]) tblState[id] = { q: "", f1: "", f2: "", page: 1, size: 8 };
    return tblState[id];
  }
  function pagerNums(page, total) {
    if (total <= 7) {
      var a = [];
      for (var i = 1; i <= total; i++) a.push(i);
      return a;
    }
    var out = [1];
    if (page > 3) out.push("...");
    var start = Math.max(2, page - 1),
      end = Math.min(total - 1, page + 1);
    for (var j = start; j <= end; j++) out.push(j);
    if (page < total - 2) out.push("...");
    out.push(total);
    return out;
  }
  function buildTableBodyHtml(id) {
    var cfg = tblRegistry[id];
    if (!cfg) return "";
    var st = getTblState(id),
      lq = (st.q || "").trim().toLowerCase();
    var filtered = cfg.items.filter(function (it) {
      if (st.f1 && String(it.f1 || "") !== st.f1) return false;
      if (st.f2 && String(it.f2 || "") !== st.f2) return false;
      var txt = (it.search || "").toLowerCase();
      if (lq && txt.indexOf(lq) < 0) return false;
      return true;
    });
    cfg._filteredCount = filtered.length;
    if (!cfg.items.length) {
      return emptyState(cfg.empty, "Data akan muncul di sini setelah ada aktivitas.");
    }
    if (!filtered.length) {
      return (
        '<div class="empty">' +
        (cfg.emptyFilter || "Tidak ada data yang cocok dengan pencarian atau filter. Coba kata kunci lain.") +
        "</div>"
      );
    }
    var size = st.size || 8,
      pages = Math.max(1, Math.ceil(filtered.length / size));
    if (st.page > pages) st.page = pages;
    if (st.page < 1) st.page = 1;
    var start = (st.page - 1) * size,
      slice = filtered.slice(start, start + size);
    var headHtml = cfg.cols
      .map(function (c) {
        return "<th>" + c + "</th>";
      })
      .join("");
    var rowsHtml = slice
      .map(function (it) {
        return tr(it.cells);
      })
      .join("");
    var nums = pagerNums(st.page, pages)
      .map(function (n) {
        return n === "..."
          ? '<span class="muted" style="padding:0 4px">…</span>'
          : '<button type="button" class="page-btn' +
              (n === st.page ? " on" : "") +
              '" data-tbl-page="' +
              id +
              '" data-p="' +
              n +
              '">' +
              n +
              "</button>";
      })
      .join("");
    return (
      '<div class="tbl-wrap"><table><thead><tr>' +
      headHtml +
      "</tr></thead><tbody>" +
      rowsHtml +
      '</tbody></table></div><div class="table-foot"><div>Menampilkan <b>' +
      (start + 1) +
      "–" +
      (start + slice.length) +
      "</b> dari <b>" +
      filtered.length +
      '</b> data</div><div class="pager"><span class="page-size"><span>Baris:</span><select data-tbl-size="' +
      id +
      '" aria-label="Jumlah baris per halaman">' +
      opts([5, 8, 15, 25], size) +
      '</select></span><button type="button" class="page-btn" data-tbl-page="' +
      id +
      '" data-p="' +
      (st.page - 1) +
      '"' +
      (st.page <= 1 ? " disabled" : "") +
      '>‹</button>' +
      nums +
      '<button type="button" class="page-btn" data-tbl-page="' +
      id +
      '" data-p="' +
      (st.page + 1) +
      '"' +
      (st.page >= pages ? " disabled" : "") +
      ">›</button></div></div>"
    );
  }
  function renderTableBody(id) {
    var box = $("#tblBody_" + id);
    if (!box) return;
    box.innerHTML = buildTableBodyHtml(id);
    var cnt = $("#tblCount_" + id);
    if (cnt && tblRegistry[id]) cnt.textContent = tblRegistry[id]._filteredCount;
  }
  function proTable(cfg) {
    tblRegistry[cfg.id] = cfg;
    var st = getTblState(cfg.id);
    var f1Html = cfg.filter1
      ? '<select data-tbl-f="' +
        cfg.id +
        '" aria-label="' +
        esc(cfg.filter1.label) +
        '">' +
        opts([["", cfg.filter1.label]].concat(cfg.filter1.options), st.f1) +
        "</select>"
      : "";
    var f2Html = cfg.filter2
      ? '<select data-tbl-f2="' +
        cfg.id +
        '" aria-label="' +
        esc(cfg.filter2.label) +
        '">' +
        opts([["", cfg.filter2.label]].concat(cfg.filter2.options), st.f2) +
        "</select>"
      : "";
    var bodyHtml = buildTableBodyHtml(cfg.id);
    return (
      '<section class="table-card"><div class="table-head"><div class="table-title-wrap"><h2>' +
      esc(cfg.title) +
      '</h2><span class="count-pill" id="tblCount_' +
      cfg.id +
      '">' +
      cfg._filteredCount +
      '</span></div><div class="table-controls"><div class="tbl-search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" data-tbl-q="' +
      cfg.id +
      '" placeholder="Cari di tabel..." value="' +
      esc(st.q) +
      '" aria-label="Cari ' +
      esc(cfg.title) +
      '"></div>' +
      f1Html +
      f2Html +
      '</div></div><div id="tblBody_' +
      cfg.id +
      '">' +
      bodyHtml +
      "</div></section>"
    );
  }
  var tr = function (cells) {
    return (
      "<tr>" +
      cells
        .map(function (c) {
          return "<td>" + c + "</td>";
        })
        .join("") +
      "</tr>"
    );
  };
  // sedang dipakai = sudah cek-in, belum ditandai selesai, dan jamnya belum habis
  var sedangDipakai = function (b) {
    return !!b.cin && !b.fin && !b.noshow && b.st !== "selesai";
  };
  var bookStatus = function (b) {
    if (b.noshow)
      return (
        pill("crit", "Tidak hadir") +
        '<br><span class="muted small">Dibatalkan otomatis (tidak cek-in)</span>'
      );
    var s = BST[sedangDipakai(b) ? "berjalan" : b.st] || BST.akan;
    return (
      pill(s[0], s[1]) +
      (b.fin
        ? '<br><span class="muted small">pukul ' + esc(b.fin) + "</span>"
        : sedangDipakai(b) || b.st === "berjalan"
          ? '<br><span class="muted small">Sedang dipakai</span>'
          : "") +
      cinTag(b)
    );
  };
  // keterangan cek-in di bawah status
  var cinTag = function (b) {
    if (b.st === "menunggu" || b.st === "selesai" || b.fin || b.noshow) {
      return b.cin
        ? '<br><span class="muted small">✓ Cek-in ' + esc(b.cin) + "</span>"
        : "";
    }
    if (b.cin)
      return '<br><span class="cin-ok small">✓ Sudah cek-in ' + esc(b.cin) + "</span>";
    if (b.date === today())
      return (
        '<br><span class="cin-wait small">Cek-in sebelum ' +
        hm(b.from + GRACE) +
        "</span>"
      );
    return "";
  };
  var GRACE = 15;
  var canCheckin = function (b) {
    return (
      b.approval === "disetujui" &&
      !b.fin &&
      !b.noshow &&
      !b.cin &&
      b.date === today() &&
      nowMin() >= b.from - GRACE &&
      nowMin() < b.to
    );
  };
  var issueTag = function (b) {
    return b.issue
      ? '<div style="margin-top:4px">' +
          pill("crit", "Kendala: " + b.issue) +
          "</div>"
      : "";
  };
  var finishBtn = function (b) {
    var title =
      b.st === "menunggu"
        ? "Pending: menunggu persetujuan admin"
        : "Aktif setelah jam mulai";
    return (
      '<button class="btn sm primary" type="button" data-act="finish" data-id="' +
      b.id +
      '"' +
      (b.st === "berjalan" ? "" : ' disabled title="' + title + '"') +
      ">Selesai</button>"
    );
  };
  var bookBtns = function (b) {
    if (b.st === "selesai") return '<span class="muted small">-</span>';
    return (
      '<div class="row-actions">' +
      (canCheckin(b)
        ? '<button class="btn sm primary" type="button" data-act="cekin" data-id="' +
          b.id +
          '" data-lab="' +
          b.lab +
          '">Cek-in</button>'
        : "") +
      (b.cin
        ? ""
        : '<button class="btn sm danger" type="button" data-act="cancel" data-id="' +
          b.id +
          '">Batalkan</button>') +
      finishBtn(b) +
      "</div>"
    );
  };
  var TRASH_ICON =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
  var adminBtns = function (b) {
    if (b.st === "selesai") {
      return (
        '<button class="btn sm danger icon-only" type="button" data-act="delBooking" data-id="' +
        b.id +
        '" title="Hapus booking" aria-label="Hapus booking">' +
        TRASH_ICON +
        "</button>"
      );
    }
    return (
      '<div class="row-actions">' +
      (b.st === "menunggu"
        ? '<button class="btn sm primary" type="button" data-act="approve" data-id="' +
          b.id +
          '">Setujui</button>'
        : "") +
      (canCheckin(b)
        ? '<button class="btn sm" type="button" data-act="cekinAdmin" data-id="' +
          b.id +
          '">Tandai hadir</button>'
        : "") +
      (b.cin
        ? ""
        : '<button class="btn sm danger" type="button" data-act="cancel" data-id="' +
          b.id +
          '">Batalkan</button>') +
      "</div>"
    );
  };

  /* ---------- halaman admin ---------- */
  function adminBookingKpisHtml() {
    var running = S.bookings.filter(sedangDipakai).length;
    var totalCap = S.labs.reduce(function (a, l) {
      return a + (+l.capacity || 0);
    }, 0);
    var newReps = S.reports.filter(function (r) {
      return r.status === "Baru";
    }).length;
    return kpiGrid([
      kpiCard(
        "Booking Hari Ini",
        S.bookings.filter(function (b) {
          return b.date === today() && !b.noshow;
        }).length,
        "Semua booking hari ini",
        "",
        "cal",
      ),
      kpiCard("Sedang Dipakai", running, "Sesi lab aktif saat ini", "good", "bolt"),
      kpiCard(
        "Ruang Lab",
        S.labs.length,
        "Total kapasitas " + totalCap + " kursi",
        "",
        "lab",
      ),
      kpiCard(
        "Laporan Baru",
        newReps,
        "Perlu ditindaklanjuti",
        newReps ? "crit" : "good",
        "alert",
      ),
    ]);
  }
  function buktiLink(path) {
    return path
      ? '<a class="btn sm" target="_blank" rel="noopener" href="' + esc(path) + '">Lihat bukti</a>'
      : '<span class="muted">-</span>';
  }
  function adminBookingsTableCfg() {
    var list = ui.allBook ? S.bookings.slice().reverse() : upcoming();
    return {
      id: "adminBookings",
      title: ui.allBook ? "Semua Riwayat Booking" : "Booking Akan Datang",
      cols: ["Tanggal", "Jam", "Ruang lab", "Pemesan", "Keperluan", "Bukti", "Status", ""],
      filter1: {
        label: "Semua status",
        options: ST_OPTIONS,
      },
      filter2: {
        label: "Semua ruang lab",
        options: S.labs.map(function (l) {
          return [String(l.id), l.name];
        }),
      },
      items: list.map(function (b) {
        var lName = labName(b.lab);
        return {
          f1: stGroup(b),
          f2: String(b.lab),
          search: [fmtDate(b.date), b.date, jam(b.from, b.to), lName, b.by, b.purpose, b.issue].join(" "),
          cells: [
            esc(fmtDate(b.date)),
            '<span class="mono">' + jam(b.from, b.to) + "</span>",
            esc(lName),
            who(b),
            esc(b.purpose),
            buktiLink(b.evidence),
            bookStatus(b) + issueTag(b),
            adminBtns(b),
          ],
        };
      }),
      empty: "Belum ada booking.",
    };
  }
  /* ---------- jadwal lab mingguan ---------- */
  var JDW_WARNA = ["#2563eb", "#d97706", "#059669", "#db2777", "#7c3aed", "#dc2626", "#0891b2", "#4d7c0f"];
  var JDW_HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
  var JDW_PX = 56; // tinggi satu jam (piksel)
  // warna mengikuti urutan id, jadi tidak berubah saat nama lab diganti
  function warnaLab(id) {
    var ids = S.labs
      .map(function (l) {
        return l.id;
      })
      .sort(function (a, b) {
        return a - b;
      });
    return JDW_WARNA[Math.max(0, ids.indexOf(+id)) % JDW_WARNA.length];
  }
  // admin melihat semua detail; user melihat detail booking miliknya, booking orang lain hanya "Terisi"
  function sumberJadwal() {
    if (isAdmin()) return S.bookings;
    var milik = {};
    S.bookings.forEach(function (b) {
      milik[b.id] = b;
    });
    return (S.jadwal || []).map(function (x) {
      return (
        milik[x.id] || {
          id: x.id,
          lab: x.lab,
          date: x.date,
          from: x.from,
          to: x.to,
          st: x.approval === "menunggu" ? "menunggu" : "akan",
          by: x.by || "",
          purpose: x.purpose || "",
        }
      );
    });
  }
  function jadwalHtml() {
    if (!S.labs.length) return "";
    var pilih = ui.jdwLab && labById(ui.jdwLab) ? +ui.jdwLab : 0; // 0 = semua lab
    var geser = ui.jdwWeek || 0;
    var senin = 1 - isoDay(today()) + geser * 7;
    var tgl = [0, 1, 2, 3, 4, 5, 6].map(function (i) {
      return addDays(senin + i);
    });
    var labs = pilih ? [labById(pilih)] : S.labs;
    // booking batal otomatis, sudah selesai, atau jamnya sudah lewat tidak tampil di jadwal
    var list = sumberJadwal().filter(function (b) {
      var lewat = b.date < today() || (b.date === today() && nowMin() >= b.to);
      return !b.noshow && !b.fin && !lewat && tgl.indexOf(b.date) >= 0 && (!pilih || b.lab === pilih);
    });
    // Senin-Jumat selalu tampil; Sabtu/Minggu hanya bila lab buka atau ada booking
    var hari = [0, 1, 2, 3, 4, 5, 6].filter(function (i) {
      return (
        i < 5 ||
        labs.some(function (l) {
          return String(l.days).indexOf(String(i + 1)) >= 0;
        }) ||
        list.some(function (b) {
          return b.date === tgl[i];
        })
      );
    });
    var awal = Math.min.apply(
      null,
      labs
        .map(function (l) {
          return l.open;
        })
        .concat(
          list.map(function (b) {
            return b.from;
          }),
        ),
    );
    var akhir = Math.max.apply(
      null,
      labs
        .map(function (l) {
          return l.close;
        })
        .concat(
          list.map(function (b) {
            return b.to;
          }),
        ),
    );
    awal = Math.floor(awal / 60) * 60;
    akhir = Math.ceil(akhir / 60) * 60;
    var tinggi = ((akhir - awal) / 60) * JDW_PX;
    var pos = function (m) {
      return ((m - awal) / 60) * JDW_PX;
    };

    var titik = function (id) {
      return id ? '<i style="background:' + warnaLab(id) + '"></i>' : "";
    };
    var tombol = [{ id: 0, name: "Semua lab" }]
      .concat(S.labs)
      .map(function (l) {
        return (
          '<button type="button" class="jdw-lab' +
          (l.id === pilih ? " on" : "") +
          '" data-act="jdwLab" data-id="' +
          l.id +
          '" aria-pressed="' +
          (l.id === pilih) +
          '">' +
          titik(l.id) +
          esc(l.name) +
          "</button>"
        );
      })
      .join("");
    var dropdown =
      '<details class="jdw-dd"><summary>' +
      titik(pilih) +
      esc(pilih ? labById(pilih).name : "Semua lab") +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>' +
      '<div class="jdw-menu">' +
      tombol +
      "</div></details>";

    // rentang tanggal Senin–Minggu, mis. "14–20 Des 2026"
    var bagian = function (s) {
      var p = s.split("-");
      var bln = new Date(+p[0], +p[1] - 1, 1, 12).toLocaleDateString("id-ID", { month: "short" });
      return { d: +p[2], m: bln, y: p[0] };
    };
    var d1 = bagian(tgl[0]),
      d2 = bagian(tgl[6]);
    var rentang =
      d1.d +
      (d1.y !== d2.y ? " " + d1.m + " " + d1.y : d1.m !== d2.m ? " " + d1.m : "") +
      "–" +
      d2.d +
      " " +
      d2.m +
      " " +
      d2.y;

    var jamKolom = "";
    for (var m = awal; m < akhir; m += 60) jamKolom += "<span>" + hm(m) + "</span>";

    var kolom = hari
      .map(function (i) {
        var items = list
          .filter(function (b) {
            return b.date === tgl[i];
          })
          .sort(function (a, b) {
            return a.from - b.from || a.lab - b.lab;
          });
        // booking yang jamnya bertumpuk (beda lab) dibagi menjadi beberapa lajur
        var grup = [],
          g = null;
        items.forEach(function (b) {
          if (!g || b.from >= g.to) {
            g = { to: b.to, lajur: [], isi: [] };
            grup.push(g);
          }
          var n = 0;
          while (n < g.lajur.length && g.lajur[n] > b.from) n++;
          g.lajur[n] = b.to;
          g.to = Math.max(g.to, b.to);
          g.isi.push({ b: b, n: n });
        });
        var blok = grup
          .map(function (g) {
            var lebar = 100 / g.lajur.length;
            return g.isi
              .map(function (x) {
                var b = x.b,
                  pending = b.st === "menunggu",
                  ket = [b.by, pending ? "Pending" : ""].filter(Boolean).join(" · "),
                  info = [labName(b.lab), jam(b.from, b.to), b.by, b.purpose, pending ? "Pending" : ""].filter(Boolean).join(" · ");
                return (
                  '<div class="jdw-blok' +
                  (pending ? " pending" : "") +
                  '" style="--c:' +
                  warnaLab(b.lab) +
                  ";top:" +
                  pos(b.from) +
                  "px;height:" +
                  Math.max(24, pos(b.to) - pos(b.from)) +
                  "px;left:" +
                  x.n * lebar +
                  "%;width:" +
                  lebar +
                  '%" role="button" tabindex="0" data-act="jdwDetail" data-id="' +
                  esc(b.id) +
                  '" aria-label="' +
                  esc("Terisi, " + labName(b.lab) + ", " + jam(b.from, b.to)) +
                  '"><div class="jdw-isi"><b>Terisi</b></div></div>'
                );
              })
              .join("");
          })
          .join("");
        return (
          '<div class="jdw-kolom"><div class="jdw-hari' +
          (tgl[i] === today() ? " kini" : "") +
          '"><b>' +
          JDW_HARI[i] +
          "</b><small>" +
          fmtDate(tgl[i]).replace(/^[^,]*,\s*/, "") +
          '</small></div><div class="jdw-badan" style="height:' +
          tinggi +
          'px">' +
          blok +
          "</div></div>"
        );
      })
      .join("");

    return (
      '<section class="table-card jdw"><div class="table-head"><div class="table-title-wrap"><h2>Jadwal Lab</h2></div>' +
      '<div class="jdw-nav"><button type="button" class="btn sm" data-act="jdwWeek" data-id="-1" aria-label="Minggu sebelumnya">‹</button>' +
      '<button type="button" class="btn sm" data-act="jdwWeek" data-id="0" title="Kembali ke minggu ini">' +
      rentang +
      "</button>" +
      '<button type="button" class="btn sm" data-act="jdwWeek" data-id="1" aria-label="Minggu berikutnya">›</button></div></div>' +
      '<div class="jdw-pilih">' +
      dropdown +
      "</div>" +
      (list.length ? "" : '<p class="jdw-kosong">Belum ada jadwal pada minggu ini.</p>') +
      '<div class="jdw-scroll"><div class="jdw-grid" style="min-width:' +
      (64 + hari.length * 140) +
      'px"><div class="jdw-jam"><div class="jdw-hari"></div>' +
      jamKolom +
      "</div>" +
      kolom +
      "</div></div></section>"
    );
  }
  document.addEventListener("click", function (e) {
    var dd = document.querySelector(".jdw-dd[open]");
    if (dd && !dd.contains(e.target)) dd.open = false;
  });
  function renderJadwal() {
    var box = $("#jadwalWrap");
    if (!box) return;
    var sc = box.querySelector(".jdw-scroll"),
      x = sc ? sc.scrollLeft : 0,
      dd = box.querySelector(".jdw-dd"),
      buka = dd && dd.open;
    box.innerHTML = jadwalHtml();
    dd = box.querySelector(".jdw-dd");
    if (dd && buka) dd.open = true;
    sc = box.querySelector(".jdw-scroll");
    if (sc) sc.scrollLeft = x;
  }
  function vBookingAdmin() {
    return (
      head(
        "Lab yang Dibooking",
        "Semua pemesanan ruang lab. Klik nama pemesan untuk melihat profilnya.",
        '<div class="head-actions"><button class="btn" type="button" data-act="toggleBook">' +
          (ui.allBook
            ? "Tampilkan yang akan datang"
            : "Tampilkan semua riwayat") +
          "</button>" +
          exportBtns("bookings") +
          "</div>",
      ) +
      '<div id="kpiWrap">' +
      adminBookingKpisHtml() +
      "</div>" +
      proTable(adminBookingsTableCfg()) +
      '<div id="jadwalWrap">' +
      jadwalHtml() +
      "</div>"
    );
  }
  var PRIO_HIGH = ["mati total","tidak menyala","tidak mau menyala","tidak mau nyala","tidak nyala","tidak hidup","terbakar","asap","korslet","percikan","bau gosong","pecah","tidak bisa dipakai","tidak berfungsi","rusak parah","hilang"];
  // prioritas otomatis berbasis aturan (tingkat kerusakan + kata kunci + dampak), bukan AI
  function reportPriority(r) {
    if (r.status === "Selesai")
      return { score: 0, level: "Selesai", cls: "good", why: [] };
    var score = r.sev === "Berat" ? 5 : r.sev === "Sedang" ? 3 : 1,
      why = ["Tingkat " + r.sev.toLowerCase()],
      d = String(r.desc || "").toLowerCase(),
      hit = PRIO_HIGH.filter(function (k) {
        return d.indexOf(k) >= 0;
      })[0];
    if (hit) {
      score += 2;
      why.push('kata kunci "' + hit + '"');
    }
    if (r.type === "Jaringan" || r.type === "Proyektor") {
      score += 1;
      why.push(r.type.toLowerCase() + " dipakai banyak orang");
    }
    var sameLab = S.reports.filter(function (x) {
      return x.lab === r.lab && x.status !== "Selesai" && x.id !== r.id;
    }).length;
    if (sameLab >= 2) {
      score += 1;
      why.push("lab ini punya " + (sameLab + 1) + " laporan terbuka");
    }
    var level = score >= 5 ? "Tinggi" : score >= 3 ? "Sedang" : "Rendah";
    return {
      score: score,
      level: level,
      cls: level === "Tinggi" ? "crit" : level === "Sedang" ? "warn" : "info",
      why: why,
    };
  }
  function adminReportKpisHtml() {
    var cBaru = S.reports.filter(function (r) {
        return r.status === "Baru";
      }).length,
      cProses = S.reports.filter(function (r) {
        return r.status === "Diproses";
      }).length,
      cSelesai = S.reports.filter(function (r) {
        return r.status === "Selesai";
      }).length;
    return kpiGrid([
      kpiCard("Total Laporan", S.reports.length, "Semua laporan masuk", "", "alert"),
      kpiCard("Status Baru", cBaru, "Menunggu pemeriksaan", cBaru ? "crit" : "good", "clock"),
      kpiCard("Diproses", cProses, "Sedang dalam perbaikan", "warn", "bolt"),
      kpiCard("Selesai", cSelesai, "Sudah ditangani", "good", "cal"),
    ]);
  }
  function adminReportsTableCfg() {
    return {
      id: "adminReports",
      title: "Daftar Laporan Kerusakan",
      cols: [
        "Tanggal",
        "Ruang lab",
        "Alat",
        "Tingkat",
        "Kerusakan",
        "Bukti",
        "Pelapor",
        "Status",
      ],
      filter1: {
        label: "Semua status",
        options: ["Baru", "Diproses", "Selesai"],
      },
      filter2: {
        label: "Semua tingkat",
        options: ["Ringan", "Sedang", "Berat"],
      },
      items: S.reports
        .slice()
        .sort(function (a, b) {
          var pa = reportPriority(a),
            pb = reportPriority(b);
          return pb.score - pa.score || b.id - a.id;
        })
        .map(function (r) {
        var lName = labName(r.lab);
        return {
          f1: r.status,
          f2: r.sev,
          search: [fmtDate(r.created), lName, r.item, r.type, r.sev, r.desc, r.by, r.status].join(" "),
          cells: [
            esc(fmtDate(r.created)),
            esc(lName),
            "<b>" +
              esc(r.item) +
              '</b><br><span class="muted small">' +
              esc(r.type) +
              "</span>",
            pill(SEV[r.sev], r.sev),
            '<div class="wrap" style="min-width:180px;white-space:pre-wrap">' +
              esc(r.desc) +
              "</div>",
            r.evidence
              ? '<a class="btn sm" target="_blank" rel="noopener" href="' +
                esc(r.evidence) +
                '">Lihat bukti</a>'
              : '<span class="muted">-</span>',
            who(r),
            '<select data-bind="status" data-id="' +
              r.id +
              '" aria-label="Status laporan">' +
              opts(["Baru", "Diproses", "Selesai"], r.status) +
              "</select>",
          ],
        };
      }),
      empty: "Belum ada laporan.",
    };
  }
  function vLaporanAdmin() {
    return (
      head(
        "Laporan Kerusakan",
        "Periksa bukti yang dilampirkan dan perbarui status penanganan.",
        '<div class="head-actions">' + exportBtns("reports") + "</div>",
      ) +
      '<div id="kpiWrap">' +
      adminReportKpisHtml() +
      "</div>" +
      proTable(adminReportsTableCfg())
    );
  }
  var ruleFields = function (l) {
    var r = l || {
      open: 480,
      close: 1020,
      maxDur: 0,
      days: "1234567",
      maxAhead: 0,
    };
    return (
      '<h2 style="margin:6px 0 0">Aturan booking</h2><div class="row"><label>Jam paling awal<input name="open" type="time" required value="' +
      hm(r.open) +
      '"></label><label>Jam paling akhir<input name="close" type="time" required value="' +
      hm(r.close) +
      '"></label></div>' +
      '<div><div class="small muted" style="margin-bottom:6px">Hari yang bisa dibooking</div><div class="days">' +
      HARI.map(function (h, i) {
        return (
          '<label><input type="checkbox" name="day' +
          (i + 1) +
          '" value="1"' +
          (r.days.indexOf(String(i + 1)) >= 0 ? " checked" : "") +
          ">" +
          h +
          "</label>"
        );
      }).join("") +
      "</div></div>"
    );
  };
  var labForm = function (l) {
    return (
      '<form class="form" data-form="lab" data-id="' +
      (l ? l.id : "") +
      '"><label>Nama lab<input name="name" required maxlength="100" placeholder="mis. Lab Basis Data" value="' +
      esc(l ? l.name : "") +
      '"></label><div class="row"><label>Lokasi ruang<input name="room" required maxlength="100" placeholder="mis. Gedung A · Ruang 101" value="' +
      esc(l ? l.room : "") +
      '"></label><label>Kapasitas (orang)<input name="capacity" type="number" min="0" max="1000" value="' +
      (l ? l.capacity : 30) +
      '"></label></div>' +
      ruleFields(l) +
      '<div class="actions"><button class="btn primary" type="submit">' +
      (l ? "Simpan" : "Tambah ruang") +
      "</button></div></form>"
    );
  };
  function adminLabsTableCfg() {
    return {
      id: "adminLabs",
      title: "Daftar Ruang Lab",
      cols: ["Nama lab", "Lokasi", "Kapasitas", "Aturan booking", ""],
      items: S.labs.map(function (l) {
        return {
          search: [l.name, l.room, l.capacity, ruleText(l)].join(" "),
          cells: [
            "<b>" + esc(l.name) + "</b>",
            esc(l.room),
            l.capacity + " orang",
            esc(ruleText(l)),
            '<div class="row-actions"><button class="btn sm" type="button" data-act="labQr" data-id="' +
              l.id +
              '">QR cek-in</button><button class="btn sm" type="button" data-act="editLab" data-id="' +
              l.id +
              '">Ubah</button><button class="btn sm danger" type="button" data-act="delLab" data-id="' +
              l.id +
              '">Hapus</button></div>',
          ],
        };
      }),
      empty: "Belum ada ruang lab.",
    };
  }
  function checkinUrl(l) {
    return location.origin + location.pathname + "#cekin=" + l.id + "." + l.token;
  }
  function qrSvg(text, size) {
    if (typeof qrcode !== "function") return "";
    var q = qrcode(0, "M");
    q.addData(text);
    q.make();
    return q
      .createSvgTag({ cellSize: 4, margin: 2, scalable: true })
      .replace("<svg ", '<svg style="width:' + size + "px;height:" + size + 'px" ');
  }
  function labQrModal(id) {
    var l = labById(id);
    if (!l) return;
    var url = checkinUrl(l);
    modal(
      "QR cek-in · " + l.name,
      '<div class="qr-box">' +
        qrSvg(url, 240) +
        '</div><p class="qr-code">Kode manual: <b>' +
        esc(l.token) +
        '</b></p><p class="muted small" style="text-align:center">Tempel QR ini di pintu lab. Pengguna memindainya dengan kamera HP saat tiba. Booking yang tidak di-cek-in dalam ' +
        GRACE +
        " menit sejak jam mulai dibatalkan otomatis.</p>" +
        '<div class="actions" style="justify-content:center"><button class="btn primary" type="button" data-act="printQr" data-id="' +
        l.id +
        '">Cetak QR</button><button class="btn" type="button" data-act="copyQr" data-id="' +
        l.id +
        '">Salin tautan</button><button class="btn danger" type="button" data-act="resetQr" data-id="' +
        l.id +
        '">Ganti kode</button></div>',
    );
  }
  function printHtmlDoc(html) {
    var fr = document.createElement("iframe");
    fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(fr);
    var d = fr.contentWindow.document;
    d.open();
    d.write(html);
    d.close();
    setTimeout(function () {
      try {
        fr.contentWindow.focus();
        fr.contentWindow.print();
      } catch (e) {}
      setTimeout(function () {
        if (fr.parentNode) fr.parentNode.removeChild(fr);
      }, 2000);
    }, 350);
  }
  function printQrPoster(id) {
    var l = labById(id);
    if (!l) return;
    printHtmlDoc(
      '<!doctype html><html><head><meta charset="utf-8"><title>QR ' + esc(l.name) + "</title><style>" +
        "body{font-family:Arial,sans-serif;text-align:center;padding:40px}h1{font-size:34px;margin:0 0 4px}" +
        "p{font-size:16px;color:#333}.c{font-size:24px;letter-spacing:4px;font-weight:bold;margin:8px 0}" +
        ".s{margin:24px auto;max-width:520px;text-align:left;font-size:16px;line-height:1.7}</style></head><body>" +
        "<h1>" + esc(l.name) + "</h1><p>" + esc(l.room) + "</p>" +
        qrSvg(checkinUrl(l), 420) +
        '<p class="c">' + esc(l.token) + "</p><h2>Cek-in SpaceLab</h2>" +
        '<div class="s"><ol><li>Masuk ke SpaceLab di HP Anda.</li><li>Pindai QR ini dengan kamera HP.</li>' +
        "<li>Cek-in paling lambat " + GRACE + " menit setelah jam mulai, kalau tidak booking dibatalkan otomatis.</li></ol></div>" +
        "</body></html>",
    );
  }
  function vRuang() {
    return (
      head("Ruang Lab", "Tambah, ubah, atau hapus ruang lab.") +
      '<section class="card"><h2>Ruang baru</h2>' +
      labForm(null) +
      "</section>" +
      proTable(adminLabsTableCfg())
    );
  }

  function savedMap(lab) {
    var m = (S.maps || []).filter(function (x) {
      return +x.lab === +lab;
    })[0];
    if (!m) return null;
    try {
      return JSON.parse(m.layout);
    } catch (e) {
      return null;
    }
  }
  // canvas denah; edit=true menghasilkan kotak yang bisa diklik
  var SEV_RANK = { Ringan: 1, Sedang: 2, Berat: 3 };
  // samakan "Komputer 05" dengan "komputer 5" agar laporan cocok dengan kotak denah
  function normItem(t) {
    return String(t || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b0+(\d)/g, "$1");
  }
  function brokenMap(lab) {
    var m = {};
    (S.broken || []).forEach(function (x) {
      if (+x.lab !== +lab) return;
      var k = normItem(x.item);
      if (!m[k] || SEV_RANK[x.sev] > SEV_RANK[m[k]]) m[k] = x.sev;
    });
    return m;
  }
  function brokenCount(map, lab) {
    var bm = brokenMap(lab),
      n = 0;
    (map.items || []).forEach(function (it) {
      if (bm[normItem(it.label)]) n++;
    });
    return n;
  }
  function mapLegend(map, lab) {
    var n = lab ? brokenCount(map, lab) : 0;
    return n
      ? '<div class="map-legend"><span class="map-legend-dot"></span>' +
          n +
          " alat sedang dilaporkan rusak (bertanda merah)</div>"
      : "";
  }
  // edit: true = klik untuk melukis, "pick" = klik alat untuk dipilih pada form laporan, false = hanya lihat
  function mapGrid(map, edit, lab) {
    var cells = "",
      bm = lab ? brokenMap(lab) : {};
    for (var y = 0; y < map.height; y++)
      for (var x = 0; x < map.width; x++) {
        var it = map.items.filter(function (a) {
          return a.x === x && a.y === y;
        })[0];
        var cls = "map-cell " + (it ? "map-filled" : "map-empty"),
          st = "",
          txt = it ? "<span>" + esc(it.label) + "</span>" : "",
          ttl = it ? it.label : "",
          bad = it ? bm[normItem(it.label)] : null;
        if (it) {
          var col = safeColor(it.color || LEGACY_COLOR[it.kind]);
          st =
            ' style="background:' +
            col +
            ";border-color:" +
            col +
            ";color:" +
            inkFor(col) +
            '"';
        }
        if (bad) {
          cls += " map-broken";
          txt += '<i class="map-warn" aria-hidden="true">!</i>';
          ttl += " — sedang dilaporkan rusak (" + bad + ")";
        }
        var tAttr = it ? ' title="' + esc(ttl) + '"' : "";
        if (edit === "pick") {
          cells += it
            ? '<button type="button" class="' + cls + '"' + st + tAttr +
              ' data-pick="' + esc(it.label) + '">' + txt + "</button>"
            : '<div class="' + cls + '"></div>';
        } else if (edit) {
          cells +=
            '<button type="button" class="' + cls + '"' + st +
            ' data-mapx="' + x + '" data-mapy="' + y + '"' + tAttr + ">" + txt + "</button>";
        } else {
          cells += '<div class="' + cls + '"' + st + tAttr + ">" + txt + "</div>";
        }
      }
    return (
      '<div class="map-canvas' +
      (edit === true ? "" : " view") +
      '" style="--map-cols:' +
      +map.width +
      '">' +
      cells +
      "</div>" +
      mapLegend(map, lab)
    );
  }
  function typeById(id) {
    return (mapDraft.types || []).filter(function (t) {
      return t.id === id;
    })[0];
  }
  function newTypeId() {
    var n = 1;
    while (typeById("t" + n)) n++;
    return "t" + n;
  }
  // susun otomatis: papan & meja di depan, komputer berbaris, pintu di belakang
  // (memakai barang ke-1 s/d ke-4 pada daftar barang: komputer, meja, pintu, papan)
  function autoMap(rowsN, perRow) {
    var count = rowsN * perRow;
    var T = mapDraft.types,
      pick = function (i) {
        return T[i] || DEFAULT_TYPES[i];
      },
      pc = pick(0),
      desk = pick(1),
      door = pick(2),
      board = pick(3);
    var rows = rowsN,
      width = Math.max(4, perRow + 2),
      left = Math.floor((width - perRow) / 2);
    var mk = function (x, y, t, label) {
      return { x: x, y: y, label: label, color: t.color, t: t.id };
    };
    var items = [
      mk(Math.floor(width / 2) - 1, 0, board, board.name),
      mk(Math.floor(width / 2), 0, desk, desk.name),
    ];
    for (var i = 0; i < count; i++)
      items.push(
        mk(
          left + (i % perRow),
          1 + Math.floor(i / perRow),
          pc,
          pc.name + " " + (i + 1),
        ),
      );
    items.push(mk(width - 1, rows + 1, door, door.name));
    return { width: width, height: Math.max(3, rows + 2), items: items };
  }
  // klik satu kotak sesuai barang yang dipilih
  function paintCell(x, y) {
    var k = mapDraft.kind,
      t = typeById(k),
      at = -1;
    mapDraft.items.forEach(function (it, i) {
      if (it.x === x && it.y === y) at = i;
    });
    var same = at >= 0 && mapDraft.items[at].t === k;
    if (at >= 0) mapDraft.items.splice(at, 1);
    if (k === "erase" || same || !t) return;
    if (mapDraft.items.length >= 100) return toast("Maksimal 100 objek.");
    var n = 1;
    while (
      mapDraft.items.some(function (it) {
        return it.label === t.name + " " + n;
      })
    )
      n++;
    mapDraft.items.push({
      x: x,
      y: y,
      label: t.name + " " + n,
      color: t.color,
      t: t.id,
    });
  }
  // ubah nama/warna barang: kotak yang sudah memakai barang itu ikut berubah
  function updateType(id, field, value) {
    var t = typeById(id);
    if (!t) return;
    if (field === "name") {
      value = String(value).trim().slice(0, 40);
      if (!value) return false;
      var old = t.name;
      mapDraft.items.forEach(function (it) {
        if (it.t !== id) return;
        if (it.label === old) it.label = value;
        else if (it.label.indexOf(old + " ") === 0)
          it.label = value + it.label.slice(old.length);
      });
      t.name = value;
    } else {
      t.color = safeColor(value);
      mapDraft.items.forEach(function (it) {
        if (it.t === id) it.color = t.color;
      });
    }
    return true;
  }
  function toolsHtml() {
    var rows = mapDraft.types
      .map(function (t) {
        var on = mapDraft.kind === t.id;
        return (
          '<div class="tool-row' +
          (on ? " on" : "") +
          '"><input type="color" class="tool-color" data-tcolor="' +
          t.id +
          '" value="' +
          safeColor(t.color) +
          '" aria-label="Warna ' +
          esc(t.name) +
          '"><input class="tool-name" data-tname="' +
          t.id +
          '" value="' +
          esc(t.name) +
          '" maxlength="40" aria-label="Nama barang"><button type="button" class="btn sm' +
          (on ? " primary" : "") +
          '" data-act="tool" data-id="' +
          t.id +
          '" aria-pressed="' +
          on +
          '">' +
          (on ? "Dipilih" : "Pilih") +
          '</button><button type="button" class="btn sm danger" data-act="delType" data-id="' +
          t.id +
          '" aria-label="Hapus barang ' +
          esc(t.name) +
          '">Hapus</button></div>'
        );
      })
      .join("");
    return (
      '<div class="tool-list">' +
      rows +
      "</div>" +
      '<div class="row-actions" style="margin-top:10px">' +
      (mapDraft.types.length < 12
        ? '<button type="button" class="btn sm" data-act="addType">+ Tambah barang</button>'
        : "") +
      "</div>"
    );
  }
  function getMapDraft() {
    var m = (S.maps || []).filter(function (x) {
      return +x.lab === +mapDraft.lab;
    })[0];
    if (!m) return { width: 10, height: 6, items: [] };
    try {
      return JSON.parse(m.layout);
    } catch (e) {
      return { width: 10, height: 6, items: [] };
    }
  }
  function vDenah() {
    if (!S.labs.length)
      return (
        head("Denah Lab", "Buat visualisasi tata letak ruangan.") +
        '<div class="card empty">Tambahkan ruang lab terlebih dahulu.</div>'
      );
    if (!mapDraft.lab || !labById(mapDraft.lab)) mapDraft.lab = S.labs[0].id;
    if (mapDraft.loaded !== String(mapDraft.lab)) {
      var old = getMapDraft();
      mapDraft.width = old.width;
      mapDraft.height = old.height;
      mapDraft.items = old.items || [];
      mapDraft.types = cloneTypes(old.types);
      if (mapDraft.kind !== "erase" && !typeById(mapDraft.kind))
        mapDraft.kind = mapDraft.types[0].id;
      mapDraft.loaded = String(mapDraft.lab);
    }
    return (
      head(
        "Denah Lab",
        "Buat otomatis, rapikan bila perlu, lalu simpan. Denah yang disimpan terlihat oleh user.",
      ) +
      '<section class="card map-tools"><label>Ruang lab<select id="mapLabSelect" data-bind="mapLab">' +
      opts(
        S.labs.map(function (l) {
          return [l.id, l.name];
        }),
        mapDraft.lab,
      ) +
      "</select></label>" +
      '<div><h2>1. Buat otomatis</h2><p class="muted small">Susun komputer dalam baris dan kolom.</p><div class="gen-grid"><label>Baris<input type="number" min="1" max="12" data-gen="rows" value="' +
      mapDraft.rows +
      '"></label><label>Kolom<input type="number" min="1" max="18" data-gen="cols" value="' +
      mapDraft.cols +
      '"></label><button class="btn" type="button" data-act="genMap">Buat denah</button></div></div>' +
      '<div><h2>2. Barang &amp; warna (opsional)</h2><p class="muted small">Atur nama dan warna barang, pilih barangnya, lalu klik kotak pada denah. Klik lagi kotak yang sama untuk mengosongkannya.</p>' +
      toolsHtml() +
      "</div>" +
      mapGrid(mapDraft, true, mapDraft.lab) +
      '<div class="actions"><button class="btn primary" type="button" data-act="saveMap">3. Simpan denah</button><button class="btn" type="button" data-act="clearMap">Kosongkan</button></div></section>'
    );
  }
  function adminUsersTableCfg() {
    return {
      id: "adminUsers",
      title: "Daftar Akun Pengguna",
      cols: ["Nama", "NIM / NIP", "Status", "Detail", ""],
      filter1: {
        label: "Semua peran",
        options: [
          ["user", "User"],
          ["admin", "Admin"],
        ],
      },
      filter2: {
        label: "Semua status",
        options: ["Dosen", "Mahasiswa"],
      },
      items: S.users.map(function (u) {
        var self = u.id === me.id;
        return {
          f1: u.role,
          f2: u.status || "",
          search: [u.name, u.nim, u.status, ROLE[u.role]].join(" "),
          cells: [
            "<b>" + esc(u.name) + "</b>",
            esc(u.nim || "-"),
            esc(u.status || "-"),
            '<button class="btn sm" type="button" data-act="profile" data-id="' +
              u.id +
              '">Lihat detail</button>',
            '<div class="row-actions"><button class="btn sm" type="button" data-act="pw" data-id="' +
              u.id +
              '">Ganti password</button>' +
              (self
                ? ""
                : '<button class="btn sm danger" type="button" data-act="delUser" data-id="' +
                  u.id +
                  '">Hapus</button>') +
              "</div>",
          ],
        };
      }),
      empty: "Belum ada akun.",
    };
  }
  function vAkun() {
    return (
      head(
        "Kelola Akun",
        "Buat akun, lihat detail, ganti password, atau hapus akun.",
      ) +
      '<section class="card"><h2>Akun baru</h2><form class="form" data-form="addUser"><div class="row"><label>Nama lengkap<input name="name" required maxlength="80"></label><label>Status<select name="status">' +
      opts([["", "- Pilih -"], "Dosen", "Mahasiswa"], "") +
      '</select></label><label>Peran<select name="role">' +
      opts(
        [
          ["user", "User"],
          ["admin", "Admin"],
        ],
        "user",
      ) +
      '</select></label><label>Password awal<input name="password" type="password" required minlength="8" autocomplete="new-password"></label></div><div class="actions"><button class="btn primary" type="submit">Buat akun</button></div></form></section>' +
      proTable(adminUsersTableCfg())
    );
  }

  /* ---------- halaman user ---------- */
  function busyList() {
    return S.slots
      .filter(function (x) {
        return x.lab === +ui.lab && x.date === ui.date;
      })
      .sort(function (a, b) {
        return a.from - b.from;
      });
  }
  // cek isian jam; dipakai saat menggambar halaman dan saat pengguna mengetik
  function bookCheck() {
    var f = toMin(ui.tFrom),
      t = toMin(ui.tTo),
      l = labById(ui.lab);
    if (!l)
      return { ok: false, msg: "Pilih ruang lab terlebih dahulu.", tone: "info" };
    if (l.days.indexOf(String(isoDay(ui.date))) < 0)
      return {
        ok: false,
        msg:
          "Ruang ini tidak bisa dibooking pada hari tersebut. Buka: " +
          dayText(l.days) +
          ".",
        tone: "crit",
      };
    if (l.maxAhead && ui.date > addDays(l.maxAhead))
      return {
        ok: false,
        msg: "Booking paling jauh " + l.maxAhead + " hari ke depan.",
        tone: "crit",
      };
    if (f == null || t == null)
      return { ok: false, msg: "Isi jam mulai dan jam selesai.", tone: "info" };
    if (f >= t)
      return {
        ok: false,
        msg: "Jam selesai harus setelah jam mulai.",
        tone: "crit",
      };
    if (f < l.open || t > l.close)
      return {
        ok: false,
        msg:
          "Jam booking hanya antara " +
          hm(l.open) +
          " dan " +
          hm(l.close) +
          ".",
        tone: "crit",
      };
    if (l.maxDur && t - f > l.maxDur)
      return {
        ok: false,
        msg: "Lama booking maksimal " + l.maxDur / 60 + " jam.",
        tone: "crit",
      };
    if (ui.date === today() && t <= nowMin())
      return { ok: false, msg: "Jam yang dipilih sudah lewat.", tone: "crit" };
    var clash = busyList().filter(function (x) {
      return f < x.to && t > x.from;
    })[0];
    if (clash)
      return {
        ok: false,
        msg:
          "Bentrok dengan booking lain pukul " +
          jam(clash.from, clash.to) +
          ".",
        tone: "crit",
      };
    return {
      ok: true,
      msg:
        "Durasi " +
        ((t - f >= 60 ? Math.floor((t - f) / 60) + " jam" : "") +
          (t - f >= 60 && (t - f) % 60 ? " " : "") +
          ((t - f) % 60 ? ((t - f) % 60) + " menit" : "")) +
        ". Jam ini kosong.",
      tone: "good",
    };
  }
  function updateBookUi() {
    var c = bookCheck(),
      h = $("#bookHint"),
      btn = $("#bookBtn");
    if (h) {
      h.className = "hint " + c.tone;
      h.textContent = c.msg;
    }
    if (btn) {
      btn.disabled = !c.ok;
      btn.textContent = c.ok
        ? "Booking " + jam(toMin(ui.tFrom), toMin(ui.tTo))
        : "Atur jam dulu";
    }
  }
  // rekomendasi hanya di jam wajar 07:00–21:00
  var REC_FROM = 420,
    REC_TO = 1260;
  // saran jam kosong terdekat di semua lab
  function slotSuggestions(limit) {
    var out = [],
      d0 = today(),
      nm = nowMin();
    S.labs.forEach(function (l) {
      var maxI = l.maxAhead ? Math.min(l.maxAhead, 14) : 14;
      for (var i = 0; i <= maxI; i++) {
        var date = addDays(i);
        if (l.days.indexOf(String(isoDay(date))) < 0) continue;
        var busy = S.slots
            .filter(function (x) {
              return x.lab === l.id && x.date === date;
            })
            .sort(function (a, b) {
              return a.from - b.from;
            }),
          cursor = Math.max(l.open, REC_FROM),
          endDay = Math.min(l.close, REC_TO),
          want = Math.min(120, l.maxDur || 120),
          need = Math.min(60, want),
          gaps = [];
        if (date === d0) cursor = Math.max(cursor, Math.ceil((nm + 1) / 5) * 5);
        busy.forEach(function (x) {
          if (x.from > cursor) gaps.push([cursor, Math.min(x.from, endDay)]);
          cursor = Math.max(cursor, x.to);
        });
        if (endDay > cursor) gaps.push([cursor, Math.min(endDay, l.close)]);
        for (var g = 0; g < gaps.length; g++) {
          if (gaps[g][1] - gaps[g][0] >= need) {
            out.push({
              lab: l.id,
              date: date,
              from: gaps[g][0],
              to: Math.min(gaps[g][0] + want, gaps[g][1]),
            });
            break;
          }
        }
      }
    });
    out.sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : a.from - b.from || a.lab - b.lab;
    });
    return out.slice(0, limit || 6);
  }
  function recoHtml() {
    var list = slotSuggestions(6);
    if (!list.length)
      return '<div class="empty-mini">Belum ada jam kosong dalam 2 minggu ke depan.</div>';
    return (
      '<div class="reco-list">' +
      list
        .map(function (x) {
          return (
            '<button type="button" class="reco-chip" data-act="useSlot" data-lab="' + x.lab +
            '" data-date="' + x.date + '" data-from="' + x.from + '" data-to="' + x.to + '">' +
            "<b>" + esc(labName(x.lab)) + "</b><span>" + esc(fmtDate(x.date)) + "</span><span class=\"mono\">" +
            jam(x.from, x.to) + "</span></button>"
          );
        })
        .join("") +
      "</div>"
    );
  }
  function busySlotsHtml(busy) {
    return busy.length
      ? '<div><div class="small muted" style="margin-bottom:6px">Jam yang sudah terisi pada tanggal ini</div><div class="chips">' +
          busy
            .map(function (x) {
              return '<span class="chip">' + jam(x.from, x.to) + "</span>";
            })
            .join("") +
          "</div></div>"
      : "";
  }
  function labMapSectionHtml(l) {
    var map = savedMap(l.id);
    return (
      '<h2 class="section-title">Denah ' +
      esc(l.name) +
      "</h2>" +
      (map && map.items.length
        ? '<section class="card">' + mapGrid(map, false, l.id) + "</section>"
        : '<div class="card empty">Denah ruang ini belum dibuat admin.</div>')
    );
  }
  function userBookingsTableCfg() {
    return {
      id: "userBookings",
      title: "Booking Saya",
      cols: ["Tanggal", "Jam", "Ruang lab", "Keperluan", "Bukti", "Status", ""],
      filter1: {
        label: "Semua status",
        options: ST_OPTIONS,
      },
      items: S.bookings
        .slice()
        .reverse()
        .map(function (b) {
          var lName = labName(b.lab);
          return {
            f1: stGroup(b),
            search: [fmtDate(b.date), b.date, jam(b.from, b.to), lName, b.purpose, b.issue].join(" "),
            cells: [
              esc(fmtDate(b.date)),
              '<span class="mono">' + jam(b.from, b.to) + "</span>",
              esc(lName),
              esc(b.purpose),
              buktiLink(b.evidence),
              bookStatus(b) + issueTag(b),
              bookBtns(b),
            ],
          };
        }),
      empty: "Anda belum pernah booking.",
    };
  }
  function vBookingUser() {
    if (!labById(ui.lab)) ui.lab = S.labs.length ? S.labs[0].id : "";
    if (!S.labs.length)
      return (
        head("Booking Lab", "") +
        '<div class="card empty">Belum ada ruang lab. Hubungi admin.</div>'
      );
    var l = labById(ui.lab),
      busy = busyList(),
      c = bookCheck();
    return (
      head(
        "Booking Lab",
        "Pilih ruang dan tanggal, lalu atur sendiri jam mulai dan jam selesai.",
      ) +
      '<section class="card reco"><h2>Rekomendasi jam kosong terdekat</h2><p class="muted small" style="margin:0 0 10px">Klik salah satu untuk mengisi ruang, tanggal, dan jam otomatis.</p><div id="recoWrap">' +
      recoHtml() +
      "</div></section>" +
      '<section class="card"><div class="form"><div class="row"><label>Ruang lab<select id="bookLabSelect" data-bind="lab">' +
      opts(
        S.labs.map(function (x) {
          return [x.id, x.name];
        }),
        ui.lab,
      ) +
      '</select></label><label>Tanggal<input id="bookDateInput" type="date" data-bind="date" min="' +
      today() +
      '"' +
      (l.maxAhead ? ' max="' + addDays(l.maxAhead) + '"' : "") +
      ' value="' +
      ui.date +
      '"></label></div><div id="labRoomCap" class="muted small">' +
      esc(l.room) +
      " · kapasitas " +
      l.capacity +
      ' orang</div><div id="labRuleNote" class="note">Aturan booking: ' +
      esc(ruleText(l)) +
      '</div><div id="busySlotsWrap">' +
      busySlotsHtml(busy) +
      '</div><div class="row"><label>Jam mulai<input type="time" data-bind="tFrom" min="' +
      hm(l.open) +
      '" max="' +
      hm(l.close) +
      '" step="300" value="' +
      esc(ui.tFrom) +
      '"></label><label>Jam selesai<input type="time" data-bind="tTo" min="' +
      hm(l.open) +
      '" max="' +
      hm(l.close) +
      '" step="300" value="' +
      esc(ui.tTo) +
      '"></label></div>' +
      '<div id="bookHint" class="hint ' +
      c.tone +
      '" role="status">' +
      esc(c.msg) +
      "</div></div>" +
      '<form class="form" data-form="book" style="margin-top:12px"><label>Keperluan<input name="purpose" data-bind="purpose" required maxlength="150" placeholder="mis. Belajar kelompok" value="' +
      esc(ui.purpose) +
      '"></label><label>Bukti Keperluan <span class="muted small">(wajib · JPG, PNG, WEBP, PDF · maks. 5 MB)</span><input id="bookEvidence" name="evidence" type="file" required accept="image/jpeg,image/png,image/webp,application/pdf"></label><div class="actions"><button id="bookBtn" class="btn primary" type="submit"' +
      (c.ok ? "" : " disabled") +
      ">" +
      (c.ok
        ? "Booking " + jam(toMin(ui.tFrom), toMin(ui.tTo))
        : "Atur jam dulu") +
      "</button></div></form></section>" +
      '<div id="labMapWrap">' +
      labMapSectionHtml(l) +
      "</div>" +
      '<div style="margin-top:18px">' +
      proTable(userBookingsTableCfg()) +
      "</div>" +
      '<p class="muted small">Tombol Selesai aktif setelah jam booking dimulai.</p>' +
      '<div id="jadwalWrap">' +
      jadwalHtml() +
      "</div>"
    );
  }
  function userReportsTableCfg() {
    return {
      id: "userReports",
      title: "Laporan Saya",
      cols: ["Tanggal", "Ruang lab", "Alat", "Kerusakan", "Bukti", "Status"],
      filter1: {
        label: "Semua status",
        options: ["Baru", "Diproses", "Selesai"],
      },
      filter2: {
        label: "Semua tingkat",
        options: ["Ringan", "Sedang", "Berat"],
      },
      items: S.reports.map(function (r) {
        var lName = labName(r.lab);
        return {
          f1: r.status,
          f2: r.sev,
          search: [fmtDate(r.created), lName, r.item, r.type, r.sev, r.desc, r.status].join(" "),
          cells: [
            esc(fmtDate(r.created)),
            esc(lName),
            "<b>" +
              esc(r.item) +
              '</b><br><span class="muted small">' +
              esc(r.type) +
              " · " +
              esc(r.sev) +
              "</span>",
            '<div style="min-width:180px;white-space:pre-wrap">' +
              esc(r.desc) +
              "</div>",
            r.evidence
              ? '<a class="btn sm" target="_blank" rel="noopener" href="' +
                esc(r.evidence) +
                '">Buka bukti</a>'
              : '<span class="muted">-</span>',
            pill(STAT[r.status], r.status),
          ],
        };
      }),
      empty: "Anda belum pernah melapor.",
    };
  }
  function repMapHtml(lab, picked) {
    var map = lab ? savedMap(lab) : null;
    if (!map || !map.items.length)
      return '<div class="empty-mini">Denah ruang ini belum dibuat admin. Ketik nama alat secara manual.</div>';
    var h = mapGrid(map, "pick", lab);
    if (picked) {
      var tmp = document.createElement("div");
      tmp.innerHTML = h;
      tmp.querySelectorAll("[data-pick]").forEach(function (b) {
        if (b.dataset.pick === picked) b.classList.add("picked");
      });
      h = tmp.innerHTML;
    }
    return h;
  }
  function guessType(label) {
    var t = String(label || "").toLowerCase();
    if (/komputer|pc\b|laptop|monitor|cpu/.test(t)) return "Komputer";
    if (/proyektor|projector|infocus/.test(t)) return "Proyektor";
    if (/router|wifi|jaringan|switch|lan\b/.test(t)) return "Jaringan";
    if (/printer/.test(t)) return "Printer";
    return "";
  }
  function vLapor() {
    return (
      head(
        "Lapor Kerusakan",
        "Laporkan komputer atau alat yang rusak di ruang lab.",
      ) +
      '<section class="card"><form class="form" data-form="report"><div class="row"><label>Ruang lab<select id="repLabSelect" name="lab" required data-bind="repLab">' +
      opts(
        S.labs.map(function (x) {
          return [x.id, x.name];
        }),
      ) +
      '</select></label><label>Jenis alat<select name="type">' +
      opts(TYPES) +
      '</select></label><label>Tingkat kerusakan<select name="sev">' +
      opts(["Ringan", "Sedang", "Berat"], "Sedang") +
      '</select></label></div><div class="rep-map-wrap"><div class="small muted" style="margin-bottom:6px">Klik alat yang rusak pada denah <span class="muted">(atau ketik manual di bawah)</span></div><div id="repMapWrap">' +
      repMapHtml(S.labs[0] ? S.labs[0].id : "", "") +
      '</div></div><label>Nama atau nomor alat<input name="item" id="repItemInput" required maxlength="100" placeholder="mis. Komputer 05"></label><label>Penjelasan kerusakan<textarea name="desc" required maxlength="1000" placeholder="mis. Tidak mau menyala"></textarea></label><label>Foto atau dokumen bukti <span class="muted small">(JPG, PNG, WEBP, PDF · maks. 5 MB)</span><input name="evidence" type="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label><div class="actions"><button class="btn primary" type="submit">Kirim laporan</button></div></form></section>' +
      proTable(userReportsTableCfg())
    );
  }

  /* ---------- profil ---------- */
  function profileFields(u, required) {
    var req = required ? " required" : "";
    return (
      '<label>Nama lengkap<input name="name" required maxlength="80" value="' +
      esc(u.name) +
      '"></label><label>Status<select name="status"' +
      req +
      '><option value=""' +
      (u.status ? "" : " selected") +
      ">" +
      (required ? "Pilih status..." : "- Belum diisi -") +
      "</option>" +
      opts(STATUS, u.status) +
      '</select></label><div class="row"><label>NIM / NIP<input name="nim" maxlength="30"' +
      req +
      ' value="' +
      esc(u.nim) +
      '"></label><label>Jurusan / kelas (boleh kosong)<input name="jurusan" maxlength="80" value="' +
      esc(u.jurusan) +
      '"></label></div><div class="row"><label>No. HP (boleh kosong)<input name="phone" type="tel" maxlength="20" value="' +
      esc(u.phone) +
      '"></label><label>Email (boleh kosong)<input name="email" type="email" maxlength="100" value="' +
      esc(u.email) +
      '"></label></div>'
    );
  }
  function vProfil() {
    return (
      head(
        "Profil Saya",
        "Masuk sebagai <b>" + esc(me.name) + "</b> · " + ROLE[me.role],
      ) +
      '<div class="grid cols-2"><section class="card"><h2>Data diri</h2><form class="form" data-form="profile">' +
      profileFields(me, !isAdmin()) +
      '<div class="actions"><button class="btn primary" type="submit">Simpan profil</button></div></form></section>' +
      '<section class="card"><h2>Ganti password</h2><form class="form" data-form="myPw"><label>Password lama<input name="old" type="password" required autocomplete="current-password"></label><label>Password baru<input name="password" type="password" required minlength="8" autocomplete="new-password"></label><div class="actions"><button class="btn primary" type="submit">Ganti password</button></div></form></section></div>'
    );
  }
  function profileModal(id) {
    var u = userById(id);
    if (!u) return toast("Akun sudah dihapus.");
    var row = function (k, v) {
      return "<dt>" + k + "</dt><dd>" + esc(v || "-") + "</dd>";
    };
    var nR = S.reports.filter(function (r) {
        return r.uid === u.id;
      }).length,
      nB = S.bookings.filter(function (b) {
        return b.uid === u.id;
      }).length;
    modal(
      "Profil akun",
      '<dl class="kv">' +
        row("Nama", u.name) +
        row("Status", u.status) +
        row("Peran", ROLE[u.role]) +
        row("NIM / NIP", u.nim) +
        row("Jurusan / kelas", u.jurusan) +
        row("No. HP", u.phone) +
        row("Email", u.email) +
        row("Terdaftar", fmtDate(u.created)) +
        row("Jumlah laporan", String(nR)) +
        row("Jumlah booking", String(nB)) +
        "</dl>",
    );
  }

  /* ---------- login / daftar ---------- */
  function botHtml() {
    return (
      '<div class="bot-speech" id="botSpeech" aria-live="polite"></div>' +
      '<div class="bot-body" id="botBody" data-act="pokeBot" role="button" tabindex="0" title="Klik aku!" aria-label="Maskot robot SpaceLab">' +
      '<svg viewBox="0 0 180 130" aria-hidden="true">' +
      "<defs>" +
      '<linearGradient id="botShell" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f8fafc"/><stop offset="100%" stop-color="#cbd5e1"/></linearGradient>' +
      '<linearGradient id="botTorso" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e2e8f0"/><stop offset="100%" stop-color="#94a3b8"/></linearGradient>' +
      '<linearGradient id="botBlue" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#1d4ed8"/></linearGradient>' +
      "</defs>" +
      '<g class="bot-float">' +
      // Half-body shoulders & upper chest
      '<path d="M36 130 L36 108 Q36 88 60 88 L120 88 Q144 88 144 108 L144 130 Z" fill="url(#botTorso)" stroke="#94a3b8" stroke-width="1.2"/>' +
      '<path d="M62 96 h56 a6 6 0 0 1 6 6 v14 h-68 v-14 a6 6 0 0 1 6-6 z" fill="#0f172a" opacity="0.9"/>' +
      '<rect x="76" y="101" width="28" height="5" rx="2.5" fill="url(#botBlue)"/>' +
      // Neck
      '<rect x="78" y="80" width="24" height="10" rx="4" fill="#64748b"/>' +
      // Head + Antenna
      '<g class="bot-head" id="botHead">' +
      '<line x1="90" y1="27" x2="90" y2="16" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/>' +
      '<circle class="bot-ant-orb" cx="90" cy="12" r="5.5" fill="#3b82f6"/>' +
      '<rect x="34" y="45" width="9" height="22" rx="4.5" fill="url(#botBlue)"/>' +
      '<rect x="137" y="45" width="9" height="22" rx="4.5" fill="url(#botBlue)"/>' +
      '<rect x="41" y="27" width="98" height="56" rx="22" fill="url(#botShell)" stroke="#cbd5e1" stroke-width="1.2"/>' +
      // Visor screen
      '<rect x="52" y="36" width="76" height="36" rx="13" fill="#0b1530" stroke="#1e3a8a" stroke-width="1.5"/>' +
      // Open tracking eyes
      '<g class="bot-eye-open">' +
      '<circle cx="72" cy="52" r="7.5" fill="#172554"/>' +
      '<circle cx="108" cy="52" r="7.5" fill="#172554"/>' +
      '<g class="bot-pupil" id="botPupils">' +
      '<circle cx="72" cy="52" r="4.4" fill="#60a5fa"/>' +
      '<circle cx="73.5" cy="50.5" r="1.6" fill="#ffffff"/>' +
      '<circle cx="108" cy="52" r="4.4" fill="#60a5fa"/>' +
      '<circle cx="109.5" cy="50.5" r="1.6" fill="#ffffff"/>' +
      "</g>" +
      "</g>" +
      // Happy eyes (visible on wave/hover submit)
      '<g class="bot-eye-happy" fill="none" stroke="#60a5fa" stroke-width="2.8" stroke-linecap="round">' +
      '<path d="M66 53 q6-6 12 0"/>' +
      '<path d="M102 53 q6-6 12 0"/>' +
      "</g>" +
      // Error eyes (visible on failed login)
      '<g class="bot-eye-err" fill="none" stroke="#f87171" stroke-width="2.5" stroke-linecap="round">' +
      '<path d="M68 48 l8 8 M76 48 l-8 8"/>' +
      '<path d="M104 48 l8 8 M112 48 l-8 8"/>' +
      "</g>" +
      // Cute smile
      '<path d="M83 64 q7 4.5 14 0" fill="none" stroke="#93c5fd" stroke-width="2.2" stroke-linecap="round"/>' +
      "</g>" +
      "</g>" +
      "</svg>" +
      "</div>" +
      // Hands layer resting over top edge of auth-card
      '<svg class="bot-hands" viewBox="0 0 180 84" aria-hidden="true">' +
      '<g class="bot-hand-l">' +
      '<rect x="34" y="53" width="28" height="17" rx="8.5" fill="#f1f5f9" stroke="#94a3b8" stroke-width="1.4"/>' +
      '<line x1="42" y1="62" x2="42" y2="69" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>' +
      '<line x1="48" y1="62" x2="48" y2="69" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>' +
      '<line x1="54" y1="62" x2="54" y2="69" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>' +
      "</g>" +
      '<g class="bot-hand-r">' +
      '<rect x="118" y="53" width="28" height="17" rx="8.5" fill="#f1f5f9" stroke="#94a3b8" stroke-width="1.4"/>' +
      '<line x1="126" y1="62" x2="126" y2="69" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>' +
      '<line x1="132" y1="62" x2="132" y2="69" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>' +
      '<line x1="138" y1="62" x2="138" y2="69" stroke="#94a3b8" stroke-width="1.3" stroke-linecap="round"/>' +
      "</g>" +
      "</svg>"
    );
  }
  var botSayTimer = null,
    botStateTimer = null,
    botLineIdx = 0;
  var BOT_LINES = [
    "Hai! Siap booking lab?",
    "Beep boop! Semangat hari ini!",
    "Klik aku kapan aja ya!",
    "Selamat datang di SpaceLab!",
  ];
  function botSay(text) {
    var sp = $("#botSpeech");
    if (!sp) return;
    sp.textContent = text;
    sp.classList.add("on");
    clearTimeout(botSayTimer);
    botSayTimer = setTimeout(function () {
      var s = $("#botSpeech");
      if (s) s.classList.remove("on");
    }, 2200);
  }
  function botReact(mode) {
    var st = $("#authStage");
    if (!st) return;
    st.classList.remove("bot-wave", "bot-error");
    void st.offsetWidth;
    if (mode === "wave") {
      st.classList.add("bot-wave");
      botSay(BOT_LINES[botLineIdx++ % BOT_LINES.length]);
      clearTimeout(botStateTimer);
      botStateTimer = setTimeout(function () {
        var s = $("#authStage");
        if (s) s.classList.remove("bot-wave");
      }, 1350);
    } else if (mode === "error") {
      st.classList.add("bot-error");
      botSay("Ups, cek datanya lagi ya!");
      clearTimeout(botStateTimer);
      botStateTimer = setTimeout(function () {
        var s = $("#authStage");
        if (s) s.classList.remove("bot-error");
      }, 1500);
    }
  }
  function botLook(dx, dy) {
    var pup = $("#botPupils"),
      head = $("#botHead");
    if (pup)
      pup.style.transform =
        "translate(" + dx.toFixed(2) + "px, " + dy.toFixed(2) + "px)";
    if (head)
      head.style.transform =
        "translate(" +
        (dx * 0.5).toFixed(2) +
        "px, " +
        (dy * 0.4).toFixed(2) +
        "px) rotate(" +
        (dx * 1.1).toFixed(2) +
        "deg)";
  }
  function bindBotSubmit(stage, btn) {
    btn.onpointerenter = function () {
      stage.classList.add("bot-happy");
    };
    btn.onpointerleave = function () {
      stage.classList.remove("bot-happy");
    };
  }
  function initBot() {
    var root = $("#authRoot"),
      stage = $("#authStage");
    if (!root || !stage) return;
    root.onpointermove = function (e) {
      if (stage.classList.contains("bot-cover")) return;
      var body = $("#botBody");
      if (!body) return;
      var r = body.getBoundingClientRect(),
        cx = r.left + r.width / 2,
        cy = r.top + r.height * 0.42;
      var dx = Math.max(-4, Math.min(4, (e.clientX - cx) / 48));
      var dy = Math.max(-3, Math.min(3.5, (e.clientY - cy) / 48));
      botLook(dx, dy);
    };
    root.onfocusin = function (e) {
      var el = e.target;
      if (!el || !el.matches("input, select")) return;
      if (el.type === "password") {
        stage.classList.add("bot-cover");
        botSay("Tenang, aku tutup mata!");
      } else {
        stage.classList.remove("bot-cover");
        var len = (el.value || "").length;
        botLook(Math.min(3.6, -3.2 + len * 0.35), 2.8);
      }
    };
    root.oninput = function (e) {
      var el = e.target;
      if (!el || el.type === "password") return;
      var len = (el.value || "").length;
      botLook(Math.min(3.6, -3.2 + len * 0.35), 2.8);
    };
    root.onfocusout = function () {
      setTimeout(function () {
        var active = document.activeElement;
        if (!active || active.type !== "password") {
          stage.classList.remove("bot-cover");
        }
        if (!active || !root.contains(active)) botLook(0, 0);
      }, 10);
    };
    stage.querySelectorAll('button[type="submit"]').forEach(function (btn) {
      bindBotSubmit(stage, btn);
    });
  }
  function authForm(reg, active, msg) {
    var fields = reg
      ? '<label>Nama lengkap<input name="name" required maxlength="80" autocomplete="name"></label>' +
        '<label>Status<select name="status" required><option value="" selected>Pilih status...</option>' +
        opts(STATUS, "") +
        "</select></label>" +
        '<div class="row"><label>NIM / NIP<input name="nim" required maxlength="30" autocomplete="off"></label>' +
        '<label>Email (boleh kosong)<input name="email" type="email" maxlength="100" autocomplete="email"></label></div>'
      : '<label>Nama<input name="name" required maxlength="80" autocomplete="username" placeholder="Nama saat mendaftar"></label>';
    return (
      '<form class="form auth-pane' +
      (active ? " on" : "") +
      '" data-pane="' +
      (reg ? "register" : "login") +
      '" data-form="' +
      (reg ? "register" : "login") +
      '"' +
      (active ? "" : " inert aria-hidden=\"true\"") +
      ">" +
      fields +
      '<label>Password<input name="password" type="password" required ' +
      (reg ? 'minlength="8" ' : "") +
      'autocomplete="' +
      (reg ? "new-password" : "current-password") +
      '">' +
      (reg ? '<span class="h">Minimal 8 karakter.</span>' : "") +
      "</label>" +
      '<div class="note authmsg" role="alert"' +
      (active && msg ? "" : " hidden") +
      ">" +
      esc(active && msg ? msg : "") +
      "</div>" +
      '<div class="actions"><button class="btn primary" type="submit">' +
      (reg ? "Daftar dan masuk" : "Masuk") +
      "</button></div>" +
      (reg
        ? '<p class="auth-switch">Sudah punya akun? <button type="button" class="link-btn" data-act="authTab" data-m="login">Masuk</button></p>'
        : authExtra()) +
      "</form>"
    );
  }
  function authExtra() {
    var ck =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    return (
      '<div class="auth-extra"><ul class="auth-perks">' +
      "<li>" + ck + "<span>Booking lab sesuai jadwal yang kosong</span></li>" +
      "<li>" + ck + "<span>Lapor kerusakan lengkap dengan foto bukti</span></li>" +
      "<li>" + ck + "<span>Lihat denah dan kondisi ruang lab</span></li>" +
      '</ul><p class="auth-switch">Belum punya akun? <button type="button" class="link-btn" data-act="authTab" data-m="register">Daftar sekarang</button></p></div>'
    );
  }
  function authCardInner(reg, msg) {
    return (
      '<div class="auth-brand"><svg width="36" height="36" viewBox="0 0 34 34" aria-hidden="true"><defs><linearGradient id="slAuthGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#1d4ed8"/></linearGradient></defs><rect x="1" y="1" width="32" height="32" rx="9" fill="url(#slAuthGrad)"/><rect x="7" y="9" width="20" height="13" rx="2.5" fill="none" stroke="#fff" stroke-width="2"/><path d="M12 27h10M17 22v5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M12 15l3 3 6-6" stroke="#dbeafe" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg><div><b>SpaceLab</b><small>Manajemen &amp; Booking Lab</small></div></div>' +
      '<div class="auth-tabs" role="tablist"><button type="button" data-act="authTab" data-m="login" class="' +
      (reg ? "" : "on") +
      '">Masuk</button><button type="button" data-act="authTab" data-m="register" class="' +
      (reg ? "on" : "") +
      '">Daftar akun</button></div>' +
      '<div class="auth-panes">' +
      authForm(false, !reg, msg) +
      authForm(true, reg, msg) +
      "</div>"
    );
  }
  function showAuth(mode, msg) {
    var reg = mode === "register";
    document.body.classList.add("guest");
    closeModal();
    $("#authRoot").innerHTML =
      '<div class="auth-stage" id="authStage">' +
      botHtml() +
      '<div class="auth-card" id="authCard" data-mode="' +
      (reg ? "register" : "login") +
      '">' +
      authCardInner(reg, msg) +
      "</div></div>";
    initBot();
    if (msg) botReact("error");
  }
  // robot memutar kartu: kartu berputar 90°, isinya diganti, lalu berputar kembali
  var flipTimers = [];
  function flipAuth(mode) {
    var st = $("#authStage"),
      card = $("#authCard");
    if (!st || !card) return showAuth(mode);
    if (card.dataset.mode === mode || st.classList.contains("flipping")) return;
    var reg = mode === "register",
      reduce =
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var swap = function () {
      var c = $("#authCard");
      if (!c) return;
      c.dataset.mode = mode;
      c.querySelectorAll(".auth-tabs button").forEach(function (t) {
        t.classList.toggle("on", t.dataset.m === mode);
      });
      c.querySelectorAll(".auth-pane").forEach(function (f) {
        var on = f.dataset.pane === mode;
        f.classList.toggle("on", on);
        if (on) {
          f.removeAttribute("inert");
          f.removeAttribute("aria-hidden");
        } else {
          f.setAttribute("inert", "");
          f.setAttribute("aria-hidden", "true");
        }
        var n = f.querySelector(".authmsg");
        if (n) n.hidden = true;
      });
    };
    if (reduce) return swap();
    flipTimers.forEach(clearTimeout);
    st.classList.remove("bot-wave", "bot-error", "bot-cover");
    st.classList.add("flipped", "flipping", reg ? "flip-fwd" : "flip-back");
    botSay(reg ? "Aku putar kartunya ya!" : "Putar balik ke Masuk!");
    flipTimers = [
      setTimeout(swap, 330),
      setTimeout(function () {
        var s2 = $("#authStage");
        if (s2) s2.classList.remove("flipping", "flip-fwd", "flip-back");
      }, 680),
    ];
  }

  /* ---------- render ---------- */
  function menu() {
    return isAdmin()
      ? [
          ["booking", "Lab Dibooking", vBookingAdmin],
          [
            "laporan",
            "Laporan Rusak",
            vLaporanAdmin,
            S.reports.filter(function (r) {
              return r.status === "Baru";
            }).length,
          ],
          ["ruang", "Ruang Lab", vRuang],
          ["denah", "Denah Lab", vDenah],
          ["statistik", "Statistik", vStatistik],
          ["akun", "Kelola Akun", vAkun],
        ]
      : [
          ["booking", "Booking Lab", vBookingUser],
          ["lapor", "Lapor Kerusakan", vLapor],
          ["profil", "Profil Saya", vProfil],
        ];
  }
  function initials(name, uname) {
    var src = String(name || uname || "SL").trim();
    var parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2)
      return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
  }
  function notifStorageKey() {
    return me ? "spacelab_notif_read_" + me.id : "";
  }
  function getReadNotifs() {
    var k = notifStorageKey();
    if (!k) return [];
    try {
      var raw = localStorage.getItem(k);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }
  function markNotifsRead(notifs) {
    var k = notifStorageKey();
    if (!k || !notifs.length) return;
    var read = getReadNotifs();
    notifs.forEach(function (it) {
      if (read.indexOf(it.key) < 0) read.push(it.key);
    });
    if (read.length > 100) read = read.slice(-100);
    try {
      localStorage.setItem(k, JSON.stringify(read));
    } catch (e) {}
  }
  function byIdMap(arr) {
    var m = {};
    (arr || []).forEach(function (x) {
      m[x.id] = x;
    });
    return m;
  }
  function labMapStamp(state, labId) {
    var m = (state.maps || []).filter(function (x) {
      return +x.lab === +labId;
    })[0];
    return m ? (m.updated_at || m.layout || "") : "";
  }
  function diffState(prev, next) {
    var alerts = [],
      admin = isAdmin(),
      nextLab = byIdMap(next.labs),
      prevBook = byIdMap(prev.bookings),
      nextBook = byIdMap(next.bookings),
      prevRep = byIdMap(prev.reports);
    var labTitle = function (id) {
      var l = nextLab[id] || labById(id);
      return l ? l.name : "Lab";
    };
    (next.bookings || []).forEach(function (b) {
      var pb = prevBook[b.id];
      if (b.noshow && pb && !pb.noshow) {
        alerts.push({
          msg:
            admin
              ? "Booking dibatalkan otomatis (tidak cek-in): " + labTitle(b.lab) + " · " + b.by
              : "Booking " + labTitle(b.lab) + " dibatalkan karena Anda tidak cek-in tepat waktu.",
          tone: "crit",
        });
      } else if (b.cin && pb && !pb.cin) {
        alerts.push({
          msg: (admin ? b.by + " sudah cek-in di " : "Cek-in berhasil di ") + labTitle(b.lab) + ".",
          tone: "good",
        });
      }
    });
    if (admin) {
      (next.reports || []).forEach(function (r) {
        if (!prevRep[r.id]) {
          alerts.push({
            msg: "Laporan baru: " + r.item + " (" + labTitle(r.lab) + ")",
            tone: "crit",
          });
        }
      });
      (next.bookings || []).forEach(function (b) {
        var pb = prevBook[b.id];
        if (!pb) {
          alerts.push({
            msg:
              (b.st === "menunggu" ? "Permintaan booking baru: " : "Booking baru: ") +
              labTitle(b.lab) +
              " · " +
              b.by,
            tone: b.st === "menunggu" ? "warn" : "info",
          });
        } else {
          if (!pb.fin && b.fin) {
            alerts.push({
              msg: "Sesi selesai lebih awal: " + labTitle(b.lab) + " (" + b.by + ")",
              tone: "good",
            });
          } else if (pb.st === "akan" && b.st === "berjalan") {
            alerts.push({
              msg: "Sesi dimulai: " + labTitle(b.lab) + " (" + b.by + ")",
              tone: "warn",
            });
          } else if (pb.st === "berjalan" && b.st === "selesai" && !b.fin) {
            alerts.push({
              msg: "Waktu booking selesai: " + labTitle(b.lab),
              tone: "good",
            });
          }
        }
      });
      (prev.bookings || []).forEach(function (pb) {
        if (pb.date >= today() && !nextBook[pb.id] && nextLab[pb.lab]) {
          alerts.push({
            msg: "Booking dibatalkan: " + labTitle(pb.lab) + " (" + jam(pb.from, pb.to) + ")",
            tone: "warn",
          });
        }
      });
    } else {
      (next.bookings || []).forEach(function (b) {
        var pb = prevBook[b.id];
        if (!pb) return;
        if (b.issue !== pb.issue && b.st !== "selesai") {
          alerts.push({
            msg: b.issue
              ? "Kendala di " + labTitle(b.lab) + ": " + b.issue
              : "Kendala di " + labTitle(b.lab) + " telah dicabut.",
            tone: b.issue ? "crit" : "good",
          });
        }
        if (pb.st === "menunggu" && (b.st === "akan" || b.st === "berjalan")) {
          alerts.push({
            msg: "Booking Anda di " + labTitle(b.lab) + " disetujui admin.",
            tone: "good",
          });
        } else if (!pb.fin && b.fin) {
          alerts.push({
            msg: "Booking Anda di " + labTitle(b.lab) + " ditandai selesai.",
            tone: "good",
          });
        } else if (pb.st === "akan" && b.st === "berjalan") {
          alerts.push({
            msg: "Sesi booking Anda di " + labTitle(b.lab) + " telah dimulai.",
            tone: "warn",
          });
        } else if (pb.st === "berjalan" && b.st === "selesai" && !b.fin) {
          alerts.push({
            msg: "Waktu booking Anda di " + labTitle(b.lab) + " telah berakhir.",
            tone: "info",
          });
        }
      });
      (prev.bookings || []).forEach(function (pb) {
        if (pb.st !== "selesai" && !nextBook[pb.id] && nextLab[pb.lab]) {
          alerts.push({
            msg: "Booking Anda di " + labTitle(pb.lab) + " dibatalkan.",
            tone: "warn",
          });
        }
      });
      (next.reports || []).forEach(function (r) {
        var pr = prevRep[r.id];
        if (pr && pr.status !== r.status) {
          alerts.push({
            msg: "Status laporan " + r.item + ": " + r.status,
            tone: r.status === "Selesai" ? "good" : "info",
          });
        }
      });
      if (ui.view === "booking" && ui.lab) {
        if (labMapStamp(prev, ui.lab) !== labMapStamp(next, ui.lab)) {
          alerts.push({
            msg: "Denah " + labTitle(ui.lab) + " diperbarui admin.",
            tone: "info",
          });
        }
        var f = toMin(ui.tFrom),
          t = toMin(ui.tTo);
        if (f != null && t != null && f < t) {
          var hadClash = (prev.slots || []).some(function (x) {
            return x.lab === +ui.lab && x.date === ui.date && f < x.to && t > x.from;
          });
          var hasClash = (next.slots || []).some(function (x) {
            return x.lab === +ui.lab && x.date === ui.date && f < x.to && t > x.from;
          });
          if (!hadClash && hasClash) {
            alerts.push({
              msg: "Jam yang Anda pilih baru saja dibooking pengguna lain.",
              tone: "crit",
            });
          }
        }
      }
    }
    return alerts;
  }
  function buildNotifications() {
    var items = [],
      rank = { menunggu: 0, berjalan: 1, akan: 2 },
      sortActiveBookings = function (a, b) {
        if (a.st !== b.st) return (rank[a.st] ?? 9) - (rank[b.st] ?? 9);
        return b.id - a.id;
      };
    if (isAdmin()) {
      S.reports
        .filter(function (r) {
          return r.status === "Baru";
        })
        .slice(0, 4)
        .forEach(function (r) {
          items.push({
            key: "rep:" + r.id + ":" + r.status,
            tone: "crit",
            title: "Laporan Baru: " + r.item,
            sub: labName(r.lab) + " · oleh " + r.by,
            view: "laporan",
          });
        });
      S.bookings
        .filter(function (b) {
          return b.st === "menunggu" || b.st === "berjalan" || b.st === "akan";
        })
        .sort(sortActiveBookings)
        .slice(0, 4)
        .forEach(function (b) {
          items.push({
            key: "book:" + b.id + ":" + b.st,
            tone: b.st === "menunggu" || b.st === "berjalan" ? "warn" : "",
            title:
              (b.st === "menunggu"
                ? "Perlu Persetujuan: "
                : b.st === "berjalan"
                  ? "Sedang Dipakai: "
                  : "Jadwal Booking: ") + labName(b.lab),
            sub: fmtDate(b.date) + " · " + jam(b.from, b.to) + " · " + b.by,
            view: "booking",
          });
        });
    } else {
      S.bookings
        .filter(canCheckin)
        .slice(0, 2)
        .forEach(function (b) {
          items.push({
            key: "cin:" + b.id,
            tone: "crit",
            title: "Segera Cek-in: " + labName(b.lab),
            sub: "Batas " + hm(b.from + GRACE) + " · pindai QR di pintu lab",
            view: "booking",
          });
        });
      S.bookings
        .filter(function (b) {
          return b.issue && b.st !== "selesai";
        })
        .sort(function (a, b) {
          return b.id - a.id;
        })
        .slice(0, 3)
        .forEach(function (b) {
          items.push({
            key: "issue:" + b.id + ":" + b.issue,
            tone: "crit",
            title: "Kendala Lab: " + b.issue,
            sub: labName(b.lab) + " · " + fmtDate(b.date),
            view: "booking",
          });
        });
      S.bookings
        .filter(function (b) {
          return b.st === "menunggu" || b.st === "berjalan" || b.st === "akan";
        })
        .sort(sortActiveBookings)
        .slice(0, 3)
        .forEach(function (b) {
          items.push({
            key: "book:" + b.id + ":" + b.st,
            tone: b.st === "berjalan" || b.st === "menunggu" ? "warn" : "",
            title:
              (b.st === "menunggu"
                ? "Menunggu Persetujuan: "
                : b.st === "berjalan"
                  ? "Sesi Berjalan: "
                  : "Booking Disetujui: ") + labName(b.lab),
            sub: fmtDate(b.date) + " · " + jam(b.from, b.to),
            view: "booking",
          });
        });
      S.reports
        .filter(function (r) {
          return r.status !== "Baru";
        })
        .slice(0, 2)
        .forEach(function (r) {
          items.push({
            key: "rep:" + r.id + ":" + r.status,
            tone: "",
            title: "Status Laporan: " + r.status,
            sub: r.item + " · " + labName(r.lab),
            view: "lapor",
          });
        });
    }
    return items.slice(0, 8);
  }
  var garageTimer = null;
  var reducedMotion = function () {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  };
  // menu akun: pintu garasi turun saat dibuka, naik saat ditutup
  function openProfileMenu(pm) {
    clearTimeout(garageTimer);
    pm.classList.remove("garage-up");
    pm.hidden = false;
  }
  function closeProfileMenu(pm) {
    if (!pm || pm.hidden || pm.classList.contains("garage-up")) return;
    if (reducedMotion()) {
      pm.hidden = true;
      return;
    }
    pm.classList.add("garage-up");
    clearTimeout(garageTimer);
    garageTimer = setTimeout(function () {
      pm.hidden = true;
      pm.classList.remove("garage-up");
    }, 220);
  }
  // bunyi "ting" dibuat dengan Web Audio, jadi tidak perlu file suara
  var audioCtx = null;
  function playTing() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = audioCtx || new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
      if (audioCtx.state !== "running") return; // browser belum mengizinkan suara
      var t = audioCtx.currentTime;
      [
        [1318.5, 0.16, 1.1],
        [2637, 0.05, 0.6],
      ].forEach(function (p) {
        var osc = audioCtx.createOscillator(),
          g = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.value = p[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(p[1], t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
        osc.connect(g);
        g.connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + p[2] + 0.05);
      });
    } catch (e) {}
  }
  var lastUnread = -1;
  // lonceng bergetar selama ada notifikasi belum dibaca; bunyi ting saat ada yang baru
  function setBellState(unread) {
    var btn = $("#notifBtn");
    if (btn) btn.classList.toggle("ringing", unread > 0);
    if (unread > lastUnread && unread > 0) playTing();
    lastUnread = unread;
  }
  function closePopovers() {
    var nm = $("#notifMenu"),
      pm = $("#profileMenu"),
      nb = $("#notifBtn"),
      pb = $("#profileBtn");
    if (nm) nm.hidden = true;
    closeProfileMenu(pm);
    if (nb) nb.setAttribute("aria-expanded", "false");
    if (pb) pb.setAttribute("aria-expanded", "false");
  }
  function updateTopbar() {
    if (!me) return;
    var av = $("#topAvatar"),
      nm = $("#topName"),
      rl = $("#topRole");
    if (av) av.textContent = initials(me.name, me.username);
    if (nm) nm.textContent = me.name || me.username;
    if (rl) rl.textContent = ROLE[me.role] || "User";
    var notifs = buildNotifications(),
      read = getReadNotifs(),
      unread = notifs.filter(function (it) {
        return read.indexOf(it.key) < 0;
      }).length,
      nb = $("#notifBadge"),
      nMenu = $("#notifMenu"),
      pMenu = $("#profileMenu");
    if (nb) {
      nb.hidden = !unread;
      nb.textContent = unread > 9 ? "9+" : String(unread);
    }
    if (nMenu) {
      var isNotifOpen = !nMenu.hidden;
      if (isNotifOpen && unread) {
        markNotifsRead(notifs);
        unread = 0;
        if (nb) {
          nb.hidden = true;
          nb.textContent = "0";
        }
        read = getReadNotifs();
      }
      nMenu.innerHTML =
        '<div class="pop-head"><b>Notifikasi</b><span class="small muted">' +
        (unread ? unread + " belum dibaca" : notifs.length ? "Sudah dibaca" : "0 item") +
        "</span></div>" +
        (notifs.length
          ? '<div class="pop-list">' +
            notifs
              .map(function (it) {
                var isUnread = read.indexOf(it.key) < 0;
                return (
                  '<button type="button" class="pop-item" data-act="navGo" data-v="' +
                  it.view +
                  '"><span class="pop-dot' +
                  (isUnread ? (it.tone ? " " + it.tone : "") : " muted") +
                  '"' +
                  (isUnread ? "" : ' style="opacity:0.3"') +
                  '></span><span class="pop-item-body"><b>' +
                  esc(it.title) +
                  "</b><small>" +
                  esc(it.sub) +
                  "</small></span></button>"
                );
              })
              .join("") +
            "</div>"
          : '<div class="pop-empty">Tidak ada notifikasi baru.</div>');
    }
    setBellState(unread);
    if (pMenu) {
      pMenu.innerHTML =
        '<div class="pop-head"><div><b>' +
        esc(me.name) +
        '</b><div class="small muted">' +
        esc(me.status ? me.status + " · " : "") +
        ROLE[me.role] +
        "</div></div></div>" +
        '<div class="pop-list">' +
        (isAdmin()
          ? ""
          : '<button type="button" class="pop-item" data-act="navGo" data-v="profil"><span class="pop-item-body"><b>Profil Saya</b><small>Ubah data diri &amp; password</small></span></button>') +
        '<button type="button" class="pop-item" data-act="onbOpen"><span class="pop-item-body"><b>Panduan penggunaan</b><small>Tur singkat 3 langkah</small></span></button>' +
        '<div class="pop-sep"></div>' +
        '<button type="button" class="pop-item" data-act="logout"><span class="pop-item-body"><b style="color:var(--crit)">Keluar</b><small>Akhiri sesi saat ini</small></span></button>' +
        "</div>";
    }
  }
  var lastView = "",
    navAnim = null,
    dropAnim = null;
  function syncNavPill(prevPos, animate) {
    var nav = $("#nav"),
      pillEl = $("#navPill"),
      dropEl = $("#navDrop"),
      curEl = nav ? nav.querySelector('a[aria-current="page"]') : null;
    if (!pillEl || !curEl) return;
    var top = curEl.offsetTop,
      h = curEl.offsetHeight;
    if (!h) return;
    if (navAnim) {
      navAnim.cancel();
      navAnim = null;
    }
    if (dropAnim) {
      dropAnim.cancel();
      dropAnim = null;
    }
    pillEl.classList.remove("flow-down", "flow-up");
    pillEl.style.opacity = "1";
    pillEl.style.height = h + "px";
    pillEl.style.transform = "translateY(" + top + "px)";
    var reduced =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (
      animate &&
      !reduced &&
      prevPos &&
      prevPos.height &&
      prevPos.top !== top &&
      pillEl.animate
    ) {
      var down = top > prevPos.top,
        span = Math.abs(top - prevPos.top),
        dur = Math.min(580, Math.round(380 + span * 0.45));
      var lead = Math.round(span * 0.14);
      var midTop = down ? prevPos.top + lead : top;
      var midH = down
        ? top + h - (prevPos.top + lead)
        : prevPos.top + prevPos.height - top - lead;
      midH = Math.max(h, midH);
      pillEl.classList.add(down ? "flow-down" : "flow-up");
      navAnim = pillEl.animate(
        [
          {
            transform: "translateY(" + prevPos.top + "px) scaleX(1)",
            height: prevPos.height + "px",
            borderRadius: "9px",
          },
          {
            transform: "translateY(" + midTop + "px) scaleX(0.955)",
            height: midH + "px",
            borderRadius: "14px",
            offset: 0.38,
          },
          {
            transform:
              "translateY(" + (top + (down ? 2.5 : -2.5)) + "px) scaleX(1.018)",
            height: Math.max(24, h - 2) + "px",
            borderRadius: down ? "9px 9px 12px 12px" : "12px 12px 9px 9px",
            offset: 0.76,
          },
          {
            transform: "translateY(" + top + "px) scaleX(1)",
            height: h + "px",
            borderRadius: "9px",
          },
        ],
        {
          duration: dur,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        },
      );
      navAnim.onfinish = function () {
        if (pillEl) pillEl.classList.remove("flow-down", "flow-up");
        navAnim = null;
      };
      if (dropEl && dropEl.animate) {
        var dStart = prevPos.top + (down ? 4 : prevPos.height - 16),
          dMid = down ? top - 10 : top + h - 4,
          dEnd = top + (down ? h - 14 : 2);
        dropAnim = dropEl.animate(
          [
            {
              opacity: 0.72,
              height: "14px",
              transform: "translateY(" + dStart + "px) scaleX(0.85)",
            },
            {
              opacity: 0.55,
              height: Math.min(28, 12 + span * 0.14) + "px",
              transform: "translateY(" + dMid + "px) scaleX(0.45)",
              offset: 0.52,
            },
            {
              opacity: 0,
              height: "10px",
              transform: "translateY(" + dEnd + "px) scaleX(0.25)",
            },
          ],
          {
            duration: dur + 60,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
        );
      }
    }
  }
  function render() {
    if (!me) return;
    var m = menu(),
      cur =
        m.filter(function (x) {
          return x[0] === ui.view;
        })[0] || m[0];
    var changed = !!(lastView && lastView !== cur[0]);
    var prevEl = $("#nav a[aria-current='page']");
    var prevPos = prevEl
      ? { top: prevEl.offsetTop, height: prevEl.offsetHeight }
      : null;
    ui.view = cur[0];
    $("#nav").innerHTML =
      '<span class="nav-drop" id="navDrop" aria-hidden="true"></span>' +
      '<span class="nav-pill" id="navPill" aria-hidden="true"></span>' +
      m
        .map(function (x) {
          return (
            '<a href="#' +
            x[0] +
            '"' +
            (x === cur ? ' aria-current="page"' : "") +
            '><span class="nav-lbl">' +
            (NAV_ICONS[x[0]] || "") +
            "<span>" +
            x[1] +
            "</span></span>" +
            (x[3] ? '<span class="badge">' + x[3] + "</span>" : "") +
            "</a>"
          );
        })
        .join("");
    syncNavPill(prevPos, changed);
    $("#sideFoot").innerHTML =
      '<div class="whoami"><div class="who-name"><b>' +
      esc(me.name) +
      '</b><span class="who-status">' +
      esc(me.status || "Status belum diisi") +
      "</span></div>" +
      pill(isAdmin() ? "info" : "neutral", ROLE[me.role]) +
      '</div><button class="btn sm" type="button" data-act="logout">Keluar</button>';
    updateTopbar();
    tblRegistry = {};
    var mainEl = $("#main");
    mainEl.innerHTML = cur[2]();
    // pilihan file bukti tidak hilang saat halaman digambar ulang (ganti ruang / tanggal)
    var bukti = $("#bookEvidence");
    if (bukti && ui.bukti && window.DataTransfer) {
      var dt = new DataTransfer();
      dt.items.add(ui.bukti);
      bukti.files = dt.files;
    }
    if (changed) {
      mainEl.classList.remove("page-enter");
      void mainEl.offsetWidth;
      mainEl.classList.add("page-enter");
    }
    lastView = cur[0];
  }
  function updateNavBadges() {
    var m = menu();
    m.forEach(function (x) {
      var link = $('#nav a[href="#' + x[0] + '"]');
      if (!link) return;
      var badge = link.querySelector(".badge");
      if (x[3]) {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "badge";
          link.appendChild(badge);
        }
        badge.textContent = String(x[3]);
      } else if (badge) {
        badge.remove();
      }
    });
  }
  function updateSideFoot() {
    var sf = $("#sideFoot");
    if (!sf || !me) return;
    var b = sf.querySelector(".who-name b"),
      st = sf.querySelector(".who-status");
    if (b) b.textContent = me.name;
    if (st) st.textContent = me.status || "Status belum diisi";
  }
  function updateSelectOptions(sel, options, selectedVal) {
    if (!sel) return;
    sel.innerHTML = opts(options, selectedVal);
  }
  function patchTable(cfg) {
    var box = $("#tblBody_" + cfg.id);
    if (!box) return false;
    var active = document.activeElement;
    if (active && box.contains(active) && active.tagName === "SELECT") {
      pendingTableSync = true;
      return false;
    }
    pendingTableSync = false;
    tblRegistry[cfg.id] = cfg;
    if (cfg.filter2) {
      var f2El = document.querySelector('[data-tbl-f2="' + cfg.id + '"]');
      if (f2El) {
        var st = getTblState(cfg.id);
        updateSelectOptions(
          f2El,
          [["", cfg.filter2.label]].concat(cfg.filter2.options),
          st.f2,
        );
      }
    }
    var h2 = box.parentNode && box.parentNode.querySelector(".table-title-wrap h2");
    if (h2) h2.textContent = cfg.title;
    renderTableBody(cfg.id);
    return true;
  }
  function patchView() {
    if (!me) return;
    var m = menu(),
      cur =
        m.filter(function (x) {
          return x[0] === ui.view;
        })[0] || m[0];
    if (!cur || !$("#nav a[href='#" + cur[0] + "']")) {
      render();
      return;
    }
    updateNavBadges();
    updateSideFoot();
    updateTopbar();
    var view = cur[0],
      kpi = $("#kpiWrap");
    if (isAdmin()) {
      if (view === "booking") {
        if (kpi) kpi.innerHTML = adminBookingKpisHtml();
        patchTable(adminBookingsTableCfg());
        renderJadwal();
        return;
      }
      if (view === "laporan") {
        if (kpi) kpi.innerHTML = adminReportKpisHtml();
        patchTable(adminReportsTableCfg());
        return;
      }
      if (view === "ruang") {
        patchTable(adminLabsTableCfg());
        return;
      }
      if (view === "denah") {
        var ml = $("#mapLabSelect");
        if (!S.labs.length || !ml) {
          render();
          return;
        }
        if (!labById(mapDraft.lab)) {
          mapDraft.lab = S.labs[0].id;
          mapDraft.loaded = "";
          render();
          return;
        }
        updateSelectOptions(
          ml,
          S.labs.map(function (l) {
            return [l.id, l.name];
          }),
          mapDraft.lab,
        );
        return;
      }
      if (view === "akun") {
        patchTable(adminUsersTableCfg());
        return;
      }
      if (view === "statistik") {
        render();
        return;
      }
    } else {
      if (view === "booking") {
        var sel = $("#bookLabSelect");
        if (!S.labs.length || !sel) {
          render();
          return;
        }
        renderJadwal();
        if (!labById(ui.lab)) ui.lab = S.labs[0].id;
        var l = labById(ui.lab),
          busy = busyList();
        updateSelectOptions(
          sel,
          S.labs.map(function (x) {
            return [x.id, x.name];
          }),
          ui.lab,
        );
        var dt = $("#bookDateInput");
        if (dt) {
          dt.min = today();
          if (l.maxAhead) dt.max = addDays(l.maxAhead);
          else dt.removeAttribute("max");
        }
        var rc = $("#labRoomCap");
        if (rc) rc.textContent = l.room + " · kapasitas " + l.capacity + " orang";
        var rn = $("#labRuleNote");
        if (rn) rn.textContent = "Aturan booking: " + ruleText(l);
        var bsw = $("#busySlotsWrap");
        if (bsw) bsw.innerHTML = busySlotsHtml(busy);
        var rw = $("#recoWrap");
        if (rw) {
          var rh = recoHtml();
          if (rw.__h !== rh) {
            rw.innerHTML = rh;
            rw.__h = rh;
          }
        }
        var tf = document.querySelector('[data-bind="tFrom"]'),
          tt = document.querySelector('[data-bind="tTo"]');
        if (tf) {
          tf.min = hm(l.open);
          tf.max = hm(l.close);
        }
        if (tt) {
          tt.min = hm(l.open);
          tt.max = hm(l.close);
        }
        updateBookUi();
        var lmw = $("#labMapWrap");
        if (lmw) lmw.innerHTML = labMapSectionHtml(l);
        patchTable(userBookingsTableCfg());
        return;
      }
      if (view === "lapor") {
        var rSel = $("#repLabSelect");
        if (rSel) {
          var prevVal = rSel.value;
          updateSelectOptions(
            rSel,
            S.labs.map(function (x) {
              return [x.id, x.name];
            }),
            labById(prevVal) ? prevVal : S.labs[0] ? S.labs[0].id : "",
          );
        }
        var rmw = $("#repMapWrap"),
          rsl = $("#repLabSelect"),
          rit = $("#repItemInput");
        if (rmw && rsl) {
          var hh = repMapHtml(rsl.value, rit ? rit.value.trim() : "");
          if (rmw.__h !== hh) {
            rmw.innerHTML = hh;
            rmw.__h = hh;
          }
        }
        patchTable(userReportsTableCfg());
        return;
      }
    }
  }
  function recomputeBookingStatuses() {
    var clk = serverNow(),
      d = clk.date,
      m = clk.min,
      changed = false,
      prevCopy = Object.assign({}, S, {
        bookings: S.bookings.map(function (b) {
          return Object.assign({}, b);
        }),
      });
    S.bookings.forEach(function (b) {
      if (b.noshow) return;
      if (b.fin || b.date < d || (b.date === d && m >= b.to)) {
        if (b.st !== "selesai") {
          b.st = "selesai";
          changed = true;
        }
        return;
      }
      if (b.approval === "menunggu" || (!b.approval && b.st === "menunggu")) {
        if (b.st !== "menunggu") {
          b.st = "menunggu";
          changed = true;
        }
        return;
      }
      if (b.date > d) return;
      var nextSt = m >= b.from ? "berjalan" : "akan";
      if (b.st !== nextSt) {
        b.st = nextSt;
        changed = true;
      }
    });
    if (changed) {
      var alerts = diffState(prevCopy, S);
      if (alerts.length) {
        showRealtimeAlerts(alerts);
      }
      patchView();
    } else if (ui.view === "booking" && ui.date === d) {
      updateBookUi();
    }
    return changed;
  }
  function pollInterval() {
    return document.hidden ? 15000 : 2500;
  }
  function scheduleSync(delay) {
    clearTimeout(syncTimer);
    if (!me) return;
    syncTimer = setTimeout(
      function () {
        pollSync(false);
      },
      typeof delay === "number" ? delay : pollInterval(),
    );
  }
  function scheduleTick() {
    clearTimeout(tickTimer);
    if (!me) return;
    var clk = serverNow();
    var msToNextMin = Math.max(500, (60 - clk.sec) * 1000 + 250);
    tickTimer = setTimeout(function () {
      if (!me) return;
      var cur = serverNow();
      var transitioned = recomputeBookingStatuses();
      if (cur.crossedDay || transitioned) {
        pollSync(true);
      }
      scheduleTick();
    }, msToNextMin);
  }
  function pollSync(force) {
    if (!me) return;
    if (syncInFlight) {
      if (force) scheduleSync(350);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      rtOffline = true;
      scheduleSync(4000);
      return;
    }
    syncInFlight = true;
    var gen = syncGen,
      clk = serverNow();
    api("GET", "/sync", null, { v: syncVer, d: clk.date, m: clk.min })
      .then(function (d) {
        syncInFlight = false;
        if (!me) return;
        syncFailCount = 0;
        if (rtOffline) {
          rtOffline = false;
          toast("Kembali terhubung. Data disinkronkan.", "good");
        }
        if (gen !== syncGen) {
          scheduleSync();
          return;
        }
        if (d.changed && d.state) {
          applyState(d.state, { silent: true });
        } else {
          if (d.now) updateClock(d.now);
          if (typeof d.ver === "number") syncVer = d.ver;
          recomputeBookingStatuses();
          scheduleTick();
        }
        scheduleSync();
      })
      .catch(function () {
        syncInFlight = false;
        if (!me) return;
        syncFailCount++;
        if (syncFailCount >= 2 && !rtOffline) {
          rtOffline = true;
        }
        scheduleSync(rtOffline ? 5000 : pollInterval());
      });
  }
  function startSync() {
    stopSync();
    if (!me) return;
    rtOffline = false;
    syncFailCount = 0;
    scheduleSync();
    scheduleTick();
  }
  function stopSync() {
    clearTimeout(syncTimer);
    clearTimeout(tickTimer);
    syncTimer = null;
    tickTimer = null;
    syncInFlight = false;
  }
  function enterApp(user) {
    me = user;
    lastView = "";
    syncVer = 0;
    serverClock = null;
    resetUi();
    $("#authRoot").innerHTML = "";
    document.body.classList.remove("guest");
    ui.view = location.hash.slice(1);
    return refresh()
      .then(function () {
        startSync();
        if (pendingCheckin) processPendingCheckin();
        else maybeOnboard();
      })
      .catch(function (e) {
        toast(e.message);
      });
  }
  function setNavOpen(open) {
    var side = $("#side"),
      btn = $("#navToggle");
    if (!side) return;
    side.classList.toggle("open", !!open);
    document.body.classList.toggle("nav-open", !!open);
    if (btn) {
      btn.setAttribute("aria-expanded", String(!!open));
      var label = open ? "Tutup menu" : "Buka menu";
      btn.title = label;
      btn.setAttribute("aria-label", label);
    }
    if (open) syncNavPill(null, false);
  }
  window.addEventListener("resize", function () {
    if (window.innerWidth > 820) setNavOpen(false);
    syncNavPill(null, false);
  });
  window.addEventListener("hashchange", function () {
    ui.view = location.hash.slice(1);
    setNavOpen(false);
    render();
    window.scrollTo(0, 0);
  });

  /* ---------- aksi ---------- */
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".popover-wrap")) closePopovers();
    var pBtn = e.target.closest("[data-tbl-page]");
    if (pBtn) {
      var tid = pBtn.dataset.tblPage,
        p = +pBtn.dataset.p;
      if (!isNaN(p)) {
        getTblState(tid).page = p;
        renderTableBody(tid);
      }
      return;
    }
    if (e.target.closest("#nav a")) {
      setNavOpen(false);
      return;
    }
    var cell = e.target.closest("[data-mapx]");
    if (cell) {
      paintCell(+cell.dataset.mapx, +cell.dataset.mapy);
      render();
      return;
    }
    var pickBtn = e.target.closest("[data-pick]");
    if (pickBtn) {
      pickReportItem(pickBtn.dataset.pick);
      return;
    }
    var el = e.target.closest("[data-act]");
    if (!el) return;
    var a = el.dataset.act,
      id = el.dataset.id;
    if (handleExtraAct(a, el, id)) return;
    if (a === "toggleNotif") {
      var nm = $("#notifMenu"),
        wasHidden = nm && nm.hidden;
      closePopovers();
      if (nm && wasHidden) {
        markNotifsRead(buildNotifications());
        var nb = $("#notifBadge");
        if (nb) {
          nb.hidden = true;
          nb.textContent = "0";
        }
        var lbl = nm.querySelector(".pop-head .muted");
        if (lbl && nm.querySelector(".pop-list")) lbl.textContent = "Sudah dibaca";
        nm.hidden = false;
        el.setAttribute("aria-expanded", "true");
        setBellState(0);
      }
      return;
    }
    if (a === "toggleProfile") {
      var pm = $("#profileMenu"),
        wasH = pm && pm.hidden;
      closePopovers();
      if (pm && wasH) {
        openProfileMenu(pm);
        el.setAttribute("aria-expanded", "true");
      }
      return;
    }
    if (a === "navGo") {
      closePopovers();
      location.hash = "#" + el.dataset.v;
      return;
    }
    if (a === "scrim") {
      if (e.target === el) closeModal();
      return;
    }
    if (a === "close") return closeModal();
    if (a === "authTab") return flipAuth(el.dataset.m);
    if (a === "pokeBot") return botReact("wave");
    if (a === "toggleNav") {
      var side = $("#side");
      setNavOpen(!(side && side.classList.contains("open")));
      return;
    }
    if (a === "closeNav") {
      setNavOpen(false);
      return;
    }
    if (a === "logout") {
      setNavOpen(false);
      stopSync();
      api("POST", "/logout")
        .catch(function () {})
        .then(function () {
          me = null;
          S = EMPTY();
          syncVer = 0;
          serverClock = null;
          broadcastSync({ type: "logout" });
          history.replaceState(null, "", location.pathname);
          showAuth("login");
        });
      return;
    }
    if (a === "toggleTheme") {
      setTheme(currentTheme() === "dark" ? "light" : "dark");
      return;
    }
    if (a === "jdwDetail") {
      var d = sumberJadwal().filter(function (b) {
        return String(b.id) === String(id);
      })[0];
      if (!d) return;
      var baris = [
        ["Ruang", labName(d.lab)],
        ["Tanggal", fmtDate(d.date)],
        ["Jam", jam(d.from, d.to)],
        ["Pemesan", d.by],
        ["Keperluan", d.purpose === "Terisi" ? "" : d.purpose],
        ["Status", d.st === "menunggu" ? "Menunggu persetujuan" : "Terisi"],
      ];
      modal(
        "Detail booking",
        baris
          .filter(function (r) {
            return r[1];
          })
          .map(function (r) {
            return "<p><b>" + r[0] + ":</b> " + esc(r[1]) + "</p>";
          })
          .join(""),
      );
      return;
    }
    if (a === "jdwLab") {
      ui.jdwLab = +id;
      var menuLab = $(".jdw-dd");
      if (menuLab) menuLab.open = false;
      return renderJadwal();
    }
    if (a === "jdwWeek") {
      ui.jdwWeek = +id ? (ui.jdwWeek || 0) + +id : 0;
      return renderJadwal();
    }
    if (a === "toggleBook") {
      ui.allBook = !ui.allBook;
      return render();
    }
    if (a === "tool") {
      mapDraft.kind = id;
      return render();
    }
    if (a === "addType") {
      var nid = newTypeId(),
        base = "Barang baru",
        nn = 1;
      while (
        mapDraft.types.some(function (t) {
          return t.name === base + " " + nn;
        })
      )
        nn++;
      mapDraft.types.push({ id: nid, name: base + " " + nn, color: "#0d9488" });
      mapDraft.kind = nid;
      return render();
    }
    if (a === "delType") {
      var tt = typeById(id);
      if (!tt) return;
      if (mapDraft.types.length <= 1)
        return toast("Minimal harus ada satu barang.");
      var used = mapDraft.items.filter(function (it) {
        return it.t === id;
      }).length;
      if (
        used &&
        !confirm(
          'Hapus barang "' + tt.name + '"? ' + used + " kotak di denah ikut dihapus.",
        )
      )
        return;
      mapDraft.items = mapDraft.items.filter(function (it) {
        return it.t !== id;
      });
      mapDraft.types = mapDraft.types.filter(function (t) {
        return t.id !== id;
      });
      if (mapDraft.kind === id) mapDraft.kind = mapDraft.types[0].id;
      return render();
    }
    if (a === "genMap") {
      var n = Math.floor(mapDraft.rows),
        p = Math.floor(mapDraft.cols);
      if (!(n >= 1 && n <= 12) || !(p >= 1 && p <= 18) || n * p > 96)
        return toast(
          "Isi 1-12 baris dan 1-18 kolom (paling banyak 96 komputer).",
        );
      if (
        mapDraft.items.length &&
        !confirm("Ganti denah yang sekarang dengan susunan baru?")
      )
        return;
      var g = autoMap(n, p);
      mapDraft.width = g.width;
      mapDraft.height = g.height;
      mapDraft.items = g.items;
      return render();
    }
    if (a === "clearMap") {
      if (confirm("Kosongkan semua objek pada denah ini?")) {
        mapDraft.items = [];
        render();
      }
      return;
    }
    if (a === "saveMap") {
      act(
        "POST",
        "/maps/" + mapDraft.lab,
        {
          layout: {
            width: mapDraft.width,
            height: mapDraft.height,
            items: mapDraft.items,
            types: mapDraft.types,
          },
        },
        "Denah lab berhasil disimpan.",
      );
      return;
    }
    if (a === "approve") {
      act("POST", "/bookings/" + id + "/approve", null, "Booking disetujui.");
      return;
    }
    if (a === "delBooking")
      return confirmBox(
        "Hapus booking",
        "Hapus riwayat booking ini secara permanen?",
        "delBookingYes",
        id,
      );
    if (a === "delBookingYes") {
      closeModal();
      act("DELETE", "/bookings/" + id, null, "Booking dihapus.");
      return;
    }
    if (a === "cancel")
      return confirmBox(
        "Batalkan booking",
        "Booking ini akan dihapus.",
        "cancelYes",
        id,
      );
    if (a === "finish")
      return modal(
        "Selesai memakai lab",
        '<p>Tandai bahwa lab ini sudah tidak dipakai? Sisa jam booking akan terlihat kosong untuk pengguna lain.</p><div class="actions"><button class="btn primary" type="button" data-act="finishYes" data-id="' +
          id +
          '">Ya, sudah selesai</button><button class="btn" type="button" data-act="close">Batal</button></div>',
      );
    if (a === "finishYes") {
      closeModal();
      act(
        "POST",
        "/bookings/" + id + "/finish",
        null,
        "Booking ditandai selesai. Lab kembali kosong.",
      );
      return;
    }
    if (a === "cancelYes") {
      closeModal();
      act("DELETE", "/bookings/" + id, null, "Booking dibatalkan.");
      return;
    }
    if (a === "profile") return profileModal(id);
    if (a === "editLab") return modal("Ubah ruang lab", labForm(labById(id)));
    if (a === "delLab")
      return confirmBox(
        "Hapus ruang lab",
        "Hapus <b>" +
          esc(labName(id)) +
          "</b>? Semua booking dan laporan di ruang ini ikut terhapus.",
        "delLabYes",
        id,
      );
    if (a === "delLabYes") {
      closeModal();
      act("DELETE", "/labs/" + id, null, "Ruang lab dihapus.");
      return;
    }
    if (a === "pw")
      return modal(
        "Ganti password: " + userById(id).name,
        '<form class="form" data-form="pw" data-id="' +
          esc(id) +
          '"><label>Password baru<input name="password" type="password" required minlength="8" autocomplete="new-password"></label><div class="note">Pengguna ini akan dikeluarkan dari semua sesi.</div><div class="actions"><button class="btn primary" type="submit">Simpan</button></div></form>',
      );
    if (a === "delUser")
      return confirmBox(
        "Hapus akun",
        "Hapus akun <b>" +
          esc(userById(id).name) +
          "</b>? Booking yang akan datang dibatalkan. Laporannya tetap tersimpan.",
        "delUserYes",
        id,
      );
    if (a === "delUserYes") {
      closeModal();
      act("DELETE", "/users/" + id, null, "Akun dihapus.");
      return;
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      closeModal();
      closePopovers();
      setNavOpen(false);
    }
  });
  document.addEventListener("input", function (e) {
    if (e.target.dataset.tblQ) {
      var tid = e.target.dataset.tblQ;
      getTblState(tid).q = e.target.value;
      getTblState(tid).page = 1;
      renderTableBody(tid);
      return;
    }
    var k = e.target.dataset.bind;
    if (e.target.dataset.gen) mapDraft[e.target.dataset.gen] = +e.target.value;
    if (k === "purpose") ui.purpose = e.target.value;
    if (k === "tFrom" || k === "tTo") {
      ui[k] = e.target.value;
      updateBookUi();
    }
  });
  document.addEventListener("change", function (e) {
    if (e.target.dataset.tname || e.target.dataset.tcolor) {
      var tid = e.target.dataset.tname || e.target.dataset.tcolor,
        ok = e.target.dataset.tname
          ? updateType(tid, "name", e.target.value)
          : updateType(tid, "color", e.target.value);
      if (ok === false) toast("Nama barang tidak boleh kosong.");
      render();
      return;
    }
    if (e.target.dataset.tblF) {
      var tf = e.target.dataset.tblF;
      getTblState(tf).f1 = e.target.value;
      getTblState(tf).page = 1;
      renderTableBody(tf);
      return;
    }
    if (e.target.dataset.tblF2) {
      var tf2 = e.target.dataset.tblF2;
      getTblState(tf2).f2 = e.target.value;
      getTblState(tf2).page = 1;
      renderTableBody(tf2);
      return;
    }
    if (e.target.dataset.tblSize) {
      var ts = e.target.dataset.tblSize;
      getTblState(ts).size = +e.target.value || 8;
      getTblState(ts).page = 1;
      renderTableBody(ts);
      return;
    }
    if (e.target.id === "bookEvidence") {
      var file = e.target.files[0] || null;
      if (file && file.size > 5 * 1024 * 1024) {
        toast("Ukuran bukti maksimal 5 MB.");
        e.target.value = "";
        file = null;
      }
      ui.bukti = file;
      return;
    }
    var k = e.target.dataset.bind,
      v = e.target.value,
      id = e.target.dataset.id;
    if (k === "repLab") {
      var rmw2 = $("#repMapWrap");
      if (rmw2) {
        var hh2 = repMapHtml(v, "");
        rmw2.innerHTML = hh2;
        rmw2.__h = hh2;
      }
      return;
    }
    if (!k || k === "purpose" || k === "tFrom" || k === "tTo") return;
    if (k === "lab") {
      ui.lab = +v;
      render();
    }
    if (k === "mapLab") {
      mapDraft.lab = +v;
      mapDraft.loaded = "";
      render();
    }
    if (k === "date") {
      ui.date = !v || v < today() ? today() : v;
      render();
    }
    if (k === "repStatus") {
      ui.repStatus = v;
      render();
    }
    if (k === "status")
      act(
        "POST",
        "/reports/" + id + "/status",
        { status: v },
        "Status laporan diubah.",
      );
    if (k === "role")
      act("POST", "/users/" + id + "/role", { role: v }, "Peran diubah.").then(
        function (r) {
          if (!r) render();
        },
      );
  });
  document.addEventListener("submit", function (e) {
    var f = e.target.closest("form[data-form]");
    if (!f) return;
    e.preventDefault();
    var type = f.dataset.form,
      id = f.dataset.id,
      body = {},
      btn = f.querySelector("button[type=submit]");
    new FormData(f).forEach(function (v, k) {
      body[k] = k === "password" || k === "old" ? String(v) : String(v).trim();
    });
    btn.disabled = true;
    var done = function () {
      btn.disabled = false;
    };
    if (type === "cekinCode") {
      api("POST", "/bookings/checkin", { lab: +id, token: body.token })
        .then(function (r) {
          closeModal();
          return refresh({ fromOwnAction: true }).then(function () {
            toast("Cek-in berhasil di " + (r.lab || "lab") + ".", "good");
          });
        })
        .catch(function (x) {
          done();
          toast(x.message, "crit");
        });
      return;
    }
    if (type === "login" || type === "register") {
      api("POST", "/" + type, body)
        .then(function (r) {
          history.replaceState(null, "", location.pathname);
          return enterApp(r.user);
        })
        .catch(function (x) {
          done();
          var m = f.querySelector(".authmsg");
          m.hidden = false;
          m.textContent = x.message;
          botReact("error");
        });
      return;
    }
    if (type === "profile") {
      api("POST", "/profile", body)
        .then(function (r) {
          me = r.user;
          return refresh({ fromOwnAction: true }).then(function () {
            toast("Profil disimpan.");
          });
        })
        .catch(function (x) {
          done();
          toast(x.message);
        });
      return;
    }
    if (type === "myPw") {
      api("POST", "/password", body)
        .then(function () {
          done();
          f.reset();
          toast("Password diganti.");
        })
        .catch(function (x) {
          done();
          toast(x.message);
        });
      return;
    }
    if (type === "book") {
      body.lab = ui.lab;
      body.date = ui.date;
      body.from = ui.tFrom;
      body.to = ui.tTo;
      var data = new FormData(f);
      Object.keys(body).forEach(function (k) {
        if (k !== "evidence") data.set(k, body[k]);
      });
      apiForm("/bookings", data)
        .then(function () {
          ui.tFrom = ui.tTo = "";
          ui.purpose = "";
          ui.bukti = null;
          f.reset();
          return refresh({ fromOwnAction: true }).then(function () {
            done();
            render();
            toast("Lab berhasil dibooking.");
          });
        })
        .catch(function (x) {
          done();
          toast(x.message);
          refresh({ fromOwnAction: true });
        });
      return;
    }
    if (type === "report") {
      apiForm("/reports", new FormData(f))
        .then(function () {
          f.reset();
          return refresh({ fromOwnAction: true });
        })
        .then(function () {
          toast("Laporan dan bukti berhasil dikirim.");
          done();
        })
        .catch(function (x) {
          done();
          toast(x.message);
        });
      return;
    }
    if (type === "lab") {
      act(
        "POST",
        "/labs" + (id ? "/" + id : ""),
        body,
        id ? "Ruang lab disimpan." : "Ruang lab ditambahkan.",
      ).then(function (r) {
        done();
        if (r && id) closeModal();
      });
      return;
    }
    if (type === "addUser") {
      act("POST", "/users", body, "Akun dibuat.").then(done);
      return;
    }
    if (type === "pw") {
      api("POST", "/users/" + id + "/password", body)
        .then(function () {
          closeModal();
          toast("Password diganti.");
        })
        .catch(function (x) {
          done();
          toast(x.message);
        });
      return;
    }
  });

  document.addEventListener("focusout", function (e) {
    if (pendingTableSync && e.target && e.target.tagName === "SELECT") {
      setTimeout(function () {
        if (!pendingTableSync) return;
        var active = document.activeElement;
        if (!active || active.tagName !== "SELECT") {
          pendingTableSync = false;
          patchView();
        }
      }, 60);
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (!me) return;
    if (!document.hidden) {
      pollSync(true);
    } else {
      scheduleSync();
    }
  });
  window.addEventListener("focus", function () {
    if (me) pollSync(true);
  });
  window.addEventListener("online", function () {
    if (me) pollSync(true);
  });
  window.addEventListener("offline", function () {
    if (!me) return;
    rtOffline = true;
  });
  function handleCrossTabMessage(msg) {
    if (!msg || msg.tab === TAB_ID) return;
    if (msg.type === "logout" && me) {
      handleUnauthorized("Anda telah keluar di tab lain.");
      return;
    }
    if (msg.type === "sync" && me && (!msg.ver || msg.ver > syncVer)) {
      pollSync(true);
    }
  }
  if (syncBC) {
    syncBC.onmessage = function (ev) {
      handleCrossTabMessage(ev.data);
    };
  }
  window.addEventListener("storage", function (e) {
    if (e.key !== SYNC_CH_KEY || !e.newValue) return;
    try {
      handleCrossTabMessage(JSON.parse(e.newValue));
    } catch (err) {}
  });

  /* ---------- scan QR dengan kamera ---------- */
  function bacaQr(sumber, w, h) {
    var c = document.createElement("canvas");
    var k = Math.min(1, 1000 / Math.max(w, h));
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    var x = c.getContext("2d");
    x.drawImage(sumber, 0, 0, c.width, c.height);
    var d = x.getImageData(0, 0, c.width, c.height);
    var hasil = window.jsQR && jsQR(d.data, d.width, d.height);
    return hasil ? hasil.data : "";
  }
  function pakaiQr(teks) {
    var m = /#cekin=(\d+)\.([A-Za-z0-9]{4,16})$/.exec(teks);
    if (!m) return false;
    pendingCheckin = { lab: +m[1], token: m[2] };
    closeModal();
    processPendingCheckin();
    return true;
  }
  function fotoQr() {
    var f = $("#qrFoto");
    f.onchange = function () {
      if (!f.files[0]) return;
      var img = new Image();
      img.onload = function () {
        if (!pakaiQr(bacaQr(img, img.width, img.height)))
          toast("QR tidak terbaca. Foto lebih dekat dan jelas.", "warn");
        URL.revokeObjectURL(img.src);
        f.value = "";
      };
      img.src = URL.createObjectURL(f.files[0]);
    };
    f.click();
  }
  /* ---------- cek-in lewat tautan QR ---------- */
  var pendingCheckin = null;
  (function () {
    var m = /^#cekin=(\d+)\.([A-Za-z0-9]{4,16})$/.exec(location.hash);
    if (m) {
      pendingCheckin = { lab: +m[1], token: m[2] };
      history.replaceState(null, "", location.pathname + location.search);
    }
  })();
  function processPendingCheckin() {
    var pc = pendingCheckin;
    pendingCheckin = null;
    if (!pc || !me) return;
    if (isAdmin()) {
      toast("Akun admin tidak bisa cek-in. Masuk dengan akun pengguna.", "warn");
      return;
    }
    api("POST", "/bookings/checkin", pc)
      .then(function (r) {
        return refresh({ fromOwnAction: true }).then(function () {
          toast(
            r.already
              ? "Anda sudah cek-in di " + r.lab + "."
              : "Cek-in berhasil di " + r.lab + ". Selamat menggunakan lab!",
            "good",
          );
        });
      })
      .catch(function (x) {
        toast(x.message, "crit");
      });
  }
  var qrStream = null, qrScanTimer = null, qrDetector = null;
  function stopQrScanner() {
    if (qrScanTimer) { clearTimeout(qrScanTimer); qrScanTimer = null; }
    if (qrStream) { qrStream.getTracks().forEach(function (t) { t.stop(); }); qrStream = null; }
    if (qrDetector) qrDetector = null;
    var video = $("#qrCameraVideo");
    if (video) { video.pause(); video.srcObject = null; }
  }
  function submitScannedQr(raw) {
    var m = /#cekin=(\d+)\.([A-Za-z0-9]{4,16})/.exec(String(raw || ""));
    if (!m) { toast("QR bukan QR cek-in SpaceLab.", "crit"); return; }
    stopQrScanner();
    api("POST", "/bookings/checkin", { lab: +m[1], token: m[2] })
      .then(function (r) {
        closeModal();
        return refresh({ fromOwnAction: true }).then(function () {
          toast((r.already ? "Anda sudah cek-in di " : "Cek-in berhasil di ") + (r.lab || "lab") + ".", "good");
        });
      })
      .catch(function (x) { toast(x.message, "crit"); });
  }
  function startQrScanner() {
    var note = $("#qrScanNote"), video = $("#qrCameraVideo");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof window.BarcodeDetector !== "function") {
      if (note) note.textContent = "Kamera langsung tidak didukung (butuh HTTPS). Foto QR di pintu lab, atau masukkan kode manual di bawah.";
      fotoQr();
      return;
    }
    stopQrScanner();
    note.textContent = "Meminta izin kamera…";
    qrDetector = new BarcodeDetector({ formats: ["qr_code"] });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false })
      .then(function (stream) {
        qrStream = stream;
        video.srcObject = stream;
        video.hidden = false;
        return video.play();
      }).then(function () {
        note.textContent = "Arahkan kamera belakang ke QR di pintu lab.";
        var scan = function () {
          if (!qrStream || !video || video.readyState < 2) return;
          qrDetector.detect(video).then(function (codes) {
            if (codes && codes.length && codes[0].rawValue) submitScannedQr(codes[0].rawValue);
            else if (qrStream) qrScanTimer = setTimeout(scan, 220);
          }).catch(function () { if (qrStream) qrScanTimer = setTimeout(scan, 450); });
        };
        scan();
      }).catch(function (err) {
        stopQrScanner();
        note.textContent = err && err.name === "NotAllowedError"
          ? "Izin kamera ditolak. Aktifkan izin kamera untuk situs ini, lalu coba lagi."
          : "Kamera tidak dapat dibuka. Pastikan situs memakai HTTPS dan kamera tidak sedang digunakan aplikasi lain.";
      });
  }
  function cekinModal(bookingId, labId) {
    modal(
      "Scan QR untuk cek-in",
      '<p class="muted small">Arahkan kamera belakang HP ke QR yang ditempel di pintu laboratorium. Cek-in akan diproses otomatis setelah QR terbaca.</p>' +
        '<div class="qr-scanner-wrap"><video id="qrCameraVideo" class="qr-camera" playsinline muted hidden></video><input id="qrFoto" type="file" accept="image/*" capture="environment" hidden><div id="qrScanNote" class="qr-scan-note">Tekan tombol di bawah untuk membuka kamera.</div></div>' +
        '<div class="actions" style="justify-content:center;margin:12px 0 18px"><button class="btn primary" type="button" data-act="startQrScan">Buka Kamera &amp; Scan QR</button><button class="btn" type="button" data-act="stopQrScan">Matikan Kamera</button></div>' +
        '<details class="qr-manual"><summary>Masukkan kode secara manual</summary><form class="form" data-form="cekinCode" data-id="' + esc(labId) + '">' +
        '<label>Kode cek-in<input name="token" required maxlength="16" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:3px" placeholder="mis. A1B2C3D4"></label>' +
        '<div class="actions"><button class="btn primary" type="submit">Cek-in</button><button class="btn" type="button" data-act="close">Batal</button></div></form></details>',
    );
  }
  function pickReportItem(label) {
    var inp = $("#repItemInput");
    if (inp) inp.value = label;
    var g = guessType(label),
      sel = document.querySelector('select[name="type"]');
    if (g && sel) sel.value = g;
    var rmw = $("#repMapWrap"),
      rsl = $("#repLabSelect");
    if (rmw && rsl) {
      var h = repMapHtml(rsl.value, label);
      rmw.innerHTML = h;
      rmw.__h = h;
    }
    var d = document.querySelector('textarea[name="desc"]');
    if (d) d.focus({ preventScroll: true });
  }

  /* ---------- ekspor Excel / PDF ---------- */
  function exportBtns(kind) {
    return (
      '<button class="btn" type="button" data-act="exportXls" data-kind="' + kind + '">Ekspor Excel</button>' +
      '<button class="btn" type="button" data-act="exportPdf" data-kind="' + kind + '">Cetak / PDF</button>'
    );
  }
  function bookingStatusText(b) {
    return b.noshow
      ? "Tidak hadir (dibatalkan otomatis)"
      : b.st === "menunggu"
        ? "Pending"
        : b.st === "selesai"
          ? "Selesai"
          : "Disetujui";
  }
  function exportData(kind) {
    var stamp = today();
    if (kind === "bookings") {
      return {
        name: "spacelab-booking-" + stamp,
        title: "Rekap Booking Lab",
        cols: ["Tanggal", "Jam", "Ruang lab", "Pemesan", "NIM / NIP", "Status akun", "Keperluan", "Status booking", "Cek-in"],
        rows: S.bookings
          .slice()
          .sort(function (a, b) {
            return a.date < b.date ? -1 : a.date > b.date ? 1 : a.from - b.from;
          })
          .map(function (b) {
            var u = b.uid ? userById(b.uid) : null;
            return [b.date, jam(b.from, b.to), labName(b.lab), b.by, u ? u.nim : "", b.ustatus || "", b.purpose, bookingStatusText(b), b.cin || ""];
          }),
      };
    }
    if (kind === "reports") {
      return {
        name: "spacelab-laporan-" + stamp,
        title: "Rekap Laporan Kerusakan",
        cols: ["Tanggal", "Ruang lab", "Alat", "Jenis", "Tingkat", "Kerusakan", "Pelapor", "Status"],
        rows: S.reports
          .slice()
          .sort(function (a, b) {
            return reportPriority(b).score - reportPriority(a).score || b.id - a.id;
          })
          .map(function (r) {
            return [String(r.created).slice(0, 10), labName(r.lab), r.item, r.type, r.sev, r.desc, r.by, r.status];
          }),
      };
    }
    var st = computeStats(),
      rows = [];
    rows.push(["Ringkasan", "Total booking terpakai", st.total]);
    rows.push(["Ringkasan", "Jam terpakai", (st.minutes / 60).toFixed(1)]);
    rows.push(["Ringkasan", "Tingkat kehadiran", st.attRate == null ? "-" : st.attRate + "%"]);
    rows.push(["Ringkasan", "Laporan masih terbuka", st.openReports]);
    st.labs.forEach(function (l) {
      rows.push(["Penggunaan per lab", l.name, l.n + " booking · " + (l.min / 60).toFixed(1) + " jam"]);
    });
    st.weekdays.forEach(function (n, i) {
      rows.push(["Booking per hari", HARI_PANJANG[i], n]);
    });
    st.hours.forEach(function (m, i) {
      if (m) rows.push(["Jam tersibuk", hm((HOUR0 + i) * 60) + "–" + hm((HOUR0 + i + 1) * 60), Math.round(m / 60 * 10) / 10 + " jam"]);
    });
    Object.keys(st.byType).forEach(function (k) {
      rows.push(["Laporan per jenis alat", k, st.byType[k]]);
    });
    Object.keys(st.bySev).forEach(function (k) {
      rows.push(["Laporan per tingkat", k, st.bySev[k]]);
    });
    st.topUsers.forEach(function (u) {
      rows.push(["Pengguna paling aktif", u.name, u.n + " booking"]);
    });
    return {
      name: "spacelab-statistik-" + stamp,
      title: "Statistik Penggunaan Lab (" + st.rangeLabel + ")",
      cols: ["Kategori", "Keterangan", "Nilai"],
      rows: rows,
    };
  }
  function tableMarkup(cols, rows) {
    return (
      '<table border="1" cellspacing="0" cellpadding="5"><thead><tr>' +
      cols.map(function (c) { return "<th>" + esc(c) + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      rows
        .map(function (r) {
          return "<tr>" + r.map(function (v) { return "<td>" + esc(v) + "</td>"; }).join("") + "</tr>";
        })
        .join("") +
      "</tbody></table>"
    );
  }
  function downloadXls(d) {
    var html =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"></head><body><h3>' +
      esc(d.title) + "</h3><p>SpaceLab · dibuat " + esc(fmtDate(today())) + "</p>" + tableMarkup(d.cols, d.rows) + "</body></html>";
    var blob = new Blob(["\ufeff" + html], { type: "application/vnd.ms-excel;charset=utf-8" }),
      a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = d.name + ".xls";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1000);
  }
  function printExport(d) {
    printHtmlDoc(
      '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(d.title) + "</title><style>" +
        "@page{size:A4 landscape;margin:12mm}body{font-family:Arial,sans-serif;font-size:11px;color:#111}" +
        "h1{font-size:18px;margin:0 0 2px}p{margin:0 0 10px;color:#555}table{border-collapse:collapse;width:100%}" +
        "th{background:#e8eefc;text-align:left}th,td{border:1px solid #999;padding:4px 6px;vertical-align:top}tr{page-break-inside:avoid}</style></head><body>" +
        "<h1>" + esc(d.title) + "</h1><p>SpaceLab · dicetak " + esc(fmtDate(today())) + "</p>" + tableMarkup(d.cols, d.rows) + "</body></html>",
    );
  }

  /* ---------- statistik admin ---------- */
  var HARI_PANJANG = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
  var HOUR0 = 7,
    HOUR1 = 21;
  function computeStats() {
    var d0 = today(),
      r = ui.statRange,
      start = r === "all" ? "" : addDays(-(+r)),
      bk = S.bookings.filter(function (b) {
        return b.approval === "disetujui" && b.date <= d0 && (!start || b.date >= start);
      }),
      used = bk.filter(function (b) {
        return !b.noshow;
      }),
      labs = {},
      hours = [],
      weekdays = [0, 0, 0, 0, 0, 0, 0],
      users = {};
    S.labs.forEach(function (l) {
      labs[l.id] = { name: l.name, n: 0, min: 0 };
    });
    for (var h = HOUR0; h < HOUR1; h++) hours.push(0);
    var minutes = 0;
    used.forEach(function (b) {
      var o = labs[b.lab];
      if (o) {
        o.n++;
        o.min += b.to - b.from;
      }
      minutes += b.to - b.from;
      weekdays[isoDay(b.date) - 1]++;
      for (var hh = HOUR0; hh < HOUR1; hh++) {
        var ov = Math.min(b.to, (hh + 1) * 60) - Math.max(b.from, hh * 60);
        if (ov > 0) hours[hh - HOUR0] += ov;
      }
      var key = b.uid || "x" + b.by;
      users[key] = users[key] || { name: b.by, n: 0 };
      users[key].n++;
    });
    var hadir = bk.filter(function (b) { return b.cin; }).length,
      absen = bk.filter(function (b) { return b.noshow; }).length,
      daily = [];
    for (var i = 13; i >= 0; i--) {
      var dd = addDays(-i);
      daily.push({
        date: dd,
        n: S.bookings.filter(function (b) {
          return b.approval === "disetujui" && !b.noshow && b.date === dd;
        }).length,
      });
    }
    var reps = S.reports.filter(function (x) {
        return !start || String(x.created).slice(0, 10) >= start;
      }),
      byType = {},
      bySev = {},
      byItem = {};
    reps.forEach(function (x) {
      byType[x.type] = (byType[x.type] || 0) + 1;
      bySev[x.sev] = (bySev[x.sev] || 0) + 1;
      var k = labName(x.lab) + " · " + x.item;
      byItem[k] = (byItem[k] || 0) + 1;
    });
    return {
      rangeLabel: r === "all" ? "semua waktu" : r + " hari terakhir",
      total: used.length,
      minutes: minutes,
      labs: Object.keys(labs).map(function (k) { return labs[k]; }).sort(function (a, b) { return b.n - a.n; }),
      hours: hours,
      weekdays: weekdays,
      daily: daily,
      hadir: hadir,
      absen: absen,
      attRate: hadir + absen ? Math.round((hadir / (hadir + absen)) * 100) : null,
      reps: reps,
      openReports: S.reports.filter(function (x) { return x.status !== "Selesai"; }).length,
      byType: byType,
      bySev: bySev,
      topItems: Object.keys(byItem).map(function (k) { return { label: k, val: byItem[k] }; }).sort(function (a, b) { return b.val - a.val; }).slice(0, 5),
      topUsers: Object.keys(users).map(function (k) { return users[k]; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 5),
    };
  }
  function barRows(rows, fmt) {
    if (!rows.length || !rows.some(function (r) { return r.val > 0; }))
      return '<div class="empty-mini">Belum ada data pada periode ini.</div>';
    var max = Math.max.apply(null, rows.map(function (r) { return r.val; })) || 1;
    return (
      '<div class="bars">' +
      rows
        .map(function (r) {
          return (
            '<div class="bar-row"><span class="bar-lbl" title="' + esc(r.label) + '">' + esc(r.label) +
            '</span><div class="bar-track"><div class="bar-fill ' + (r.cls || "") + '" style="width:' +
            Math.max(r.val ? 3 : 0, Math.round((r.val / max) * 100)) + '%"></div></div><b class="bar-val">' +
            (fmt ? fmt(r) : r.val) + "</b></div>"
          );
        })
        .join("") +
      "</div>"
    );
  }
  function colBars(cols, fmt) {
    var max = Math.max.apply(null, cols.map(function (c) { return c.val; })) || 1;
    if (!cols.some(function (c) { return c.val > 0; }))
      return '<div class="empty-mini">Belum ada data pada periode ini.</div>';
    return (
      '<div class="vbars">' +
      cols
        .map(function (c) {
          return (
            '<div class="vcol" title="' + esc(c.title || c.label) + '"><div class="vfill-wrap"><div class="vfill' +
            (c.hot ? " hot" : "") + '" style="height:' + Math.max(c.val ? 4 : 0, Math.round((c.val / max) * 100)) +
            '%"></div></div><small>' + esc(c.label) + "</small></div>"
          );
        })
        .join("") +
      "</div>"
    );
  }
  function vStatistik() {
    var st = computeStats(),
      peakH = 0;
    st.hours.forEach(function (m, i) {
      if (m > st.hours[peakH]) peakH = i;
    });
    var peakD = 0;
    st.weekdays.forEach(function (n, i) {
      if (n > st.weekdays[peakD]) peakD = i;
    });
    var insights = [];
    if (st.total) {
      if (st.labs[0] && st.labs[0].n)
        insights.push("<b>" + esc(st.labs[0].name) + "</b> paling sering dipakai (" + st.labs[0].n + " booking, " + (st.labs[0].min / 60).toFixed(1) + " jam).");
      if (st.hours[peakH]) insights.push("Jam tersibuk: <b>" + hm((HOUR0 + peakH) * 60) + "–" + hm((HOUR0 + peakH + 1) * 60) + "</b>.");
      if (st.weekdays[peakD]) insights.push("Hari tersibuk: <b>" + HARI_PANJANG[peakD] + "</b>.");
    }
    if (st.attRate != null)
      insights.push("Tingkat kehadiran booking: <b>" + st.attRate + "%</b> (" + st.hadir + " hadir, " + st.absen + " dibatalkan karena tidak cek-in).");
    if (st.openReports) {
      var tt = Object.keys(st.byType).sort(function (a, b) { return st.byType[b] - st.byType[a]; })[0];
      insights.push("<b>" + st.openReports + " laporan</b> masih terbuka" + (tt ? "; jenis kerusakan terbanyak: <b>" + esc(tt) + "</b>" : "") + ".");
    }
    if (!insights.length) insights.push("Belum cukup data untuk ringkasan. Data akan muncul setelah ada booking dan laporan.");
    var range = function (v, t) {
      return '<button type="button" class="btn sm' + (ui.statRange === v ? " primary" : "") + '" data-act="statRange" data-r="' + v + '" aria-pressed="' + (ui.statRange === v) + '">' + t + "</button>";
    };
    var sevCls = { Ringan: "good", Sedang: "warn", Berat: "crit" };
    return (
      head(
        "Statistik Penggunaan",
        "Ringkasan pemakaian lab dan kerusakan alat untuk bahan keputusan pengelolaan.",
        '<div class="head-actions">' + range("30", "30 hari") + range("90", "90 hari") + range("all", "Semua") + exportBtns("stats") + "</div>",
      ) +
      kpiGrid([
        kpiCard("Booking Terpakai", st.total, st.rangeLabel, "", "cal"),
        kpiCard("Jam Terpakai", (st.minutes / 60).toFixed(1), "Total jam lab dipakai", "good", "clock"),
        kpiCard("Kehadiran", st.attRate == null ? "-" : st.attRate + "%", st.hadir + " hadir · " + st.absen + " tidak hadir", st.attRate != null && st.attRate < 70 ? "warn" : "good", "bolt"),
        kpiCard("Laporan Terbuka", st.openReports, "Belum berstatus selesai", st.openReports ? "crit" : "good", "alert"),
      ]) +
      '<section class="card"><h2>Ringkasan otomatis</h2><ul class="insights">' +
      insights.map(function (t) { return "<li>" + t + "</li>"; }).join("") +
      "</ul></section>" +
      '<div class="grid cols-2">' +
      '<section class="card"><h2>Penggunaan per lab</h2>' +
      barRows(st.labs.map(function (l) { return { label: l.name, val: l.n, sub: l.min }; }), function (r) { return r.val + " · " + (r.sub / 60).toFixed(1) + " jam"; }) +
      "</section>" +
      '<section class="card"><h2>Booking per hari</h2>' +
      barRows(st.weekdays.map(function (n, i) { return { label: HARI_PANJANG[i], val: n }; })) +
      "</section>" +
      '<section class="card"><h2>Jam tersibuk</h2>' +
      colBars(st.hours.map(function (m, i) { return { label: String(HOUR0 + i), val: m, hot: i === peakH && m > 0, title: hm((HOUR0 + i) * 60) + " · " + (m / 60).toFixed(1) + " jam" }; })) +
      "</section>" +
      '<section class="card"><h2>Booking 14 hari terakhir</h2>' +
      colBars(st.daily.map(function (d) { return { label: String(+d.date.split("-")[2]), val: d.n, title: fmtDate(d.date) + " · " + d.n + " booking" }; })) +
      "</section>" +
      '<section class="card"><h2>Laporan per jenis alat</h2>' +
      barRows(Object.keys(st.byType).map(function (k) { return { label: k, val: st.byType[k] }; }).sort(function (a, b) { return b.val - a.val; })) +
      "</section>" +
      '<section class="card"><h2>Laporan per tingkat</h2>' +
      barRows(["Berat", "Sedang", "Ringan"].map(function (k) { return { label: k, val: st.bySev[k] || 0, cls: sevCls[k] }; })) +
      "</section>" +
      '<section class="card"><h2>Alat paling sering dilaporkan</h2>' +
      barRows(st.topItems) +
      "</section>" +
      '<section class="card"><h2>Pengguna paling aktif</h2>' +
      barRows(st.topUsers.map(function (u) { return { label: u.name, val: u.n }; })) +
      "</section></div>"
    );
  }

  /* ---------- panduan awal ---------- */
  var ONB_ICON = {
    cal: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M8 15l2.5 2.5L16 13"/></svg>',
    qr: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h3M20 17v4"/></svg>',
    warn: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17v.01"/></svg>',
    chart: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  };
  var ONB = {
    user: [
      { i: "cal", t: "Booking lab dengan mudah", p: "Pilih ruang, tanggal, dan jam mulai sampai selesai. Atau klik salah satu rekomendasi jam kosong terdekat. Admin akan menyetujui booking Anda." },
      { i: "qr", t: "Cek-in dengan QR", p: "Saat tiba di lab, pindai QR di pintu dengan kamera HP. Cek-in paling lambat " + GRACE + " menit setelah jam mulai, kalau tidak booking dibatalkan otomatis agar lab bisa dipakai orang lain." },
      { i: "warn", t: "Lapor kerusakan lewat denah", p: "Buka Lapor Kerusakan, klik komputer yang rusak pada denah, jelaskan masalahnya, lalu kirim bersama foto. Alat yang dilaporkan tampil merah di denah dan statusnya bisa Anda pantau." },
    ],
    admin: [
      { i: "cal", t: "Setujui booking dan pantau kehadiran", p: "Booking baru menunggu persetujuan Anda. Setelah disetujui, pengguna cek-in dengan QR. Yang tidak hadir dibatalkan otomatis, atau Anda bisa menandai hadir manual." },
      { i: "qr", t: "Cetak QR cek-in tiap lab", p: "Buka menu Ruang Lab, klik QR cek-in pada lab, lalu cetak dan tempel di pintu. Kode bisa diganti kapan saja bila QR bocor." },
      { i: "chart", t: "Laporan, denah, dan statistik", p: "Laporan kerusakan diurutkan dengan prioritas otomatis dan tampil merah di denah. Menu Statistik merangkum pemakaian lab, dan semua rekap bisa diekspor ke Excel atau PDF." },
    ],
  };
  function onbKey() {
    return "spacelab_onb_v1_" + (me ? me.id : "x");
  }
  function maybeOnboard() {
    if (!me) return;
    try {
      if (localStorage.getItem(onbKey())) return;
    } catch (e) {}
    showOnboarding(0);
  }
  function onbDone() {
    try {
      localStorage.setItem(onbKey(), "1");
    } catch (e) {}
    closeModal();
  }
  function showOnboarding(step) {
    var steps = ONB[isAdmin() ? "admin" : "user"],
      n = Math.max(0, Math.min(steps.length - 1, step)),
      x = steps[n],
      last = n === steps.length - 1;
    modal(
      "Panduan singkat · " + (n + 1) + "/" + steps.length,
      '<div class="onb"><div class="onb-ico">' + ONB_ICON[x.i] + "</div><h3>" + esc(x.t) + "</h3><p>" + esc(x.p) + "</p>" +
        '<div class="onb-dots">' +
        steps.map(function (_, i) { return '<i class="' + (i === n ? "on" : "") + '"></i>'; }).join("") +
        '</div></div><div class="actions" style="justify-content:space-between">' +
        '<button class="btn" type="button" data-act="onbSkip">' + (last ? "Tutup" : "Lewati") + "</button>" +
        '<span class="row-actions">' +
        (n > 0 ? '<button class="btn" type="button" data-act="onbGo" data-id="' + (n - 1) + '">Kembali</button>' : "") +
        (last
          ? '<button class="btn primary" type="button" data-act="onbSkip">Mulai pakai</button>'
          : '<button class="btn primary" type="button" data-act="onbGo" data-id="' + (n + 1) + '">Lanjut</button>') +
        "</span></div>",
    );
  }

  /* ---------- aksi tambahan ---------- */
  function handleExtraAct(a, el, id) {
    if (a === "fotoQr") return fotoQr(), true;
    if (a === "cekin") return cekinModal(id, el.dataset.lab), true;
    if (a === "startQrScan") return startQrScanner(), true;
    if (a === "stopQrScan") return stopQrScanner(), true;
    if (a === "cekinAdmin") return act("POST", "/bookings/" + id + "/checkin", null, "Ditandai hadir."), true;
    if (a === "labQr") return labQrModal(id), true;
    if (a === "printQr") return printQrPoster(id), true;
    if (a === "copyQr") {
      var l = labById(id);
      if (l && navigator.clipboard)
        navigator.clipboard.writeText(checkinUrl(l)).then(
          function () { toast("Tautan cek-in disalin.", "good"); },
          function () { toast("Tidak bisa menyalin. Salin manual dari kode di QR.", "warn"); },
        );
      else toast("Browser tidak mendukung salin otomatis.", "warn");
      return true;
    }
    if (a === "resetQr")
      return confirmBox("Ganti kode cek-in", "QR lama tidak akan berlaku lagi. Cetak ulang QR baru dan tempel di pintu lab.", "resetQrYes", id), true;
    if (a === "resetQrYes") {
      closeModal();
      act("POST", "/labs/" + id + "/token", null, "Kode cek-in diganti.").then(function () {
        labQrModal(id);
      });
      return true;
    }
    if (a === "useSlot") {
      ui.lab = +el.dataset.lab;
      ui.date = el.dataset.date;
      ui.tFrom = hm(+el.dataset.from);
      ui.tTo = hm(+el.dataset.to);
      render();
      toast("Jam terisi otomatis. Tinggal isi keperluan.", "good");
      setTimeout(function () {
        var p = document.querySelector('[data-bind="purpose"]');
        if (p) {
          p.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
          p.focus({ preventScroll: true });
        }
      }, 60);
      return true;
    }
    if (a === "statRange") return (ui.statRange = el.dataset.r), render(), true;
    if (a === "exportXls") return downloadXls(exportData(el.dataset.kind)), true;
    if (a === "exportPdf") return printExport(exportData(el.dataset.kind)), true;
    if (a === "onbOpen") return closePopovers(), showOnboarding(0), true;
    if (a === "onbGo") return showOnboarding(+id), true;
    if (a === "onbSkip") return onbDone(), true;
    return false;
  }

  api("GET", "/me")
    .then(function (r) {
      return enterApp(r.user);
    })
    .catch(function (e) {
      // 401 = belum login (normal); pesan lain menandakan masalah server atau database
      showAuth("login", /login terlebih/.test(e.message) ? "" : e.message);
      if (pendingCheckin) toast("Masuk dulu, setelah itu cek-in akan diproses otomatis.", "info");
    });
})();

document.addEventListener("keydown", function (e) {
  var t = e.target;
  if ((e.key === "Enter" || e.key === " ") && t.classList && t.classList.contains("jdw-blok")) {
    e.preventDefault();
    t.click();
  }
});
