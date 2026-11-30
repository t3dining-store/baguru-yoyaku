/* チャット（公式アプリのお客さまとお店のやりとり。2026-11-30 から。決めごとは バグる/チャットの決めごと.md）
   ko-dai さんの指示「公式アプリにお客さんとのチャット機能を付けられますか？」→「アプリ内に作る」。返事をするのは Owner と Staff（どちらも予約ボードのこの画面）
   ・左にお客さまごとの一覧（新しい順・まだ読んでいない数）、右にやりとりと返事の欄。スマホは一覧 → 押すとやりとり（「‹ 一覧」で戻る）
   ・受け口：chatThreads（一覧）・chatThread（やりとり。開くと読んだことになる）・chatReply（返事。お客さまへは通知、届かなければメール）
   ・新しいものは、数秒ごとの確かめ（tick）の chatRev が変わったときに読み直す。メニューに まだ読んでいない数
   ・返事の欄は、読み直しで作り直さない（書いている途中の字を消さない） */
(function () {
  'use strict';
  var D = window.D, esc = D.esc, st = D.st, $ = D.$;
  var C = { threads: null, unread: 0, open: '', msgs: [], member: null, guestRead: 0, rev: '', busy: false, loadingThread: false, error: '', at: 0 };

  function who(t) {
    if (!t) return '';
    if (t.gone) return '（会員を消した方）';
    return (t.test ? '【テスト】' : '') + (D.guestName(t) || '会員 ' + t.no);
  }
  function hm(ms) { var d = new Date(ms); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function when(ms) {
    if (!ms) return '';
    var day = D.ymdOf(ms);
    return day === (st.today || D.ymdOf(Date.now())) ? hm(ms) : D.md(day) + ' ' + hm(ms);
  }
  function badge() {
    var n = C.unread || 0;
    st.chatUnread = n;   // スマホの「その他」の数（start.js）
    ['badge-chat'].forEach(function (id) { var b = $(id); if (b) { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n; } });
    var m = document.getElementById('badge-chat2');
    if (m) { m.textContent = String(n); m.hidden = !n; }
  }

  /** お客さまごとの一覧を読む */
  function loadThreads() {
    if (!st.pin) return Promise.resolve();
    return D.post({ action: 'chatThreads' }).then(function (r) {
      C.threads = r.threads || []; C.unread = r.unread || 0; C.error = ''; C.at = Date.now();
      badge();
      if (st.view === 'chat') renderList();
    }).catch(function (e) {
      C.error = e.code === 'unknown_action' ? '受け口がまだ前の版です（チャットの口がありません）。受け口を新しくすると使えます。' : '読めませんでした：' + D.errText(e);
      if (st.view === 'chat') renderList();
    });
  }
  /** そのお客さまのやりとりを読む（受け口が「お店が読んだ」にする） */
  function loadThread(no, quiet) {
    if (!quiet) { C.loadingThread = true; renderThread(); }
    return D.post({ action: 'chatThread', member: no }).then(function (r) {
      if (C.open !== no) return;
      C.msgs = r.messages || []; C.member = r.member || { no: no }; C.guestRead = r.guestRead || 0; C.loadingThread = false;
      var t = (C.threads || []).filter(function (x) { return x.no === no; })[0];
      if (t && t.unread) { C.unread = Math.max(0, C.unread - t.unread); t.unread = 0; badge(); renderList(); }
      renderThread();
    }).catch(function (e) {
      if (C.open !== no) return;
      C.loadingThread = false; renderThread('読めませんでした：' + D.errText(e));
    });
  }
  /** 数秒ごとの確かめ（core.js の tick）で、チャットが変わっていたら読み直す */
  D.chatTick = function (rev) {
    if (rev == null || rev === C.rev) return;
    var first = C.rev === '';
    C.rev = rev;
    if (first && C.threads) return;   // はじめの1回（もう読んである）
    loadThreads();
    if (st.view === 'chat' && C.open) loadThread(C.open, true);
  };

  /* ---------- 画面 ---------- */
  function frame() {
    var box = $('v-chat');
    if (box.querySelector('.ch-wrap')) return;
    box.innerHTML = '<div class="ch-wrap"><aside class="ch-side"><div class="ch-side-h"><b>お客さま</b><span class="muted">公式アプリの会員</span></div><div class="ch-list"></div></aside>'
      + '<section class="ch-main"><div class="ch-empty muted">左からお客さまを選んでください。<br>お客さまはいつでも送れます。返事は営業時間内にお願いします。</div></section></div>';
  }
  function renderList() {
    frame();
    var box = $('v-chat'), list = box.querySelector('.ch-list');
    box.querySelector('.ch-wrap').classList.toggle('is-open', !!C.open);
    if (C.error) { list.innerHTML = '<p class="rp-note">' + esc(C.error) + '</p>'; return; }
    if (!C.threads) { list.innerHTML = '<p class="muted center">読み込んでいます…</p>'; return; }
    if (!C.threads.length) { list.innerHTML = '<p class="empty">まだチャットはありません。<br>お客さまが公式アプリから送ると、ここに出ます。</p>'; return; }
    list.innerHTML = C.threads.map(function (t) {
      return '<button type="button" class="ch-t' + (t.no === C.open ? ' on' : '') + (t.unread ? ' is-new' : '') + '" data-no="' + esc(t.no) + '">'
        + '<span class="ch-t-top"><b>' + esc(who(t)) + '</b><time>' + esc(when(t.lastAt)) + '</time></span>'
        + '<span class="ch-t-last">' + (t.lastFrom === 'shop' ? '<i>お店：</i>' : '') + esc(t.lastText) + '</span>'
        + (t.unread ? '<em class="badge">' + t.unread + '</em>' : '') + '</button>';
    }).join('');
  }
  function renderThread(err) {
    frame();
    var main = $('v-chat').querySelector('.ch-main');
    if (!C.open) { if (!main.querySelector('.ch-empty')) main.innerHTML = '<div class="ch-empty muted">左からお客さまを選んでください。</div>'; return; }
    var t = (C.threads || []).filter(function (x) { return x.no === C.open; })[0] || C.member || { no: C.open };
    var m = C.member && C.member.no === C.open ? C.member : t;
    if (!main.querySelector('.ch-head') || main.dataset.open !== C.open) {
      main.dataset.open = C.open;
      main.innerHTML = '<div class="ch-head"><button type="button" class="tbtn ch-back" data-back="1">‹ 一覧</button><div class="ch-who"></div></div>'
        + '<div class="ch-msgs" aria-live="polite"></div>'
        + '<form class="ch-reply"><textarea id="ch-text" maxlength="1000" rows="3" placeholder="お客さまへの返事（1000字まで）"></textarea>'
        + '<div class="ch-reply-b"><span class="muted ch-hint"></span><button type="submit" class="btn dark">送る</button></div></form>';
    }
    var reach = m.gone ? '会員を消した方には返せません' : m.push ? '返事は通知で届きます' : m.mail ? '通知を受けていないので、返事はメールで知らせます' : '通知もメールも無いので、お客さまがアプリを開いたときに見えます';
    main.querySelector('.ch-who').innerHTML = '<b>' + esc(who(m)) + ' 様</b>' + (m.tel ? D.telLink(m.tel) : '') + '<small class="muted">会員 ' + esc(C.open) + '</small>';
    main.querySelector('.ch-hint').textContent = reach;
    main.querySelector('.ch-reply button').disabled = !!m.gone || C.busy;
    var box = main.querySelector('.ch-msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (C.loadingThread && !C.msgs.length) box.innerHTML = '<p class="muted center">読み込んでいます…</p>';
    else {
      var last = '';
      box.innerHTML = (err ? '<p class="rp-note">' + esc(err) + '</p>' : '') + C.msgs.map(function (x) {
        var day = D.ymdOf(x.at), head = day !== last ? '<p class="ch-day">' + esc(D.jp(day)) + '</p>' : '';
        last = day;
        return head + '<div class="ch-m ' + (x.from === 'shop' ? 'is-shop' : 'is-guest') + '"><p>' + esc(x.text) + '</p><small>' + hm(x.at)
          + (x.from === 'shop' && C.guestRead && x.at <= C.guestRead ? '・既読' : '') + '</small></div>';
      }).join('') || '<p class="muted center">まだやりとりはありません。</p>';
    }
    if (near || !box.dataset.seen) { box.scrollTop = box.scrollHeight; box.dataset.seen = '1'; }
  }
  function render() { renderList(); renderThread(); if (!C.threads || Date.now() - C.at > 60000) loadThreads(); }

  function openThread(no) {
    if (C.open !== no) { C.open = no; C.msgs = []; C.member = null; C.guestRead = 0; var mb = $('v-chat').querySelector('.ch-msgs'); if (mb) delete mb.dataset.seen; }
    renderList(); renderThread(); loadThread(no);
  }
  function send(form) {
    var ta = form.querySelector('textarea'), text = ta.value.trim(), no = C.open;
    if (!text || C.busy || !no) return;
    C.busy = true; form.querySelector('button').disabled = true; form.querySelector('button').textContent = '送っています…';
    D.post({ action: 'chatReply', member: no, text: text, rid: D.A.rid() }).then(function (r) {
      ta.value = '';
      if (C.open === no) { C.msgs.push(r.message); }
      var t = (C.threads || []).filter(function (x) { return x.no === no; })[0];
      if (t) { t.lastAt = r.message.at; t.lastFrom = 'shop'; t.lastText = text.slice(0, 60); C.threads.sort(function (a, b) { return b.lastAt - a.lastAt; }); }
      D.toast(r.pushed ? '送りました（お客さまに通知で届けました）' : r.mailed ? '送りました（お客さまにメールで知らせました）'
        : /10分/.test(r.note || '') ? '送りました（10分以内にメールを送ったので、今回はメールしていません）' : '送りました（お客さまがアプリを開いたときに見えます）');
    }).catch(function (e) {
      D.toast(e.code === 'no_member' ? 'この方は会員を消したので、返せません' : '送れませんでした：' + D.errText(e));
    }).then(function () {
      C.busy = false; var b = form.querySelector('button'); if (b) { b.textContent = '送る'; }
      renderList(); renderThread();
    });
  }

  var view = $('v-chat');
  view.addEventListener('click', function (e) {
    var t = e.target.closest('.ch-t[data-no]');   // 一覧の行だけ（右の枠にも data-open がある）
    if (t) return openThread(t.dataset.no);
    if (e.target.closest('[data-back]')) { C.open = ''; renderList(); renderThread(); }
  });
  view.addEventListener('submit', function (e) { e.preventDefault(); send(e.target); });
  view.addEventListener('keydown', function (e) {   // ⌘＋Enter（Ctrl＋Enter）でも送る
    if (e.target.id === 'ch-text' && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); send(e.target.form); }
  });
  D.views.chat = { render: render, enter: function () { loadThreads(); if (C.open) loadThread(C.open, true); } };
  // 開いてすぐ、メニューの数のために一覧を読む（予約の読み込みと同時に）
  if (st.pin) loadThreads();
})();
