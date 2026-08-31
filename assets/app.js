/* 1級管工事 音声学習 — 画面まわり */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  var BUNDLED = window.QUESTIONS || [];   // data/questions.js に入っている問題

  var SETTINGS_KEY = "kankouji-settings-v1";
  var PROGRESS_KEY = "kankouji-progress-v1";
  var EDITS_KEY    = "kankouji-edits-v1";

  /* ── 保存データ ───────────────────────────────────── */
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  var settings = Object.assign({
    voiceURI: "", rate: 1,
    readQuestion: true, readChoices: true, readAnswer: true, readExplanation: true,
    thinkSec: 5, gapSec: 2, shuffle: false
  }, load(SETTINGS_KEY, {}));

  var progress = load(PROGRESS_KEY, {});   // { 問題ID: {result, at} }

  // アプリ内で加えた変更。edits は同梱問題の上書きと新規問題の両方を入れる。
  var store = load(EDITS_KEY, { edits: {}, deleted: [] });
  if (!store.edits) store.edits = {};
  if (!store.deleted) store.deleted = [];

  /* ── 問題一式の組み立て ───────────────────────────── */
  var QUESTIONS = [];

  function rebuild() {
    var deleted = {};
    store.deleted.forEach(function (id) { deleted[id] = true; });

    var out = [], seen = {};
    BUNDLED.forEach(function (q) {
      if (deleted[q.id]) return;
      seen[q.id] = true;
      out.push(store.edits[q.id] ? Object.assign({}, q, store.edits[q.id]) : q);
    });
    // 同梱に無いものは、アプリ内で新しく作られた問題
    Object.keys(store.edits).forEach(function (id) {
      if (!seen[id] && !deleted[id]) out.push(store.edits[id]);
    });
    QUESTIONS = out;
  }

  function isCustom(id) {
    return !BUNDLED.some(function (q) { return q.id === id; });
  }
  function isEdited(id) {
    return Object.prototype.hasOwnProperty.call(store.edits, id);
  }
  function persistEdits() {
    if (!save(EDITS_KEY, store)) {
      alert("保存できませんでした。ブラウザの保存容量がいっぱいか、プライベートブラウズの可能性があります。");
      return false;
    }
    rebuild();
    return true;
  }
  function nextId() {
    var n = 1;
    while (QUESTIONS.some(function (q) { return q.id === "U-" + n; })) n++;
    return "U-" + n;
  }

  /* ── 状態 ─────────────────────────────────────────── */
  var visible = [];        // いま一覧に出ている問題
  var currentIndex = -1;   // visible の中での位置
  var continuous = false;  // 連続再生モードか
  var editingId = null;    // 編集中の問題ID（新規なら null）

  /* ── 一覧 ─────────────────────────────────────────── */
  function categories() {
    var seen = {}, out = [];
    QUESTIONS.forEach(function (q) {
      if (q.category && !seen[q.category]) { seen[q.category] = true; out.push(q.category); }
    });
    return out;
  }

  function refreshCategoryOptions() {
    var sel = $("f-category");
    var keep = sel.value;
    sel.textContent = "";
    var all = document.createElement("option");
    all.value = ""; all.textContent = "すべて";
    sel.appendChild(all);

    var list = categories();
    list.forEach(function (c) {
      var opt = document.createElement("option");
      opt.value = c; opt.textContent = c;
      sel.appendChild(opt);
    });
    sel.value = (list.indexOf(keep) >= 0) ? keep : "";

    var dl = $("cat-list");
    dl.textContent = "";
    list.forEach(function (c) {
      var opt = document.createElement("option");
      opt.value = c;
      dl.appendChild(opt);
    });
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
      if (isCustom(q.id)) cat.textContent += "  ＋自作";
      else if (isEdited(q.id)) cat.textContent += "  ＊編集済";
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
    $("btn-playall").disabled = visible.length === 0 || !Speech.supported;

    var done = 0, right = 0;
    QUESTIONS.forEach(function (q) {
      var r = progress[q.id];
      if (r) { done++; if (r.result === "correct") right++; }
    });
    $("summary-text").textContent =
      "表示 " + visible.length + "問 / 全" + QUESTIONS.length + "問  ―  " +
      "学習済 " + done + "問、正解 " + right + "問";
  }

  /* ── 画面の切り替え ───────────────────────────────── */
  function show(which) {
    $("view-list").hidden   = which !== "list";
    $("view-detail").hidden = which !== "detail";
    $("view-edit").hidden   = which !== "edit";
    window.scrollTo(0, 0);
  }

  function backToList() {
    stopAll();
    show("list");
    refreshCategoryOptions();
    renderList();
  }

  /* ── 問題表示 ─────────────────────────────────────── */
  function current() { return visible[currentIndex]; }

  function openQuestion(index, autoPlay) {
    Speech.stop();
    currentIndex = index;
    var q = current();
    if (!q) return;

    show("detail");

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
    $("btn-speak").disabled = !Speech.supported;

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
    var sp = q.speech || {};
    var segs = [];
    if (settings.readQuestion) {
      segs.push({ segment: "q", text: sp.question || q.question, gapAfter: 400 });
    }
    if (settings.readChoices) {
      q.choices.forEach(function (c, i) {
        var text = (sp.choices && sp.choices[i]) || c;
        segs.push({
          segment: "c" + (i + 1),
          text: (i + 1) + "番、" + text,
          // 最後の選択肢のあとに「考える時間」を置く
          gapAfter: (i === q.choices.length - 1) ? settings.thinkSec * 1000 : 350
        });
      });
    }
    if (settings.readAnswer) {
      var ans = (sp.choices && sp.choices[q.answer - 1]) || q.choices[q.answer - 1];
      segs.push({ segment: "a", text: "正解は、" + q.answer + "番。" + ans, gapAfter: 500 });
    }
    if (settings.readExplanation && q.explanation) {
      segs.push({ segment: "e", text: "解説。" + (sp.explanation || q.explanation), gapAfter: 0 });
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

  /* ── 問題の追加・編集 ─────────────────────────────── */
  function openEditor(id) {
    stopAll();
    editingId = id || null;
    var q = null;
    if (id) {
      for (var i = 0; i < QUESTIONS.length; i++) {
        if (QUESTIONS[i].id === id) { q = QUESTIONS[i]; break; }
      }
    }

    $("edit-title").textContent = q ? ("編集中  " + q.id) : "新しい問題";
    $("e-category").value = q ? q.category : ($("f-category").value || "");
    $("e-question").value = q ? q.question : "";
    for (var n = 1; n <= 4; n++) {
      $("e-c" + n).value = q && q.choices[n - 1] ? q.choices[n - 1] : "";
    }
    var radios = document.getElementsByName("e-answer");
    for (var r = 0; r < radios.length; r++) {
      radios[r].checked = !!q && Number(radios[r].value) === q.answer;
    }
    $("e-explanation").value = (q && q.explanation) || "";

    $("edit-error").hidden = true;
    $("btn-edit-delete").hidden = !q;
    $("btn-edit-speak").disabled = !Speech.supported;

    if (!q) {
      $("edit-note").textContent = "保存すると一覧の最後に追加されます。";
    } else if (isCustom(id)) {
      $("edit-note").textContent = "アプリ内で作った問題です。削除すると元に戻せません。";
    } else {
      $("edit-note").textContent =
        "同梱の問題です。削除しても data/questions.js からは消えず、この端末で非表示になるだけです。" +
        (isEdited(id) ? "（変更済み）" : "");
    }

    show("edit");
  }

  function readForm() {
    var choices = [];
    for (var n = 1; n <= 4; n++) choices.push($("e-c" + n).value.trim());
    var answer = 0;
    var radios = document.getElementsByName("e-answer");
    for (var r = 0; r < radios.length; r++) if (radios[r].checked) answer = Number(radios[r].value);

    return {
      category: $("e-category").value.trim(),
      question: $("e-question").value.trim(),
      choices: choices,
      answer: answer,
      explanation: $("e-explanation").value.trim()
    };
  }

  function validate(form) {
    if (!form.category) return "分野を入れてください。";
    if (!form.question) return "問題文を入れてください。";
    for (var i = 0; i < 4; i++) {
      if (!form.choices[i]) return "選択肢 " + (i + 1) + " が空です。4つとも埋めてください。";
    }
    if (!form.answer) return "正解の選択肢を選んでください。";
    return null;
  }

  function saveEdit(e) {
    if (e) e.preventDefault();
    var form = readForm();
    var problem = validate(form);
    if (problem) {
      $("edit-error").textContent = problem;
      $("edit-error").hidden = false;
      $("edit-error").scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }

    var id = editingId || nextId();
    var record = {
      id: id,
      category: form.category,
      question: form.question,
      choices: form.choices,
      answer: form.answer
    };
    if (form.explanation) record.explanation = form.explanation;

    store.edits[id] = record;
    // 消したあとに同じIDで作り直した場合に備えて、削除リストから外す
    store.deleted = store.deleted.filter(function (d) { return d !== id; });
    if (!persistEdits()) return;

    editingId = null;
    backToList();
  }

  function deleteEdit() {
    if (!editingId) return;
    var custom = isCustom(editingId);
    var msg = custom
      ? "この問題を削除します。元に戻せません。よろしいですか？"
      : "この問題をこの端末で非表示にします。よろしいですか？";
    if (!confirm(msg)) return;

    delete store.edits[editingId];
    if (!custom && store.deleted.indexOf(editingId) < 0) store.deleted.push(editingId);
    delete progress[editingId];
    save(PROGRESS_KEY, progress);
    if (!persistEdits()) return;

    editingId = null;
    backToList();
  }

  // 保存する前に、入力中の内容の読み上げを確かめる
  function tryReading() {
    var form = readForm();
    var segs = [];
    if (form.question) segs.push({ segment: "q", text: form.question, gapAfter: 300 });
    form.choices.forEach(function (c, i) {
      if (c) segs.push({ segment: "c" + (i + 1), text: (i + 1) + "番、" + c, gapAfter: 250 });
    });
    if (form.explanation) segs.push({ segment: "e", text: "解説。" + form.explanation, gapAfter: 0 });
    if (!segs.length) {
      $("edit-error").textContent = "読み上げる内容がありません。";
      $("edit-error").hidden = false;
      return;
    }
    $("edit-error").hidden = true;
    Speech.play(segs, {
      rate: settings.rate,
      voiceURI: settings.voiceURI,
      onSegment: function () { $("speaking-label").textContent = "入力中の内容を読み上げ中"; },
      onDone: updateSpeechButtons
    });
    updateSpeechButtons();
  }

  /* ── 書き出し・読み込み ───────────────────────────── */
  var ioMode = null;   // "export" か "import"

  function exportData() {
    ioMode = "export";
    var text = "window.QUESTIONS = " + JSON.stringify(QUESTIONS, null, 2) + ";\n";
    $("io-box").value = text;
    $("io-box").hidden = false;
    $("io-actions").hidden = false;
    $("btn-import-apply").hidden = true;
    $("io-msg").textContent =
      "全 " + QUESTIONS.length + "問です。data/questions.js の中身をこれで置き換えると、" +
      "どの端末でも同じ問題が使えるようになります。";
    $("io-box").focus();
    $("io-box").select();
  }

  function beginImport() {
    ioMode = "import";
    $("io-box").value = "";
    $("io-box").hidden = false;
    $("io-actions").hidden = false;
    $("btn-import-apply").hidden = false;
    $("io-msg").textContent =
      "書き出した内容をここに貼り付けて、「この内容を取り込む」を押してください。";
    $("io-box").focus();
  }

  function parseImport(text) {
    var t = text.trim();
    if (!t) throw new Error("内容が空です。");
    // "window.QUESTIONS = [ … ];" の形でも、配列だけでも受け付ける
    t = t.replace(/^\s*(?:window\s*\.\s*)?QUESTIONS\s*=\s*/, "").replace(/;\s*$/, "");
    var data = JSON.parse(t);
    if (!Array.isArray(data)) throw new Error("問題の配列になっていません。");
    if (!data.length) throw new Error("問題が1問も入っていません。");

    data.forEach(function (q, i) {
      var where = (i + 1) + "問目";
      if (!q || typeof q !== "object") throw new Error(where + "が問題の形になっていません。");
      if (!q.id) throw new Error(where + "に id がありません。");
      if (!q.question) throw new Error(where + "(" + q.id + ") に問題文がありません。");
      if (!Array.isArray(q.choices) || q.choices.length !== 4) {
        throw new Error(where + "(" + q.id + ") の選択肢が4つではありません。");
      }
      if (!(q.answer >= 1 && q.answer <= 4)) {
        throw new Error(where + "(" + q.id + ") の answer が 1〜4 ではありません。");
      }
      if (!q.category) q.category = "その他";
    });
    return data;
  }

  function applyImport() {
    var data;
    try {
      data = parseImport($("io-box").value);
    } catch (err) {
      $("io-msg").textContent = "取り込めませんでした: " + err.message;
      return;
    }
    if (!confirm("いま表示されている問題を、貼り付けた " + data.length + "問に置き換えます。よろしいですか？")) return;

    store = { edits: {}, deleted: [] };
    data.forEach(function (q) { store.edits[q.id] = q; });
    // 貼り付けに含まれない同梱問題は隠す
    BUNDLED.forEach(function (q) {
      if (!store.edits[q.id]) store.deleted.push(q.id);
    });
    if (!persistEdits()) return;

    $("io-msg").textContent = data.length + "問を取り込みました。";
    $("io-box").hidden = true;
    $("io-actions").hidden = true;
    refreshCategoryOptions();
    renderList();
  }

  function copyIo() {
    var box = $("io-box");
    box.select();
    box.setSelectionRange(0, box.value.length);
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    if (ok) {
      $("io-msg").textContent = "コピーしました。";
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(box.value).then(function () {
        $("io-msg").textContent = "コピーしました。";
      }, function () {
        $("io-msg").textContent = "コピーできませんでした。手動で選択してコピーしてください。";
      });
    } else {
      $("io-msg").textContent = "コピーできませんでした。手動で選択してコピーしてください。";
    }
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

    $("btn-export").addEventListener("click", exportData);
    $("btn-import").addEventListener("click", beginImport);
    $("btn-copy").addEventListener("click", copyIo);
    $("btn-import-apply").addEventListener("click", applyImport);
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
    rebuild();
    if (!QUESTIONS.length && !BUNDLED.length) {
      $("summary-text").textContent = "問題データが読み込めませんでした。";
    }

    refreshCategoryOptions();

    $("f-category").addEventListener("change", renderList);
    $("f-status").addEventListener("change", renderList);

    $("btn-reset").addEventListener("click", function () {
      if (!confirm("正誤の記録をすべて消します。追加した問題は消えません。よろしいですか？")) return;
      progress = {};
      save(PROGRESS_KEY, progress);
      renderList();
    });

    $("btn-playall").addEventListener("click", function () {
      if (!visible.length) return;
      continuous = true;
      openQuestion(0, true);
    });

    $("btn-add").addEventListener("click", function () { openEditor(null); });
    $("btn-edit").addEventListener("click", function () {
      var q = current();
      if (q) openEditor(q.id);
    });
    $("btn-edit-cancel").addEventListener("click", backToList);
    $("edit-form").addEventListener("submit", saveEdit);
    $("btn-edit-delete").addEventListener("click", deleteEdit);
    $("btn-edit-speak").addEventListener("click", tryReading);

    $("btn-back").addEventListener("click", backToList);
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
