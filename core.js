/* 予約ボード（お店のタブレット・社員のスマホ）の土台
   ・受け口（コード.gs）から予約・席・設定を読む。3秒ごとに「変わったか」だけを聞き、変わったときに読み直す（画面が隠れているあいだは止める）
   ・この端末で直したら、すぐ読み直す（受け口に控えができて、ほかの端末も速く読める）
   ・直すときは、先に画面を変えてから受け口へ送る。だめだったら元に戻して知らせる
   ・ほかの端末で先に変わっていたら（更新日時がちがう）、読み直して知らせる
   ・合言葉はこの端末の localStorage にだけ覚える。お客様の情報は端末に残さない
   ・開いてすぐ席を出せるように、席の並び・設定（担当者の名前を除く）・今日の営業時間だけは覚えておき、
     受け口の返事を待つあいだ、予約の無い形で先に出す（上に「予約を読み込んでいます」）。予約が届いたら入れかえる
   画面ごとの中身は schedule.js・floor.js・lists.js・settings.js、予約の詳細は detail.js、登録は register.js */
(function () {
  'use strict';
  var A = window.BaguruApi;
  var D = window.D = { A: A, esc: A.esc, views: {} };
  var esc = A.esc;
  var $ = D.$ = function (id) { return document.getElementById(id); };
  // ★pin のキーは、バグるOrder受付も読み書きする（同じ t3dining-store.github.io なので、どちらかで1回入れれば両方で使える。2026-11-05 の引っ越しから）。名前を変えるときは Order受付にも知らせる
  var KEY = D.KEY = { pin: 'baguru.daicho.pin', seen: 'baguru.daicho.seen', sound: 'baguru.daicho.sound', shell: 'baguru.daicho.shell' };
  var POLL_MS = 3000;      // 変わったかを聞く間かく（2026-11-02c）
  var FULL_MS = 60000;     // 変わっていなくても、念のため読み直す間かく（シートを手で直したとき）
  var OLD_POLL_MS = 15000; // 受け口が前の版（tick が無い）のときに読み直す間かく

  var ST = D.ST = { REQ: 'リクエスト', WAIT: '来店待ち', IN: '来店済み', OUT: '退店', NO: 'お断り', CXL: 'キャンセル', NOSHOW: '無断キャンセル' };
  D.HOLDS = { 'リクエスト': true, '来店待ち': true, '来店済み': true, '退店': true };      // 席を使う
  D.HIDDEN = { 'お断り': true, 'キャンセル': true, '無断キャンセル': true };              // スケジュールに出さない
  D.STATUS_CLS = { 'リクエスト': 's-req', '来店待ち': 's-wait', '来店済み': 's-in', '退店': 's-out', 'お断り': 's-no', 'キャンセル': 's-cxl', '無断キャンセル': 's-noshow' };

  var st = D.st = {
    pin: get(KEY.pin), today: '', date: '', view: startView(),
    rows: {}, pending: [], web: [], tables: [], conf: {}, days: {},
    seen: Number(get(KEY.seen) || 0), sound: false,   // ★2026-11-06 から、予約ボードはどの予約でも音を鳴らさない（ko-dai さんの指示）。知らせは帯だけ。音は Order受付が鳴らす
    timer: null, busy: false, again: false, panel: null, listRange: null, beat: 0, writing: 0, writes: 0
  };

  /** 開いたときの画面は必ずテーブル管理（ユーザーの指示）。「更新」のときだけ、見ていた画面に戻る（start.js が控える） */
  // 関数なので、st を作る前（startView を呼ぶとき）にも使える
  function hashView(h) { return h === '#report' ? 'report' : h === '#survey' ? 'survey' : h === '#chat' ? 'chat' : ''; }   // #chat … チャットの通知から（2026-11-30）
  function startView() {
    // 予約のリクエストの通知（バグる Owner のプッシュ通知。2026-11-18 から）は、アドレスの #requests で「予約受付」を開く
    if (location.hash === '#requests') { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} return 'requests'; }
    // チャットの通知・入口（#chat）は、チャットだけの画面 chat.html へ（2026-11-30 から。?from=owner・&hub=staff はそのまま）
    if (location.hash === '#chat') { try { location.replace('chat.html' + location.search); } catch (e) {} return 'floor'; }
    // バグる Owner の「レポート」から開くとき（2026-11-30 から）：#report で「来店レポート」、#survey で「アンケート結果」
    var hv = hashView(location.hash);
    if (hv) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} return hv; }
    try { var v = sessionStorage.getItem('baguru.yoyaku.view'); sessionStorage.removeItem('baguru.yoyaku.view'); return v || 'floor'; } catch (e) { return 'floor'; }
  }
  // 開いたままの予約ボードに通知から戻ったとき（アドレスの # だけが変わる）も「予約受付」へ
  function showRequests() { if (st.today) D.show('requests'); else st.view = 'requests'; }
  window.addEventListener('hashchange', function () {
    var hv = hashView(location.hash);
    if (location.hash !== '#requests' && !hv) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (hv === 'chat') { location.href = 'chat.html' + location.search; return; }
    if (hv) { if (st.today) D.show(hv); else st.view = hv; return; }
    showRequests();
  });
  // 開いたままの予約ボードは、Owner のサービスワーカーがアドレスを替えられない（自分の受け持ちの窓だけ）ので、知らせで受ける
  //（バグるOwner のセッションの頼み。{ type: 'baguru-owner', kind: 'open', url }。Owner の sw.js からだけ。する事は「予約受付」を出すだけ）
  D.ownerMessage = function (e) {
    var d = (e && e.data) || {}, src = '';
    if (d.type !== 'baguru-owner' || d.kind !== 'open') return false;
    try { src = decodeURI(e.source && e.source.scriptURL || ''); } catch (x) { return false; }
    if (!/\/(baguru-owner|バグるOwner|baguru-staff|バグるStaff)\/sw\.js$/.test(src)) return false;   // Staff の sw.js も（2026-11-30 から）
    var u; try { u = new URL(d.url); } catch (x) { return false; }
    var path = ''; try { path = decodeURI(u.pathname); } catch (x) { return false; }
    if (u.origin !== location.origin || !(path.indexOf('/baguru-yoyaku/') === 0 || path.indexOf('/予約ボード/board/') >= 0)) return false;
    if (/\/chat\.html$/.test(path)) { location.href = u.href; return true; }   // チャットの通知（2026-11-30e から）：チャットの画面へ移る
    if (u.hash !== '#requests') return false;
    showRequests();
    return true;
  };
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', D.ownerMessage);
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  D.get = get; D.set = set;

  /* ---------- 日付と時刻 ---------- */
  D.toMin = function (t) { var p = String(t).split(':'); return Number(p[0]) * 60 + Number(p[1]); };
  D.hm = function (m) { m = Math.max(0, Math.round(m)); return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); };
  D.addDays = function (ymd, n) { var p = ymd.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)).toISOString().slice(0, 10); };
  /* ★日本時間（2026-12-06 から。ko-dai さん「海外にいるときは日本時間か現地時間どちらで表示されますか？」→「日本時間にそろえる」）：
     海外の端末で開いても、きょう・いまの時刻・受付の時刻は、お店（日本）の時間で出す。端末の時計の getHours などは使わない。
     D.jst(ms) を getUTC… で読むと日本時間（日本は夏時間が無いので、いつも +9時間） */
  var JST = 9 * 3600000;
  D.jst = function (ms) { return new Date(Number(ms) + JST); };
  D.ymdOf = function (ms) { var d = D.jst(ms); return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2); };
  D.minOf = function (ms) { var d = D.jst(ms); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  D.nowMin = function () { return D.minOf(Date.now()); };
  D.STEP = 10;   // 時刻のきざみ（分）：予約登録の時刻・直接来店の時刻・スケジュールで動かすきざみ。ネット予約の「枠の間隔」とそろえる
  D.nextStep = function (m) { return m + D.STEP - m % D.STEP; };   // 次のきざみ（11:03 → 11:10、11:10 → 11:20）
  D.jp = A.jp; D.md = A.md; D.wd = A.wd;
  D.ymdJp = function (ymd) { var p = ymd.split('-'); return p[0] + '/' + Number(p[1]) + '/' + Number(p[2]) + '（' + A.wd(ymd) + '）'; };
  D.clock = function (ms) { var d = D.jst(ms); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); };
  D.when = function (ms) { return ms ? A.md(D.ymdOf(ms)) + ' ' + D.clock(ms) : ''; };
  D.minMax = function (a, b) { return a < b ? [a, b] : [b, a]; };

  /** 予約が席を使う時間 [始まり, 終わり)（分）。受け口の span_ と同じ考え方 */
  D.span = function (r) {
    var a = D.toMin(r.start), b = a + r.keep;
    if (r.status === ST.OUT && r.outAt && D.ymdOf(r.outAt) === r.date) b = Math.max(a + 5, D.minOf(r.outAt));
    else if (r.status === ST.IN && r.date === st.today && D.nowMin() >= b) b = D.nowMin() + 1;
    return [a, b];
  };
  D.overlaps = function (r, a, b) { var s = D.span(r); return s[0] < b && s[1] > a; };

  /* ---------- 予約の集まり ---------- */
  D.row = function (id) { return st.rows[id] || st.pending.filter(function (r) { return r.id === id; })[0] || st.web.filter(function (r) { return r.id === id; })[0] || null; };
  D.rowsOn = function (date) {
    return Object.keys(st.rows).map(function (k) { return st.rows[k]; }).filter(function (r) { return r.date === date; })
      .sort(function (a, b) { return a.start.localeCompare(b.start) || a.createdAt - b.createdAt; });
  };
  D.rowsBetween = function (from, to) {
    return Object.keys(st.rows).map(function (k) { return st.rows[k]; }).filter(function (r) { return r.date >= from && r.date <= to; })
      .sort(function (a, b) { return (a.date + a.start).localeCompare(b.date + b.start) || a.createdAt - b.createdAt; });
  };
  D.table = function (id) { return st.tables.filter(function (t) { return t.id === id; })[0] || null; };
  D.shownTables = function () { return st.tables.filter(function (t) { return t.show; }); };
  D.tableNames = function (ids) { return ids.map(function (id) { var t = D.table(id); return t ? t.name : id; }).join('・'); };
  /** ひらがな → カタカナ */
  D.kata = function (s) { return String(s || '').replace(/[\u3041-\u3096]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 96); }); };
  /** アルバイトの名前を、あいうえお順に並べる（よみがあれば、よみで。ひらがなとカタカナは同じに見る） */
  D.sortPart = function (list, reads) {
    var c = new Intl.Collator('ja'), key = function (n) { return D.kata((reads && reads[n]) || n); };
    return list.slice().sort(function (a, b) { return c.compare(key(a), key(b)); });
  };
  /** 画面に出す名前：カタカナのフルネームがあれば、それを出す（ネット予約は kana にカタカナ、name に漢字が入る） */
  /** お客様のお名前は、フリガナ（カタカナ・姓と名のあいだに空白）を先に出す（2026-11-25 ko-dai さんの指示「予約ボードや受付アプリではお客様名をカタカナで姓名の間にスペースを入れて表示するようにしてください」） */
  D.kanaName = function (kana) { return D.kata(String(kana || '').normalize('NFKC')).replace(/[\s\u3000]+/g, ' ').trim(); };
  /* お客様のお名前は、どこでもカタカナ（セイ メイ。あいだは半角の空白）で出す（2026-11-25 ko-dai さんの指示「アプリ、ホームページ、店舗で直接入力全ての場合で
     フルネームがカタカナで姓名の間にスペースが入って表示されるようにしてください」）。フリガナ（kana）が先。無ければ、かなだけのお名前はカタカナにする。
     漢字のお名前しか無いとき（フリガナを足す前のホームページの予約など）は、そのまま出す */
  D.kanaOnly = function (s) { return /^[\u3041-\u3096\u30a1-\u30fa\u30fc\uff66-\uff9f\s\u3000]+$/.test(String(s || '').trim()); };
  D.guestName = function (o) { return o ? D.kanaName(o.kana) || (D.kanaOnly(o.name) ? D.kanaName(o.name) : String(o.name || '').trim()) : ''; };
  D.name = function (r) { return D.guestName(r) || (r.route === '直接来店' ? '直接来店' : '（お名前なし）'); };
  D.isPhone = function () { return window.matchMedia('(max-width: 760px)').matches; };
  /** その席・その時間にかかる、ほかの予約 */
  /** 即予約（15分以内に来店。2026-11-05 から）。受け口がキーワード「即予約」を付ける */
  D.isQuick = function (r) { return !!r && Array.isArray(r.keywords) && r.keywords.indexOf('即予約') >= 0; };
  /** 即予約で、来店時刻を過ぎてもまだ来ていない（今日の「来店待ち」だけ） */
  D.quickLate = function (r) { return D.isQuick(r) && r.status === ST.WAIT && r.date === st.today && D.nowMin() > D.toMin(r.start); };
  D.clashes = function (date, tables, a, b, exceptId) {
    return D.rowsOn(date).filter(function (r) {
      return r.id !== exceptId && D.HOLDS[r.status] && r.tables.some(function (t) { return tables.indexOf(t) >= 0; }) && D.overlaps(r, a, b);
    });
  };

  /* ---------- 受け口とのやりとり ---------- */
  var ERR = D.ERR = {
    bad_pin: '合言葉が違います。', locked: '合言葉を何度も間違えたので、10分止まっています。',
    not_ready: '受け口がまだつながっていません（js/config.js）。', not_setup: '受け口の用意（setup）がまだです。',
    not_found: 'その予約が見つかりません。読み直してください。', conflict: '他の端末で先に変わっていました。読み直しました。',
    already: '他の端末で、先に対応されていました。', bad_date: '日にちと時刻を確かめてください。', bad_people: '人数を確かめてください。',
    bad_keep: '確保時間を確かめてください。', need_name: 'お名前を入れてください。', bad_tel: '電話番号の形が違います。',
    bad_email: 'メールアドレスの形が違います。', same_tel: '同じ電話番号のお客様が、もう顧客台帳にいます。',
    need_table: '席が1つもありません。', same_id: '同じ席が2つあります。', unknown_action: '受け口の版が古いようです。デプロイし直してください。',
    offline: 'つながりません。電波・Wi-Fi を確かめてください。', no_answer: 'つながりません。少し待ってからもう一度。'
  };
  D.errText = function (e) { return ERR[e.code] || ERR.no_answer; };
  var READS = { load: true, tick: true, customers: true, customer: true, mailLeft: true, surveys: true, chatThreads: true, chatThread: true };   // 読むだけの口。ほかは直す口（読んだあとに予約を読み直さない。surveys・chat は 2026-11-30 から）
  D.post = function (payload) {
    payload.pin = st.pin;
    var write = !READS[payload.action];
    if (write) st.writing++;
    var done = function () { if (write) { st.writing--; st.writes++; D.load(); } };
    return A.post(payload).then(fixWords).then(function (r) { done(); return r; }, function (e) { done(); throw e; });
  };
  // 前に「お子さま連れ」と書いていたキーワードを「お子様連れ」にそろえる（受け口・設定のタブに古い書き方が残っていても同じものとして扱う）
  var OLD_WORDS = { 'お子さま連れ': 'お子様連れ' };
  function fixWords(o) {
    if (Array.isArray(o)) { o.forEach(fixWords); return o; }
    if (!o || typeof o !== 'object') return o;
    if (Array.isArray(o.keywords)) o.keywords = o.keywords.map(function (k) { return OLD_WORDS[k] || k; })
      .filter(function (k, i, a) { return a.indexOf(k) === i; });
    Object.keys(o).forEach(function (k) { if (k !== 'keywords' && o[k] && typeof o[k] === 'object') fixWords(o[k]); });
    return o;
  }

  function syncText(text, bad) { var s = $('sync'); s.textContent = text; s.classList.toggle('is-bad', !!bad); }

  /** いまの画面に要る日にち */
  D.range = function () {
    var t = st.today || D.ymdOf(Date.now()), d = st.date || t;
    var from = d < t ? d : t, to = d > t ? d : t;
    if (st.view === 'list' && st.listRange) {
      if (st.listRange.from < from) from = st.listRange.from;
      if (st.listRange.to > to) to = st.listRange.to;
    }
    // 来店レポート（2026-11-30 から）：その期間を読む。今日と合わせて長くなりすぎるとき（受け口は93日まで）は、その期間だけ
    if (st.view === 'report' && st.reportRange) {
      var rf = st.reportRange.from < from ? st.reportRange.from : from, rt = st.reportRange.to > to ? st.reportRange.to : to;
      if ((Date.parse(rt) - Date.parse(rf)) / 864e5 <= 90) { from = rf; to = rt; }
      else { from = st.reportRange.from; to = st.reportRange.to; }
    }
    if (st.extra) { if (st.extra < from) from = st.extra; if (st.extra > to) to = st.extra; }
    return { from: from, to: to };
  };

  D.load = function () {
    // 読んでいる途中なら、終わってからもう一度読む（読み終わるまで待てるように、約束を返す）
    if (st.loading) {
      if (!st.queued) st.queued = st.loading.then(function () { st.queued = null; return D.load(); });
      return st.queued;
    }
    var rg = D.range(), gen = st.writes, t0 = Date.now();
    st.loadAt = t0;
    st.loading = D.post({ action: 'load', from: rg.from, to: rg.to }).then(function (r) {
      st.loadMs = Date.now() - t0;
      if (st.today && (st.writing || st.writes !== gen)) return;   // 読んでいるあいだに、この端末で直した。古い中身で画面を戻さない（直し終わると読み直す）
      var firstTime = !st.today;
      st.today = r.today;
      if (!st.date) st.date = r.today;
      // 読んだ日にちの分は入れかえる（消された・ほかの日に移った予約を残さない）
      Object.keys(st.rows).forEach(function (id) { var x = st.rows[id]; if (x.date >= r.from && x.date <= r.to) delete st.rows[id]; });
      r.rows.forEach(function (x) { st.rows[x.id] = x; });
      st.pending = r.pending; st.web = r.web; st.tables = r.tables; st.tablesAt = r.tablesAt; st.conf = r.conf;
      st.quickSeen = Array.isArray(r.quickSeen) ? r.quickSeen : [];   // どこかの端末で「見た」を押した即予約（受け口 2026-11-06a から）
      st.orders = r.orders || [];   // テイクアウトの注文（takeout.js）
      Object.keys(r.days).forEach(function (k) { st.days[k] = r.days[k]; });
      st.loadedAt = r.now;
      st.loadedRange = { from: r.from, to: r.to };
      st.version = r.version;
      st.rev = r.rev;
      if (!st.seen) { st.seen = Date.now(); set(KEY.seen, String(st.seen)); }
      saveShell(r);
      var wasWarm = endWarm();
      if (st.locked) { st.locked = false; $('loadbar').hidden = true; }
      syncText('最終更新 ' + D.clock(r.now), false);
      D.refresh();
      checkNew();
      if (D.checkOrders) D.checkOrders();
      if (firstTime) { D.show(st.view); D.checkMail(true); }
      // 「設定」は開いたときだけ描くので、先に覚えていた中身で描いた分（担当者の名前が入っていない）を描き直す
      if (wasWarm && st.view === 'settings') D.views.settings.enter();
      // 先に出していたあいだに、ほかの日にち・予約リストへ移っていたら、その分も読む
      if (wasWarm) { var rg2 = D.range(); if (rg2.from < r.from || rg2.to > r.to) D.load(); }
    }).catch(function (e) {
      if (e.code === 'bad_pin') { D.logout(D.errText(e)); return; }
      // 受け口が止まっている（だれかが合言葉を何度も間違えた）だけなら、この端末の合言葉は消さない。止まっている間も読み直しつづけ、戻ったら元の画面になる
      if (e.code === 'locked') { st.locked = true; $('loadbar').textContent = '受け口が止まっています（合言葉を何度も間違えた呼び出しがありました）。10分ほどで自動で戻ります。この端末の合言葉はそのままです'; $('loadbar').hidden = false; }
      syncText(D.errText(e), true);
      if (st.warm && e.code !== 'locked') $('loadbar').textContent = '予約を読み込めませんでした（' + D.errText(e) + '）。少しすると読み直します';
    }).then(function () { st.loading = null; });
    return st.loading;
  };

  /* ---------- 開いてすぐ、前に読んだ席の並びで画面を出す ---------- */
  function saveShell(r) {
    var days = {};
    if (r.days[r.today]) days[r.today] = r.days[r.today];
    var conf = Object.assign({}, r.conf);
    ['staff', 'parttime', 'partReads'].forEach(function (k) { delete conf[k]; });   // ★担当者の名前（従業員の名前）とアルバイトのよみは端末に残さない（partReads は 2026-11-05 から）
    set(KEY.shell, JSON.stringify({ today: r.today, tables: r.tables, conf: conf, days: days }));
  }
  /** 覚えている席の並びで、予約の無い画面を先に出す。出せたら true（初めての端末や、ログアウトのあとは出せない） */
  D.warmStart = function () {
    var s = null;
    try { s = JSON.parse(get(KEY.shell) || 'null'); } catch (e) { s = null; }
    if (!s || !Array.isArray(s.tables) || !s.tables.length || !s.conf) return false;
    var t = D.ymdOf(Date.now());   // 覚えたのが前の日でも、席の並びは同じ。営業時間は、その日の分があるときだけ
    st.today = t; st.date = t; st.tables = s.tables; st.conf = s.conf; st.orders = [];
    if (s.today === t && s.days) Object.keys(s.days).forEach(function (k) { st.days[k] = s.days[k]; });
    st.warm = true;
    document.body.classList.add('warming');
    $('loadbar').textContent = '予約を読み込んでいます…';
    $('loadbar').hidden = false;
    D.show(st.view);
    return true;
  };
  function endWarm() {
    if (!st.warm) return false;
    st.warm = false;
    document.body.classList.remove('warming');
    $('loadbar').hidden = true;
    return true;
  }

  D.startPolling = function () {
    D.stopPolling();
    st.timer = setInterval(function () {
      if (document.hidden) return;
      D.checkMail();   // 10分に1回だけ読む（中で数える）
      st.beat = (st.beat + 1) % 5;
      if (!st.beat && st.today && !st.warm) D.refresh();   // 時刻で変わる表示は、これまでどおり15秒ごとに描き直す
      check();
    }, POLL_MS);
  };
  /** 変わったかだけを聞き、変わっていたら読み直す。受け口が前の版なら、15秒ごとに読み直す */
  function check() {
    if (st.loading || st.checking) return;
    if (Date.now() - st.loadAt >= (st.noTick ? OLD_POLL_MS : FULL_MS)) return D.load();
    if (st.noTick) return;
    var t0 = Date.now();
    st.checking = true;
    D.post({ action: 'tick' }).then(function (r) {
      st.tickMs = Date.now() - t0;
      if (D.chatTick) D.chatTick(r.chatRev);   // チャットが変わったら読み直す（2026-11-30 から。受け口 2026-11-30d の tick が chatRev を返す）
      if (r.rev !== st.rev) return D.load();
      st.loadedAt = r.now;
      syncText('最終更新 ' + D.clock(r.now), false);
    }).catch(function (e) {
      if (e.code === 'unknown_action') { st.noTick = true; return null; }
      return D.load();   // つながらない・合言葉が変わった、などの知らせは、読み直しのほうで出す
    }).then(function () { st.checking = false; });
  }
  D.stopPolling = function () { if (st.timer) clearInterval(st.timer); st.timer = null; };
  document.addEventListener('visibilitychange', function () { if (!document.hidden && st.pin && st.today) D.load(); });
  window.addEventListener('online', function () { if (st.pin && st.today) D.load(); });

  /** 予約を直す。先に画面を変えてから送る。返すのは新しい予約（だめなら null） */
  /** 受け口が、同じ席に先に入った予約を見つけたとき（2台・即予約と取り合ったとき。2026-11-05 から）。重ねて入れるなら true */
  D.askTaken = function (taken) {
    D.load();
    var list = taken.map(function (x) { return x.tables.join('・') + '：' + x.start + '〜 ' + (D.guestName(x) || '直接来店') + ' 様'; }).join('、');
    return D.ask({ title: '同じ席に、先に予約が入っていました', text: list + '。このまま重ねて入れますか？ 席を選び直すときは「やめる」を押してください。', ok: 'このまま入れる' });
  };
  /** 予約を直す。force … 席が重なるのを分かったうえで送る（画面で確かめたあと） */
  D.save = function (r, patch, okText, force) {
    var old = JSON.parse(JSON.stringify(r));
    var live = st.rows[r.id];
    if (live) { Object.keys(patch).forEach(function (k) { live[k] = patch[k]; }); D.refresh(); }
    return D.post({ action: 'save', row: Object.assign({ id: r.id }, patch), expect: r.updatedAt, force: force === true }).then(function (res) {
      D.put(res.row);
      if (okText) D.toast(esc(okText));
      return res.row;
    }).catch(function (e) {
      if (live) st.rows[r.id] = old;
      if (e.code === 'table_taken' && e.data && e.data.taken) {
        D.refresh();
        return D.askTaken(e.data.taken).then(function (y) { return y ? D.save(r, patch, okText, true) : null; });
      }
      if (e.code === 'conflict' && e.data && e.data.row) D.put(e.data.row);
      D.refresh();
      D.toast(esc((e.code === 'conflict' ? '' : '変えられませんでした：') + D.errText(e)), { warn: true });
      if (e.code === 'conflict') D.load();
      return null;
    });
  };
  /** 予約を足す。rid は送り直しで2つにならないための印 */
  D.create = function (data, rid, force) {
    return D.post({ action: 'save', row: data, rid: rid, force: force === true, pushSkip: D.pushSkip }).then(function (res) { D.put(res.row); return res.row; }).catch(function (e) {
      if (e.code === 'table_taken' && e.data && e.data.taken) return D.askTaken(e.data.taken).then(function (y) { return y ? D.create(data, rid, true) : null; });
      throw e;
    });
  };
  /** 受け口から返ってきた予約を、手元の集まりに入れる */
  D.put = function (row) {
    st.rows[row.id] = row;
    st.pending = st.pending.filter(function (x) { return x.id !== row.id; });
    if (row.status === ST.REQ && row.date >= st.today) st.pending.push(row);
    st.web = st.web.map(function (x) { return x.id === row.id ? row : x; });
    D.refresh();
    checkNew();
  };

  /* ---------- 状態を変える（レストランボードと同じく、1回押すと変わる。戻すときだけ確かめる） ---------- */
  D.setStatus = function (r, status) {
    var undo = { '来店待ち→来店済み': false, '来店済み→来店待ち': '来店を取り消します', '来店済み→キャンセル': '直接来店を取り消します', 'キャンセル→来店済み': '来店済みに戻します', '来店済み→退店': '退店にします',
      '退店→来店済み': '退店を取り消します', 'キャンセル→来店待ち': '来店待ちに戻します', '無断キャンセル→来店待ち': '来店待ちに戻します' };
    var q = undo[r.status + '→' + status];
    var go = function () {
      return D.save(r, { status: status }, D.name(r) + ' 様を「' + status + '」にしました');
    };
    if (!q) return go();
    return D.ask({ title: q, text: D.name(r) + ' 様（' + r.start + '・' + r.people + '名）', ok: 'OK' }).then(function (yes) { return yes ? go() : null; });
  };
  D.cancel = function (r) {
    return D.modalChoose({
      title: '予約をキャンセルします', text: D.name(r) + ' 様（' + D.md(r.date) + ' ' + r.start + '・' + r.people + '名）',
      choices: [{ v: ST.CXL, label: 'キャンセル（ご連絡あり）' }, { v: ST.NOSHOW, label: '無断キャンセル', danger: true }]
    }).then(function (v) { return v ? D.save(r, { status: v }, D.name(r) + ' 様を「' + v + '」にしました') : null; });
  };

  /* ---------- 新しいリクエストの知らせ（赤い帯）
     ★2026-11-06 から、予約ボードはどの予約でも音を鳴らさない（ko-dai さんの指示「予約ボードはどの予約も音が鳴らないようにしてください」）。
       知らせは帯だけ。音の「音 オン／オフ」のボタンも外した。即予約の音は Order受付が鳴らす ---------- */
  var told = 0;
  D.beep = function () {};   // 鳴らさない（前の版の呼び出しが残っていても止まらないように）
  D.paintSoundGate = function () {};
  /** 当日のネット予約：承認かお断りをするまで、帯を出したままにする */
  function todayReq() { return st.pending.filter(function (r) { return r.date === st.today; }).sort(function (a, b) { return a.start.localeCompare(b.start); }); }

  function checkNew() {
    var n = st.pending.filter(function (r) { return r.createdAt > st.seen; });
    ['badge-req', 'badge-req2'].forEach(function (id) { var b = $(id); b.textContent = st.pending.length; b.hidden = !st.pending.length; });
    var td = todayReq();
    told = n.length;
    if (td.length) {
      $('newbar-text').textContent = '★当日の予約のリクエストが ' + td.length + '件 あります（' + td[0].start + ' ' + td[0].people + '名' + (td.length > 1 ? ' 他' : '') + '）。承認かお断りをしてください';
      $('newbar').hidden = false;
      return;
    }
    if (!n.length) { $('newbar').hidden = true; return; }
    var latest = n[n.length - 1];
    $('newbar-text').textContent = 'ホームページ・アプリから新しいリクエストが ' + n.length + '件（' + A.md(latest.date) + ' ' + latest.start + ' ' + latest.people + '名' + (n.length > 1 ? ' 他' : '') + '）';
    $('newbar').hidden = false;
  }
  D.checkNew = checkNew;

  /* ---------- 即予約：★2026-11-06 から、予約ボードには帯も「見た」も出さない（ko-dai さんの指示「即予約の見たボタンを予約ボードでは出さず、
     即予約の管理は全てバグるOrder受付アプリからやるようにしてください」）。「確認」は Order受付で押す（受け口の quickSeen）。
     Order受付で確認したあと、今日の予約の欄に「席を変える」を出す（floor.js。D.quickConfirmed） ---------- */
  /** Order受付で「確認」を押した即予約（受け口の quickSeen にある、今日の来店待ち） */
  D.quickConfirmed = function (r) { return D.isQuick(r) && r.status === ST.WAIT && (st.quickSeen || []).indexOf(r.id) >= 0; };
  /** 即予約の席だけを変える窓（2026-11-06 から。テーブル管理の今日の予約の「席を変える」） */
  D.changeTables = function (r) {
    var m = D.modal('<h2>席を変えます</h2>'
      + '<p class="m-text">' + esc(r.start + 'までに来店　' + r.people + '名　' + D.name(r) + ' 様') + '</p>'
      + '<p class="m-sub">席を選んでください（いまの席：' + esc(r.tables.length ? D.tableNames(r.tables) : '席なし') + '）</p><div id="ct-tables"></div>'
      + '<p class="err" id="ct-err" hidden></p>'
      + '<div class="m-acts"><button type="button" class="btn" data-a="no">やめる</button><button type="button" class="btn ok" data-a="yes">この席にする</button></div>');
    var chooser = D.tableChooser(m.querySelector('#ct-tables'), { date: r.date, start: r.start, keep: r.keep, people: r.people, selected: r.tables, except: r.id, replaceFirst: true });   // 新しい席を押したら、はじめの席は外れる
    m.onclick = function (e) {
      var b = e.target.closest('[data-a]');
      if (!b) return;
      if (b.dataset.a === 'no') return D.closeModal();
      var tables = chooser.value();
      if (!tables.length) { var er = m.querySelector('#ct-err'); er.textContent = '席を選んでください。'; er.hidden = false; return; }
      if (tables.join() === r.tables.join()) return D.closeModal();
      var a = D.toMin(r.start), seen = D.clashes(r.date, tables, a, a + r.keep, r.id).length > 0;   // しま模様の席を分かったうえで選んだときは重ねて入れる
      D.closeModal();
      D.save(r, { tables: tables }, D.name(r) + ' 様の席を ' + D.tableNames(tables) + ' にしました', seen);
    };
  };
  D.markSeen = function () {
    st.pending.forEach(function (r) { if (r.createdAt > st.seen) st.seen = r.createdAt; });
    set(KEY.seen, String(st.seen)); told = 0; checkNew();
  };

  /* ---------- この端末の通知の印（2026-11-20 から） ----------
     この端末が バグる Owner で注文の通知を受けている端末なら、その通知の endpoint。新しい予約を入れるときに pushSkip で送り、
     受け口は、入れた端末には「予約が入りました」の通知を送らない（オーナーが自分で入れた予約は、自分には知らせない） */
  D.pushSkip = '';
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then(function (list) {
        var reg = list.filter(function (g) { var u = ''; try { u = decodeURI(((g.active || g.waiting || g.installing) || {}).scriptURL || ''); } catch (e) {} return /\/(baguru-owner|バグるOwner|baguru-staff|バグるStaff)\/sw\.js$/.test(u); })[0];   // Staff の端末で入れたときも外す（2026-11-30 から）
        return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
      }).then(function (sub) { if (sub && sub.endpoint) D.pushSkip = sub.endpoint; }).catch(function () {});
    }
  } catch (e) {}

  /* ---------- 今日送れるメールの残り（2026-11-20 から。ko-dai さんの指示「残りを出す」） ----------
     受け口の mailLeft（MailApp の残り。あて先の数）。はじめに読み込んだときと、画面を見ているあいだ10分ごと、「設定」を開いたときに読む。
     MAIL_WARN 件以下で上に帯を出す（「閉じる」を押すと、その日は0件になるまで出さない）。前の受け口（mailLeft が無い）なら何も出さない */
  var MAIL_WARN = 20, MAIL_EVERY = 10 * 60000;
  D.checkMail = function (force) {
    if (!st.pin || st.mailBusy) return;
    if (!force && st.mailAt && Date.now() - st.mailAt < MAIL_EVERY) return;
    st.mailBusy = true;
    D.post({ action: 'mailLeft' }).then(function (r) {
      st.mailBusy = false; st.mailAt = Date.now();
      if (typeof r.left !== 'number') return;
      st.mailLeft = r.left; st.mailLeftAt = r.at || Date.now();
      mailBar();
      if (D.views.settings && D.views.settings.mail) D.views.settings.mail();
    }).catch(function () { st.mailBusy = false; st.mailAt = Date.now(); });
  };
  function mailHideKey() { return D.ymdOf(Date.now()) + ':' + (st.mailLeft === 0 ? 'zero' : 'low'); }
  function mailBar() {
    var n = st.mailLeft, bar = $('mailbar');
    if (typeof n !== 'number' || n > MAIL_WARN || st.mailHide === mailHideKey()) { bar.hidden = true; return; }
    $('mailbar-text').textContent = n === 0
      ? '★今日はもうメールを送れません（予約・注文はそのまま受けられます）。およそ24時間で戻ります。お客さまへの確定・お断りのメールは、戻ったら予約の詳しい画面の「メールを送り直す」で送れます'
      : '★今日送れるメールが、あと ' + n + '件です（予約・注文1件で2〜3件使います）。0件になると、およそ24時間メールを送れません';
    bar.classList.toggle('is-zero', n === 0);
    bar.hidden = false;
  }
  $('mailbar-x').addEventListener('click', function () { st.mailHide = mailHideKey(); $('mailbar').hidden = true; });
  /** 「設定」に出す字 */
  D.mailText = function () {
    var n = st.mailLeft;
    if (typeof n !== 'number') return '<span class="muted">読んでいます…（受け口が前の版のときは出ません）</span>';
    return '今日送れるメールの残り：あと <b>' + n + '</b> 件（' + esc(D.clock(st.mailLeftAt)) + ' に読んだ数）';
  };
  D.mailCls = function () { var n = st.mailLeft; return typeof n !== 'number' ? '' : n === 0 ? ' is-zero' : n <= MAIL_WARN ? ' is-low' : ''; };

  /* ---------- 画面の切りかえ ---------- */
  var TITLES = { schedule: 'スケジュール', floor: 'テーブル管理', list: '予約リスト', requests: '予約受付', takeout: 'テイクアウト', chat: 'チャット', customers: '顧客台帳', report: '来店レポート', survey: 'アンケート結果', settings: '設定', more: 'その他' };
  D.show = function (view) {
    if (!D.views[view]) view = 'floor';
    if (view !== 'more') st.view = view;
    document.querySelectorAll('.view').forEach(function (v) { v.hidden = v.dataset.view !== view; });
    document.querySelectorAll('.nav[data-view]').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); });
    $('view-title').textContent = TITLES[view];
    $('top-date').hidden = view !== 'schedule';
    D.closePanel();
    var v = D.views[view];
    if (v.enter) v.enter();
    D.renderView(view);
    var rg = D.range();
    if (st.today && !st.warm && (!st.loadedRange || rg.from < st.loadedRange.from || rg.to > st.loadedRange.to)) D.load();   // 先に出しているあいだは、読み込みの途中
  };
  D.renderView = function (view) {
    var v = D.views[view || st.view];
    if (v && st.today) v.render();
  };
  /** 読み直したあと・直したあとに、いまの画面と開いている詳細を描き直す */
  D.refresh = function () {
    if (!st.today) return;
    D.renderView();
    if (st.panel && st.panel.refresh) st.panel.refresh();
    $('d-label').textContent = D.ymdJp(st.date);
    $('d-input').value = st.date;
  };
  D.goDate = function (date) {
    st.date = date;
    D.refresh();
    D.load();
  };

  /* ---------- 右の詳細 ---------- */
  D.openPanel = function (html, opts) {
    var p = $('panel');
    $('panel-in').innerHTML = html;
    p.hidden = false;
    st.panel = opts || {};
    $('panel-in').scrollTop = 0;
  };
  D.closePanel = function () { $('panel').hidden = true; st.panel = null; };

  /* ---------- 知らせ・確かめの窓 ---------- */
  var toastTimer = null;
  D.toast = function (html, o) {
    o = o || {};
    var t = $('toast');
    t.innerHTML = '<span>' + html + '</span>' + (o.undo ? '<button type="button" data-t="undo">戻す</button>' : '') + (o.warn ? '<button type="button" data-t="close">閉じる</button>' : '');
    t.classList.toggle('is-warn', !!o.warn);
    t.hidden = false;
    t.onclick = function (e) {
      var b = e.target.closest('[data-t]');
      if (!b) return;
      t.hidden = true;
      if (b.dataset.t === 'undo' && o.undo) o.undo();
    };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, o.warn ? 12000 : 5000);
  };
  D.modal = function (html) {
    $('modal-in').innerHTML = html;
    $('modal').hidden = false;
    return $('modal-in');
  };
  D.closeModal = function () { var m = $('modal'); m.hidden = true; m.onclick = null; delete m.dataset.lock; $('modal-in').innerHTML = ''; };
  /** その日の予約が手元になければ読む（承認・登録の画面で、席の重なりを正しく出すため） */
  D.ensureDate = function (date) {
    var lr = st.loadedRange;
    if (lr && date >= lr.from && date <= lr.to) return Promise.resolve();
    st.extra = date;
    return D.load();
  };
  $('modal').addEventListener('click', function (e) { if (e.target === $('modal') && !$('modal').dataset.lock) D.closeModal(); });
  /** はい／いいえ（窓の外を押すと「いいえ」） */
  D.ask = function (o) {
    return new Promise(function (ok) {
      var m = D.modal('<h2>' + esc(o.title) + '</h2>' + (o.text ? '<p class="m-text">' + esc(o.text) + '</p>' : '')
        + '<div class="m-acts"><button type="button" class="btn" data-a="no">' + esc(o.cancel || 'やめる') + '</button>'
        + '<button type="button" class="btn ' + (o.danger ? 'ember' : 'dark') + '" data-a="yes">' + esc(o.ok || 'OK') + '</button></div>');
      var done = function (v) { D.closeModal(); ok(v); };
      m.onclick = function (e) { var b = e.target.closest('[data-a]'); if (b) done(b.dataset.a === 'yes'); };
      $('modal').onclick = function (e) { if (e.target === $('modal')) done(false); };
    });
  };
  /** いくつかから1つ選ぶ（やめると null） */
  D.modalChoose = function (o) {
    return new Promise(function (ok) {
      var m = D.modal('<h2>' + esc(o.title) + '</h2>' + (o.text ? '<p class="m-text">' + esc(o.text) + '</p>' : '')
        + '<div class="m-choices">' + o.choices.map(function (c) { return '<button type="button" class="btn ' + (c.danger ? 'ember' : 'dark') + '" data-v="' + esc(c.v) + '">' + esc(c.label) + '</button>'; }).join('') + '</div>'
        + '<div class="m-acts"><button type="button" class="btn" data-v="">やめる</button></div>');
      var done = function (v) { D.closeModal(); ok(v || null); };
      m.onclick = function (e) { var b = e.target.closest('[data-v]'); if (b) done(b.dataset.v); };
      $('modal').onclick = function (e) { if (e.target === $('modal')) done(null); };
    });
  };

  /* ---------- 共通の小さな部品 ---------- */
  D.statusBadge = function (s) { return '<span class="stb ' + (D.STATUS_CLS[s] || '') + '">' + esc(s) + '</span>'; };
  D.icons = function (r) {
    var h = '';
    if (r.cust && r.cust.caution) h += '<i class="ic ic-warn" title="要確認">！</i>';
    if (D.isQuick(r)) h += '<i class="ic ic-quick" title="即予約（15分以内に来店）">即</i>';
    if (D.isQuick(r) && r.keywords.indexOf('テスト') >= 0) h += '<i class="ic ic-warn" title="テスト用アカウントからの即予約（試し。確かめたら取り消す）">試</i>';   // 2026-11-06 から
    if (D.quickLate(r)) h += '<i class="ic ic-warn" title="来店時刻を過ぎています（取り消しはお店が決める）">遅</i>';
    if (r.route === 'ホームページ') h += '<i class="ic ic-web" title="ホームページから">HP</i>';
    else if (r.route === 'アプリ') h += '<i class="ic ic-web" title="お客さまのアプリから">アプリ</i>';
    if (r.kids || r.keywords.indexOf('お子様連れ') >= 0) h += '<i class="ic" title="お子様連れ">子</i>';
    if (r.keywords.indexOf('誕生日') >= 0 || r.keywords.indexOf('記念日') >= 0) h += '<i class="ic ic-cele" title="お祝い">祝</i>';
    if (r.dessert) h += '<i class="ic ic-cele" title="デザートプレート">デ</i>';
    if (r.memo || r.note) h += '<i class="ic" title="メモ">メ</i>';
    if (r.cust && r.cust.allergy) h += '<i class="ic ic-warn" title="苦手・アレルギー">苦</i>';
    return h;
  };
  D.telLink = function (tel) { return tel ? '<a class="tel" href="tel:' + esc(tel.replace(/[^\d]/g, '')) + '">' + esc(tel) + '</a>' : ''; };

  /* ---------- ログイン・ログアウト ---------- */
  D.logout = function (msg) {
    D.stopPolling();
    st.pin = null; set(KEY.pin, null); set(KEY.shell, null); endWarm();
    st.rows = {}; st.pending = []; st.web = []; st.today = ''; st.date = '';
    $('app').hidden = true; $('bnav').hidden = true; $('login').hidden = false;
    D.closePanel(); D.closeModal();
    var m = $('login-err'); m.textContent = msg || ''; m.hidden = !msg;
  };
})();
