/* METAPLEX STEEL — Firebase backend for the public site (its own Firebase project, metaplex-orders, separate from the workers register).
   Gives the page the same db / assets / downloads interface it uses on claude.ai, backed by Cloud Firestore:
   only signed-in Google accounts that the Firestore rules allow can read and write.
   Every collection of this app is stored with the prefix "o_" (o_orders, o_mats, o_log, o_blobs, ...),
   (kept from when it shared a project; the rules in firestore.rules cover exactly these collections).
   A record is stored as { j: JSON text of the record, at: record.at, u: record.updatedAt }:
   the JSON text keeps any shape the app saves (nested arrays, empty keys) exactly as it is.
   Add ?local=1 to the address to open the page on this browser's own data for one visit. */
(function () {
  "use strict";
  var SH = window.MX_SHARED = { configured: false, active: false, source: "", url: "", signedIn: false, error: "", email: "", denied: false, role: "", owner: false, p: [] };
  var CFG = window.MX_FIREBASE;
  if (!CFG || !CFG.apiKey || !CFG.projectId) return; /* not configured: the page runs on this browser's own data */
  SH.configured = true; SH.source = "code"; SH.url = "Firebase · " + CFG.projectId;
  if (/[?&]local=1(&|$)/.test(location.search || "")) { SH.error = "local"; return; }
  if (!window.firebase || !window.firebase.initializeApp || !window.firebase.firestore || !window.firebase.auth) { SH.error = "nolib"; return; }
  var app, auth, fs;
  try {
    app = firebase.apps && firebase.apps.length ? firebase.app() : firebase.initializeApp(CFG);
    auth = firebase.auth(); fs = firebase.firestore();
  } catch (e) { SH.error = "badcfg"; return; }
  SH.active = true;
  /* the one account that always has full access (also written in firestore.rules); everybody else gets a role from o_staff/{email} */
  var OWNER = "elhanafi88@gmail.com", ROLE_PAGE = { shop: ["shop"], store: ["store"], both: ["shop", "store"], view: ["view"] };
  /* what this account may do; rows saved before the permission list hold a role only */
  function permsOf(d) {
    if (Array.isArray(d.p)) return d.p;
    var r = d.role, L = [];
    if (r === "shop" || r === "both") L.push("prod", "galv", "deliv");
    if (r === "store" || r === "both") L.push("store");
    if (r === "view" || (L.length && d.show !== false)) L.push("show");
    if (L.length) L.push("chat");
    return L;
  }
  var P = "o_";
  function C(col) { return fs.collection(P + col); }

  /* ---------- sign-in ---------- */
  var user = null, first = true, readyRes;
  var ready = new Promise(function (r) { readyRes = r; });
  auth.onAuthStateChanged(function (u) {
    if (first) {
      first = false; user = u; SH.signedIn = !!u; SH.email = u ? (u.email || "") : "";
      if (!u) { readyRes(null); return; }
      /* check once that this account may read the data, so a refused account gets a clear message */
      var mail = SH.email.toLowerCase();
      SH.owner = mail === OWNER;
      (SH.owner ? Promise.resolve("manager") : C("staff").doc(mail).get().then(function (s) { if (!s.exists) return ""; SH.p = permsOf(s.data()); SH.name = s.data().name || ""; return s.data().role || ""; })).then(function (role) {
        SH.role = role;
        if (role !== "manager" && !ROLE_PAGE[role]) { SH.denied = true; readyRes(u); return; }
        /* workshop and store accounts always open their own page */
        var pg = ROLE_PAGE[role];
        /* same order as the page itself: store, then shop, then view */
        var eff = ["store", "shop", "view"].filter(function (k) { return new RegExp("[?&]" + k + "=1(&|$)").test(location.search || ""); })[0];
        if (pg && pg.indexOf(eff) < 0) { location.replace(location.pathname + "?" + pg[0] + "=1" + (location.hash || "")); return; }
        return C("settings").limit(1).get().then(function () { readyRes(u); });
      }).catch(function (e) {
        /* the role could not be read (weak internet): never guess it */
        if (!SH.owner && !SH.role) { SH.denied = true; SH.roleError = !(e && e.code === "permission-denied"); }
        if (e && e.code === "permission-denied") SH.denied = true;
        readyRes(u);
      });
      return;
    }
    /* signed in or out after the page opened: start again with the new account */
    if (!!u !== !!user || (u && user && u.uid !== user.uid)) location.reload();
  });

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
  function googleSignIn(msg) {
    var p = new firebase.auth.GoogleAuthProvider();
    p.setCustomParameters({ prompt: "select_account" });
    msg.textContent = "جاري فتح نافذة جوجل...";
    auth.signInWithPopup(p).then(function () { msg.textContent = "✓ تم الدخول..."; }, function (e) {
      var c = e && e.code;
      if (c === "auth/popup-blocked" || c === "auth/operation-not-supported-in-this-environment") {
        auth.signInWithRedirect(p).catch(function (e2) { msg.textContent = "تعذر الدخول: " + ((e2 && e2.message) || ""); });
      } else if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request") msg.textContent = "";
      else if (c === "auth/unauthorized-domain") msg.textContent = "الموقع ده مش متضاف في Firebase (Authentication ← Settings ← Authorized domains).";
      else msg.textContent = "تعذر الدخول: " + ((e && e.message) || c || "");
    });
  }
  function openLogin() {
    if (dlg) { dlg.hidden = false; return; }
    var msg = el("div", { class: "mx-msg", role: "status" });
    var card = el("div", { class: "mx-card" }, [
      el("h2", { text: "دخول الموظفين" }),
      el("p", { class: "mx-sub", text: "ادخل بحساب Google المسموح له. البيانات للموظفين المسموح لهم بس." }),
      msg,
      el("div", { class: "mx-row" }, [
        el("button", { type: "button", class: "btn", text: "إلغاء", on: { click: function () { dlg.hidden = true; } } }),
        el("button", { type: "button", class: "btn primary", text: "الدخول بحساب Google", on: { click: function () { googleSignIn(msg); } } })
      ])
    ]);
    dlg = el("div", { class: "mx-scrim", dir: "auto" }, [card]);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.hidden = true; });
    document.body.appendChild(dlg);
  }
  function showDenied() {
    var card = el("div", { class: "mx-card" }, [
      el("h2", { text: SH.roleError ? "مشكلة في الاتصال" : "الحساب ده مالوش صلاحية" }),
      el("p", { class: "mx-sub", text: SH.roleError ? "تعذر التأكد من صلاحية الحساب. اتأكد من الإنترنت وحدّث الصفحة." : "الحساب " + SH.email + " مش مسموح له يفتح بيانات الأوردرات. ادخل بحساب تاني، أو خلي المسؤول يضيف صلاحيته في قواعد Firebase." }),
      el("div", { class: "mx-row" }, [
        el("button", { type: "button", class: "btn", text: "إغلاق", on: { click: function () { box.hidden = true; } } }),
        el("button", { type: "button", class: "btn primary", text: "خروج والدخول بحساب تاني", on: { click: function () { auth.signOut(); } } })
      ])
    ]);
    var box = el("div", { class: "mx-scrim", dir: "auto" }, [card]);
    document.body.appendChild(box);
  }

  function mountBar() {
    var bar = document.getElementById("uibar");
    if (!bar) return;
    var b;
    if (user) {
      b = el("button", { class: "chip", type: "button", on: { click: function () { auth.signOut(); } } }, [el("span", { text: "خروج" }), el("span", { "data-noi18n": "", text: " (" + SH.email + ")" })]);
      if (SH.denied) { document.body.classList.add("mx-readonly"); showDenied(); }
    } else {
      b = el("button", { class: "chip", type: "button", text: "🔒 دخول الموظفين", on: { click: openLogin } });
      document.body.classList.add("mx-readonly");
      openLogin(); /* the data is for signed-in staff only, so ask right away */
    }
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

  /* ---------- records ---------- */
  /* Firestore keeps at most 1 MiB in one record: refuse a bigger one with a clear message instead of a vague failure */
  var MAX_BYTES = 1000000;
  function enc(data) {
    var o = { j: JSON.stringify(data == null ? {} : data) };
    if (new Blob([o.j]).size > MAX_BYTES) {
      var e = new Error("السجل ده كبر أوي ومش هيتحفظ (أكتر من 1 ميجا). كلّم المسؤول عن السيستم."); e.code = "too_big"; throw e;
    }
    if (data && typeof data.at === "string") o.at = data.at;
    if (data && typeof data.updatedAt === "string") o.u = data.updatedAt;
    return o;
  }
  /* The state of an order (on hold / started) changed by somebody who is not a manager is kept beside the order, in "s":
     the rules let that person write only "s" and "u", never the order itself ("j"). Only these fields are taken from it, and never over a closed or cancelled order.
     The next full save by a manager already holds the state, and drops "s". */
  var STATE_KEYS = ["status", "holdReason", "holdNote", "holdDate", "holdLog", "begun", "updatedAt"];
  function pickState(o) { var r = {}; STATE_KEYS.forEach(function (k) { var x = o ? o[k] : undefined;
    if (k === "holdLog") { if (Array.isArray(x)) r[k] = x.filter(function (l) { return l && typeof l === "object" && ["reason", "note", "from", "to"].every(function (f) { return l[f] === undefined || typeof l[f] === "string"; }); }); }
    else if (typeof x === "string") r[k] = x; });
    if (!r.status) r.status = "active"; /* an old order without a status is an open one */
    return r; }
  function dec(raw) {
    if (!raw) return {};
    if (typeof raw.j === "string") {
      try {
        var v = JSON.parse(raw.j); if (!v || typeof v !== "object") return {};
        if (typeof raw.s === "string") {
          var s = null; try { s = pickState(JSON.parse(raw.s)); } catch (e1) {}
          if (s && (s.status === "active" || s.status === "hold") && (v.status || "active") !== "closed" && v.status !== "cancel") Object.assign(v, s);
        }
        return v;
      } catch (e) { return {}; }
    }
    return raw; /* a record written by hand in the console: use it as it is */
  }
  /* Saves wait for the server. Count the ones still on the way: warn before closing the page,
     and tell the user when a save is taking long (no internet). */
  var PENDING = 0, slowNote = null;
  function track(p) {
    PENDING++;
    var t = setTimeout(function () {
      if (slowNote) return;
      slowNote = el("div", { class: "mx-msg", role: "status", style: "position:fixed;bottom:12px;inset-inline-start:12px;z-index:9999;background:#fff3cd;color:#664d03;padding:8px 12px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.2)", text: "⚠ التعديلات لسه ما اتحفظتش: اتأكد من الإنترنت ومتقفلش الصفحة." });
      document.body.appendChild(slowNote);
    }, 8000);
    function done() { clearTimeout(t); PENDING--; if (!PENDING && slowNote) { slowNote.remove(); slowNote = null; } }
    return Promise.resolve(p).then(function (v) { done(); return v; }, function (e) { done(); throw e; });
  }
  window.addEventListener("beforeunload", function (e) { if (PENDING) { e.preventDefault(); e.returnValue = ""; return ""; } });
  function wrap(fn) { try { return track(fn()); } catch (e) { return Promise.reject(e); } }
  function asDocs(map) { return Object.keys(map).map(function (id) { var d = map[id]; return { id: id, data: function () { return d; } }; }); }
  function conflict() { var e = new Error("حد تاني عدّل السجل ده."); e.code = "conflict"; return e; }

  /* The activity log only grows: at start only the last LOG_DAYS days are loaded (and kept live);
     db.loadOlderLog() loads the rest when the log view asks for it. */
  var LOG_DAYS = 14, LOG = null; /* every record loaded at an opening counts in the free daily reads */
  SH.logSince = ""; SH.logAll = false;

  var db = {
    collection: function (col) {
      return {
        onSnapshot: function (cb, onErr) {
          /* not signed in, or an account without access: an empty list, like a locked shared storage */
          if (!user || SH.denied) { setTimeout(function () { cb({ docs: [] }); }, 0); return function () {}; }
          /* the activity log is a manager's screen: other accounts only add to it */
          if (col === "log" && SH.role !== "manager") { setTimeout(function () { cb({ docs: [] }); }, 0); return function () {}; }
          var rows = {}, t = 0, gotServer = false;
          function emit() { clearTimeout(t); t = setTimeout(function () { cb({ docs: asDocs(rows) }); }, 30); }
          var q = C(col);
          if (col === "log") {
            SH.logSince = new Date(Date.now() - LOG_DAYS * 864e5).toISOString();
            q = q.where("at", ">=", SH.logSince);
            LOG = {
              load: function () {
                return C("log").get().then(function (s) { s.forEach(function (d) { rows[d.id] = dec(d.data()); }); SH.logAll = true; emit(); });
              }
            };
          }
          /* no answer from the server for a while (offline at start): tell the page, which shows its "connection lost" notice */
          var slow = setTimeout(function () { if (!gotServer && onErr) onErr(new Error("offline")); }, 20000);
          var stop = q.onSnapshot({ includeMetadataChanges: true }, function (snap) {
            /* the first answer may come from the empty local cache: wait for the server's answer, as the page treats the first list as complete */
            if (!gotServer && snap.metadata.fromCache) return;
            if (!gotServer) {
              /* first answer from the server: take the whole list from it (changes are counted from the skipped cache answer) */
              gotServer = true; clearTimeout(slow);
              snap.docs.forEach(function (d) { rows[d.id] = dec(d.data()); });
              emit(); return;
            }
            var changed = false;
            snap.docChanges().forEach(function (ch) {
              changed = true;
              if (ch.type === "removed") delete rows[ch.doc.id];
              else rows[ch.doc.id] = dec(ch.doc.data());
            });
            if (changed) emit();
          }, function (e) { clearTimeout(slow); if (onErr) onErr(e); });
          return function () { clearTimeout(slow); stop(); };
        }
      };
    },
    doc: function (path) {
      var i = path.indexOf("/"), col = path.slice(0, i), id = path.slice(i + 1), ref = C(col).doc(id);
      return {
        /* opts.expect (optional): the data.updatedAt this save was based on.
           opts.state (orders only): write only the state fields, for an account that may not change the order itself.
           null = the record must not exist yet; "" = it exists without updatedAt.
           If someone else saved in between, nothing is written and the promise fails with code "conflict". */
        set: function (data, opts) {
          if (!user) return needLogin();
          if (!opts || !("expect" in opts)) return wrap(function () { return ref.set(enc(data)); });
          return wrap(function () { return fs.runTransaction(function (tx) {
            return tx.get(ref).then(function (snap) {
              if (opts.expect === null) { if (snap.exists) throw conflict(); }
              else {
                if (!snap.exists) throw conflict();
                var cur = dec(snap.data()).updatedAt;
                if (opts.expect ? cur !== opts.expect : (cur != null && cur !== "")) throw conflict();
              }
              if (opts.state) tx.update(ref, { s: JSON.stringify(pickState(data)), u: data.updatedAt || "" });
              else tx.set(ref, enc(data));
            });
          }); });
        },
        get: function () {
          return ref.get().then(function (s) { return s.exists ? Object.assign({ id: s.id }, dec(s.data())) : null; });
        },
        delete: function () {
          if (!user) return needLogin();
          return wrap(function () { return ref.delete(); });
        }
      };
    }
  };

  /* who may open the system (owner only; the rules refuse everybody else) */
  db.staff = {
    list: function () { return C("staff").get().then(function (s) { return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); }); },
    set: function (email, o) { return wrap(function () { return C("staff").doc(email).set({ role: o.role, name: o.name || "", p: o.p || [], show: o.show !== false, at: o.at || new Date().toISOString() }); }); },
    remove: function (email) { return wrap(function () { return C("staff").doc(email).delete(); }); }
  };

  /* the team chat: o_chat/{id} = { by, name, text, en? (its English), at (server time), file?, fname?, ftype?, dur? (seconds of a voice message) }. The rules check that "by" and "name" are the sender's own. */
  db.chat = {
    listen: function (cb, onErr, max) {
      return C("chat").orderBy("at", "desc").limit(max || 50).onSnapshot({ includeMetadataChanges: true }, function (snap) {
        cb(snap.docs.map(function (d) {
          var v = d.data({ serverTimestamps: "estimate" }), t = v.at && v.at.toDate ? v.at.toDate() : new Date();
          return { id: d.id, by: String(v.by || ""), name: String(v.name || ""), text: String(v.text || ""), en: String(v.en || ""), file: v.file || "", fname: v.fname || "", ftype: v.ftype || "", dur: Number(v.dur) || 0, at: t.toISOString(), wait: !!(d.metadata && d.metadata.hasPendingWrites) };
        }).reverse());
      }, onErr);
    },
    send: function (m) {
      if (!user) return needLogin();
      var o = { by: SH.email.toLowerCase(), name: SH.name || m.name || "", text: m.text || "", at: firebase.firestore.FieldValue.serverTimestamp() };
      if (m.en) o.en = m.en;
      if (m.file) { o.file = m.file; o.fname = m.fname || ""; o.ftype = m.ftype || ""; if (m.dur) o.dur = m.dur; }
      return wrap(function () { return C("chat").doc(uid()).set(o); });
    },
    remove: function (id) { return wrap(function () { return C("chat").doc(id).delete(); }); }
  };

  /* the whole activity log (older than the first LOG_DAYS days too); resolves when it is in the page */
  db.loadOlderLog = function () { return LOG ? LOG.load() : Promise.resolve(); };

  /* Upload many records at once; a record whose id already exists is left as it is (never overwritten).
     rows: [{id, data}] (at most a few hundred). Resolves with the ids that were actually added. */
  db.insertNew = function (col, rows) {
    if (!user) return needLogin();
    var uniq = [], seen = {};
    rows.forEach(function (r) { if (r && r.id && !seen[r.id]) { seen[r.id] = 1; uniq.push(r); } });
    return wrap(function () { return fs.runTransaction(function (tx) {
      var refs = uniq.map(function (r) { return C(col).doc(r.id); });
      return Promise.all(refs.map(function (ref) { return tx.get(ref); })).then(function (snaps) {
        var added = [];
        snaps.forEach(function (s, k) { if (!s.exists) { tx.set(refs[k], enc(uniq[k].data)); added.push(uniq[k].id); } });
        return added;
      });
    }); });
  };

  /* ---------- files (staff only), kept in Firestore like the workers register:
     o_blobs/{id} = {ct, size, n, d?}. Small files keep their bytes in d; larger ones are split into o_blobs/{id}/c/{i}. ---------- */
  var INLINE = 450000, CHUNK = 900000;
  function uid() { return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function writeBlob(id, blob, ct) {
    return blob.arrayBuffer().then(function (buf) {
      var u8 = new Uint8Array(buf), B = firebase.firestore.Blob, at = Date.now();
      if (u8.length <= INLINE) return C("blobs").doc(id).set({ ct: ct, size: u8.length, n: 0, d: B.fromUint8Array(u8), at: at });
      var n = Math.ceil(u8.length / CHUNK), p = Promise.resolve();
      for (var k = 0; k < n; k++) (function (k) {
        p = p.then(function () { return C("blobs").doc(id).collection("c").doc(String(k)).set({ d: B.fromUint8Array(u8.subarray(k * CHUNK, (k + 1) * CHUNK)) }); });
      })(k);
      /* the head record last: a file without it is never shown half-written */
      return p.then(function () { return C("blobs").doc(id).set({ ct: ct, size: u8.length, n: n, at: at }); });
    });
  }
  var CACHE = {};
  function readBlob(id) {
    if (CACHE[id]) return Promise.resolve(CACHE[id]);
    return C("blobs").doc(id).get().then(function (s) {
      if (!s.exists) return null;
      var m = s.data();
      if (m.d) return new Blob([m.d.toUint8Array()], { type: m.ct || "application/octet-stream" });
      var parts = [], p = Promise.resolve();
      for (var k = 0; k < (m.n || 0); k++) (function (k) {
        p = p.then(function () { return C("blobs").doc(id).collection("c").doc(String(k)).get().then(function (c) {
          if (!c.exists) throw new Error("file part missing"); parts.push(c.data().d.toUint8Array()); }); });
      })(k);
      return p.then(function () { return new Blob(parts, { type: m.ct || "application/octet-stream" }); });
    }).then(function (b) { if (b && b.size < 8e6) CACHE[id] = b; return b; });
  }
  var assets = {
    upload: function (blob, opts) {
      var id = uid(), type = (opts && opts.type) || blob.type || "application/octet-stream";
      return writeBlob(id, blob, type).then(function () {
        return { id: id, url: "/_blob/" + id, sizeBytes: blob.size, contentType: type };
      });
    },
    delete: function (id) {
      var head = C("blobs").doc(id);
      return head.get().then(function (s) {
        var n = s.exists ? (s.data().n || 0) : 0, p = Promise.resolve();
        for (var k = 0; k < n; k++) (function (k) { p = p.then(function () { return head.collection("c").doc(String(k)).delete(); }); })(k);
        return p.then(function () { delete CACHE[id]; return head.delete(); });
      });
    },
    /* the file as a Blob, or null when it is not in storage */
    get: function (id) { return readBlob(id).catch(function () { return null; }); }
  };
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (typeof input === "string" && input.indexOf("/_blob/") === 0) {
      var id = input.slice(7);
      return readBlob(id).then(function (b) {
        if (!b) return new Response(null, { status: 404 });
        return new Response(b, { status: 200, headers: { "Content-Type": b.type || "application/octet-stream" } });
      }, function () { return new Response(null, { status: 403 }); });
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
        if (name === "assets") return user && !SH.denied ? assets : null;
        return null;
      });
    }
  };
})();
