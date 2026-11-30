/* アンケート結果（2026-11-30 から。ko-dai さんの指示「オーナーの中にレポートというカテゴリーを作って、そこに来店のレポートとアンケートの結果が見れるようにしてください／
   ページ自体は来店とアンケートで分けてください」）。答えはホームページのアンケート（受け口の survey → タブ「アンケート」）。読むのは受け口の surveys（合言葉が要る）
   ・Weekly（月〜日）／Monthly／すべて。受けた日で絞る
   ・上に まとめ（答えの数・全体の満足の平均と内わけ・6つの項目の平均・どこから（ホームページ／アプリ）・使い方・また来たいか・知ったきっかけ・年代・食べたもの）、下に 1件ずつの答え（新しい順）
   ・読み直し（予約ボードの数秒ごとの描き直し）では受け口に聞きにいかない。開いたとき・期間を変えたとき・1分たっていたら読み直す
   ・上の段は種類を変えたときだけ作り直す（日付の欄のカレンダーが閉じないように。予約リスト・来店レポートと同じ） */
(function () {
  'use strict';
  var D = window.D, esc = D.esc, st = D.st, $ = D.$;

  var BAR = '#2a78d6';   // 棒の色（1つの系列なので1色）
  var KINDS = [['week', 'Weekly', '週'], ['month', 'Monthly', '月'], ['all', 'すべて', '']];
  var SCORES = [['taste', '味'], ['volume', '量'], ['service', '接客'], ['atmosphere', '雰囲気'], ['speed', '提供の速さ'], ['price', '値段']];
  var LABEL5 = { 5: 'とても満足', 4: '満足', 3: 'ふつう', 2: '不満', 1: 'とても不満' };
  var S = { kind: 'month', at: '', data: null, key: '', at0: 0, loading: false, error: '' };
  /* 早く出す（2026-11-30 から。ko-dai さん「来店レポートとアンケート結果の読み込みをもっと早くできますか？」）
     ・開いてすぐ（予約の読み込みを待たずに）受け口に聞く（下のいちばん後ろ）
     ・読んだ答えは、このタブ・アプリを開いているあいだだけ覚える（sessionStorage。★答えにお名前・メールがあるので、閉じると消える方にした）。
       次に開いたときは、覚えた答えをすぐ出してから読み直す
     ・前に選んだ種類（Weekly・Monthly・すべて）を覚える（localStorage） */
  var SS_DATA = 'baguru.survey.data', LS_KIND = 'baguru.survey.kind';
  function ssGet() { try { return JSON.parse(sessionStorage.getItem(SS_DATA) || '{}') || {}; } catch (e) { return {}; } }
  function ssPut(key, v) {
    var m = ssGet(); m[key] = v;
    Object.keys(m).sort(function (a, b) { return m[b].t - m[a].t; }).slice(8).forEach(function (k) { delete m[k]; });   // 8期間まで
    try { sessionStorage.setItem(SS_DATA, JSON.stringify(m)); } catch (e) {}
  }
  (function () { var k = null; try { k = localStorage.getItem(LS_KIND); } catch (e) {} if (k === 'week' || k === 'month' || k === 'all') S.kind = k; })();

  function monthEnd(ymd) {
    var y = +ymd.slice(0, 4), m = +ymd.slice(5, 7), next = m === 12 ? (y + 1) + '-01-01' : y + '-' + ('0' + (m + 1)).slice(-2) + '-01';
    return D.addDays(next, -1);
  }
  function rangeOf() {
    if (S.kind === 'week') { var s = D.addDays(S.at, -((D.A.weekday(S.at) + 6) % 7)); return [s, D.addDays(s, 6)]; }
    if (S.kind === 'month') return [S.at.slice(0, 8) + '01', monthEnd(S.at)];
    return ['', ''];
  }
  function step(n) {
    if (S.kind === 'week') return D.addDays(S.at, 7 * n);
    var y = +S.at.slice(0, 4), m = +S.at.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + ('0' + (m + 1)).slice(-2) + '-01';
  }
  function title(rg) {
    if (S.kind === 'month') return rg[0].slice(0, 4) + '年' + Number(rg[0].slice(5, 7)) + '月';
    if (S.kind === 'week') return D.jp(rg[0]) + ' 〜 ' + D.jp(rg[1]);
    return 'これまでのすべての答え';
  }
  function stars(n) { return n ? '★★★★★'.slice(0, n) + '<span class="sv-off">' + '☆☆☆☆☆'.slice(0, 5 - n) + '</span>' : '<span class="muted">答えない</span>'; }
  function avg(a) { return a.length ? Math.round(a.reduce(function (s, x) { return s + x; }, 0) / a.length * 10) / 10 : 0; }
  function when(ms) { var d = new Date(ms); return D.jp(D.ymdOf(ms)) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  /** 受け口から読む（同じ期間を1分のあいだは読み直さない） */
  function fetch(force) {
    var rg = rangeOf(), key = rg.join('~');
    if (!force && S.key === key && (S.loading || Date.now() - S.at0 < 60000)) return;
    S.key = key; S.loading = true; S.error = '';
    if (S.data && S.data.key !== key) S.data = null;
    if (!S.data) { var keep = ssGet()[key]; if (keep) S.data = { key: key, list: keep.list, total: keep.total, old: keep.t }; }   // 覚えていた答えを先に出す
    D.post({ action: 'surveys', from: rg[0], to: rg[1] }).then(function (r) {
      if (S.key !== key) return;
      S.data = { key: key, list: r.list || [], total: r.total || 0 }; S.at0 = Date.now();
      ssPut(key, { list: S.data.list, total: S.data.total, t: S.at0 });
    }).catch(function (e) {
      if (S.key !== key) return;
      S.error = e.code === 'unknown_action' ? '受け口がまだ前の版です（アンケートを読む口がありません）。受け口を新しくすると出ます。' : '読めませんでした：' + D.errText(e);
    }).then(function () {
      if (S.key !== key) return;
      S.loading = false;
      if (st.view === 'survey') render();
    });
  }

  function tools() {
    var box = $('v-survey'), t = box.querySelector('.rp-tools');
    if (t && t.dataset.key === S.kind) return;
    var k = KINDS.filter(function (x) { return x[0] === S.kind; })[0];
    box.innerHTML = '<div class="rp-tools" data-key="' + S.kind + '"><div class="segs">'
      + KINDS.map(function (x) { return '<button type="button" class="seg' + (x[0] === S.kind ? ' on' : '') + '" data-kind="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>'
      + (S.kind === 'all' ? '' : '<div class="rp-nav"><button type="button" class="tbtn" data-step="-1" aria-label="前の' + k[2] + '">‹</button>'
        + '<input type="' + (S.kind === 'month' ? 'month' : 'date') + '" id="sv-at" aria-label="' + k[2] + 'を選ぶ">'
        + '<button type="button" class="tbtn" data-step="1" aria-label="次の' + k[2] + '">›</button>'
        + '<button type="button" class="tbtn" data-step="0">' + (S.kind === 'month' ? '今月' : '今週') + '</button></div>')
      + '</div><div class="rp-body sv-body"></div>';
  }

  /** 内わけの表（名前・件数・割合・細い棒） */
  function breakdown(head, list, keys, order, noneLabel) {
    var n = {}, total = 0;
    list.forEach(function (o) { var v = o[keys]; (Array.isArray(v) ? v : [v]).forEach(function (x) { if (!x) return; n[x] = (n[x] || 0) + 1; total++; }); });
    var names = order ? order.filter(function (x) { return n[x]; }) : Object.keys(n).sort(function (a, b) { return n[b] - n[a]; });   // 順のあるもの（また来たいか・年代）は決まった順
    var max = Math.max.apply(null, [1].concat(names.map(function (x) { return n[x]; })));
    var none = list.length - list.filter(function (o) { var v = o[keys]; return Array.isArray(v) ? v.length : v; }).length;
    return '<div class="sv-box"><h3 class="rp-sub">' + esc(head) + '</h3>'
      + (names.length ? '<table class="rp-tbl sv-tbl"><tbody>' + names.slice(0, 10).map(function (x) {
        return '<tr><th>' + esc(x) + '</th><td class="sv-barcell"><i style="width:' + Math.round(n[x] * 100 / max) + '%;background:' + BAR + '"></i></td><td><b>' + n[x] + '</b>件</td></tr>';
      }).join('') + '</tbody></table>' : '<p class="muted">まだありません</p>')
      + (none && names.length ? '<p class="muted sv-small">' + esc(noneLabel || '答えなし') + ' ' + none + '件</p>' : '') + '</div>';
  }

  function render() {
    if (!S.at) S.at = st.today || D.ymdOf(Date.now());
    tools();
    var inp = $('sv-at'), want = S.kind === 'month' ? S.at.slice(0, 7) : S.at;
    if (inp && document.activeElement !== inp && inp.value !== want) inp.value = want;
    fetch(false);
    var rg = rangeOf(), k = KINDS.filter(function (x) { return x[0] === S.kind; })[0];
    var h = '<div class="rp-head"><p class="rp-kind">' + (S.kind === 'all' ? 'Survey' : k[1] + ' Survey') + '</p><h2 class="rp-title">' + esc(title(rg)) + '</h2></div>';
    if (S.error) { h += '<p class="rp-note">' + esc(S.error) + '</p>'; $('v-survey').querySelector('.sv-body').innerHTML = h; return; }
    var data = S.data && S.data.key === rg.join('~') ? S.data : null;
    if (!data) { h += '<p class="muted center">読み込んでいます…</p>'; $('v-survey').querySelector('.sv-body').innerHTML = h; return; }
    if (data.old && S.loading) h += '<p class="muted center">前に読んだ答えを出しています（' + esc(D.clock(data.old)) + '）。新しい答えを読み込んでいます…</p>';
    var L = data.list;
    var all = L.map(function (o) { return o.overall; }), av = avg(all);
    h += '<div class="sv-top"><div class="rp-total"><span>答え</span><b>' + data.total + '</b><span>件</span></div>'
      + (L.length ? '<div class="rp-total sv-avg"><span>全体の満足</span><b>' + av.toFixed(1) + '</b><span class="sv-stars">' + stars(Math.round(av)) + '</span></div>' : '') + '</div>';
    if (!L.length) {
      h += '<p class="empty">この期間の答えはまだありません。</p>';
      $('v-survey').querySelector('.sv-body').innerHTML = h;
      return;
    }
    // 全体の満足の内わけ（5→1）
    var cnt = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }; all.forEach(function (n) { cnt[n]++; });
    var cmax = Math.max.apply(null, [1, cnt[1], cnt[2], cnt[3], cnt[4], cnt[5]]);
    h += '<div class="sv-grid"><div class="sv-box"><h3 class="rp-sub">全体の満足の内わけ</h3><table class="rp-tbl sv-tbl"><tbody>'
      + [5, 4, 3, 2, 1].map(function (n) {
        return '<tr><th><span class="sv-stars">' + stars(n) + '</span><small>' + LABEL5[n] + '</small></th><td class="sv-barcell">' + (cnt[n] ? '<i style="width:' + Math.round(cnt[n] * 100 / cmax) + '%;background:' + BAR + '"></i>' : '') + '</td><td><b>' + cnt[n] + '</b>件</td></tr>';
      }).join('') + '</tbody></table></div>';
    // 6つの項目の平均（5点満点。答えた人だけで割る）
    h += '<div class="sv-box"><h3 class="rp-sub">項目ごとの平均（5点満点）</h3><table class="rp-tbl sv-tbl"><tbody>'
      + SCORES.map(function (x) {
        var a = L.map(function (o) { return o[x[0]]; }).filter(Boolean), v = avg(a);
        return '<tr><th>' + x[1] + '</th><td class="sv-barcell">' + (v ? '<i style="width:' + Math.round(v * 20) + '%;background:' + BAR + '"></i>' : '') + '</td><td>' + (a.length ? '<b>' + v.toFixed(1) + '</b><small>（' + a.length + '件）</small>' : '<span class="muted">－</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
    h += '<div class="sv-grid">' + breakdown('どこから', L, 'route', ['ホームページ', 'アプリ'], '分ける前の答え（どこからか分からない）')   // 2026-11-30 から（受け口 2026-11-30c。前の答えは「答えなし」に入る）
      + breakdown('使い方', L, 'use') + breakdown('また来たいか', L, 'again', ['ぜひ来たい', 'たぶん来る', 'わからない', 'あまり来ない']) + breakdown('知ったきっかけ', L, 'found') + breakdown('年代', L, 'age', ['10代', '20代', '30代', '40代', '50代', '60代以上'])
      + breakdown('食べたもの（多い順）', L, 'menus') + '</div>';
    // 1件ずつ
    h += '<h3 class="rp-sub">答え（新しい順）' + (data.total > L.length ? '<small class="muted">　はじめの' + L.length + '件</small>' : '') + '</h3><div class="sv-list">'
      + L.map(function (o) {
        var sc = SCORES.filter(function (x) { return o[x[0]]; }).map(function (x) { return '<span>' + x[1] + ' <b>' + o[x[0]] + '</b></span>'; }).join('');
        var who = [o.again && 'また来たい：' + o.again, o.found && 'きっかけ：' + o.found, o.age].filter(Boolean).map(esc).join('　');
        return '<article class="sv-item"><header><span class="sv-stars">' + stars(o.overall) + '</span><b>' + esc(o.use) + '</b>'
          + (o.route ? '<span class="sv-route' + (o.route === 'アプリ' ? ' is-app' : '') + '">' + esc(o.route) + '</span>' : '')
          + (o.visit ? '<span class="muted">来た日 ' + esc(D.jp(o.visit)) + '</span>' : '') + '<time class="muted">' + esc(when(o.at)) + '</time></header>'
          + (sc ? '<p class="sv-scores">' + sc + '</p>' : '')
          + (o.menus.length ? '<p class="sv-menus">食べたもの：' + esc(o.menus.join('、')) + '</p>' : '')
          + (o.good ? '<div class="sv-text sv-good"><b>よかったところ</b><p>' + esc(o.good) + '</p></div>' : '')
          + (o.bad ? '<div class="sv-text sv-bad"><b>気になったところ</b><p>' + esc(o.bad) + '</p></div>' : '')
          + (who ? '<p class="muted sv-small">' + who + '</p>' : '')
          + (o.name || o.email ? '<p class="sv-small">' + (o.name ? esc(o.name) + ' 様　' : '') + (o.email ? '<a href="mailto:' + esc(o.email) + '">' + esc(o.email) + '</a>（お返事の希望）' : '') + '</p>' : '')
          + '</article>';
      }).join('') + '</div>';
    $('v-survey').querySelector('.sv-body').innerHTML = h;
  }

  function go(at) { S.at = at; render(); }
  $('v-survey').addEventListener('click', function (e) {
    var b = e.target.closest('[data-kind],[data-step]');
    if (!b) return;
    if (b.dataset.kind) { if (b.dataset.kind === S.kind) return; S.kind = b.dataset.kind; try { localStorage.setItem(LS_KIND, S.kind); } catch (e) {} return go(S.at || st.today); }
    var n = Number(b.dataset.step);
    go(n ? step(n) : st.today);
  });
  $('v-survey').addEventListener('change', function (e) {
    if (e.target.id !== 'sv-at' || !e.target.value) return;
    go(S.kind === 'month' ? e.target.value + '-01' : e.target.value);
  });
  D.views.survey = { render: render, enter: function () { if (Date.now() - S.at0 > 10000) S.at0 = 0; } };   // 開いたときは読み直す（いま読んだばかりなら、そのまま）
  // アンケート結果から開いたとき（Owner の #survey）は、予約の読み込みを待たずに、すぐ受け口に聞く
  if (st.view === 'survey' && st.pin) { S.at = D.ymdOf(Date.now()); fetch(true); }
})();
