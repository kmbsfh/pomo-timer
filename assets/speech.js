/*
 * 音声エンジン
 *
 * ブラウザ標準の Web Speech API をラップしています。
 * 呼び出し側は Speech.play() / pause() / resume() / stop() しか使わないので、
 * 将来クラウドTTSに乗り換えるときは、このファイルの中身だけ差し替えれば済みます。
 */
window.Speech = (function () {
  var synth = window.speechSynthesis;
  var supported = !!synth && typeof SpeechSynthesisUtterance !== "undefined";

  var voices = [];
  var queue = [];        // 読み上げる断片の列
  var cursor = 0;        // いま読んでいる断片の位置
  var timer = null;      // 断片と断片の間の待ち時間
  var keepAlive = null;  // Chrome の途中停止対策
  var session = 0;       // stop() 後の古いコールバックを弾くための世代番号
  var opts = {};
  var paused = false;

  /* ── 読み上げ辞書の適用 ───────────────────────────── */
  function readable(text) {
    if (!text) return "";
    var dict = window.SPEECH_DICT || [];
    var out = String(text);
    for (var i = 0; i < dict.length; i++) {
      var pattern = dict[i][0], reading = dict[i][1];
      out = (typeof pattern === "string")
        ? out.split(pattern).join(reading)
        : out.replace(pattern, reading);
    }
    return out.trim();
  }

  /* ── 長文の分割 ─────────────────────────────────────
   * 一部のブラウザは長い発話を途中で打ち切るため、句点で刻んで渡します。 */
  function chunk(text, max) {
    max = max || 120;
    // 句点で切る。正規表現の後読みは古い iOS Safari が構文エラーで落とすため使わない。
    var sentences = [], buf = "";
    for (var i = 0; i < text.length; i++) {
      buf += text[i];
      if ("。？！?!".indexOf(text[i]) >= 0) { sentences.push(buf); buf = ""; }
    }
    if (buf) sentences.push(buf);

    var out = [], acc = "";
    for (var j = 0; j < sentences.length; j++) {
      var s = sentences[j];
      while (s.length > max) {                       // 句点なしの長文は読点で切る
        var cut = s.lastIndexOf("、", max);
        if (cut < max * 0.4) cut = max - 1;
        out.push(s.slice(0, cut + 1));
        s = s.slice(cut + 1);
      }
      if ((acc + s).length > max && acc) { out.push(acc); acc = s; }
      else { acc += s; }
    }
    if (acc.trim()) out.push(acc);
    return out.filter(function (t) { return t.trim(); });
  }

  /* ── 音声一覧 ───────────────────────────────────── */
  function loadVoices() {
    if (!supported) return [];
    voices = synth.getVoices() || [];
    return voices;
  }
  function japaneseVoices() {
    return loadVoices().filter(function (v) {
      return /^ja(-|_|$)/i.test(v.lang || "");
    });
  }
  function pickVoice(uri) {
    var ja = japaneseVoices();
    if (uri) {
      for (var i = 0; i < ja.length; i++) if (ja[i].voiceURI === uri) return ja[i];
    }
    return ja[0] || null;
  }

  /* ── Chrome の 15 秒打ち切り対策 ─────────────────── */
  function startKeepAlive() {
    stopKeepAlive();
    keepAlive = setInterval(function () {
      if (synth.speaking && !synth.paused) { synth.pause(); synth.resume(); }
    }, 9000);
  }
  function stopKeepAlive() {
    if (keepAlive) { clearInterval(keepAlive); keepAlive = null; }
  }

  /* ── 再生 ───────────────────────────────────────── */
  function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }

  function speakAt(index, mySession) {
    if (mySession !== session) return;
    if (index >= queue.length) { finish(mySession); return; }
    cursor = index;
    var item = queue[index];

    if (item.first && opts.onSegment) opts.onSegment(item.segment, item.data);

    var u = new SpeechSynthesisUtterance(item.text);
    u.lang = "ja-JP";
    u.rate = opts.rate || 1;
    u.pitch = opts.pitch || 1;
    u.volume = 1;
    var v = pickVoice(opts.voiceURI);
    if (v) u.voice = v;

    u.onend = function () {
      if (mySession !== session) return;
      var wait = item.last ? (item.gapAfter || 0) : 0;
      clearTimer();
      timer = setTimeout(function () { speakAt(index + 1, mySession); }, wait);
    };
    u.onerror = function (e) {
      if (mySession !== session) return;
      // 停止操作による中断はエラー扱いしない
      if (e && (e.error === "interrupted" || e.error === "canceled")) return;
      clearTimer();
      timer = setTimeout(function () { speakAt(index + 1, mySession); }, 0);
    };

    try { synth.speak(u); } catch (err) { speakAt(index + 1, mySession); }
  }

  function finish(mySession) {
    if (mySession !== session) return;
    stopKeepAlive();
    queue = []; cursor = 0; paused = false;
    if (opts.onDone) opts.onDone();
  }

  /* ── 公開API ────────────────────────────────────── */
  return {
    supported: supported,
    loadVoices: loadVoices,
    japaneseVoices: japaneseVoices,
    readable: readable,

    /* 音声一覧は非同期に届くので、揃ったら教えてもらう */
    onVoicesReady: function (cb) {
      if (!supported) return;
      if (japaneseVoices().length) { cb(japaneseVoices()); return; }
      var tries = 0;
      var poll = setInterval(function () {
        var ja = japaneseVoices();
        if (ja.length || ++tries > 20) { clearInterval(poll); cb(ja); }
      }, 250);
      synth.onvoiceschanged = function () {
        var ja = japaneseVoices();
        if (ja.length) { clearInterval(poll); cb(ja); }
      };
    },

    /*
     * segments: [{ segment:"q"|"c1".., text:"…", gapAfter: ミリ秒, data: 任意 }]
     * options : { rate, voiceURI, onSegment(segment, data), onDone() }
     */
    play: function (segments, options) {
      this.stop();
      if (!supported) { if (options && options.onDone) options.onDone(); return; }
      session++;
      opts = options || {};
      paused = false;
      queue = [];
      segments.forEach(function (seg) {
        var text = readable(seg.text);
        if (!text) return;
        var parts = chunk(text);
        parts.forEach(function (p, i) {
          queue.push({
            text: p,
            segment: seg.segment,
            data: seg.data,
            first: i === 0,
            last: i === parts.length - 1,
            gapAfter: seg.gapAfter || 0
          });
        });
      });
      if (!queue.length) { if (opts.onDone) opts.onDone(); return; }
      startKeepAlive();
      speakAt(0, session);
    },

    pause: function () {
      if (!supported || !synth.speaking) return;
      paused = true;
      clearTimer();
      try { synth.pause(); } catch (e) {}
    },

    resume: function () {
      if (!supported || !paused) return;
      paused = false;
      try { synth.resume(); } catch (e) {}
    },

    stop: function () {
      session++;
      clearTimer();
      stopKeepAlive();
      queue = []; cursor = 0; paused = false;
      if (supported) { try { synth.cancel(); } catch (e) {} }
    },

    isSpeaking: function () { return supported && (synth.speaking || queue.length > 0); },
    isPaused: function () { return paused; }
  };
})();
