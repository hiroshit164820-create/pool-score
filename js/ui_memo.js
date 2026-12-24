/**
 * ui_memo.js — 練習メモ
 *
 * 動画で見たコツや、練習で気づいたことを文章で残す（本人の指示 2026-12-25）。
 * 球の配置を残す「練習配置」（ui_layout.js）とは別物で、試合の記録とも無関係。
 *
 * 画面は1枚で、一覧と編集を切り替える。
 * 出どころ（動画のURLなど）は任意。http(s) で始まるものだけリンクにする。
 */

const MEMO = (function () {
  const $ = UI.$;
  let bound = false;
  // 編集中のメモ。新規のときは null
  let editingId = null;
  // 開いた時点の中身。「変更があるか」の判定に使う
  let baseline = "";

  function bindOnce() {
    if (bound) return;
    bound = true;
    $("memoNewBtn").addEventListener("click", UI.guard(function () { openEditor(null); }));
    $("memoSaveBtn").addEventListener("click", UI.guard(save));
    $("memoBackBtn").addEventListener("click", UI.guard(backToList));
    $("memoDeleteBtn").addEventListener("click", UI.guard(remove));
    $("memoSource").addEventListener("input", syncSourceLink);
  }

  function open() {
    bindOnce();
    showList();
    UI.showScreen("screenMemo");
  }

  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate();
  }

  function isUrl(text) {
    return /^https?:\/\//i.test(String(text || "").trim());
  }

  /* ---------- 一覧 ---------- */

  function showList() {
    editingId = null;
    $("memoListView").hidden = false;
    $("memoEditView").hidden = true;
    $("memoNewBtn").hidden = false;
    renderList();
    window.scrollTo(0, 0);
  }

  function renderList() {
    const list = $("memoList");
    UI.clear(list);
    const items = STORE.listMemos();
    $("memoSub").textContent = items.length ? items.length + "件" : "";

    if (!items.length) {
      list.appendChild(
        UI.el("div", { class: "empty" }, [
          UI.el("p", { text: "練習メモはまだありません。" }),
          UI.el("p", { text: "右上の「＋ 新しいメモ」から書けます。" }),
        ])
      );
      return;
    }

    items.forEach(function (m) {
      list.appendChild(
        UI.el("button", {
          class: "memo-item",
          type: "button",
          onclick: function () { openEditor(m.id); },
        }, [
          UI.el("div", { class: "mi-title", text: m.title || "（題なし）" }),
          m.body ? UI.el("div", { class: "mi-body", text: m.body }) : null,
          UI.el("div", { class: "mi-date", text: fmtDate(m.updatedAt) }),
        ])
      );
    });
  }

  /* ---------- 編集 ---------- */

  function snapshot() {
    return JSON.stringify([$("memoTitle").value, $("memoText").value, $("memoSource").value]);
  }

  function syncSourceLink() {
    const link = $("memoSourceLink");
    const v = $("memoSource").value.trim();
    if (isUrl(v)) {
      link.href = v;
      link.hidden = false;
    } else {
      link.removeAttribute("href");
      link.hidden = true;
    }
  }

  function openEditor(id) {
    const m = id ? STORE.loadMemo(id) : null;
    if (id && !m) {
      UI.toast("そのメモが見つかりません。", "warn");
      renderList();
      return;
    }
    editingId = m ? m.id : null;
    $("memoTitle").value = m ? m.title : "";
    $("memoText").value = m ? m.body : "";
    $("memoSource").value = m ? m.source : "";
    syncSourceLink();
    baseline = snapshot();
    $("memoListView").hidden = true;
    $("memoEditView").hidden = false;
    $("memoNewBtn").hidden = true;
    // 新規のときは削除するものが無い
    $("memoDeleteBtn").hidden = !m;
    window.scrollTo(0, 0);
    if (!m) $("memoTitle").focus();
  }

  function save() {
    const item = STORE.saveMemo({
      id: editingId,
      title: $("memoTitle").value,
      body: $("memoText").value,
      source: $("memoSource").value,
    });
    if (!item) {
      const empty = !$("memoTitle").value.trim() && !$("memoText").value.trim();
      UI.toast(
        empty
          ? "題か本文のどちらかを書いてください。"
          : "保存できませんでした。端末の保存容量がいっぱいかもしれません。",
        "warn"
      );
      return;
    }
    // 先に一覧へ戻す。通知は「いま出ている画面の帯の下」に出るので、
    // 編集欄でスクロールしたまま出すと右上のボタンに重なる
    showList();
    UI.toast("保存しました。");
  }

  function backToList() {
    if (snapshot() !== baseline &&
        !window.confirm("書いた内容はまだ保存していません。\n保存せずに一覧にもどりますか？")) {
      return;
    }
    showList();
  }

  function remove() {
    if (!editingId) return;
    const m = STORE.loadMemo(editingId);
    const name = m ? m.title : "このメモ";
    if (!window.confirm("「" + name + "」を削除します。\n\n元に戻せません。よろしいですか？")) return;
    STORE.deleteMemo(editingId);
    showList();
    UI.toast("削除しました。");
  }

  return { open: open };
})();
