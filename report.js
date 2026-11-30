/* 来店レポート（2026-11-30 から。ko-dai さんの指示「来店状況をDaily Report、Weekly Report、Monthly Reportとして
   全体の来店人数に対して直接来店が何人、電話予約が何人、ホームページとアプリからの予約がそれぞれ何人だったかをまとめたページを作成してください」）
   ・数えるのは「来店済み」「退店」の予約（来店した組）。人数はその予約の人数。来店待ちのままの予約は数えず、過ぎた日の分は下に注意を出す
   ・分け方は予約の経路：直接来店／電話（電話予約）／ホームページ／アプリ／それ以外（その他・経路なし）
   ・週は月曜はじまり（月〜日）。月は1日から末日まで
   ・上の段（Daily・Weekly・Monthly のボタンと日付の欄）は、種類を変えたときだけ作り直す（読み直しで日付の欄のカレンダーが閉じないように。予約リストと同じ）
   ・色は経路ごとに決まった色（数が変わっても色は変えない）。色だけで分けず、名前と数の表をいつも出す */
(function () {
  'use strict';
  var D = window.D, esc = D.esc, st = D.st, ST = D.ST, $ = D.$;

  var CATS = [
    { key: 'walk', label: '直接来店', color: '#2a78d6' },
    { key: 'tel', label: '電話予約', color: '#eb6834' },
    { key: 'web', label: 'ホームページ', color: '#1baf7a' },
    { key: 'app', label: 'アプリ', color: '#eda100' },
    { key: 'other', label: 'その他', color: '#e87ba4' },
  ];
  var ROUTE = { '直接来店': 'walk', '電話': 'tel', 'ホームページ': 'web', 'アプリ': 'app' };
  var KINDS = [['day', 'Daily Report', '日'], ['week', 'Weekly Report', '週'], ['month', 'Monthly Report', '月']];
  var P = { kind: 'day', at: '' };   // at … 選んでいる日（週・月はその日を含む週・月）
  /* 早く出す（2026-11-30 から。ko-dai さん「来店レポートとアンケート結果の読み込みをもっと早くできますか？」）
     ・前に選んだ種類を覚える（この端末。localStorage）。開いてすぐの読み込みに、その期間を入れる（前は Weekly・Monthly だと読み込みが2回続いた）
     ・期間ごとの数（経路ごと・日ごとの人数と組。★お名前・電話などは入れない）を覚え、読み込みの途中は前の数を出しておく */
  var LS_KIND = 'baguru.report.kind', LS_NUM = 'baguru.report.nums';
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  (function () { var k = lsGet(LS_KIND); if (k === 'day' || k === 'week' || k === 'month') P.kind = k; })();
  function savedNums(key) { try { var m = JSON.parse(lsGet(LS_NUM) || '{}'); return m[key] || null; } catch (e) { return null; } }
  function saveNums(key, c) {
    var m; try { m = JSON.parse(lsGet(LS_NUM) || '{}'); } catch (e) { m = {}; }
    m[key] = { c: c, t: Date.now() };
    var keys = Object.keys(m).sort(function (a, b) { return m[b].t - m[a].t; });
    keys.slice(24).forEach(function (k) { delete m[k]; });   // 24期間まで
    lsSet(LS_NUM, JSON.stringify(m));
  }

  function catOf(r) { return ROUTE[r.route] || 'other'; }
  function visited(r) { return r.status === ST.IN || r.status === ST.OUT; }
  function monthStart(ymd) { return ymd.slice(0, 8) + '01'; }
  function monthEnd(ymd) {
    var y = +ymd.slice(0, 4), m = +ymd.slice(5, 7), next = m === 12 ? (y + 1) + '-01-01' : y + '-' + ('0' + (m + 1)).slice(-2) + '-01';
    return D.addDays(next, -1);
  }
  /** 選んでいる期間 [はじめ, おわり] */
  function rangeOf(kind, at) {
    if (kind === 'week') { var s = D.addDays(at, -((D.A.weekday(at) + 6) % 7)); return [s, D.addDays(s, 6)]; }
    if (kind === 'month') return [monthStart(at), monthEnd(at)];
    return [at, at];
  }
  function step(kind, at, n) {
    if (kind === 'week') return D.addDays(at, 7 * n);
    if (kind === 'month') {
      var y = +at.slice(0, 4), m = +at.slice(5, 7) - 1 + n;
      y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
      return y + '-' + ('0' + (m + 1)).slice(-2) + '-01';
    }
    return D.addDays(at, n);
  }
  function title(kind, rg) {
    if (kind === 'month') return rg[0].slice(0, 4) + '年' + Number(rg[0].slice(5, 7)) + '月';
    if (kind === 'week') return D.jp(rg[0]) + ' 〜 ' + D.jp(rg[1]);
    return rg[0].slice(0, 4) + '年' + D.jp(rg[0]);
  }
  /** 期間の数：{ total: { g, p }, cats: { key: { g, p } }, days: { ymd: { total, cats } }, waiting: { g, p } } */
  function count(rg) {
    var empty = function () { var o = { total: { g: 0, p: 0 }, cats: {} }; CATS.forEach(function (c) { o.cats[c.key] = { g: 0, p: 0 }; }); return o; };
    var all = empty(), days = {}, waiting = { g: 0, p: 0 };
    for (var d = rg[0]; d <= rg[1]; d = D.addDays(d, 1)) days[d] = empty();
    D.rowsBetween(rg[0], rg[1]).forEach(function (r) {
      var n = Number(r.people) || 0;
      if (!visited(r)) {
        if (r.status === ST.WAIT && r.date < st.today) { waiting.g++; waiting.p += n; }
        return;
      }
      var k = catOf(r);
      [all, days[r.date]].forEach(function (o) { if (!o) return; o.total.g++; o.total.p += n; o.cats[k].g++; o.cats[k].p += n; });
    });
    all.days = days; all.waiting = waiting;
    return all;
  }
  function pct(n, total) { return total ? Math.round(n * 1000 / total) / 10 : 0; }

  /* ---------- 上の段（種類のボタン・前へ・日付・次へ）：種類を変えたときだけ作り直す ---------- */
  function tools() {
    var box = $('v-report'), t = box.querySelector('.rp-tools');
    if (t && t.dataset.key === P.kind) return;
    var k = KINDS.filter(function (x) { return x[0] === P.kind; })[0];
    box.innerHTML = '<div class="rp-tools" data-key="' + P.kind + '"><div class="segs">'
      + KINDS.map(function (x) { return '<button type="button" class="seg' + (x[0] === P.kind ? ' on' : '') + '" data-kind="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>'
      + '<div class="rp-nav"><button type="button" class="tbtn" data-step="-1" aria-label="前の' + k[2] + '">‹</button>'
      + '<input type="' + (P.kind === 'month' ? 'month' : 'date') + '" id="rp-at" aria-label="' + k[2] + 'を選ぶ">'
      + '<button type="button" class="tbtn" data-step="1" aria-label="次の' + k[2] + '">›</button>'
      + '<button type="button" class="tbtn" data-step="0">' + (P.kind === 'month' ? '今月' : P.kind === 'week' ? '今週' : '今日') + '</button></div></div>'
      + '<div class="rp-body"></div>';
  }

  function render() {
    if (!P.at) P.at = st.today;
    var rg = rangeOf(P.kind, P.at);
    st.reportRange = { from: rg[0], to: rg[1] };
    tools();
    var inp = $('rp-at'), want = P.kind === 'month' ? P.at.slice(0, 7) : P.at;
    if (inp && document.activeElement !== inp && inp.value !== want) inp.value = want;   // カレンダーを開いているあいだは、さわらない
    var lr = st.loadedRange, loading = !lr || rg[0] < lr.from || rg[1] > lr.to;
    var key = P.kind + ':' + rg[0] + ':' + rg[1], c = count(rg), old = null;
    if (!loading && !st.warm) saveNums(key, c);                           // 読めた数を覚える
    else if ((old = savedNums(key))) c = old.c;                           // 読み込みの途中は、前に読んだ数を出しておく
    var T = c.total.p, k = KINDS.filter(function (x) { return x[0] === P.kind; })[0];
    var cats = CATS.filter(function (x) { return x.key !== 'other' || c.cats.other.g; });   // その他は、あったときだけ
    var h = '<div class="rp-head"><p class="rp-kind">' + k[1] + '</p><h2 class="rp-title">' + esc(title(P.kind, rg)) + '</h2></div>';
    if (loading) h += '<p class="muted center">' + (old ? '前に読んだ数を出しています（' + esc(D.clock(old.t)) + '）。新しい数を読み込んでいます…' : '読み込んでいます…') + '</p>';
    h += '<div class="rp-total"><span>来店</span><b>' + T + '</b><span>名</span><small>' + c.total.g + '組</small></div>';
    // 積み上げの棒（人数の割合）
    h += '<div class="rp-bar" role="img" aria-label="' + esc(cats.map(function (x) { return x.label + ' ' + c.cats[x.key].p + '名'; }).join('、')) + '">'
      + (T ? cats.filter(function (x) { return c.cats[x.key].p; }).map(function (x) {
        var v = c.cats[x.key];
        return '<i style="flex:' + v.p + ' 1 0;background:' + x.color + '" title="' + esc(x.label + '：' + v.p + '名（' + pct(v.p, T) + '%）・' + v.g + '組') + '"></i>';
      }).join('') : '<i class="rp-none"></i>') + '</div>';
    // 経路ごとの表（色の見本・名前・人数・割合・組）
    h += '<table class="rp-tbl"><thead><tr><th>経路</th><th>人数</th><th>割合</th><th>組</th></tr></thead><tbody>'
      + cats.map(function (x) {
        var v = c.cats[x.key];
        return '<tr><th><i class="rp-sw" style="background:' + x.color + '"></i>' + esc(x.label) + '</th><td><b>' + v.p + '</b>名</td><td>' + pct(v.p, T) + '%</td><td>' + v.g + '組</td></tr>';
      }).join('')
      + '</tbody><tfoot><tr><th>合計</th><td><b>' + T + '</b>名</td><td>' + (T ? '100%' : '0%') + '</td><td>' + c.total.g + '組</td></tr></tfoot></table>';
    // 週・月は、日ごとの表
    if (P.kind !== 'day') {
      h += '<h3 class="rp-sub">日ごとの来店人数</h3><div class="rp-scroll"><table class="rp-tbl rp-days"><thead><tr><th>日にち</th><th>合計</th>'
        + cats.map(function (x) { return '<th><i class="rp-sw" style="background:' + x.color + '"></i>' + esc(x.label) + '</th>'; }).join('') + '</tr></thead><tbody>';
      Object.keys(c.days).forEach(function (d) {
        var v = c.days[d], info = st.days[d], closed = info && info.type === 'closed' && !v.total.g, future = d > st.today;
        h += '<tr class="' + (d === st.today ? 'is-today' : '') + '"><th>' + esc(D.jp(d)) + '</th>';
        if (closed) h += '<td class="muted" colspan="' + (cats.length + 1) + '">休み</td>';
        else if (future) h += '<td class="muted" colspan="' + (cats.length + 1) + '">－</td>';
        else h += '<td><b>' + v.total.p + '</b>名</td>' + cats.map(function (x) { var n = v.cats[x.key].p; return '<td' + (n ? '' : ' class="muted"') + '>' + n + '</td>'; }).join('');
        h += '</tr>';
      });
      h += '</tbody></table></div>';
    }
    if (c.waiting.g) h += '<p class="rp-note">※この期間の過ぎた日に、来店にしていない予約（来店待ちのまま）が <b>' + c.waiting.g + '組・' + c.waiting.p + '名</b> あります。数に入っていません。来店した予約は、予約の詳しい画面で「来店」にすると数に入ります。</p>';
    h += '<p class="rp-note muted">数えているのは「来店済み」「退店」の予約です（キャンセル・無断キャンセル・お断り・来店待ちは数えません）。週は月曜から日曜まで。</p>';
    $('v-report').querySelector('.rp-body').innerHTML = h;
  }

  function go(at) { P.at = at; render(); D.load(); }
  $('v-report').addEventListener('click', function (e) {
    var b = e.target.closest('[data-kind],[data-step]');
    if (!b) return;
    if (b.dataset.kind) { if (b.dataset.kind === P.kind) return; P.kind = b.dataset.kind; lsSet(LS_KIND, P.kind); return go(P.at || st.today); }
    var n = Number(b.dataset.step);
    go(n ? step(P.kind, P.at || st.today, n) : st.today);
  });
  $('v-report').addEventListener('change', function (e) {
    if (e.target.id !== 'rp-at' || !e.target.value) return;
    var v = e.target.value;
    go(P.kind === 'month' ? v + '-01' : v);
  });
  D.views.report = { render: render, enter: function () { if (!P.at) P.at = st.today; } };
  // 来店レポートから開いたとき（Owner の #report）は、開いてすぐの読み込みにこの期間を入れる（start.js より前に読まれるので、ここで決めておく）
  if (st.view === 'report') { var rg0 = rangeOf(P.kind, D.ymdOf(Date.now())); st.reportRange = { from: rg0[0], to: rg0[1] }; }
})();
