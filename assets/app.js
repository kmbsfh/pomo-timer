/* 1級管工事 音声学習 — 画面まわり */
(function () {
  "use strict";

  var $  = function (id) { return document.getElementById(id); };
  var QUESTIONS = window.QUESTIONS || [];

  var SETTINGS_KEY = "kankouji-settings-v1";
  var PROGRESS_KEY = "kankouji-progress-v1";

  /* ── 保存データ ───────────────────────────────────── */
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  var settings = Object.assign({
    voiceURI: "",
    rate: 1,
    readQuestion: true,
    readChoices: true,
    readAnswer: true,
    readExplanation: true,
    thinkSec: 5,
    gapSec: 2,
    shuffle: false
  }, load(SETTINGS_KEY, {}));

  var progress = load(PROGRESS_KEY, {});   // { 問題ID: {result:"correct"|"wrong", at:時刻} }

  /* ── 状態 ─────────────────────────────────────────── */
  var visible = [];        // いま一覧に出ている問題
  var currentIndex = -1;   // visible の中での位置
  var continuous = false;  // 連続再生モードか

  /* ── 一覧 ─────────────────────────────────────────── */
  function categories() {
    var seen = {}, out = [];
    QUESTIONS.forEach(function (q) {
      if (!seen[q.category]) { seen[q.category] = true; out.push(q.category); }
    });
    return out;
  }

  function computeVisible() {
    var cat = $("f-category").value;
    var status = $("f-status").value;
    var list = QUESTIONS.filter(function (q) {
      if (cat && q.category !== cat) return false;
      var rec = progress[q.id];
      if (status === "unseen")  return !rec;
      if (status === "wrong")   return rec && rec.result === "wrong";
      if (status === "correct") return rec && rec.result === "correct";
      return true;
    });
    if (settings.shuffle) {
      for (var i = list.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var t = list[i]; list[i] = list[j]; list[j] = t;
      }
    }
    return list;
  }

  function renderList() {
    visible = computeVisible();
    var ul = $("qlist");
    ul.textContent = "";

    visible.forEach(function (q, i) {
      var rec = progress[q.id];
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "qitem" + (rec ? " is-" + rec.result : "");

      var mark = document.createElement("span");
      mark.className = "mark" + (rec ? (rec.result === "correct" ? " ok" : " ng") : "");
      mark.textContent = rec ? (rec.result === "correct" ? "○" : "×") : "・";
      mark.setAttribute("aria-hidden", "true");

      var body = document.createElement("span");
      body.className = "body";
      var cat = document.createElement("span");
      cat.className = "cat";
      cat.textContent = q.category + "  " + q.id;
      var txt = document.createElement("span");
      txt.className = "txt";
      txt.textContent = q.question;
      body.appendChild(cat);
      body.appendChild(txt);

      btn.appendChild(mark);
      btn.appendChild(body);
      btn.addEventListener("click", function () { openQuestion(i, false); });

      li.appendChild(btn);
      ul.appendChild(li);
    });

    $("empty").hidden = visible.length > 0;
    $("btn-playall").disabled = visible.length === 0;

    var done = 0, right = 0;
    QUESTIONS.forEach(function (q) {
      var r = progress[q.id];
      if (r) { done++; if (r.result === "correct") right++; }
    });
    $("summary-text").textContent =
      "表示 " + visible.length + "問 / 全" + QUESTIONS.length + "問  ―  " +
      "学習済 " + done + "問、正解 " + right + "問";
  }

  /* ── 問題表示 ─────────────────────────────────────── */
  function current() { return visible[currentIndex]; }

  function openQuestion(index, autoPlay) {
    Speech.stop();
    currentIndex = index;
    var q = current();
    if (!q) return;

    $("view-list").hidden = true;
    $("view-detail").hidden = false;
    window.scrollTo(0, 0);

    $("q-meta").textContent = q.category + "  " + q.id +
      "  (" + (index + 1) + "/" + visible.length + ")";
    $("q-text").textContent = q.question;

    var ol = $("q-choices");
    ol.textContent = "";
    q.choices.forEach(function (c, i) {
      var li = document.createElement("li");
      li.textContent = c;
      li.dataset.seg = "c" + (i + 1);
      ol.appendChild(li);
    });

    $("q-answer").hidden = true;
    $("grade").hidden = true;
    $("btn-reveal").hidden = false;
    $("btn-prev").disabled = index <= 0;
    $("btn-next").disabled = index >= visible.length - 1;

    updateSpeechButtons();
    if (autoPlay) speakCurrent();
  }

  function revealAnswer() {
    var q = current();
    if (!q) return;
    $("a-num").textContent = q.answer + "番";
    $("a-choice").textContent = q.choices[q.answer - 1];
    $("a-exp").textContent = q.explanation || "";
    $("a-exp").hidden = !q.explanation;
    $("q-answer").hidden = false;
    $("btn-reveal").hidden = true;
    $("grade").hidden = false;

    var items = $("q-choices").children;
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle("is-answer", i === q.answer - 1);
    }
  }

  function grade(result) {
    var q = current();
    if (!q) return;
    progress[q.id] = { result: result, at: Date.now() };
    save(PROGRESS_KEY, progress);
    $("grade").hidden = true;
  }

  /* ── 読み上げ ─────────────────────────────────────── */
  function buildSegments(q) {
    var segs = [];
    if (settings.readQuestion) {
      segs.push({ segment: "q", text: q.question, gapAfter: 400 });
    }
    if (settings.readChoices) {
      q.choices.forEach(function (c, i) {
        segs.push({
          segment: "c" + (i + 1),
          text: (i + 1) + "番、" + c,
          // 最後の選択肢のあとに「考える時間」を置く
          gapAfter: (i === q.choices.length - 1) ? settings.thinkSec * 1000 : 350
        });
      });
    }
    if (settings.readAnswer) {
      segs.push({
        segment: "a",
        text: "正解は、" + q.answer + "番。" + q.choices[q.answer - 1],
        gapAfter: 500
      });
    }
    if (settings.readExplanation && q.explanation) {
      segs.push({ segment: "e", text: "解説。" + q.explanation, gapAfter: 0 });
    }
    return segs;
  }

  function clearHighlight() {
    var marked = document.querySelectorAll(".speaking");
    for (var i = 0; i < marked.length; i++) marked[i].classList.remove("speaking");
  }

  function highlight(segment) {
    clearHighlight();
    var el = null;
    if (segment === "q") el = $("q-text");
    else if (segment === "a") el = $("a-choice");
    else if (segment === "e") el = $("a-exp");
    else if (segment && segment[0] === "c") {
      el = $("q-choices").querySelector('[data-seg="' + segment + '"]');
    }
    if (el) {
      el.classList.add("speaking");
      if (el.scrollIntoView) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function speakCurrent() {
    var q = current();
    if (!q) return;

    var segs = buildSegments(q);
    if (!segs.length) {
      alert("読み上げる範囲がすべてオフになっています。設定で選んでください。");
      return;
    }

    Speech.play(segs, {
      rate: settings.rate,
      voiceURI: settings.voiceURI,
      onSegment: function (segment) {
        // 正解や解説を読む直前に、画面にも解答を出す
        if ((segment === "a" || segment === "e") && $("q-answer").hidden) revealAnswer();
        highlight(segment);
        $("speaking-label").textContent = labelFor(segment);
      },
      onDone: function () {
        clearHighlight();
        if (continuous && currentIndex < visible.length - 1) {
          $("speaking-label").textContent = "次の問題へ…";
          setTimeout(function () {
            if (!continuous) return;
            openQuestion(currentIndex + 1, true);
          }, settings.gapSec * 1000);
        } else {
          continuous = false;
          updateSpeechButtons();
        }
      }
    });
    updateSpeechButtons();
  }

  function labelFor(segment) {
    if (segment === "q") return "問題文を読み上げ中";
    if (segment === "a") return "正解を読み上げ中";
    if (segment === "e") return "解説を読み上げ中";
    if (segment && segment[0] === "c") return "選択肢 " + segment.slice(1) + " を読み上げ中";
    return "読み上げ中";
  }

  function updateSpeechButtons() {
    var speaking = Speech.isSpeaking();
    var paused = Speech.isPaused();
    // 連続再生の「次の問題までの間」は無音だが、まだ再生中として扱う。
    // ここでバーを消すと、止めたいときに停止ボタンが無くなってしまう。
    var active = speaking || continuous;

    $("btn-pause").disabled = !speaking;
    $("btn-stop").disabled = !active;
    $("btn-pause").textContent = paused ? "再開" : "一時停止";
    $("bar-pause").textContent = paused ? "再開" : "一時停止";
    $("bar-pause").disabled = !speaking;
    $("btn-speak").textContent = speaking ? "▶ 最初から読み上げ" : "▶ 読み上げ";
    $("speaking-bar").hidden = !active;
  }

  function stopAll() {
    continuous = false;
    Speech.stop();
    clearHighlight();
    updateSpeechButtons();
  }

  function togglePause() {
    if (Speech.isPaused()) Speech.resume();
    else Speech.pause();
    updateSpeechButtons();
  }

  /* ── 設定画面 ─────────────────────────────────────── */
  function openSettings()  { $("settings-backdrop").hidden = false; }
  function closeSettings() { $("settings-backdrop").hidden = true; }

  function applySettingsToForm() {
    $("s-rate").value = settings.rate;
    $("s-rate-out").textContent = Number(settings.rate).toFixed(1);
    $("s-q").checked = settings.readQuestion;
    $("s-c").checked = settings.readChoices;
    $("s-a").checked = settings.readAnswer;
    $("s-e").checked = settings.readExplanation;
    $("s-think").value = settings.thinkSec;
    $("s-think-out").textContent = settings.thinkSec;
    $("s-gap").value = settings.gapSec;
    $("s-gap-out").textContent = settings.gapSec;
    $("s-shuffle").checked = settings.shuffle;
  }

  function bindSettings() {
    $("s-rate").addEventListener("input", function () {
      settings.rate = parseFloat(this.value);
      $("s-rate-out").textContent = settings.rate.toFixed(1);
      save(SETTINGS_KEY, settings);
    });
    $("s-think").addEventListener("input", function () {
      settings.thinkSec = parseInt(this.value, 10);
      $("s-think-out").textContent = settings.thinkSec;
      save(SETTINGS_KEY, settings);
    });
    $("s-gap").addEventListener("input", function () {
      settings.gapSec = parseInt(this.value, 10);
      $("s-gap-out").textContent = settings.gapSec;
      save(SETTINGS_KEY, settings);
    });

    [["s-q", "readQuestion"], ["s-c", "readChoices"],
     ["s-a", "readAnswer"],   ["s-e", "readExplanation"]].forEach(function (pair) {
      $(pair[0]).addEventListener("change", function () {
        settings[pair[1]] = this.checked;
        save(SETTINGS_KEY, settings);
      });
    });

    $("s-shuffle").addEventListener("change", function () {
      settings.shuffle = this.checked;
      save(SETTINGS_KEY, settings);
      renderList();
    });

    $("s-voice").addEventListener("change", function () {
      settings.voiceURI = this.value;
      save(SETTINGS_KEY, settings);
    });
  }

  function fillVoices(list) {
    var sel = $("s-voice");
    sel.textContent = "";
    if (!list.length) {
      $("voice-warn").hidden = false;
      var opt = document.createElement("option");
      opt.textContent = "（日本語の音声が見つかりません）";
      sel.appendChild(opt);
      sel.disabled = true;
      return;
    }
    $("voice-warn").hidden = true;
    sel.disabled = false;
    list.forEach(function (v) {
      var opt = document.createElement("option");
      opt.value = v.voiceURI;
      opt.textContent = v.name;
      sel.appendChild(opt);
    });
    // 保存済みの音声がもう無い場合は先頭に戻す
    var found = list.some(function (v) { return v.voiceURI === settings.voiceURI; });
    if (!found) { settings.voiceURI = list[0].voiceURI; save(SETTINGS_KEY, settings); }
    sel.value = settings.voiceURI;
  }

  /* ── 起動 ─────────────────────────────────────────── */
  function init() {
    if (!QUESTIONS.length) {
      $("summary-text").textContent = "問題データが読み込めませんでした。";
      return;
    }

    var sel = $("f-category");
    categories().forEach(function (c) {
      var opt = document.createElement("option");
      opt.value = c; opt.textContent = c;
      sel.appendChild(opt);
    });

    $("f-category").addEventListener("change", renderList);
    $("f-status").addEventListener("change", renderList);

    $("btn-reset").addEventListener("click", function () {
      if (!confirm("正誤の記録をすべて消します。よろしいですか？")) return;
      progress = {};
      save(PROGRESS_KEY, progress);
      renderList();
    });

    $("btn-playall").addEventListener("click", function () {
      if (!visible.length) return;
      continuous = true;
      openQuestion(0, true);
    });

    $("btn-back").addEventListener("click", function () {
      stopAll();
      $("view-detail").hidden = true;
      $("view-list").hidden = false;
      renderList();
    });

    $("btn-speak").addEventListener("click", function () { continuous = false; speakCurrent(); });
    $("btn-pause").addEventListener("click", togglePause);
    $("btn-stop").addEventListener("click", stopAll);
    $("bar-pause").addEventListener("click", togglePause);
    $("bar-stop").addEventListener("click", stopAll);

    $("btn-reveal").addEventListener("click", revealAnswer);
    $("btn-prev").addEventListener("click", function () {
      if (currentIndex > 0) { continuous = false; openQuestion(currentIndex - 1, false); }
    });
    $("btn-next").addEventListener("click", function () {
      if (currentIndex < visible.length - 1) { continuous = false; openQuestion(currentIndex + 1, false); }
    });

    var gradeButtons = $("grade").querySelectorAll("[data-grade]");
    for (var i = 0; i < gradeButtons.length; i++) {
      gradeButtons[i].addEventListener("click", function () { grade(this.dataset.grade); });
    }

    $("btn-settings").addEventListener("click", openSettings);
    $("btn-close-settings").addEventListener("click", closeSettings);
    $("settings-backdrop").addEventListener("click", function (e) {
      if (e.target === this) closeSettings();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !$("settings-backdrop").hidden) closeSettings();
    });

    // 読み上げ中にページを離れたら止める（バックグラウンドで喋り続けないように）
    window.addEventListener("pagehide", stopAll);

    applySettingsToForm();
    bindSettings();
    renderList();

    if (!Speech.supported) {
      $("voice-warn").hidden = false;
      $("voice-warn").textContent =
        "このブラウザは音声読み上げに対応していません。Chrome、Safari、Edge の最新版をお試しください。";
      $("btn-playall").disabled = true;
    } else {
      Speech.onVoicesReady(fillVoices);
    }

    // 読み上げの状態とボタン表示を合わせる
    setInterval(updateSpeechButtons, 500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
