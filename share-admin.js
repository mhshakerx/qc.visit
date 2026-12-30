/* =====================================================================
   RAVIN — مشاركة الزيارة مع الفرع (لوحة الأوديت فقط)
   ---------------------------------------------------------------------
   يضيف هذا الملف بطاقة «مشاركة الزيارة مع الفرع» داخل تبويب النتيجة النهائية.
   لا يعدّل الأوديت نفسه: يبني نسخة للعرض من النتائج التي يحسبها التطبيق
   بالفعل (finalResultTotals / sectionTotals / statusOf …) ثم يرسلها إلى
   خادم Supabase عبر دوال محمية (ravin_publish_visit_share …).
   يعمل فقط بمفتاح anon العام من share-config.js، ولا يستخدم أي مفتاح سري.
   ===================================================================== */
(function(){
'use strict';

var SHARE_MAP_KEY = 'ravin_qc_shares_v1'; // visitId -> { token, createdAt, updatedAt } on THIS device only
var MAX_BODY_CHARS = 9000000;
var SHARE_REASON_AR = {
  invalid_visit_id: 'معرّف الزيارة غير صالح.',
  invalid_token: 'رمز المشاركة غير صالح.',
  invalid_snapshot: 'بيانات الزيارة غير صالحة.',
  too_large: 'حجم بيانات الزيارة كبير جداً. قلّل عدد الصور أو حجمها ثم أعد النشر.',
  forbidden: 'هذه الزيارة منشورة من جهاز آخر، ولا يمكن تحديثها من هنا.',
  not_found: 'لا توجد زيارة منشورة بهذا الرابط.'
};

function $s(id){ return document.getElementById(id); }
function shareCfg(){
  var c = window.RAVIN_SHARE_CONFIG || {};
  return { url: String(c.supabaseUrl || '').replace(/\/+$/, ''), key: String(c.anonKey || '') };
}
function shareReady(){ var c = shareCfg(); return !!(c.url && c.key); }
function shareMapLoad(){ try{ return JSON.parse(localStorage.getItem(SHARE_MAP_KEY)) || {}; }catch(e){ return {}; } }
function shareMapSave(m){
  try{ localStorage.setItem(SHARE_MAP_KEY, JSON.stringify(m)); return true; }
  catch(e){ showToast('تعذّر حفظ بيانات الرابط على هذا الجهاز'); return false; }
}
function shareRandomHex(bytes){
  var a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.prototype.map.call(a, function(b){ return ('0' + b.toString(16)).slice(-2); }).join('');
}
function shareNewId(){
  return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('v-' + shareRandomHex(16));
}
function shareTime(iso){
  try{ return new Date(iso).toLocaleString('en-GB', { timeZone:'Africa/Cairo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }); }
  catch(e){ return String(iso || ''); }
}
function shareLinkFor(visitId, token){
  var u = new URL('audit-visit.html', location.href);
  u.search = '';
  u.searchParams.set('visit_id', visitId);
  u.searchParams.set('token', token);
  return u.toString();
}
function shareErrorText(e){
  if(e && e.message === 'CONFIG') return 'إعداد الخادم غير مكتمل. راجع share-config.js وقسم مشاركة الزيارة في README.';
  if(e && e.status === 404) return 'جداول المشاركة غير موجودة بعد في Supabase. شغّل ملف supabase/visit-share.sql مرة واحدة.';
  return 'تعذّر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.';
}

/* Calls one database function with the PUBLIC anon key only. */
function shareRpc(fn, body){
  var c = shareCfg();
  if(!c.url || !c.key) return Promise.reject(new Error('CONFIG'));
  var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function(){ ctrl.abort(); }, 20000) : null;
  return fetch(c.url + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { 'apikey': c.key, 'Authorization': 'Bearer ' + c.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    cache: 'no-store',
    credentials: 'omit',
    signal: ctrl ? ctrl.signal : undefined
  }).then(function(res){
    return res.text().then(function(txt){
      if(timer) clearTimeout(timer);
      var d = null;
      try{ d = txt ? JSON.parse(txt) : null; }catch(e){ d = null; }
      if(!res.ok){
        var err = new Error((d && d.message) || ('HTTP ' + res.status));
        err.status = res.status;
        throw err;
      }
      return d;
    });
  }, function(e){ if(timer) clearTimeout(timer); throw e; });
}

/* ---------- which choice the auditor recorded on an item (display only) ---------- */
function shareItemChoice(it, st){
  var r = it.rule || {};
  if(r.type === 'select' || r.type === 'binary'){
    var opt = (r.options || [])[st.optIndex || 0];
    return opt ? opt.label : null;
  }
  if(r.type === 'threshold' || r.type === 'deduction') return 'عدد الأخطاء: ' + (st.count || 0);
  if(r.type === 'manual') return 'درجة يدوية: ' + (st.score == null ? '—' : st.score);
  return null;
}

/* ---------- employee name + fingerprint typed in a merchandiser section ---------- */
function shareStaffOf(secKey){
  var name = '', fp = '';
  DATA[secKey].items.forEach(function(it, idx){
    if(it.rule.type !== 'text') return;
    var v = String((visit.items[secKey + '_' + idx] || {}).text || '').trim();
    if(it.name === 'اسم الموظف') name = v;
    if(it.name === 'رقم البصمة') fp = v;
  });
  return { name: name, fingerprint: fp };
}

/* ---------- snapshot: everything the branch page shows, using the audit's own results ---------- */
async function buildShareSnapshot(summaryText){
  var res = finalResultTotals();
  var keys = visibleSections();
  var sections = [], notes = [];
  var gapCount = 0, highCount = 0, missingNotes = 0;

  for(var s = 0; s < keys.length; s++){
    var secKey = keys[s];
    var tot = sectionTotals(secKey);
    var secStatus = statusOf(tot.actual, tot.full);
    var sec = { key: secKey, label: DATA[secKey].label, full: tot.full, actual: tot.actual, pct: tot.pct,
      status: secStatus, statusLabel: statusLabelAr(secStatus), items: [] };
    var staff = /^merch/.test(secKey) ? shareStaffOf(secKey) : null;
    var items = DATA[secKey].items;

    for(var i = 0; i < items.length; i++){
      var it = items[i];
      if(it.rule.type === 'text') continue;
      var id = secKey + '_' + i;
      var st = visit.items[id] || {};
      var actual = itemActual(secKey, i);
      var status = statusOf(actual, it.full);
      var choice = shareItemChoice(it, st);
      sec.items.push({ key: id, name: it.name, full: it.full, actual: actual,
        pct: it.full ? (actual / it.full * 100) : 0, status: status, statusLabel: statusLabelAr(status), choice: choice });
      var note = String(st.comment || '').trim();
      if(status !== 'pass'){ gapCount++; if(!note) missingNotes++; }
      if(note || st.evidence){
        if(it.full > 0 && actual <= it.full / 2) highCount++;
        notes.push({ key: id, sectionKey: secKey, sectionLabel: DATA[secKey].label, itemName: it.name,
          full: it.full, actual: actual, status: status, statusLabel: statusLabelAr(status), choice: choice,
          note: note,
          photo: st.evidence ? await shrinkImage(st.evidence, 1000, 0.72) : null,
          staff: (staff && staff.name) || null,
          fingerprint: (staff && staff.fingerprint) || null });
      }
    }
    sections.push(sec);
  }

  /* merchandiser staff, linked by fingerprint (name alone is not used to join) */
  var staffList = [], staffByKey = {};
  ['merchMen', 'merchWomen', 'merchAccessories'].forEach(function(k){
    if(keys.indexOf(k) === -1) return;
    var who = shareStaffOf(k);
    if(!who.name && !who.fingerprint) return;
    var fpKey = who.fingerprint.replace(/\s+/g, '').toUpperCase();
    var gkey = fpKey ? ('fp:' + fpKey) : ('nm:' + who.name.toLowerCase());
    var grp = staffByKey[gkey];
    if(!grp){ grp = staffByKey[gkey] = { fingerprint: who.fingerprint, names: [], rows: [] }; staffList.push(grp); }
    if(who.name && grp.names.indexOf(who.name) === -1) grp.names.push(who.name);
    var sec = sections.filter(function(x){ return x.key === k; })[0];
    var row = { sectionKey: k, sectionLabel: sec.label, full: sec.full, actual: sec.actual, pct: sec.pct,
      status: sec.status, statusLabel: sec.statusLabel, notes: [], strengths: [], gaps: [] };
    sec.items.forEach(function(item){
      if(item.status === 'pass') row.strengths.push(item.name);
      else row.gaps.push({ name: item.name, full: item.full, actual: item.actual, status: item.status });
    });
    notes.forEach(function(n){ if(n.sectionKey === k && n.note) row.notes.push({ itemName: n.itemName, note: n.note }); });
    grp.rows.push(row);
  });

  var coordKey = activeCoordinatorKey();
  var v = visit.visitInfo || {};
  var missingCount = missingNotes;
  return {
    v: 1,
    visit: {
      id: visit.shareId,
      branch: v.branch || '—',
      date: v.date || '',
      auditor: v.auditor || '',
      manager: v.manager || '',
      visitType: v.visitType || '',
      branchKind: visit.branchKind || 'regular',
      includeCoordInOverall: !!visit.includeCoordInOverall,
      completionStatus: missingCount > 0 ? 'review' : 'complete',
      missingNotes: missingCount
    },
    scores: {
      overall: { pct: res.overall, status: statusOf(res.overall, 100) },
      manager: { pct: res.manager, status: statusOf(res.manager, 100) },
      cashier: { pct: res.cashier, status: statusOf(res.cashier, 100) },
      assistantMerch: { pct: res.assistantMerch, status: statusOf(res.assistantMerch, 100) },
      merch: { pct: res.merch, status: statusOf(res.merch, 100) },
      coordinator: { pct: res.coordinator, status: statusOf(res.coordinator, 100),
        label: DATA[coordKey].label, included: !!visit.includeCoordInOverall }
    },
    sections: sections,
    notes: notes,
    staff: staffList,
    summary: { text: summaryText, notesCount: notes.length, highCount: highCount, gapCount: gapCount, staffCount: staffList.length }
  };
}

/* Starting text for the executive summary (the auditor can edit it). */
function shareAutoSummary(){
  var res = finalResultTotals();
  var keys = visibleSections();
  var low = keys.map(function(k){ return { label: DATA[k].label, pct: sectionTotals(k).pct }; })
    .filter(function(x){ return x.pct < 100; })
    .sort(function(a, b){ return a.pct - b.pct; })
    .slice(0, 3);
  var gaps = 0, withNotes = 0;
  keys.forEach(function(k){
    DATA[k].items.forEach(function(it, i){
      if(it.rule.type === 'text') return;
      var st = visit.items[k + '_' + i] || {};
      if(statusOf(itemActual(k, i), it.full) !== 'pass') gaps++;
      if(String(st.comment || '').trim() || st.evidence) withNotes++;
    });
  });
  var lines = ['النتيجة الإجمالية للزيارة: ' + Math.round(res.overall) + '%.'];
  if(low.length) lines.push('أقل الأقسام نسبةً: ' + low.map(function(x){ return x.label + ' (' + Math.round(x.pct) + '%)'; }).join('، ') + '.');
  lines.push('البنود التي لم تحقق الدرجة الكاملة: ' + gaps + '. الملاحظات المكتوبة أو المصوّرة: ' + withNotes + '.');
  return lines.join('\n');
}

/* ---------- publish / update ---------- */
async function publishVisitShare(){
  var btn = $s('sharePublishBtn');
  if(!shareReady()){ showToast('إعداد الخادم غير مكتمل. راجع share-config.js'); renderSharePanel(false); return; }
  btn.disabled = true;
  try{
    var typed = $s('shareSummaryInput').value.trim();
    var summaryText = typed || shareAutoSummary();
    visit.shareSummary = typed;
    if(!visit.shareId) visit.shareId = shareNewId();
    persist();

    var map = shareMapLoad();
    var rec = map[visit.shareId];
    var manageToken = (rec && rec.manageToken) ? rec.manageToken : shareRandomHex(32);
    var viewToken = (rec && rec.viewToken) ? rec.viewToken : shareRandomHex(32);
    var snap = await buildShareSnapshot(summaryText);
    if(JSON.stringify(snap).length > MAX_BODY_CHARS){ showToast(SHARE_REASON_AR.too_large); return; }

    var res = await shareRpc('ravin_publish_visit_share', { p_visit_id: visit.shareId, p_manage_token: manageToken, p_view_token: viewToken, p_snapshot: snap });
    if(!res || !res.ok){ showToast(SHARE_REASON_AR[res && res.reason] || 'تعذّر النشر.'); return; }

    var now = new Date().toISOString();
    map[visit.shareId] = { manageToken: manageToken, viewToken: viewToken, createdAt: (rec && rec.createdAt) || now, updatedAt: now };
    shareMapSave(map);
    showToast(res.created ? 'تم إنشاء رابط الفرع' : 'تم تحديث الزيارة في رابط الفرع');
  }catch(e){
    showToast(shareErrorText(e));
  }finally{
    btn.disabled = false;
    renderSharePanel(true);
  }
}

async function revokeVisitShare(){
  var map = shareMapLoad();
  var rec = visit.shareId ? map[visit.shareId] : null;
  if(!rec){ showToast('هذه الزيارة غير منشورة'); return; }
  if(!confirm('إلغاء رابط الفرع؟ لن يتمكن الفرع من فتح هذه الزيارة بعد الآن. يمكنك إعادة النشر لاحقاً.')) return;
  try{
    var res = await shareRpc('ravin_revoke_visit_share', { p_visit_id: visit.shareId, p_manage_token: rec.manageToken });
    showToast(res && res.ok ? 'تم إلغاء الرابط' : (SHARE_REASON_AR[res && res.reason] || 'تعذّر الإلغاء.'));
  }catch(e){ showToast(shareErrorText(e)); }
  renderSharePanel(true);
}

function shareNoteName(key){
  var i = key.lastIndexOf('_');
  var sec = key.slice(0, i), idx = parseInt(key.slice(i + 1), 10);
  if(DATA[sec] && DATA[sec].items[idx]) return DATA[sec].label + ' — ' + DATA[sec].items[idx].name;
  return key;
}

async function refreshShareResponses(){
  var list = $s('shareResponses');
  var map = shareMapLoad();
  var rec = visit.shareId ? map[visit.shareId] : null;
  if(!rec || !shareReady()){ list.innerHTML = '<li class="muted">لا توجد ردود بعد.</li>'; return; }
  try{
    var res = await shareRpc('ravin_get_visit_share_status', { p_visit_id: visit.shareId, p_manage_token: rec.manageToken });
    if(!res || !res.found){ list.innerHTML = '<li>لم يتم العثور على الرابط المنشور على الخادم.</li>'; return; }
    var rs = res.responses || [];
    if(!rs.length){ list.innerHTML = '<li class="muted">لم يرد الفرع بعد: لا يوجد تأكيد ولا اعتراضات.</li>'; return; }
    list.innerHTML = rs.map(function(r){
      var head = r.action === 'confirm' ? '✔ تأكيد اطلاع' : ('⚑ اعتراض على: ' + shareNoteName(r.note_key || ''));
      return '<li><b>' + esc(head) + '</b><div>' + esc(r.reviewer_name) +
        (r.reviewer_role ? ' — ' + esc(r.reviewer_role) : '') +
        ' <span class="when">— ' + esc(shareTime(r.created_at)) + '</span></div>' +
        (r.comment ? '<div>' + esc(r.comment) + '</div>' : '') + '</li>';
    }).join('');
  }catch(e){
    list.innerHTML = '<li>' + esc(shareErrorText(e)) + '</li>';
  }
}

/* ---------- panel ---------- */
function renderSharePanel(fetchStatus){
  var sumEl = $s('shareSummaryInput');
  if(!sumEl) return;
  var map = shareMapLoad();
  var rec = visit.shareId ? map[visit.shareId] : null;
  if(document.activeElement !== sumEl){
    sumEl.value = (visit.shareSummary != null && visit.shareSummary !== '') ? visit.shareSummary : shareAutoSummary();
  }
  var status = $s('shareStatus');
  if(!shareReady()){
    status.innerHTML = '<b>الاتصال بالخادم غير مُعدّ بعد.</b> راجع ملف share-config.js وقسم «مشاركة الزيارة مع الفرع» في README.';
  } else if(!rec){
    status.textContent = 'هذه الزيارة لم تُنشر بعد. اضغط «نشر / تحديث رابط الفرع» لإنشاء رابط خاص بالفرع.';
  } else {
    status.textContent = 'الرابط منشور. آخر نشر: ' + shareTime(rec.updatedAt) +
      '. الفرع يرى نسخة الزيارة كما كانت عند آخر نشر، ولا يمكنه تعديل أي شيء.';
  }
  var linkBox = $s('shareLinkBox');
  linkBox.hidden = !rec;
  linkBox.textContent = rec ? shareLinkFor(visit.shareId, rec.viewToken) : '';
  var openA = $s('shareOpenLink');
  openA.href = rec ? shareLinkFor(visit.shareId, rec.viewToken) : '#';
  ['shareCopyBtn', 'shareRevokeBtn', 'shareRefreshBtn'].forEach(function(id){ $s(id).disabled = !rec; });
  if(!rec) $s('shareResponses').innerHTML = '<li class="muted">لا توجد ردود بعد.</li>';
  else if(fetchStatus) refreshShareResponses();
}

function wireSharePanel(){
  if(!$s('sharePanel')) return;
  $s('sharePublishBtn').addEventListener('click', publishVisitShare);
  $s('shareRevokeBtn').addEventListener('click', revokeVisitShare);
  $s('shareRefreshBtn').addEventListener('click', refreshShareResponses);
  $s('shareSummaryInput').addEventListener('input', function(e){ visit.shareSummary = e.target.value; persist(); });
  $s('shareCopyBtn').addEventListener('click', function(){
    var box = $s('shareLinkBox');
    var txt = box.textContent;
    if(!txt) return;
    if(navigator.clipboard && window.isSecureContext){
      navigator.clipboard.writeText(txt).then(function(){ showToast('تم نسخ الرابط'); },
        function(){ showToast('انسخ الرابط من الصندوق بالأسفل'); });
    } else {
      var r = document.createRange(); r.selectNodeContents(box);
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      showToast('الرابط محدد الآن، انسخه');
    }
  });
  var tab = document.querySelector('.tab-btn[data-view="result"]');
  if(tab) tab.addEventListener('click', function(){ renderSharePanel(true); });
  renderSharePanel(false);
}

wireSharePanel();
})();
