# -*- coding: utf-8 -*-
"""memo_test.py — 練習メモの検証（本人指示 2026-12-25）

対象:
  1. ホームの入口から開ける／空のときの案内
  2. 空のままでは保存できない
  3. 書いて保存→一覧に出る→再読み込みしても残る
  4. 開き直して書き換えられる／URLはリンクになる
  5. 保存せず戻ると確認が出る
  6. 削除（取り消せる／実行すると消える）
  7. 試合・配置の記録に触らない
  8. スマホ幅で横にはみ出さない／JSエラーなし

実行: python _test/memo_test.py
"""
import sys, io, os
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = "file:///" + ROOT.replace("\\", "/") + "/index.html"
SHOTS = os.path.join(ROOT, "_test", "shots")
os.makedirs(SHOTS, exist_ok=True)

results = []


def check(cond, label, detail=""):
    results.append((bool(cond), label, detail))
    print(("OK  " if cond else "NG  ") + label + (("  -> " + str(detail)) if detail and not cond else ""))


def section(name):
    print("\n-- " + name + " --")


BODY = "①的球→ポケットの線を思い描く\n②手前にゴーストボールを置く\n③線の後ろに立って撞く"
VIDEO = "https://www.youtube.com/watch?v=jGxf_uwRbl4"
READ = "() => JSON.parse(localStorage.getItem('pool_practice_memos') || '[]')"

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 375, "height": 667})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append("console:" + m.text) if m.type == "error" else None)

    # ダイアログへの応答は1つのハンドラで切り替える。
    # 出ない場面に once を仕掛けると、後の別のダイアログを先に処理してしまう
    dlg = {"answer": "accept", "seen": []}

    def on_dialog(d):
        dlg["seen"].append(d.message)
        d.accept() if dlg["answer"] == "accept" else d.dismiss()

    pg.on("dialog", on_dialog)

    pg.goto(URL)
    pg.wait_for_timeout(500)
    # 試合・配置の記録が変わらないことの確認用に、先に目印を入れる
    pg.evaluate("() => localStorage.setItem('pool_layouts', JSON.stringify([{id:'L_x',name:'既存',balls:[],lines:[],strokes:[],note:''}]))")
    before_keys = pg.evaluate("() => Object.keys(localStorage).filter(k => k !== 'pool_practice_memos').sort().join('|') + '#' + localStorage.getItem('pool_layouts')")

    section("1. ホームの入口と空の案内")
    check(pg.locator(".home-memo").count() == 1, "ホームに「練習メモ」の入口がある")
    pg.click(".home-memo")
    pg.wait_for_timeout(300)
    check(pg.is_visible("#screenMemo"), "押すと練習メモ画面が開く")
    check(pg.locator(".memo-item").count() == 0, "最初は一覧が空")
    check("まだありません" in pg.inner_text("#memoList"), "空のときの案内が出る")
    check(pg.is_visible("#tabBar"), "下のタブバーが出ている")

    section("2. 空では保存できない")
    pg.click("#memoNewBtn")
    pg.wait_for_timeout(200)
    check(pg.is_visible("#memoEditView") and not pg.is_visible("#memoListView"), "編集欄に切り替わる")
    check(not pg.is_visible("#memoDeleteBtn"), "新規では削除ボタンを出さない")
    pg.click("#memoSaveBtn")
    pg.wait_for_timeout(300)
    check(len(pg.evaluate(READ)) == 0, "何も書かずに保存しても記録されない")
    check(pg.is_visible("#memoEditView"), "編集欄にとどまる")
    check("書いてください" in pg.inner_text("#toastWrap"), "理由が通知で出る")

    section("3. 保存して一覧に出る・再読み込みしても残る")
    pg.fill("#memoTitle", "フィラーの狙い方")
    pg.fill("#memoText", BODY)
    pg.fill("#memoSource", VIDEO)
    pg.wait_for_timeout(100)
    check(pg.is_visible("#memoSourceLink"), "URLを入れると「出どころを開く」が出る")
    check(pg.get_attribute("#memoSourceLink", "href") == VIDEO, "リンク先がURLと一致する")
    pg.screenshot(path=os.path.join(SHOTS, "memo_edit.png"))
    pg.click("#memoSaveBtn")
    pg.wait_for_timeout(300)
    saved = pg.evaluate(READ)
    check(len(saved) == 1, "1件保存された", saved)
    check(saved and saved[0]["title"] == "フィラーの狙い方" and saved[0]["body"] == BODY and saved[0]["source"] == VIDEO,
          "題・本文・出どころがそのまま残る", saved)
    check(pg.is_visible("#memoListView"), "保存すると一覧にもどる")
    check(pg.locator(".memo-item").count() == 1, "一覧に1件出る")
    check("フィラーの狙い方" in pg.inner_text(".memo-item"), "一覧に題が出る")
    pg.screenshot(path=os.path.join(SHOTS, "memo_list.png"))
    pg.reload()
    pg.wait_for_timeout(500)
    check("（1件）" in pg.inner_text(".home-memo"), "再読み込み後もホームに件数が出る")
    pg.click(".home-memo")
    pg.wait_for_timeout(300)
    check(pg.locator(".memo-item").count() == 1, "再読み込みしても残っている")

    section("4. 開き直して書き換える")
    pg.click(".memo-item")
    pg.wait_for_timeout(200)
    check(pg.input_value("#memoText") == BODY, "本文がそのまま入る（改行も保つ）")
    check(pg.is_visible("#memoDeleteBtn"), "既存のメモには削除ボタンが出る")
    pg.fill("#memoTitle", "フィラーの狙い方（ゴースト）")
    pg.click("#memoSaveBtn")
    pg.wait_for_timeout(300)
    saved = pg.evaluate(READ)
    check(len(saved) == 1 and saved[0]["title"] == "フィラーの狙い方（ゴースト）", "上書きで増えない・題が変わる", saved)

    pg.click("#memoNewBtn")
    pg.fill("#memoText", "題なしのメモ\n二行目")
    pg.click("#memoSaveBtn")
    pg.wait_for_timeout(300)
    saved = pg.evaluate(READ)
    check(len(saved) == 2, "2件目が増える")
    check(any(m["title"] == "題なしのメモ" for m in saved), "題が空なら本文の1行目が題になる", [m["title"] for m in saved])
    check(pg.locator(".memo-item").count() == 2, "一覧に2件")

    section("5. 保存せず戻ると確認が出る")
    pg.click(".memo-item >> nth=0")
    pg.wait_for_timeout(200)
    pg.fill("#memoText", "書きかけ")
    dlg.update(answer="dismiss", seen=[])
    pg.click("#memoBackBtn")
    pg.wait_for_timeout(200)
    msgs = list(dlg["seen"])
    check(len(msgs) == 1 and "保存していません" in msgs[0], "確認が出る", msgs)
    check(pg.is_visible("#memoEditView"), "取り消すと編集欄にとどまる")
    dlg.update(answer="accept", seen=[])
    pg.click("#memoBackBtn")
    pg.wait_for_timeout(200)
    check(pg.is_visible("#memoListView"), "承知すると一覧にもどる")
    check(all(m["body"] != "書きかけ" for m in pg.evaluate(READ)), "書きかけは保存されていない")
    pg.click(".memo-item >> nth=0")
    pg.wait_for_timeout(200)
    dlg.update(answer="accept", seen=[])
    pg.click("#memoBackBtn")
    pg.wait_for_timeout(200)
    check(len(dlg["seen"]) == 0 and pg.is_visible("#memoListView"), "変更が無ければ確認なしで戻る", dlg["seen"])

    section("6. 削除")
    pg.click(".memo-item >> nth=0")
    pg.wait_for_timeout(200)
    dlg.update(answer="dismiss", seen=[])
    pg.click("#memoDeleteBtn")
    pg.wait_for_timeout(200)
    check(len(dlg["seen"]) == 1 and "削除します" in dlg["seen"][0], "削除の確認が出る", dlg["seen"])
    check(pg.is_visible("#memoEditView"), "取り消すと編集欄にとどまる")
    check(len([m for m in pg.evaluate(READ) if not m.get("deletedAt")]) == 2, "取り消すと2件のまま")
    dlg.update(answer="accept", seen=[])
    pg.click("#memoDeleteBtn")
    pg.wait_for_timeout(300)
    check(pg.locator(".memo-item").count() == 1, "削除すると一覧が1件になる")
    check(pg.is_visible("#memoListView"), "削除すると一覧にもどる")

    section("7. 他の記録に触らない")
    after_keys = pg.evaluate("() => Object.keys(localStorage).filter(k => k !== 'pool_practice_memos').sort().join('|') + '#' + localStorage.getItem('pool_layouts')")
    check(before_keys == after_keys, "試合・配置など他の保存は変わらない")

    section("8. 見た目とエラー")
    for w, h in ((320, 568), (375, 667), (768, 1024)):
        pg.set_viewport_size({"width": w, "height": h})
        pg.wait_for_timeout(150)
        ov = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(ov <= 0, "一覧が横にはみ出さない %dpx" % w, ov)
        pg.click(".memo-item >> nth=0")
        pg.wait_for_timeout(150)
        ov = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(ov <= 0, "編集欄が横にはみ出さない %dpx" % w, ov)
        pg.click("#memoBackBtn")
        pg.wait_for_timeout(100)

    real = [e for e in errs if "favicon" not in e.lower()]
    check(len(real) == 0, "JavaScriptエラーが出ていない", real[:3])
    b.close()

print("\n" + "=" * 44)
ok = sum(1 for r in results if r[0])
ng = len(results) - ok
print("成功: %d / 失敗: %d" % (ok, ng))
if ng:
    print("\n【失敗した項目】")
    for good, label, detail in results:
        if not good:
            print("  - " + label + (("  -> " + str(detail)) if detail else ""))
    sys.exit(1)
else:
    print("すべて成功")
