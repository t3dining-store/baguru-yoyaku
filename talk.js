/* お店のチャット（chat.html。2026-11-30 から。決めごとは バグる/チャットの決めごと.md）
   ko-dai さんの指示「オーナーやスタッフ側のチャットページが予約ボードの中の1ページのようになっているので、こちらもチャット形式の画面になるようにしてください
   ／公式LINEを参考にしてください」「チャットの反映時間、読み込み時間も長いので最短にしてください」
   ・予約ボードと同じ合言葉（localStorage baguru.daicho.pin。同じ場所なので、予約ボードで入れてあれば聞かない）
   ・速く：開いたらすぐ、このタブで前に読んだ一覧を出す（sessionStorage。★お客さまの名前・文があるので、閉じると消える方）→ 受け口に聞いて入れかえる
           2秒ごとに tick（キャッシュだけ見る軽い口）で chatRev を見て、変わったときだけ一覧を読む（受け口は同じ印のあいだは控えた一覧を返す）
           一覧に、各お客さまの新しいやりとり（recent）が入っているので、開くとすぐ出せる。全部のやりとり（と「読んだ」）はうしろで読む
           送ったら、返事を待たずにすぐ吹き出しを出す（届いたら本物に入れかえる。だめなら「もう一度」）
   ・受け口：chatThreads・chatThread・chatReply・tick（合言葉）*/
(function () {
  'use strict';
  var A = window.BaguruApi, esc = A.esc;
  var KEY_PIN = 'baguru.daicho.pin', SS = 'baguru.talk.cache', POLL = 2000;
  var T = { pin: '', threads: null, rev: '', open: '', msgs: [], full: {}, guestRead: 0, member: null, q: '', busyThreads: false, timer: null, readAsk: {} };
  function $(id) { return document.getElementById(id); }
  function lget(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lset(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function sget(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function sset(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  function post(p) { p.pin = T.pin; return A.post(p); }
  var ERR = { bad_pin: '合言葉が違います。', locked: '合言葉を何度も間違えたので、10分止まっています。', offline: 'つながりません。電波・Wi-Fi を確かめてください。',
    unknown_action: '受け口がまだ前の版です（チャットの口がありません）。', no_member: 'この方は会員を消したので、返せません。', too_long: '1000字までです。' };
  function errText(e) { return ERR[e && e.code] || 'つながりません。少し待ってからもう一度。'; }
  function toast(t) { var b = $('tk-toast'); b.textContent = t; b.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { b.hidden = true; }, 3200); }

  /* ---------- ホームに戻る（Owner・Staff から開いたとき。予約ボードと同じ決め方） ---------- */
  var OWNER_HOME = 'https://t3dining-store.github.io/baguru-owner/', STAFF_HOME = 'https://t3dining-store.github.io/baguru-staff/';
  if (/[?&]from=owner(&|$)/.test(location.search)) sset('baguru.yoyaku.owner', '1');
  var fromHub = sget('baguru.yoyaku.owner') === '1';
  function goHome() {
    var to = sget('bg.owner') || lget('bg.hub') || '';
    if (/[?&]hub=staff(&|$)/.test(location.search) && !/staff/i.test(to)) to = STAFF_HOME;
    location.href = to || OWNER_HOME;
  }
  document.querySelectorAll('[data-home]').forEach(function (b) { b.hidden = !fromHub; b.addEventListener('click', goHome); });
  // 一斉送信は Owner から開いたときだけ（2026-11-30 ko-dai さん「Owner だけ」。Staff の印 hub=staff・Staff の戻り先があれば出さない）
  var isOwner = fromHub && !/[?&]hub=staff(&|$)/.test(location.search) && !/staff/i.test(sget('bg.owner') || lget('bg.hub') || '');
  $('tk-app').querySelector('.tk-board').href = 'index.html' + location.search;   // 予約ボードへ（?from=owner・?test はそのまま）

  /* ---------- 見た目の小物 ---------- */
  var COLORS = ['#c7361d', '#b8914b', '#2e2520', '#7a5c3e', '#5f7a52', '#8c4a32', '#4f5d73', '#a2733a'];   // バグるの色（炭火の赤・真鍮・炭・焦げ茶など。2026-11-30 から）
  function name(t) { if (!t) return ''; if (t.gone) return '（会員を消した方）'; var k = kana(t.kana) || (/^[ぁ-んァ-ヶー\s　]+$/.test(t.name || '') ? kana(t.name) : String(t.name || '').trim()); return (t.test ? '【テスト】' : '') + (k || '会員 ' + t.no); }
  function kana(s) { return String(s || '').normalize('NFKC').replace(/[ぁ-ゖ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 96); }).replace(/[\s　]+/g, ' ').trim(); }
  function avatar(t) {
    var n = name(t).replace(/^【テスト】/, ''), c = 0;
    for (var i = 0; i < (t.no || '').length; i++) c = (c * 31 + t.no.charCodeAt(i)) % 997;
    return '<span class="tk-av" style="background:' + COLORS[c % COLORS.length] + '">' + esc(n.charAt(0) || '？') + '</span>';
  }
  /* ★日本時間（2026-12-06 から。ko-dai さん「日本時間にそろえる」）：海外の端末で開いても、時刻と一斉送信の日時はお店（日本）の時間。
     jst(ms) を getUTC… で読むと日本時間。core.js の D.jst と同じ（chat.html は core.js を読まないので、ここにも置く） */
  var JST = 9 * 3600000;
  function jst(ms) { return new Date(Number(ms) + JST); }
  function fromJst(v) {   // 日時の欄（2026-12-29T10:00）を、日本時間のその時刻として読む
    var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(String(v || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - JST : NaN;
  }
  function ymd(ms) { var d = jst(ms); return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2); }
  function hm(ms) { var d = jst(ms); return d.getUTCHours() + ':' + ('0' + d.getUTCMinutes()).slice(-2); }
  function listTime(ms) {
    if (!ms) return '';
    var today = ymd(Date.now()), d = ymd(ms), y = ymd(Date.now() - 86400000);
    return d === today ? hm(ms) : d === y ? '昨日' : A.md(d);
  }
  function dayLabel(d) { var t = ymd(Date.now()), y = ymd(Date.now() - 86400000); return d === t ? '今日' : d === y ? '昨日' : A.md(d) + '(' + A.wd(d) + ')'; }

  /* ---------- 一覧 ---------- */
  function saveCache() { if (T.threads) sset(SS, JSON.stringify({ threads: T.threads, rev: T.rev, t: Date.now() })); }
  function loadThreads() {
    if (T.busyThreads) { T.again = true; return Promise.resolve(); }
    T.busyThreads = true;
    return post({ action: 'chatThreads' }).then(function (r) {
      T.threads = r.threads || []; T.rev = r.rev || T.rev;
      saveCache(); renderList();
      if (T.open) mergeRecent();
    }).catch(function (e) {
      if (e.code === 'bad_pin') return logout(errText(e));
      if (!T.threads) $('tk-list').innerHTML = '<p class="tk-note">' + esc(errText(e)) + '</p>';
    }).then(function () { T.busyThreads = false; if (T.again) { T.again = false; loadThreads(); } });
  }
  function renderList() {
    var box = $('tk-list');
    if (!T.threads) return;
    var q = kana(T.q).replace(/\s/g, ''), list = T.threads.filter(function (t) { return !q || (name(t) + (t.name || '')).replace(/\s/g, '').indexOf(q) >= 0; });
    if (!T.threads.length) { box.innerHTML = '<p class="tk-note">まだチャットはありません。<br>お客さまが公式アプリから送ると、ここに出ます。</p>'; return; }
    if (!list.length) { box.innerHTML = '<p class="tk-note">見つかりません。</p>'; return; }
    box.innerHTML = list.map(function (t) {
      return '<button type="button" class="tk-t' + (t.no === T.open ? ' on' : '') + '" data-no="' + esc(t.no) + '">' + avatar(t)
        + '<span class="tk-t-mid"><span class="tk-t-name">' + esc(name(t)) + '</span><span class="tk-t-last">' + (t.lastFrom === 'shop' ? 'お店: ' : '') + esc(t.lastText) + '</span></span>'
        + '<span class="tk-t-end"><time>' + esc(listTime(t.lastAt)) + '</time>' + (t.unread && t.no !== T.open ? '<span class="tk-badge">' + (t.unread > 99 ? '99+' : t.unread) + '</span>' : '') + '</span></button>';
    }).join('');
    document.title = (unreadAll() ? '(' + unreadAll() + ') ' : '') + 'チャット｜バグる';
  }
  function unreadAll() { return (T.threads || []).reduce(function (n, t) { return n + (t.no === T.open ? 0 : t.unread || 0); }, 0); }
  function thread(no) { return (T.threads || []).filter(function (t) { return t.no === no; })[0] || null; }

  /* ---------- トーク ---------- */
  /** 一覧の recent（新しいやりとり）を、開いているトークに足す（ほかの端末の返事・お客さまの新しいメッセージ） */
  function mergeRecent() {
    var t = thread(T.open);
    if (!t) return;
    var have = {}, add = false;
    T.msgs.forEach(function (m) { have[m.id] = true; });
    (t.recent || []).forEach(function (m) { if (!have[m.id]) { T.msgs.push(m); add = true; } });
    if (add) { T.msgs.sort(function (a, b) { return a.at - b.at; }); renderMsgs(); }
    if (t.guestRead !== undefined && t.guestRead > T.guestRead) { T.guestRead = t.guestRead; renderMsgs(); }
    if (t.unread) markRead(T.open);
    renderHead();
  }
  /** 全部のやりとりを読む（受け口が「お店が読んだ」にする） */
  function loadFull(no) {
    T.readAsk[no] = Date.now();
    return post({ action: 'chatThread', member: no }).then(function (r) {
      if (T.open !== no) return;
      var tmp = T.msgs.filter(function (m) { return m.state; });   // 送っている途中の吹き出しは残す
      T.msgs = (r.messages || []).concat(tmp); T.member = r.member || null; T.guestRead = Math.max(T.guestRead, r.guestRead || 0);
      var t = thread(no); if (t) t.unread = 0;
      renderHead(); renderMsgs(); renderList(); saveCache();
    }).catch(function (e) { if (T.open === no && !T.msgs.length) toast(errText(e)); });
  }
  function markRead(no) { if (Date.now() - (T.readAsk[no] || 0) > 3000) loadFull(no); }
  function openRoom(no) {
    if (T.open !== no) {
      T.open = no; T.member = null; T.guestRead = 0;
      var t = thread(no);
      T.msgs = t && t.recent ? t.recent.slice() : [];
      if (t && t.guestRead) T.guestRead = t.guestRead;
      $('tk-text').value = sget('baguru.talk.draft.' + no) || ''; grow();
      $('tk-msgs').dataset.stick = '1';
    }
    $('tk-app').classList.add('is-open'); $('tk-blank').hidden = true; $('tk-room').hidden = false; $('tk-bc').hidden = true; $('tk-bc-open').classList.remove('on');
    renderHead(); renderMsgs(); renderList(); loadFull(no);
    if (matchMedia('(pointer: fine)').matches) $('tk-text').focus();
  }
  function closeRoom() { T.open = ''; $('tk-app').classList.remove('is-open'); $('tk-room').hidden = true; $('tk-blank').hidden = false; renderList(); }
  function renderHead() {
    var t = thread(T.open) || {}, m = T.member && T.member.no === T.open ? T.member : t;
    if (!m.no) m = { no: T.open };
    $('tk-room-av').outerHTML = avatar(m).replace('class="tk-av"', 'class="tk-av" id="tk-room-av"');
    $('tk-room-name').textContent = name(m) + (m.gone ? '' : ' 様');
    $('tk-room-sub').textContent = m.gone ? '会員を消した方には返せません' : m.push ? '返事はお客さまのスマホに通知で届きます' : m.mail ? '返事はメールでお知らせします（通知を受けていない方）' : '返事は、お客さまがアプリを開いたときに見えます';
    var tel = $('tk-room-tel');
    if (m.tel) { tel.href = 'tel:' + String(m.tel).replace(/[^\d+]/g, ''); tel.hidden = false; } else tel.hidden = true;
    $('tk-send').disabled = !!m.gone || !$('tk-text').value.trim();
  }
  function renderMsgs() {
    var box = $('tk-msgs'), near = box.dataset.stick === '1' || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    var t = thread(T.open) || T.member || { no: T.open }, last = '', prev = '', h = '';
    T.msgs.forEach(function (m) {
      var d = ymd(m.at);
      if (d !== last) { h += '<div class="tk-day"><span>' + esc(dayLabel(d)) + '</span></div>'; last = d; prev = ''; }
      var guest = m.from !== 'shop', cont = prev === m.from;
      prev = m.from;
      var meta = (!guest && !m.state && T.guestRead && m.at <= T.guestRead ? '<span>既読</span>' : '')
        + (m.state === 'sending' ? '<span>送信中</span>' : m.state === 'failed' ? '<button type="button" class="tk-retry" data-retry="' + esc(m.id) + '">もう一度</button>' : '<span>' + hm(m.at) + '</span>');
      h += '<div class="tk-row ' + (guest ? 'is-guest' : 'is-shop') + (cont ? ' is-cont' : '') + (m.state ? ' is-' + m.state : '') + '">'
        + (guest ? avatar(t) : '') + '<div class="tk-b">' + esc(m.text) + '</div><div class="tk-meta">' + meta + '</div></div>';
    });
    box.innerHTML = h || '<p class="tk-note">まだやりとりはありません。</p>';
    if (near) box.scrollTop = box.scrollHeight;
    delete box.dataset.stick;
  }

  /* ---------- 送る（返事を待たずに出す） ---------- */
  function send(text, retryId) {
    var no = T.open;
    if (!text || !no) return;
    var rid = A.rid(), tmp;
    if (retryId) { tmp = T.msgs.filter(function (m) { return m.id === retryId; })[0]; if (tmp) { tmp.state = 'sending'; rid = tmp.rid; } }
    if (!tmp) { tmp = { id: 'tmp-' + rid, rid: rid, at: Date.now(), from: 'shop', text: text, state: 'sending' }; T.msgs.push(tmp); }
    $('tk-msgs').dataset.stick = '1'; renderMsgs();
    post({ action: 'chatReply', member: no, text: text, rid: rid }).then(function (r) {
      var i = T.msgs.indexOf(tmp), dup = T.msgs.some(function (m) { return m.id === r.message.id; });   // 先に一覧の読み直しで入っていたら、仮のほうを消すだけ
      if (i >= 0) { if (dup) T.msgs.splice(i, 1); else T.msgs.splice(i, 1, r.message); }
      else if (T.open === no && !dup) T.msgs.push(r.message);
      var t = thread(no);
      if (t) { t.lastAt = r.message.at; t.lastFrom = 'shop'; t.lastText = text.slice(0, 60); t.recent = (t.recent || []).concat([r.message]).slice(-30); T.threads.sort(function (a, b) { return b.lastAt - a.lastAt; }); }
      if (T.open === no) renderMsgs();
      renderList(); saveCache();
      if (!r.pushed && !r.mailed && /10分/.test(r.note || '')) toast('送りました（10分以内にメールを送ったので、今回はメールしていません）');
      else if (!r.pushed && r.mailed) toast('送りました（お客さまにメールで知らせました）');
    }).catch(function (e) {
      tmp.state = 'failed'; if (T.open === no) renderMsgs();
      toast(errText(e));
    });
  }
  function grow() { var ta = $('tk-text'); ta.style.height = 'auto'; ta.style.height = Math.min(132, ta.scrollHeight) + 'px'; }

  /* ---------- 一斉送信（Owner だけ。2026-11-30 から。受け口：bcastList・bcastSave・bcastCancel） ---------- */
  var BC = { data: null, step: 'edit', rid: '' };
  function bcOpen() {
    T.open = ''; $('tk-room').hidden = true; $('tk-blank').hidden = true; $('tk-bc').hidden = false;
    $('tk-app').classList.add('is-open'); $('tk-bc-open').classList.add('on'); renderList();
    bcLoad();
  }
  function bcClose() { $('tk-bc').hidden = true; $('tk-bc-open').classList.remove('on'); $('tk-app').classList.remove('is-open'); $('tk-blank').hidden = false; }
  function bcLoad() {
    return post({ action: 'bcastList' }).then(function (r) { BC.data = r; bcRender(); }).catch(function (e) {
      $('tk-bc-reach').textContent = e.code === 'unknown_action' ? '受け口がまだ前の版です（一斉送信の口がありません）。受け口を新しくすると使えます。' : errText(e);
    });
  }
  function fmt(ms) { var d = jst(ms); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + '(' + '日月火水木金土'.charAt(d.getUTCDay()) + ') ' + hm(ms); }
  function bcTo() {   // テスト送信の相手：チャットの一覧にいるお客さま（テスト用の会員を先に）
    var sel = $('tk-bc-to'), keep = sel.value, list = (T.threads || []).filter(function (t) { return !t.gone; }).slice().sort(function (a, b) { return (b.test ? 1 : 0) - (a.test ? 1 : 0); });
    sel.innerHTML = list.length ? list.map(function (t) { return '<option value="' + esc(t.no) + '">' + esc(name(t)) + '（' + esc(t.no) + '）' + (t.push ? '・通知あり' : '') + '</option>'; }).join('')
      : '<option value="">チャットの一覧にまだ誰もいません</option>';
    if (keep && list.some(function (t) { return t.no === keep; })) sel.value = keep;
    bcCheck();
  }
  function bcRender() {
    var d = BC.data; if (!d) return;
    bcTo();
    $('tk-bc-reach').innerHTML = 'アプリ会員 <b>' + d.members + '</b>人のチャットに、お店からのメッセージとして届きます。<br>「お知らせを通知で受け取る」にしている <b>' + d.promo + '</b>人には、スマホに通知も届きます（メールは送りません）。';
    $('tk-bc-list').innerHTML = d.list.length ? d.list.map(function (b) {
      var st = b.test ? 'is-test' : b.state === '送った' ? 'is-sent' : b.state === '予約' ? 'is-wait' : '';
      var when = b.state === '送った' ? fmt(b.sentAt) + ' に送った・通知 ' + b.pushed + (b.test ? '台' : '人') : b.state === '予約' ? fmt(b.sendAt) + ' に送る' : fmt(b.sendAt);
      var to = b.test ? '（' + b.to.map(function (no) { var t = thread(no); return t ? name(t) : no; }).join('・') + ' だけ）' : '';
      return '<article class="tk-bc-item"><header><span class="tk-bc-st ' + st + '">' + esc(b.test ? 'テスト' : b.state) + '</span><span>' + esc(when + to) + '</span>'
        + (b.state === '予約' ? '<button type="button" class="tk-bc-cancel" data-bc-cancel="' + esc(b.id) + '">取り消す</button>' : '') + '</header><p>' + esc(b.text) + '</p></article>';
    }).join('') : '<p class="tk-note">まだありません。</p>';
  }
  function bcWhen() {
    var later = document.querySelector('input[name="tk-bc-when"]:checked').value === 'later', v = $('tk-bc-at').value;
    return later ? (v ? fromJst(v) : NaN) : 0;   // 日本時間として読む（海外の端末でも、日本のその時刻に送る）
  }
  function bcCheck() {
    var t = $('tk-bc-text').value.trim(), at = bcWhen();
    $('tk-bc-len').textContent = $('tk-bc-text').value.length;
    $('tk-bc-go').disabled = !t || isNaN(at) || (at && at < Date.now());
    $('tk-bc-test').disabled = !t || !$('tk-bc-to').value;
    if (BC.step === 'confirm') bcEdit();
  }
  function bcEdit() { BC.step = 'edit'; $('tk-bc-confirm').hidden = true; $('tk-bc-go').textContent = '確認する'; var c = $('tk-bc-form').querySelector('.is-sub'); if (c) c.remove(); }
  $('tk-bc-open').hidden = !isOwner;
  $('tk-bc-open').addEventListener('click', bcOpen);
  $('tk-bc-back').addEventListener('click', bcClose);
  $('tk-bc-text').addEventListener('input', bcCheck);
  $('tk-bc-at').addEventListener('input', bcCheck);
  document.querySelectorAll('input[name="tk-bc-when"]').forEach(function (r) {
    r.addEventListener('change', function () {
      var later = this.value === 'later';
      $('tk-bc-at').hidden = !later; $('tk-bc-tz').hidden = !later;
      if (later && !$('tk-bc-at').value) $('tk-bc-at').value = ymd(Date.now() + 86400000) + 'T10:00';   // はじめは、あしたの10時（日本時間）
      bcCheck();
    });
  });
  $('tk-bc-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var text = $('tk-bc-text').value.trim(), at = bcWhen(), d = BC.data || { members: 0, promo: 0 };
    if (!text || isNaN(at)) return;
    if (BC.step === 'edit') {   // 1回目は確かめるだけ
      BC.step = 'confirm'; BC.rid = BC.rid || A.rid();
      var c = $('tk-bc-confirm');
      c.innerHTML = '<b>' + (at ? esc(fmt(at)) + '（日本時間）に' : 'いますぐ') + '、アプリ会員 ' + d.members + '人に送ります。</b><br>通知は ' + d.promo + '人に届きます。送ったあとは取り消せません。よろしければ「送る」を押してください。';
      c.hidden = false;
      $('tk-bc-go').textContent = at ? 'この日時で予約する' : '送る';
      if (!$('tk-bc-form').querySelector('.is-sub')) {
        var back = document.createElement('button'); back.type = 'button'; back.className = 'tk-bc-go is-sub'; back.textContent = '直す';
        back.addEventListener('click', bcEdit); $('tk-bc-form').querySelector('.tk-bc-acts').prepend(back);
      }
      return;
    }
    var go = $('tk-bc-go'); go.disabled = true; go.textContent = '送っています…';
    post({ action: 'bcastSave', text: text, sendAt: at || 0, rid: BC.rid }).then(function (r) {
      toast(r.item.state === '予約' ? '予約しました（' + fmt(r.item.sendAt) + ' に送ります）' : '送りました（通知 ' + r.pushed + '人）');
      $('tk-bc-text').value = ''; BC.rid = ''; bcEdit(); bcCheck(); bcLoad();
    }).catch(function (x) { toast(x.code === 'bad_date' ? '日時を確かめてください（60日先まで）' : errText(x)); go.disabled = false; go.textContent = at ? 'この日時で予約する' : '送る'; });
  });
  $('tk-bc-to').addEventListener('change', bcCheck);
  $('tk-bc-test').addEventListener('click', function () {
    var text = $('tk-bc-text').value.trim(), no = $('tk-bc-to').value, b = this;
    if (!text || !no) return;
    var t = thread(no);
    if (!confirm((t ? name(t) : no) + ' さんだけに、テストで送ります（すぐ届きます。ほかの会員には届きません）。')) return;
    b.disabled = true; b.textContent = '送っています…';
    post({ action: 'bcastSave', text: text, test: true, to: [no], rid: A.rid() }).then(function (r) {
      toast(r.pushed ? 'テストで送りました（通知 ' + r.pushed + '台）' : 'テストで送りました（この人は通知を受けていないので、アプリのチャットだけに出ます）');
      bcLoad();
    }).catch(function (x) { toast(x.code === 'need_member' ? '相手を選んでください' : errText(x)); }).then(function () { b.textContent = 'テスト送信'; bcCheck(); });
  });
  $('tk-bc-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-bc-cancel]');
    if (!b || !confirm('この予約を取り消しますか？')) return;
    post({ action: 'bcastCancel', id: b.dataset.bcCancel }).then(function () { toast('取り消しました'); bcLoad(); }).catch(function (x) { toast(errText(x)); bcLoad(); });
  });

  /* ---------- 2秒ごとに、変わったかだけ聞く ---------- */
  function poll() {
    clearTimeout(T.timer);
    T.timer = setTimeout(function () {
      if (document.hidden || !T.pin) return poll();
      post({ action: 'tick' }).then(function (r) {
        if (r.chatRev && r.chatRev !== T.rev) { T.rev = r.chatRev; return loadThreads(); }
      }).catch(function (e) { if (e.code === 'bad_pin') logout(errText(e)); }).then(poll);
    }, POLL);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && T.pin) loadThreads(); });
  // 開いたままのこの画面に、通知から戻ったとき（Owner・Staff のサービスワーカーの知らせ）は、すぐ読み直す
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) {
    var d = (e && e.data) || {};
    if (d.type === 'baguru-owner' && d.kind === 'open' && T.pin) loadThreads();
  });

  /* ---------- はじめ ---------- */
  function start() {
    $('tk-login').hidden = true; $('tk-app').hidden = false;
    var c = null; try { c = JSON.parse(sget(SS) || 'null'); } catch (e) { c = null; }
    if (c && c.threads) { T.threads = c.threads; T.rev = c.rev || ''; renderList(); }   // 前に読んだ一覧をすぐ出す
    loadThreads().then(function () {
      var want = (location.hash.match(/^#m=([A-Z0-9]+)$/) || [])[1];
      if (want && thread(want)) openRoom(want);
    });
    poll();
  }
  function logout(msg) {
    T.pin = ''; lset(KEY_PIN, null); clearTimeout(T.timer);
    $('tk-app').hidden = true; $('tk-login').hidden = false;
    var e = $('tk-login-err'); e.textContent = msg || ''; e.hidden = !msg;
  }
  $('tk-login').addEventListener('submit', function (e) {
    e.preventDefault();
    var pin = $('tk-pin').value.trim(), err = $('tk-login-err');
    if (!pin) return;
    err.hidden = true;
    T.pin = pin;
    post({ action: 'chatThreads' }).then(function (r) {
      lset(KEY_PIN, pin); T.threads = r.threads || []; T.rev = r.rev || ''; saveCache(); start();
    }).catch(function (x) { T.pin = ''; err.textContent = errText(x); err.hidden = false; });
  });
  $('tk-list').addEventListener('click', function (e) { var b = e.target.closest('.tk-t[data-no]'); if (b) openRoom(b.dataset.no); });
  $('tk-q').addEventListener('input', function () { T.q = this.value; renderList(); });
  $('tk-back').addEventListener('click', closeRoom);
  $('tk-msgs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-retry]');
    if (b) { var m = T.msgs.filter(function (x) { return x.id === b.dataset.retry; })[0]; if (m) send(m.text, m.id); }
  });
  $('tk-text').addEventListener('input', function () {
    grow(); sset('baguru.talk.draft.' + T.open, this.value);
    var m = T.member || thread(T.open) || {}; $('tk-send').disabled = !!m.gone || !this.value.trim();
  });
  $('tk-text').addEventListener('keydown', function (e) {   // パソコン：Enter で送る（Shift＋Enter は改行）。スマホ・タブレットは Enter で改行
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('tk-form').requestSubmit(); }
  });
  $('tk-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var ta = $('tk-text'), text = ta.value.trim(), m = T.member || thread(T.open) || {};
    if (!text || m.gone) return;
    if (text.length > 1000) return toast(ERR.too_long);
    ta.value = ''; grow(); sset('baguru.talk.draft.' + T.open, ''); $('tk-send').disabled = true;
    send(text);
    if (matchMedia('(pointer: fine)').matches) ta.focus();
  });

  T.pin = lget(KEY_PIN) || '';
  if (T.pin) start(); else { $('tk-login').hidden = false; }
})();
