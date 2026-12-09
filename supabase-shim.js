/* METAPLEX STEEL — Supabase backend for the public site.
   Gives the page the same db / assets / downloads interface it uses on claude.ai,
   backed by Supabase: only signed-in staff (emails in the staff table) can read and write. */
(function () {
  "use strict";
  /* Where the settings come from: the owner pastes them in "⚙ الإعدادات" (saved in this browser as
     localStorage "mx-supabase"), or they are written in index.html (window.MX_SUPABASE).
     Add ?local=1 to the address to open the page on this browser's own data for one visit. */
  var SH = window.MX_SHARED = { configured: false, active: false, source: "", url: "", signedIn: false, error: "" };
  function goodCfg(c) { return !!(c && typeof c.url === "string" && c.url && c.url.indexOf("__") !== 0 && c.anonKey && String(c.anonKey).indexOf("__") !== 0); }
  var CFG = null;
  try { var st = JSON.parse(localStorage.getItem("mx-supabase") || "null"); if (goodCfg(st)) { CFG = st; SH.source = "settings"; } } catch (e) {}
  if (!CFG && goodCfg(window.MX_SUPABASE)) { CFG = window.MX_SUPABASE; SH.source = "code"; }
  if (!CFG) return; /* Not configured: leave window.claude unset so the page runs on this browser's own data. */
  SH.configured = true; SH.url = CFG.url;
  if (/[?&]local=1(&|$)/.test(location.search || "")) { SH.error = "local"; return; }
  if (!window.supabase || !window.supabase.createClient) { SH.error = "nolib"; return; }
  var sb;
  try { sb = window.supabase.createClient(CFG.url, CFG.anonKey); } catch (e) { SH.error = "badcfg"; return; }
  SH.active = true;
  var BUCKET = "files";
  var session = null;
  var ready = sb.auth.getSession().then(function (r) { session = r.data.session; SH.signedIn = !!session; return session; },
    function () { session = null; return null; });

  sb.auth.onAuthStateChange(function (ev, s) {
    var was = !!session; session = s;
    if (ev === "SIGNED_IN" && !was) location.reload();
    if (ev === "SIGNED_OUT" && was) location.reload();
  });

  /* ---------- login UI ---------- */
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "on") Object.keys(attrs.on).forEach(function (ev) { e.addEventListener(ev, attrs.on[ev]); });
      else if (k === "text") e.textContent = attrs.text;
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }
  var dlg = null;
  function openLogin() {
    if (dlg) { dlg.hidden = false; return; }
    var em = el("input", { type: "email", autocomplete: "email", placeholder: "الإيميل / Email", class: "mx-in", required: "" });
    var msg = el("div", { class: "mx-msg", role: "status" });
    var form = el("form", { class: "mx-card", on: { submit: function (e) {
      e.preventDefault(); msg.textContent = "جاري الإرسال...";
      sb.auth.signInWithOtp({ email: em.value.trim(), options: { emailRedirectTo: location.origin + location.pathname } }).then(function (r) {
        msg.textContent = r.error ? "تعذر الإرسال. جرّب تاني بعد شوية." : "✓ بعتنالك رابط دخول على الإيميل. افتحه من نفس الجهاز.";
      });
    } } }, [
      el("h2", { text: "دخول الموظفين" }),
      el("p", { class: "mx-sub", text: "اكتب إيميلك وهيوصلك رابط دخول. التعديل للموظفين المسجلين بس." }),
      em, msg,
      el("div", { class: "mx-row" }, [
        el("button", { type: "button", class: "btn", text: "إلغاء", on: { click: function () { dlg.hidden = true; } } }),
        el("button", { type: "submit", class: "btn primary", text: "ابعت الرابط" })
      ])
    ]);
    dlg = el("div", { class: "mx-scrim", dir: "rtl", lang: "ar", "data-noi18n": "" }, [form]);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.hidden = true; });
    document.body.appendChild(dlg);
    em.focus();
  }

  function mountBar() {
    var bar = document.getElementById("uibar");
    if (!bar) return;
    var b;
    if (session) {
      b = el("button", { class: "chip", type: "button", text: "خروج (" + (session.user.email || "") + ")",
        on: { click: function () { sb.auth.signOut(); } } });
    } else {
      b = el("button", { class: "chip", type: "button", text: "🔒 دخول الموظفين", on: { click: openLogin } });
      document.body.classList.add("mx-readonly");
      openLogin(); /* the data is for signed-in staff only, so ask right away */
    }
    b.setAttribute("data-noi18n", "");
    bar.appendChild(b);
  }
  ready.then(function () {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountBar); else mountBar();
  });

  function needLogin() {
    openLogin();
    var e = new Error("سجّل دخول الأول عشان تعدّل."); e.code = "not_signed_in";
    return Promise.reject(e);
  }

  /* ---------- db ---------- */
  /* Supabase answers at most 1000 rows per request, so every read goes page by page (ordered by id) until a short page. */
  var PAGE = 1000;
  function fetchAll(col, since) {
    var out = [], seen = {};
    function page(from) {
      var q = sb.from("docs").select("id,data").eq("col", col);
      if (since) q = q.gte("data->>at", since);
      return q.order("id").range(from, from + PAGE - 1).then(function (r) {
        if (r.error) throw r.error;
        var rows = r.data || [];
        /* a row that moved between pages while paging is kept once */
        rows.forEach(function (row) { if (!seen[row.id]) { seen[row.id] = 1; out.push(row); } });
        return rows.length < PAGE ? out : page(from + PAGE);
      });
    }
    return page(0);
  }
  function asDocs(rows) { return rows.map(function (row) { return { id: row.id, data: function () { return row.data || {}; } }; }); }
  /* The activity log only grows, and the app writes one entry per action: it is not re-downloaded on every change.
     At start only the last LOG_DAYS days are loaded; new entries are added from the realtime event (or right after this page saved them);
     db.loadOlderLog() loads the rest when the log view asks for it. */
  var LOG_DAYS = 60, LOG = null;
  SH.logSince = ""; SH.logAll = false;
  function logCache(cb, onErr) {
    var rows = {}, t = 0;
    var C = LOG = {
      emit: function () { clearTimeout(t); t = setTimeout(function () { cb({ docs: asDocs(Object.keys(rows).map(function (id) { return { id: id, data: rows[id] }; })) }); }, 50); },
      put: function (id, data) { rows[id] = data; C.emit(); },
      drop: function (id) { delete rows[id]; C.emit(); },
      load: function (since) {
        return fetchAll("log", since).then(function (list) { list.forEach(function (r) { rows[r.id] = r.data || {}; }); C.emit(); },
          function (e) { if (onErr) onErr(e); throw e; });
      }
    };
    return C;
  }
  var db = {
    collection: function (col) {
      return {
        onSnapshot: function (cb, onErr) {
          var t = 0, ch;
          if (col === "log") {
            var C = logCache(cb, onErr);
            SH.logSince = new Date(Date.now() - LOG_DAYS * 864e5).toISOString();
            C.load(SH.logSince).catch(function () {});
            ch = sb.channel("docs-" + col)
              .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: "col=eq." + col }, function (p) {
                p = p || {};
                if (p.new && p.new.id) C.put(p.new.id, p.new.data || {});
                else if (p.eventType === "DELETE" && p.old && p.old.id) C.drop(p.old.id);
                /* an event without the row: fetch only the recent window again, never the whole log */
                else { clearTimeout(t); t = setTimeout(function () { C.load(SH.logAll ? "" : SH.logSince).catch(function () {}); }, 150); }
              })
              /* entries written between the first load and the subscription: load the window once more (kept by id, so no doubles) */
              .subscribe(function (st) { if (st === "SUBSCRIBED" && !C.re) { C.re = 1; C.load(SH.logAll ? "" : SH.logSince).catch(function () {}); } });
            return function () { sb.removeChannel(ch); };
          }
          var seq = 0, seq2 = 0;
          function load() {
            var my = ++seq;
            return fetchAll(col).then(function (rows) { if (my === seq) cb({ docs: asDocs(rows) }); },
              function (e) { if (onErr) onErr(e); });
          }
          load();
          ch = sb.channel("docs-" + col)
            .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: "col=eq." + col },
              function () { clearTimeout(t); t = setTimeout(load, 150); })
            /* a change saved between the first load and the subscription would be missed: load once more when subscribed */
            .subscribe(function (st) { if (st === "SUBSCRIBED" && !seq2) { seq2 = 1; load(); } });
          return function () { sb.removeChannel(ch); };
        }
      };
    },
    doc: function (path) {
      var i = path.indexOf("/"), col = path.slice(0, i), id = path.slice(i + 1);
      return {
        /* opts.expect (optional): the data.updatedAt this save was based on.
           null = the record must not exist yet; "" = it exists without updatedAt.
           If someone else saved in between, nothing is written and the promise fails with code "conflict". */
        set: function (data, opts) {
          if (!session) return needLogin();
          var now = new Date().toISOString();
          if (!opts || !("expect" in opts))
            return sb.from("docs").upsert({ col: col, id: id, data: data, updated_at: now })
              .then(function (r) { if (r.error) throw r.error; if (col === "log" && LOG) LOG.put(id, data); });
          if (opts.expect === null)
            return sb.from("docs").insert({ col: col, id: id, data: data, updated_at: now })
              .then(function (r) { if (r.error) throw (r.error.code === "23505" ? conflict() : r.error); });
          var q = sb.from("docs").update({ data: data, updated_at: now }).eq("col", col).eq("id", id);
          q = opts.expect ? q.eq("data->>updatedAt", opts.expect) : q.is("data->>updatedAt", null);
          return q.select("id").then(function (r) { if (r.error) throw r.error; if (!r.data || !r.data.length) throw conflict(); });
        },
        get: function () {
          return sb.from("docs").select("id,data").eq("col", col).eq("id", id).maybeSingle().then(function (r) {
            if (r.error) throw r.error;
            return r.data ? Object.assign({ id: r.data.id }, r.data.data || {}) : null;
          });
        },
        delete: function () {
          if (!session) return needLogin();
          return sb.from("docs").delete().eq("col", col).eq("id", id)
            .then(function (r) { if (r.error) throw r.error; });
        }
      };
    }
  };

  /* the whole activity log (older than the first LOG_DAYS days too); resolves when it is in the page */
  db.loadOlderLog = function () {
    if (!LOG) return Promise.resolve();
    return LOG.load("").then(function () { SH.logAll = true; });
  };

  /* Upload many records at once; a record whose id already exists is left as it is (never overwritten).
     rows: [{id, data}]. Resolves with the ids that were actually added. */
  db.insertNew = function (col, rows) {
    if (!session) return needLogin();
    var now = new Date().toISOString();
    return sb.from("docs").upsert(rows.map(function (r) { return { col: col, id: r.id, data: r.data, updated_at: now }; }),
      { onConflict: "col,id", ignoreDuplicates: true }).select("id").then(function (r) {
      if (r.error) throw r.error;
      return (r.data || []).map(function (x) { return x.id; });
    });
  };
  function conflict() { var e = new Error("حد تاني عدّل السجل ده."); e.code = "conflict"; return e; }

  /* ---------- files (staff only) ---------- */
  function uid() { return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  var assets = {
    upload: function (blob, opts) {
      var id = uid(), type = (opts && opts.type) || blob.type || "application/octet-stream";
      return sb.storage.from(BUCKET).upload(id, blob, { contentType: type }).then(function (r) {
        if (r.error) throw r.error;
        return { id: id, url: "/_blob/" + id, sizeBytes: blob.size, contentType: type };
      });
    },
    delete: function (id) {
      return sb.storage.from(BUCKET).remove([id]).then(function (r) { if (r.error) throw r.error; });
    },
    /* the file as a Blob, or null when it is not in storage */
    get: function (id) {
      return sb.storage.from(BUCKET).download(id).then(function (r) { return r.error ? null : r.data; });
    }
  };
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (typeof input === "string" && input.indexOf("/_blob/") === 0) {
      var id = input.slice(7);
      return sb.storage.from(BUCKET).download(id).then(function (r) {
        if (r.error) return new Response(null, { status: 403 });
        return new Response(r.data, { status: 200, headers: { "Content-Type": r.data.type } });
      });
    }
    return realFetch(input, init);
  };

  /* ---------- downloads ---------- */
  var downloads = {
    save: function (o) {
      var b = o.data instanceof Blob ? o.data : new Blob([o.data]);
      var a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = o.filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      return Promise.resolve();
    }
  };

  window.claude = {
    use: function (name) {
      return ready.then(function () {
        if (name === "db") return db;
        if (name === "downloads") return downloads;
        if (name === "assets") return session ? assets : null;
        return null;
      });
    }
  };
})();
