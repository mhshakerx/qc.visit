/* =====================================================================
   RAVIN QC — shared login / session module (no backend; localStorage only)
   Loaded on every page as a plain script (not a module) and exposed as
   window.RavinAuth. Password changes are saved per browser (localStorage)
   on top of the built-in defaults below; they do not sync between devices.
   ===================================================================== */
(function (global) {
  "use strict";
  var SESSION_KEY = "ravin_qc_session_v1";
  var PW_KEY = "ravin_qc_passwords_v1";

  // Branch codes (used to populate dropdowns and to recognize branch-login usernames)
  var BRANCHES = [
    "SUZ","OCT","HRM","HDQ","HLW","MOK","ALX3","ZTN","ZQZ","ARK","MDI","MOE",
    "DMT","MHL","BSF","LBN","SHB","ALX2","SNZ","MNS2","CIT","TNT1","SBR",
    "HDH","RH2","CST","ARB","GEN","GSR","ISM","SSH2","FYM","SSH3"
  ];

  // Head-office / auditor accounts: full read+write access across all branches.
  var STAFF_USERS = {
    SHAKER: { password: "1642", role: "admin",   displayName: "Shaker" },
    SOUODY: { password: "2222", role: "auditor", displayName: "Souody" },
    AMR:    { password: "3333", role: "auditor", displayName: "Amr" },
    ESLAM:  { password: "4444", role: "auditor", displayName: "Eslam" }
  };

  function branchPassword(code) { return code + "0000"; }

  function defaultPassword(uname) {
    if (STAFF_USERS[uname]) return STAFF_USERS[uname].password;
    if (BRANCHES.indexOf(uname) > -1) return branchPassword(uname);
    return null;
  }

  function loadPwOverrides() {
    try { return JSON.parse(localStorage.getItem(PW_KEY)) || {}; } catch (e) { return {}; }
  }
  function savePwOverrides(o) {
    try { localStorage.setItem(PW_KEY, JSON.stringify(o)); return true; } catch (e) { return false; }
  }
  // A password changed on this browser wins over the built-in default.
  function effectivePassword(uname) {
    var ov = loadPwOverrides();
    return ov[uname] || defaultPassword(uname);
  }

  function login(username, password) {
    var uname = String(username || "").trim().toUpperCase();
    var pass = String(password || "").trim();
    if (!uname || !pass) return null;
    var expected = effectivePassword(uname);
    if (!expected || expected !== pass) return null;

    var session;
    if (STAFF_USERS[uname]) {
      var u = STAFF_USERS[uname];
      session = { username: uname, role: u.role, branch: null, displayName: u.displayName, loginAt: Date.now() };
    } else {
      session = { username: uname, role: "branch", branch: uname, displayName: uname, loginAt: Date.now() };
    }
    saveSession(session);
    return session;
  }

  function changePassword(currentPass, newPass) {
    var s = getSession();
    if (!s) return { ok: false, error: "لازم تسجّل دخول الأول." };
    var cur = String(currentPass || "").trim();
    var next = String(newPass || "").trim();
    if (cur !== effectivePassword(s.username)) return { ok: false, error: "كلمة المرور الحالية غير صحيحة." };
    if (next.length < 4) return { ok: false, error: "كلمة المرور الجديدة لازم تكون 4 حروف أو أرقام على الأقل." };
    if (next === cur) return { ok: false, error: "كلمة المرور الجديدة لازم تختلف عن الحالية." };
    var ov = loadPwOverrides();
    ov[s.username] = next;
    if (!savePwOverrides(ov)) {
      return { ok: false, error: "تعذّر الحفظ على المتصفح (وضع التصفح الخفي أو مساحة التخزين ممتلئة)." };
    }
    return { ok: true };
  }

  function saveSession(s) {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {}
  }
  function getSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function logout() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  }
  function isStaff(s) { s = s || getSession(); return !!s && (s.role === "admin" || s.role === "auditor"); }
  function isBranch(s) { s = s || getSession(); return !!s && s.role === "branch"; }

  /** Call once a page is ready to redirect if there's no session. Does NOT
   *  prevent the flash-of-content on its own — pages also carry a tiny
   *  blocking inline guard at the very top of <head> for that. */
  function guard(loginPath) {
    var s = getSession();
    if (!s) { location.replace(loginPath || "index.html"); return null; }
    return s;
  }

  /** Staff-only pages (reports, money map tools meant for HQ use) call this
   *  after guard() to bounce branch accounts back to the app home. */
  function requireStaff(session, redirectPath) {
    if (isBranch(session)) { location.replace(redirectPath || "app.html"); return false; }
    return true;
  }

  function roleLabelAr(role) {
    if (role === "admin") return "أدمن";
    if (role === "auditor") return "مراجع";
    if (role === "branch") return "فرع";
    return "";
  }

  /* ---------- UI helpers: account bar + change-password dialog ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // Self-contained styles, so the same bar and dialog look right on every page.
  function injectStyles() {
    if (document.getElementById("rv-auth-style")) return;
    var css =
      ".rv-acct-bar{display:flex;align-items:center;gap:10px;font-family:Cairo,system-ui,sans-serif;direction:rtl;}" +
      ".rv-acct-who{display:flex;align-items:baseline;gap:8px;white-space:nowrap;line-height:1.25;}" +
      ".rv-acct-name{font-size:13px;font-weight:800;color:#fff;}" +
      ".rv-acct-role{font-size:11px;color:#E9C77B;}" +
      ".rv-acct-acts{display:flex;gap:6px;flex-wrap:wrap;}" +
      ".rv-acct-btn{background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.28);border-radius:5px;padding:6px 10px;font:700 12px Cairo,system-ui,sans-serif;cursor:pointer;white-space:nowrap;}" +
      ".rv-acct-btn:hover{background:rgba(255,255,255,.22);}" +
      ".rv-modal-bg{position:fixed;inset:0;background:rgba(20,10,14,.55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:99999;font-family:Cairo,system-ui,sans-serif;direction:rtl;}" +
      ".rv-modal{background:#fff;color:#201C17;width:100%;max-width:380px;border-radius:8px;padding:22px 22px 18px;box-shadow:0 20px 60px rgba(0,0,0,.35);}" +
      ".rv-modal h3{margin:0 0 4px;font-size:16px;font-weight:800;}" +
      ".rv-modal-sub{font-size:12px;color:#6b6356;margin-bottom:14px;}" +
      ".rv-modal label{display:block;font-size:12px;font-weight:700;color:#5B564C;margin:10px 0 5px;}" +
      ".rv-modal input{width:100%;border:1px solid #CBC6B8;border-radius:4px;padding:10px 11px;font:15px Cairo,system-ui,sans-serif;color:#201C17;background:#fff;}" +
      ".rv-modal input:focus{outline:2px solid #7A1230;outline-offset:1px;}" +
      ".rv-modal-err{display:none;margin-top:10px;color:#A3281E;background:#FBE8E6;border:1px dashed #A3281E;border-radius:4px;padding:8px 10px;font-size:12.5px;font-weight:600;}" +
      ".rv-modal-actions{display:flex;gap:8px;margin-top:16px;}" +
      ".rv-modal-actions button{flex:1;border-radius:4px;padding:10px;font:700 14px Cairo,system-ui,sans-serif;cursor:pointer;}" +
      ".rv-btn-save{background:#56061F;color:#fff;border:none;}" +
      ".rv-btn-cancel{background:#fff;color:#201C17;border:1px solid #CBC6B8;}" +
      ".rv-modal-note{margin-top:12px;font-size:11px;color:#8B8578;line-height:1.6;}" +
      ".rv-toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:#1E6B3E;color:#fff;padding:10px 18px;border-radius:6px;font:700 13px Cairo,system-ui,sans-serif;z-index:100000;box-shadow:0 8px 24px rgba(0,0,0,.25);}";
    var st = document.createElement("style");
    st.id = "rv-auth-style";
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function flashMessage(text) {
    injectStyles();
    var t = document.createElement("div");
    t.className = "rv-toast";
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2600);
  }

  function openChangePassword(onDone) {
    var s = getSession();
    if (!s) { location.replace("index.html"); return; }
    injectStyles();

    var overlay = document.createElement("div");
    overlay.className = "rv-modal-bg";
    overlay.innerHTML =
      '<div class="rv-modal" role="dialog" aria-modal="true">' +
        '<h3>تغيير كلمة المرور</h3>' +
        '<div class="rv-modal-sub">الحساب: <b>' + esc(s.username) + '</b></div>' +
        '<label for="rvCpCur">كلمة المرور الحالية</label>' +
        '<input id="rvCpCur" type="password" autocomplete="current-password">' +
        '<label for="rvCpNew">كلمة المرور الجديدة (4 حروف أو أرقام على الأقل)</label>' +
        '<input id="rvCpNew" type="password" autocomplete="new-password">' +
        '<label for="rvCpConf">تأكيد كلمة المرور الجديدة</label>' +
        '<input id="rvCpConf" type="password" autocomplete="new-password">' +
        '<div class="rv-modal-err" id="rvCpErr"></div>' +
        '<div class="rv-modal-actions">' +
          '<button type="button" class="rv-btn-cancel" id="rvCpCancel">إلغاء</button>' +
          '<button type="button" class="rv-btn-save" id="rvCpSave">حفظ</button>' +
        '</div>' +
        '<div class="rv-modal-note">التغيير بيتحفظ على المتصفح ده بس. لو هتدخل من جهاز تاني، الباسورد القديم هيفضل شغال هناك لحد ما تغيّره عليه كمان.</div>' +
      '</div>';
    document.body.appendChild(overlay);

    var errEl = overlay.querySelector("#rvCpErr");
    function showErr(msg) { errEl.textContent = msg; errEl.style.display = "block"; }
    function close() {
      document.removeEventListener("keydown", onKey);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    function submit() {
      var cur = overlay.querySelector("#rvCpCur").value;
      var nw = overlay.querySelector("#rvCpNew").value;
      var cf = overlay.querySelector("#rvCpConf").value;
      if (nw !== cf) { showErr("كلمة المرور الجديدة وتأكيدها مش متطابقين."); return; }
      var r = changePassword(cur, nw);
      if (!r.ok) { showErr(r.error); return; }
      close();
      flashMessage("✓ تم تغيير كلمة المرور");
      if (typeof onDone === "function") onDone();
    }

    document.addEventListener("keydown", onKey);
    overlay.querySelector("#rvCpSave").addEventListener("click", submit);
    overlay.querySelector("#rvCpCancel").addEventListener("click", close);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) close(); });
    overlay.querySelectorAll("input").forEach(function (inp) {
      inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    });
    setTimeout(function () { var f = overlay.querySelector("#rvCpCur"); if (f) f.focus(); }, 30);
  }

  /** Renders "name + role" on the right and "change password / logout" on the left. */
  function mountAccountBar(host) {
    var s = getSession();
    if (!host || !s) return;
    injectStyles();
    host.innerHTML = "";
    host.classList.add("rv-acct-bar");

    var who = document.createElement("div");
    who.className = "rv-acct-who";
    who.innerHTML =
      '<div class="rv-acct-name">' + esc(s.displayName || s.username) + '</div>' +
      '<div class="rv-acct-role">' + esc(roleLabelAr(s.role) + (s.branch ? " · " + s.branch : "")) + '</div>';

    var acts = document.createElement("div");
    acts.className = "rv-acct-acts";
    var pwBtn = document.createElement("button");
    pwBtn.type = "button";
    pwBtn.className = "rv-acct-btn";
    pwBtn.textContent = "🔑 تغيير كلمة المرور";
    pwBtn.addEventListener("click", function () { openChangePassword(); });
    var outBtn = document.createElement("button");
    outBtn.type = "button";
    outBtn.className = "rv-acct-btn";
    outBtn.textContent = "خروج";
    outBtn.addEventListener("click", function () { logout(); location.href = "index.html"; });
    acts.appendChild(pwBtn);
    acts.appendChild(outBtn);

    host.appendChild(who);
    host.appendChild(acts);
  }

  global.RavinAuth = {
    BRANCHES: BRANCHES,
    STAFF_USERS: STAFF_USERS,
    login: login,
    changePassword: changePassword,
    openChangePassword: openChangePassword,
    mountAccountBar: mountAccountBar,
    getSession: getSession,
    logout: logout,
    isStaff: isStaff,
    isBranch: isBranch,
    guard: guard,
    requireStaff: requireStaff,
    roleLabelAr: roleLabelAr
  };
})(window);
