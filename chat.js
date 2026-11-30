/* 予約ボードの「チャット」（2026-11-30 から）
   ★お店のチャットは、チャットだけの画面 chat.html（talk.js）に移した（ko-dai さんの指示「オーナーやスタッフ側のチャットページが予約ボードの中の1ページのようになっているので、
     こちらもチャット形式の画面になるようにしてください／公式LINEを参考にしてください」）。予約ボードの「チャット」を押すと chat.html を開く
   ・ここに残すのは、メニューの「まだ読んでいない数」だけ（数秒ごとの確かめ tick の chatRev が変わったときに読む）
   ・?from=owner・&hub=staff・?test は、そのまま chat.html に渡す（🏠 で Owner・Staff に戻れる・手元の試し） */
(function () {
  'use strict';
  var D = window.D, st = D.st, $ = D.$;
  var C = { unread: 0, rev: '', loaded: false };

  function go() { location.href = 'chat.html' + location.search; }
  function badge() {
    var n = C.unread || 0;
    st.chatUnread = n;   // スマホの「その他」の数（start.js）
    var b = $('badge-chat'); if (b) { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n; }
    var m = document.getElementById('badge-chat2'); if (m) { m.textContent = String(n); m.hidden = !n; }
  }
  function load() {
    if (!st.pin) return;
    D.post({ action: 'chatThreads' }).then(function (r) { C.unread = r.unread || 0; C.loaded = true; badge(); }).catch(function () {});
  }
  D.chatTick = function (rev) {
    if (rev == null || rev === C.rev) return;
    var first = C.rev === '';
    C.rev = rev;
    if (first && C.loaded) return;
    load();
  };
  // メニューの「チャット」は、ほかの画面へ切りかえず chat.html を開く（start.js のメニューの動きより先に受ける）
  document.querySelectorAll('.nav[data-view="chat"]').forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopImmediatePropagation(); go(); });
  });
  D.views.chat = { render: function () {}, enter: go };   // スマホの「その他」から来たとき
  if (st.pin) load();
})();
