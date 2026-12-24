/**
 * store.js — localStorage 永続化
 *
 * Phase2でサーバー移行できるよう、キー名は将来のテーブル名に合わせる。
 * 一覧表示で全試合をパースしないよう、索引と本体を分けて保存する。
 */

const STORE = (function () {
  const KEY_INDEX = "pool_matches_index"; // 軽量メタのみ
  const KEY_MATCH = "pool_match_"; // + id
  const KEY_PLAYERS = "pool_players";
  const KEY_SETTINGS = "pool_settings";
  const KEY_LAYOUTS = "pool_layouts"; // 練習配置
  const KEY_MONEY = "pool_money_results"; // 5-9 / 5-10 の結果
  const KEY_MEMOS = "pool_practice_memos"; // 練習メモ（2026-12-25）

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      console.warn("読み込みに失敗しました: " + key, e);
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      // 容量超過が主な原因。呼び出し側でユーザーに知らせる
      console.error("保存に失敗しました: " + key, e);
      return false;
    }
  }

  /** 試合の索引（新しい順） */
  function listMatches() {
    const idx = readJSON(KEY_INDEX, []);
    return idx.filter(function (m) {
      return !m.deletedAt;
    });
  }

  function indexEntry(match) {
    const g = GAMES[match.gameId];
    const res = match.result || null;
    const per = (res && res.perSide) || {};
    const meta = (match.goal && match.goal.meta) || {};
    return {
      id: match.id,
      gameId: match.gameId,
      gameLabel: g ? g.label : match.gameId,
      names: { A: match.sides[0].name, B: match.sides[1].name },
      // 履歴の絞り込み（対戦相手）と成績の突き合わせに使う
      playerIds: {
        A: match.sides[0].playerIds || [],
        B: match.sides[1].playerIds || [],
      },
      // 名前を入れずに始めた側。成績には数えない
      guest: { A: !!match.sides[0].guest, B: !!match.sides[1].guest },
      createdAt: match.createdAt,
      updatedAt: match.updatedAt,
      // 履歴に開始と終了の時刻を出すため（本人の指示 2026-08-21）
      endedAt: res ? (res.endedAt || match.updatedAt) : null,
      finished: !!res,
      winner: res ? res.winner : null,
      scores: res ? res.scores : null,
      racks: res ? res.racks : null,
      // イニングを数えると決めた試合か（本人の指示 2026-08-21）。
      // 古い記録には印が無いので、無ければ数えた扱いにする
      countInnings: !(match.options && match.options.countInnings === false),
      // 履歴と成績で使う。試合を1件ずつ開かずに読めるよう索引に持たせる
      // 画面に出すのは「何イニング戦ったか」。古い記録には無いので、
      // 無ければ完了イニング数 +1 で補う。
      // 「数えない」を選んだ試合は null にして履歴にも出さない
      innings: res && !(match.options && match.options.countInnings === false)
        ? (res.inningsPlayed != null ? res.inningsPlayed : (res.innings || 0) + 1)
        : null,
      safety: res
        ? { A: (per.A && per.A.safety) || 0, B: (per.B && per.B.safety) || 0 }
        : null,
      masuwari: res
        ? { A: (per.A && per.A.masuwari) || 0, B: (per.B && per.B.masuwari) || 0 }
        : null,
      // ボウラードのストライク／スペア／ミス。履歴で試合を開かずに読めるようにする
      bowlard: res ? (res.bowlard || null) : null,
      // JPAはスキルレベルとチームポイントを履歴に出す
      skillLevel: meta.skillLevel || null,
      jpa: res ? (res.jpa || null) : null,
      note: match.note || "",
      deletedAt: match.deletedAt || null,
    };
  }

  function saveMatch(match) {
    const okBody = writeJSON(KEY_MATCH + match.id, match);
    if (!okBody) return false;

    const idx = readJSON(KEY_INDEX, []);
    const entry = indexEntry(match);
    const at = idx.findIndex(function (e) {
      return e.id === match.id;
    });
    if (at >= 0) idx[at] = entry;
    else idx.unshift(entry);
    return writeJSON(KEY_INDEX, idx);
  }

  function loadMatch(id) {
    return readJSON(KEY_MATCH + id, null);
  }

  /**
   * 削除の印を立てる（論理削除）。
   *
   * 本体を即座に消さないのは「うっかり消した」を取り戻せる余地のため。
   * 実際に消えるのは STORE.compact()（＝purgeDeleted）を通したとき。
   * 元はサーバー同期のために残していたが、そのサーバーは無い
   * （本人の確認 2026-08-22）。
   */
  function deleteMatch(id) {
    const m = loadMatch(id);
    if (m) {
      m.deletedAt = new Date().toISOString();
      writeJSON(KEY_MATCH + id, m);
    }
    const idx = readJSON(KEY_INDEX, []);
    const at = idx.findIndex(function (e) {
      return e.id === id;
    });
    if (at >= 0) {
      idx[at].deletedAt = new Date().toISOString();
      writeJSON(KEY_INDEX, idx);
    }
    return true;
  }

  /**
   * 試合のメモを書き換える。
   *
   * 本体と一覧（インデックス）の両方を更新する。
   * 一覧にも持たせておくと、履歴を開くたびに全試合を読み込まずに済む。
   */
  function setMatchNote(id, note) {
    const text = String(note == null ? "" : note);
    const m = loadMatch(id);
    if (!m) return false;
    m.note = text;
    m.updatedAt = new Date().toISOString();
    if (!writeJSON(KEY_MATCH + id, m)) return false;

    const idx = readJSON(KEY_INDEX, []);
    const at = idx.findIndex(function (e) { return e.id === id; });
    if (at >= 0) {
      idx[at].note = text;
      idx[at].updatedAt = m.updatedAt;
      writeJSON(KEY_INDEX, idx);
    }
    return true;
  }

  /** 進行中の試合（未確定のもの）を1件返す */
  function findOngoing() {
    const idx = listMatches();
    for (let i = 0; i < idx.length; i++) {
      if (!idx[i].finished) {
        const m = loadMatch(idx[i].id);
        if (m && !m.result) return m;
      }
    }
    return null;
  }

  /* ============================================================
   * スコア表（終わった試合を、あとから表として見る）
   *
   * 試合中の表（ui_sheet.js）は1球ごとのイベント列から組み立てているが、
   *   ・終わった試合を開く道が要る（本人の指示 2026-08-22）
   *   ・古い試合はイベント列を間引いて容量を減らす予定
   * の2つの理由で、確定時に result.sheet として最小限を保存する。
   * ここはその読み出しと、既存の記録を1回だけ埋める移行を持つ。
   * ============================================================ */

  /** 設定に置く移行済みの印。二度と全試合を読み直さないため */
  const SHEET_MIGRATION_FLAG = "sheetDataMigratedAt";

  /**
   * 終わった試合のスコア表データを1件ぶん返す。
   * 画面側はこれだけを見れば表を描ける。
   *
   * @param {string|object} idOrMatch 試合ID（保存済みの試合オブジェクトでも可）
   * @returns {object} kind は "bowlard" | "jpa" | null
   */
  function sheetOf(idOrMatch) {
    const m = typeof idOrMatch === "string" ? loadMatch(idOrMatch) : idOrMatch;
    if (!m) return { kind: null, matchId: idOrMatch || null, reason: "notFound" };

    let kind = null;
    try {
      kind = sheetKindOf(m);
    } catch (e) {
      kind = null;
    }
    const g = GAMES[m.gameId];
    const base = {
      matchId: m.id,
      gameId: m.gameId,
      gameLabel: g ? g.label : m.gameId,
      finished: !!m.result,
      endedAt: (m.result && m.result.endedAt) || null,
    };
    if (!kind) return Object.assign({ kind: null, reason: "noSheet" }, base);

    // 保存済みのデータを優先し、無ければイベント列から作る（古い記録の保険）
    let data = (m.result && m.result.sheet) || null;
    if (!data) {
      try {
        data = buildSheetData(m);
      } catch (e) {
        data = null;
      }
    }
    if (!data) return Object.assign({ kind: null, reason: "noData" }, base);

    try {
      // エンジンが返すのは短い記号（b / j）。画面に渡す名前はここで付ける
      return kind === "b"
        ? bowlardSheet(m, data, base)
        : jpaSheet(m, data, base);
    } catch (e) {
      console.warn("スコア表を組み立てられませんでした: " + m.id, e);
      return Object.assign({ kind: null, reason: "broken" }, base);
    }
  }

  function bowlardSheet(m, data, base) {
    const r = resolveGame(m.gameId);
    const cfg = { frames: r.scoring.frames, pinsPerFrame: r.scoring.pinsPerFrame };
    const throws = data.t || [];
    const sc = buildBowlardScore(throws, cfg);
    return Object.assign({
      kind: "bowlard",
      name: m.sides && m.sides[0] ? m.sides[0].name : "",
      cfg: cfg,
      throws: throws,
      frames: sc.frames,
      total: sc.total,
      complete: sc.complete,
      tally: (m.result && m.result.bowlard) || null,
    }, base);
  }

  function jpaSheet(m, data, base) {
    const g = GAMES[m.gameId];
    const series = jpaSeriesFromSheet(data);
    const goal = m.goal || {};
    const meta = goal.meta || {};
    const res = m.result || null;
    const per = (res && res.perSide) || null;

    // イニングと無効球。終わっていれば結果から、途中ならイベント列から読む
    let innings = null;
    let dead = 0;
    if (res) {
      innings = res.inningsPlayed != null ? res.inningsPlayed : (res.innings || 0) + 1;
      dead = ((per && per.A && per.A.deadBalls) || 0)
        + ((per && per.B && per.B.deadBalls) || 0);
    } else if (m.events && m.events.length) {
      const st = reduceMatch(m);
      innings = st.innings + 1;
      dead = (st.stats.A.deadBalls || 0) + (st.stats.B.deadBalls || 0);
    }

    return Object.assign({
      kind: "jpa",
      doubles: !!(g && g.playersPerSide === 2),
      names: {
        A: m.sides && m.sides[0] ? m.sides[0].name : "",
        B: m.sides && m.sides[1] ? m.sides[1].name : "",
      },
      targets: {
        A: (goal.targets && goal.targets.A) != null ? goal.targets.A : null,
        B: (goal.targets && goal.targets.B) != null ? goal.targets.B : null,
      },
      skillLevel: meta.skillLevel || null,
      series: series,
      got: { A: series.A.length, B: series.B.length },
      lastRack: data.lr || 1,
      innings: innings,
      deadBalls: dead,
      // ラックごとの無効球（本人の指示 2026-08-22）。
      // 2026-08-22 より前の記録には入っていないので、そのときは空になる
      rackDead: series.rackDead || [],
      winner: res ? res.winner : null,
      teamPoints: (res && res.jpa && res.jpa.teamPoints) || null,
    }, base);
  }

  /**
   * 終わっている試合のうち、スコア表データを持っていないものを埋める。
   *
   * イベント列がまだ残っているうちに走らせること（間引きより先）。
   * 一度走ったら設定に印を残し、二度と全件を読み直さない。
   *
   * @param {boolean} force 印があってももう一度走らせる
   * @returns {{ran:boolean, scanned:number, filled:number, skipped:number}}
   */
  function migrateSheetData(force) {
    const s = getSettings() || {};
    if (!force && s[SHEET_MIGRATION_FLAG]) {
      return { ran: false, scanned: 0, filled: 0, skipped: 0 };
    }
    let scanned = 0;
    let filled = 0;
    let skipped = 0;
    // 消した試合も対象にする（イベント列は間引きで消えるため、
    // 復元できる形をいま作っておく）
    const idx = readJSON(KEY_INDEX, []);
    idx.forEach(function (e) {
      if (!e || !e.id || !e.finished) return;
      scanned++;
      try {
        const m = loadMatch(e.id);
        if (!m || !m.result) return;
        if (m.result.sheet) return; // すでに入っている
        if (!sheetKindOf(m)) return; // スコア表の無い種目
        const data = buildSheetData(m);
        if (!data) { skipped++; return; }
        m.result.sheet = data;
        // 索引には持たない値なので本体だけ書き戻す
        if (writeJSON(KEY_MATCH + m.id, m)) filled++;
        else skipped++;
      } catch (err) {
        skipped++; // 壊れている記録で止まらない
      }
    });
    s[SHEET_MIGRATION_FLAG] = new Date().toISOString();
    saveSettings(s);
    return { ran: true, scanned: scanned, filled: filled, skipped: skipped };
  }

  /* ---- 練習配置 ----
   * 台の上の球の並びを保存して、あとで同じ配置を作り直せるようにする。
   * ドリル練習で「前回と同じ配置からやる」ために使う。
   * 試合の記録とは無関係なので、別のキーで持つ。
   */

  function listLayouts() {
    const all = readJSON(KEY_LAYOUTS, []);
    return all
      .filter(function (l) { return !l.deletedAt; })
      .sort(function (a, b) {
        return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      });
  }

  function saveLayout(layout) {
    const all = readJSON(KEY_LAYOUTS, []);
    const now = new Date().toISOString();
    const item = {
      id: layout.id || ("L_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      name: String(layout.name || "名前なし"),
      // balls: [{ n: 球番号(0=手玉), x: 0〜1, y: 0〜1 }]
      // 位置は台の大きさに対する割合で持つ。画面の大きさが変わっても再現できる
      balls: (layout.balls || []).map(function (b) {
        return { n: b.n, x: Math.max(0, Math.min(1, b.x)), y: Math.max(0, Math.min(1, b.y)) };
      }),
      // lines: [{ x1, y1, x2, y2 }] 球の軌道を示す直線。位置は球と同じ割合で持つ。
      // 線を入れる前に保存した配置には無いので、読むときは空として扱う
      lines: (layout.lines || []).map(function (l) {
        const c = function (v) { return Math.max(0, Math.min(1, Number(v) || 0)); };
        return { x1: c(l.x1), y1: c(l.y1), x2: c(l.x2), y2: c(l.y2) };
      }),
      // strokes: [{ pts: [{x, y}, ...] }] 指でなぞった通りの線。
      // 直線と同じく割合で持つ。無い配置は空として扱う
      strokes: (layout.strokes || []).map(function (t) {
        const c = function (v) { return Math.max(0, Math.min(1, Number(v) || 0)); };
        return {
          pts: (t.pts || []).map(function (q) { return { x: c(q.x), y: c(q.y) }; }),
        };
      }),
      note: String(layout.note || ""),
      createdAt: layout.createdAt || now,
      updatedAt: now,
    };
    const at = all.findIndex(function (l) { return l.id === item.id; });
    if (at >= 0) all[at] = item;
    else all.unshift(item);
    return writeJSON(KEY_LAYOUTS, all) ? item : null;
  }

  function loadLayout(id) {
    const all = readJSON(KEY_LAYOUTS, []);
    return all.find(function (l) { return l.id === id && !l.deletedAt; }) || null;
  }

  function deleteLayout(id) {
    const all = readJSON(KEY_LAYOUTS, []);
    const at = all.findIndex(function (l) { return l.id === id; });
    if (at < 0) return false;
    all[at].deletedAt = new Date().toISOString();
    return writeJSON(KEY_LAYOUTS, all);
  }

  /* ---- 練習メモ ----
   * 動画で見たコツや、練習で気づいたことを文章で残す。
   * 球の配置（練習配置）や試合の記録とは無関係なので、別のキーで持つ。
   * 消したメモは deletedAt を付けて残す（練習配置と同じ作り）。
   */

  const MEMO_TITLE_MAX = 80;
  const MEMO_BODY_MAX = 5000;
  const MEMO_SOURCE_MAX = 300;

  function listMemos() {
    return readJSON(KEY_MEMOS, [])
      .filter(function (m) { return !m.deletedAt; })
      .sort(function (a, b) {
        return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      });
  }

  function loadMemo(id) {
    return readJSON(KEY_MEMOS, []).find(function (m) {
      return m.id === id && !m.deletedAt;
    }) || null;
  }

  /**
   * メモを保存する。id があれば上書き、無ければ新規。
   * 題も本文も空のときは保存しない（null を返す）。
   */
  function saveMemo(memo) {
    const title = String(memo.title || "").trim().slice(0, MEMO_TITLE_MAX);
    const body = String(memo.body || "").trim().slice(0, MEMO_BODY_MAX);
    if (!title && !body) return null;
    const all = readJSON(KEY_MEMOS, []);
    const now = new Date().toISOString();
    const at = all.findIndex(function (m) { return m.id === memo.id; });
    const item = {
      id: memo.id || ("M_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      title: title || body.split(String.fromCharCode(10))[0].slice(0, 30),
      body: body,
      // 出どころ（動画のURLなど）。任意
      source: String(memo.source || "").trim().slice(0, MEMO_SOURCE_MAX),
      createdAt: at >= 0 ? (all[at].createdAt || now) : now,
      updatedAt: now,
    };
    if (at >= 0) all[at] = item;
    else all.unshift(item);
    return writeJSON(KEY_MEMOS, all) ? item : null;
  }

  function deleteMemo(id) {
    const all = readJSON(KEY_MEMOS, []);
    const at = all.findIndex(function (m) { return m.id === id; });
    if (at < 0) return false;
    all[at].deletedAt = new Date().toISOString();
    return writeJSON(KEY_MEMOS, all);
  }

  /* ---- 5-9 / 5-10 の結果 ---- */
  /*
   * 5-9系は3人以上で遊ぶゲームで、A/B2サイド前提の試合記録には収まらない。
   * 記録するのは「その試合の最終結果だけ」（本人の指示 2026-08-20）なので、
   * 1球ずつの記録は保存せず、参加者と最終得点だけを別の場所に置く。
   */

  /** 新しい順に返す */
  function listMoneyResults() {
    return readJSON(KEY_MONEY, []).filter(function (m) { return !m.deletedAt; });
  }

  /**
   * @param {{gameId:string, gameLabel:string, players:Array<{name:string, score:number,
   *          handicapBalls:number[]}>, racks:number}} rec
   */
  function saveMoneyResult(rec) {
    const all = readJSON(KEY_MONEY, []);
    const now = new Date().toISOString();
    const item = {
      id: rec.id || ("M_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      gameId: rec.gameId,
      gameLabel: rec.gameLabel,
      // 順位が読めるよう、得点の高い順に並べて持つ
      players: (rec.players || [])
        .map(function (p) {
          return {
            name: String(p.name || ""),
            score: Number(p.score) || 0,
            handicapBalls: p.handicapBalls || [],
            // 種目別の成績で使う（本人の指示 2026-08-21）。
            // 古い記録には無いので、読むときは 0 として扱う
            masuwari: Number(p.masuwari) || 0,
            breakAce: Number(p.breakAce) || 0,
            maxRun: Number(p.maxRun) || 0,
            // 1ラック内の最大得点（本人の指示 2026-08-22）。
            // ここだけは 0 に丸めず null を残す。0点は「1ラックも取れなかった」、
            // null は「この項目を記録していなかった古い試合」で意味が違う
            maxRackScore: (p.maxRackScore === null || p.maxRackScore === undefined)
              ? null : Number(p.maxRackScore),
          };
        })
        .sort(function (a, b) { return b.score - a.score; }),
      racks: Number(rec.racks) || 0,
      createdAt: rec.createdAt || now,
      endedAt: now,
      deletedAt: null,
    };
    const at = all.findIndex(function (m) { return m.id === item.id; });
    if (at >= 0) all[at] = item;
    else all.unshift(item);
    return writeJSON(KEY_MONEY, all) ? item : null;
  }

  function deleteMoneyResult(id) {
    const all = readJSON(KEY_MONEY, []);
    const at = all.findIndex(function (m) { return m.id === id; });
    if (at < 0) return false;
    all[at].deletedAt = new Date().toISOString();
    return writeJSON(KEY_MONEY, all);
  }

  /* ---- プレーヤー ---- */
  function listPlayers() {
    return readJSON(KEY_PLAYERS, []);
  }

  /**
   * プレーヤーを登録する（同名があればそれを返す）。
   * skill は JPA のスキルレベル。{ nine: 1..9, eight: 2..7 } の形で持つ。
   * 種目ごとに別の表を使うため、9ボールと8ボールで別々に保持する。
   */
  function upsertPlayer(name, skill, meta) {
    const trimmed = (name || "").trim();
    if (!trimmed) return null;
    const players = listPlayers();
    const found = players.find(function (p) {
      return p.name === trimmed;
    });
    const cls = meta ? pickClass(meta.cls) : null;
    const shop = meta ? pickShop(meta.shop) : null;
    if (found) {
      // 既存の人にスキルレベル・クラスだけ後から付けられるようにする。
      // 渡されなかった値は消さない
      let touched = false;
      if (skill) {
        found.skill = Object.assign({}, found.skill, pickSkill(skill));
        touched = true;
      }
      if (cls) { found.cls = cls; touched = true; }
      if (shop) { found.shop = shop; touched = true; }
      if (touched) writeJSON(KEY_PLAYERS, players);
      return found;
    }
    const p = {
      id: "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: trimmed,
      skill: pickSkill(skill),
    };
    // クラス・所属店舗は任意。未設定のときはキーごと持たせない
    if (cls) p.cls = cls;
    if (shop) p.shop = shop;
    players.push(p);
    writeJSON(KEY_PLAYERS, players);
    return p;
  }

  /**
   * 選手のクラス（本人の指示 2026-08-21）。
   * 上から順に強くなる。一般種目で使い、JPAの試合ではスキルレベルだけを出す。
   */
  const PLAYER_CLASSES = ["Be", "C", "B", "A", "SA", "P"];

  /** クラスの表示名（一覧の説明に使う） */
  const CLASS_LABELS = {
    Be: "ビギナー",
    C: "C級",
    B: "B級",
    A: "A級",
    SA: "SA級",
    P: "プロ",
  };

  /** 決めた6種類のどれかに絞る。それ以外・未指定は null（＝未設定） */
  function pickClass(value) {
    const v = (value === null || value === undefined) ? "" : String(value).trim();
    return PLAYER_CLASSES.indexOf(v) >= 0 ? v : null;
  }

  /** 所属店舗。空文字は「未設定」として持たせない */
  function pickShop(value) {
    const v = (value === null || value === undefined) ? "" : String(value).trim();
    return v ? v.slice(0, 40) : null;
  }

  /** スキルレベルを範囲内の整数だけに絞る（範囲外・未指定は持たせない） */
  function pickSkill(skill) {
    const out = {};
    if (!skill) return out;
    const nine = parseInt(skill.nine, 10);
    const eight = parseInt(skill.eight, 10);
    if (!isNaN(nine) && nine >= 1 && nine <= 9) out.nine = nine;
    if (!isNaN(eight) && eight >= 2 && eight <= 7) out.eight = eight;
    return out;
  }

  /**
   * プレーヤーのスキルレベルを更新する。
   * 値に null を渡した種目は「未設定」に戻す（キーごと消す）。
   * 渡さなかった種目の値はそのまま残す。
   */
  function setPlayerSkill(id, skill) {
    const players = listPlayers();
    const p = players.find(function (x) { return x.id === id; });
    if (!p) return false;
    const next = Object.assign({}, p.skill);
    ["nine", "eight"].forEach(function (k) {
      if (!skill || !(k in skill)) return;
      if (skill[k] === null) delete next[k];
      else {
        const only = pickSkill_one(k, skill[k]);
        if (only !== null) next[k] = only;
      }
    });
    p.skill = next;
    return writeJSON(KEY_PLAYERS, players);
  }

  /** 1種目ぶんのスキルレベルを検証する。範囲外は null */
  function pickSkill_one(kind, value) {
    const v = parseInt(value, 10);
    if (isNaN(v)) return null;
    if (kind === "nine") return v >= 1 && v <= 9 ? v : null;
    if (kind === "eight") return v >= 2 && v <= 7 ? v : null;
    return null;
  }

  /**
   * プロフィール（名前・クラス・所属店舗）をまとめて更新する。
   *
   * 渡さなかった項目はそのまま残す。
   * クラス・所属店舗に null を渡すと「未設定」に戻す（キーごと消す）。
   * 名前は空にできない（空を渡したときは変えない）。
   */
  function setPlayerProfile(id, profile) {
    const players = listPlayers();
    const p = players.find(function (x) { return x.id === id; });
    if (!p || !profile) return false;

    if ("name" in profile) {
      const nm = (profile.name || "").trim();
      if (nm) p.name = nm;
    }
    if ("cls" in profile) {
      const c = pickClass(profile.cls);
      if (c) p.cls = c;
      else delete p.cls;
    }
    if ("shop" in profile) {
      const sh = pickShop(profile.shop);
      if (sh) p.shop = sh;
      else delete p.shop;
    }
    return writeJSON(KEY_PLAYERS, players);
  }

  /** 名前からクラスを引く（履歴・成績で名前の横に出すため）。無ければ null */
  function classOfName(name) {
    const p = findPlayerByName(name);
    return p && p.cls ? p.cls : null;
  }

  /** プレーヤーをIDで引く */
  function findPlayerById(id) {
    return listPlayers().find(function (p) { return p.id === id; }) || null;
  }

  /**
   * この人を試合で使ったことを記録する（一覧の「最近」の並び替えに使う）。
   * 試合を開始したときに呼ぶ。
   */
  function touchPlayer(id, at) {
    const players = listPlayers();
    const p = players.find(function (x) { return x.id === id; });
    if (!p) return false;
    p.lastUsedAt = (at || new Date()).toISOString();
    p.useCount = (p.useCount || 0) + 1;
    return writeJSON(KEY_PLAYERS, players);
  }

  /** 登録済みプレーヤーを名前で引く */
  function findPlayerByName(name) {
    const t = (name || "").trim();
    if (!t) return null;
    return listPlayers().find(function (p) { return p.name === t; }) || null;
  }

  /** プレーヤーを削除する（過去の試合記録は消さない） */
  function deletePlayer(id) {
    const players = listPlayers().filter(function (p) { return p.id !== id; });
    // 自分を消したら設定側の指定も外す（消えた人を指したままにしない）
    const s = getSettings() || {};
    if (s.selfPlayerId === id) {
      delete s.selfPlayerId;
      saveSettings(s);
    }
    return writeJSON(KEY_PLAYERS, players);
  }

  /** プレーヤー名を変更する */
  function renamePlayer(id, newName) {
    const t = (newName || "").trim();
    if (!t) return false;
    const players = listPlayers();
    const p = players.find(function (x) { return x.id === id; });
    if (!p) return false;
    p.name = t;
    return writeJSON(KEY_PLAYERS, players);
  }

  /**
   * プレーヤー別のスタッツを集計する。
   *
   * 集計対象は「確定した試合」かつ「playerIds にそのプレーヤーが入っているもの」。
   * 名前だけ入力された過去の試合は含めない（本人の指示による）。
   */
  function playerStats(playerId) {
    const out = {
      matches: 0, wins: 0, losses: 0,
      racks: 0, rackWins: 0,
      masuwari: 0, breakAce: 0, safety: 0, fouls: 0,
      breaks: 0, breakWins: 0,
      innings: 0, score: 0,
      // JPAのチームポイント（9ボールは早見表、8ボールは3-0/2-1/2-0）
      jpaPoints: 0, jpaMatches: 0,
      shotClockMatches: 0, shotClockShots: 0, shotClockTotalSec: 0,
      shotClockViolations: 0, shotClockExtensions: 0,
      byGame: {},
      opponents: {},
      // 一般種目とJPAは点の付け方も勝ち方も違うので、勝敗を分けて数える
      // （本人の指示 2026-08-21）
      general: { matches: 0, wins: 0, losses: 0 },
      jpa: { matches: 0, wins: 0, losses: 0 },
      // ダブルスで組んだ相手ごとの成績
      partners: {},
    };

    listMatches().forEach(function (idx) {
      if (!idx.finished) return;
      const m = loadMatch(idx.id);
      if (!m || !m.result) return;

      // どちら側のプレーヤーか
      let side = null;
      if (m.sides[0].playerIds && m.sides[0].playerIds.indexOf(playerId) >= 0) side = "A";
      else if (m.sides[1].playerIds && m.sides[1].playerIds.indexOf(playerId) >= 0) side = "B";
      if (!side) return;

      const opp = side === "A" ? "B" : "A";
      const r = m.result;
      const st = r.perSide && r.perSide[side] ? r.perSide[side] : {};

      out.matches++;
      if (r.winner === side) out.wins++;
      else if (r.winner) out.losses++;

      // 一般種目とJPAの内訳。種目IDの頭が jpa_ のものをJPAとして数える
      const bucket = /^jpa_/.test(m.gameId) ? out.jpa : out.general;
      bucket.matches++;
      if (r.winner === side) bucket.wins++;
      else if (r.winner) bucket.losses++;

      // ダブルスで組んだ相手（自分と同じ側の、自分以外の人）
      const mine = m.sides[side === "A" ? 0 : 1];
      const memberNames = mine.members || [];
      (mine.playerIds || []).forEach(function (pid, i) {
        if (pid === playerId) return;
        const nm = memberNames[i] || (findPlayerById(pid) || {}).name;
        if (!nm) return;
        const pt = out.partners[nm]
          || { matches: 0, wins: 0, losses: 0, masuwari: 0, breaks: 0, last: "" };
        pt.matches++;
        if (r.winner === side) pt.wins++;
        else if (r.winner) pt.losses++;
        // マスワリは「その人と組んだ試合での自分のマスワリ」（本人の指示 2026-08-21）。
        // 率の分母は他の画面と同じく、自分がブレイクした回数
        pt.masuwari += st.masuwari || 0;
        pt.breaks += st.breaks || 0;
        // 直近5人を出すために、いつ組んだかを持つ
        const at = idx.createdAt || m.createdAt || "";
        if (at > pt.last) pt.last = at;
        out.partners[nm] = pt;
      });

      out.racks += (r.racks ? r.racks.A + r.racks.B : 0);
      out.rackWins += (r.racks ? r.racks[side] : 0);
      out.score += (r.scores ? r.scores[side] : 0);
      // 「数えない」を選んだ試合はイニングの合計に入れない（本人の指示 2026-08-21）
      if (!(m.options && m.options.countInnings === false)) {
        out.innings += r.inningsPlayed != null ? r.inningsPlayed : (r.innings || 0) + 1;
      }

      ["masuwari", "breakAce", "safety", "fouls", "breaks", "breakWins",
       "shotClockViolations", "shotClockExtensions"].forEach(function (k) {
        out[k] += st[k] || 0;
      });

      // ショットクロックの平均タイム（使った試合のみ）
      if (st.shotClockShots) {
        out.shotClockMatches++;
        out.shotClockShots += st.shotClockShots;
        out.shotClockTotalSec += st.shotClockTotalSec || 0;
      }

      // JPAのチームポイント
      if (r.jpa && r.jpa.teamPoints && r.jpa.teamPoints[side] !== undefined) {
        out.jpaPoints += r.jpa.teamPoints[side];
        out.jpaMatches++;
      }

      // 種目別
      const g = out.byGame[m.gameId] || { label: idx.gameLabel, matches: 0, wins: 0 };
      g.matches++;
      if (r.winner === side) g.wins++;
      out.byGame[m.gameId] = g;

      // 対戦相手別
      const oppName = m.sides[opp === "A" ? 0 : 1].name;
      const o = out.opponents[oppName] || { matches: 0, wins: 0, losses: 0, last: "" };
      o.matches++;
      if (r.winner === side) o.wins++;
      else if (r.winner) o.losses++;
      // 直近5人を出すために、いつ当たったかを持つ
      const oppAt = idx.createdAt || m.createdAt || "";
      if (oppAt > o.last) o.last = oppAt;
      out.opponents[oppName] = o;
    });

    out.winRate = out.matches ? out.wins / out.matches : null;
    out.general.winRate = out.general.matches
      ? out.general.wins / out.general.matches : null;
    out.jpa.winRate = out.jpa.matches ? out.jpa.wins / out.jpa.matches : null;
    Object.keys(out.partners).forEach(function (k) {
      const pt = out.partners[k];
      pt.winRate = pt.matches ? pt.wins / pt.matches : null;
      pt.masuwariRate = pt.breaks ? pt.masuwari / pt.breaks : null;
    });
    Object.keys(out.opponents).forEach(function (k) {
      const o = out.opponents[k];
      o.winRate = o.matches ? o.wins / o.matches : null;
    });
    out.rackWinRate = out.racks ? out.rackWins / out.racks : null;
    out.masuwariRate = out.breaks ? out.masuwari / out.breaks : null;
    out.avgShotSec = out.shotClockShots ? out.shotClockTotalSec / out.shotClockShots : null;
    return out;
  }

  /**
   * 種目ごとのくわしい成績（本人の指示 2026-08-21）。
   *
   * playerStats は「その人の全体」を出すもので、種目ごとの細かい数字
   * （マスワリ率・ハイラン・相手のスキルレベル別など）は持っていない。
   * 画面に出す形をそのまま作ると集計が散らかるので、ここで一度にまとめる。
   *
   * 返すのは { byGame: { <gameId>: {...} }, byHouse: { <gameId>: {...} } }。
   * ハウスゲーム（5-9 / 5-10 / カイルン）は別の入れ物に保存しているため分けてある。
   */
  function gameDetail(playerId) {
    const me = findPlayerById(playerId);
    const myName = me ? me.name : null;
    const byGame = {};
    const byHouse = {};

    function slot(id, label) {
      if (!byGame[id]) {
        byGame[id] = {
          gameId: id, label: label,
          matches: 0, wins: 0, losses: 0,
          racks: 0, innings: 0,
          // 平均イニング数の分母。「数えない」を選んだ試合のラックは入れない
          inningRacks: 0,
          // 14-1 の「平均得点（1イニングあたり）」に使う（本人の指示 2026-08-22）。
          // イニングを数えた試合ぶんだけを積む。数えない試合の得点まで足すと、
          // 分母に入らない得点が分子にだけ乗って平均が膨らむ
          inningScore: 0,
          safety: 0, masuwari: 0, breakAce: 0, breaks: 0, fouls: 0,
          highRun: 0,
          scMatches: 0, scShots: 0, scSec: 0, scExt: 0,
          jpaMatches: 0, jpaPoints: 0, jpaFull: 0,
          winInnMin: null, winInnMax: null,
          oppSlSum: 0, oppSlCount: 0, bySl: {},
          // 対戦相手のクラス別（本人の指示 2026-08-21・D）。
          // クラスは選手登録の「いまの値」を見る（試合ごとには保存していない）ため、
          // クラスを登録する前の試合は数に入らない
          byClass: {},
          byGoal: {},
          // ローテーションのハイラン（Aは自分のブレイクから、Bは相手のブレイクの次から）
          aHighRun: 0, bHighRun: 0, brokeFirst: 0, oppBrokeFirst: 0,
          // ボウラード。新しい順に積む
          bowlardTotals: [], bwStrike: 0, bwSpare: 0, bwMiss: 0, bwBest: null,
        };
      }
      return byGame[id];
    }

    listMatches().forEach(function (idx) {
      if (!idx.finished) return;
      const m = loadMatch(idx.id);
      if (!m || !m.result) return;

      let side = null;
      if (m.sides[0].playerIds && m.sides[0].playerIds.indexOf(playerId) >= 0) side = "A";
      else if (m.sides[1].playerIds && m.sides[1].playerIds.indexOf(playerId) >= 0) side = "B";
      if (!side) return;
      const opp = side === "A" ? "B" : "A";

      const r = m.result;
      const st = (r.perSide && r.perSide[side]) || {};
      const g = slot(m.gameId, idx.gameLabel);

      g.matches++;
      if (r.winner === side) g.wins++;
      else if (r.winner) g.losses++;

      const racksHere = r.racks ? (r.racks.A + r.racks.B) : 0;
      g.racks += racksHere;
      const inn = r.inningsPlayed != null ? r.inningsPlayed : (r.innings || 0) + 1;
      // 「数えない」を選んだ試合は、イニングもその分母のラック数も入れない
      if (!(m.options && m.options.countInnings === false)) {
        g.innings += inn;
        g.inningRacks += racksHere;
        // 14-1 の平均得点に使う。分母（イニング）と同じ試合の得点だけを足す
        g.inningScore += (r.scores && r.scores[side]) || 0;
      }

      ["safety", "masuwari", "breakAce", "breaks", "fouls"].forEach(function (k) {
        g[k] += st[k] || 0;
      });
      if ((st.highRun || 0) > g.highRun) g.highRun = st.highRun;

      // ショットクロック。使った試合だけ平均に入れる
      if (st.shotClockShots) {
        g.scMatches++;
        g.scShots += st.shotClockShots;
        g.scSec += st.shotClockTotalSec || 0;
      }
      g.scExt += st.shotClockExtensions || 0;

      // JPAのチームポイント。
      // 率は「1試合の満点 × 試合数」に対する割合（本人の指示 2026-08-21）。
      // 例: 5試合して累計73ポイントなら 73 ÷ 100 = 73%
      //   9ボール … 勝者と敗者で合計20ポイント（data/handicap_data.js）
      //   8ボール … 3-0 / 2-1 / 2-0 の3通りなので満点は3
      if (r.jpa && r.jpa.teamPoints && r.jpa.teamPoints[side] !== undefined) {
        g.jpaMatches++;
        g.jpaPoints += r.jpa.teamPoints[side];
        g.jpaFull += m.gameId === "jpa_8ball" ? 3 : 20;
      }

      // あがりまでのイニング数（勝った試合だけ）。
      // 「数えない」を選んだ試合は入れない（本人の指示 2026-08-21）
      if (r.winner === side && !(m.options && m.options.countInnings === false)) {
        if (g.winInnMin === null || inn < g.winInnMin) g.winInnMin = inn;
        if (g.winInnMax === null || inn > g.winInnMax) g.winInnMax = inn;
      }

      // 相手のスキルレベル
      const meta = (m.goal && m.goal.meta) || {};
      const sl = meta.skillLevel ? meta.skillLevel[opp] : null;
      if (sl !== null && sl !== undefined) {
        g.oppSlSum += sl;
        g.oppSlCount++;
        const b = g.bySl[sl] || { matches: 0, wins: 0, losses: 0 };
        b.matches++;
        if (r.winner === side) b.wins++;
        else if (r.winner) b.losses++;
        g.bySl[sl] = b;
      }

      // 対戦相手のクラス別の勝敗（本人の指示 2026-08-21・D）。
      // 相手が2人いるダブルスは、どちらのクラスで数えるか決まらないので入れない
      const oppIds = (m.sides[opp === "A" ? 0 : 1].playerIds) || [];
      if (oppIds.length === 1) {
        const oppPlayer = findPlayerById(oppIds[0]);
        const oppCls = oppPlayer && oppPlayer.cls ? oppPlayer.cls : null;
        if (oppCls) {
          const c = g.byClass[oppCls] || { matches: 0, wins: 0, losses: 0 };
          c.matches++;
          if (r.winner === side) c.wins++;
          else if (r.winner) c.losses++;
          g.byClass[oppCls] = c;
        }
      }

      // 目標点ごとの勝敗（ローテーション）
      const target = (m.goal && m.goal.targets) ? m.goal.targets[side] : null;
      if (target) {
        const t = g.byGoal[target] || { matches: 0, wins: 0, losses: 0 };
        t.matches++;
        if (r.winner === side) t.wins++;
        else if (r.winner) t.losses++;
        g.byGoal[target] = t;
      }

      // ハイラン（ローテーション）。
      // Aハイラン=自分のブレイクから上がりまで撞き切る（相手はバンキングのみ）
      // Bハイラン=相手のブレイクのあと、自分の最初の番で上がりまで撞き切る
      // どちらも「相手が0点」「自分の最高連続得点が目標点以上」で判定できる
      // （2026-08-21に実データで確認済み。新しい記録は要らない）
      const ev0 = (m.events || [])[0];
      const firstSide = (ev0 && ev0.d && ev0.d.firstSide) || "A";
      if (firstSide === side) g.brokeFirst++;
      else g.oppBrokeFirst++;
      if (target && r.winner === side
          && (r.scores ? r.scores[opp] : 1) === 0
          && (st.highRun || 0) >= target) {
        if (firstSide === side) g.aHighRun++;
        else g.bHighRun++;
      }

      // ボウラード（1人でやる種目）
      if (r.bowlard) {
        const tot = r.bowlard.total;
        if (tot !== null && tot !== undefined) {
          g.bowlardTotals.push(tot);
          if (g.bwBest === null || tot > g.bwBest) g.bwBest = tot;
        }
        g.bwStrike += r.bowlard.strike || 0;
        g.bwSpare += r.bowlard.spare || 0;
        g.bwMiss += r.bowlard.miss || 0;
      }
    });

    // ハウスゲーム（5-9 / 5-10 / カイルン）。名前で突き合わせる
    if (myName) {
      listMoneyResults().forEach(function (mr) {
        const mine = (mr.players || []).find(function (x) { return x.name === myName; });
        if (!mine) return;
        const h = byHouse[mr.gameId] || {
          gameId: mr.gameId, label: mr.gameLabel || mr.gameId,
          plays: 0, scores: [], racks: 0,
          masuwari: 0, breakAce: 0, maxRun: null, maxRackScore: null,
        };
        h.plays++;
        // 獲得得点の履歴（新しい順）
        h.scores.push({ at: mr.createdAt, score: mine.score });
        h.racks += Number(mr.racks) || 0;
        // 1ラック内の最大得点（本人の指示 2026-08-22）。
        // 記録していなかった古い試合（null）は数に入れない
        if (mine.maxRackScore !== null && mine.maxRackScore !== undefined) {
          if (h.maxRackScore === null || mine.maxRackScore > h.maxRackScore) {
            h.maxRackScore = mine.maxRackScore;
          }
        }
        h.masuwari += Number(mine.masuwari) || 0;
        h.breakAce += Number(mine.breakAce) || 0;
        if (mine.maxRun !== null && mine.maxRun !== undefined) {
          if (h.maxRun === null || mine.maxRun > h.maxRun) h.maxRun = mine.maxRun;
        }
        byHouse[mr.gameId] = h;
      });
    }

    return { byGame: byGame, byHouse: byHouse };
  }

  /* ---- 「自分」 ---- */
  /*
   * 自分は設定に id を1つ持つ形で覚える。
   * 各プレーヤーに旗を立てる形にすると、旗が2つ立った状態を
   * 作れてしまうため、持てる場所を1か所に絞っている。
   */

  /** 自分として登録されている人。未登録・登録した人が消えていれば null */
  function getSelf() {
    const id = (getSettings() || {}).selfPlayerId;
    if (!id) return null;
    return findPlayerById(id) || null;
  }

  /** 自分の id。登録されていなければ null */
  function getSelfId() {
    const p = getSelf();
    return p ? p.id : null;
  }

  /**
   * 自分を決める。null を渡すと解除する。
   * 自分は1人だけなので、設定を上書きするだけでよい。
   */
  function setSelf(id) {
    const s = getSettings() || {};
    if (!id) delete s.selfPlayerId;
    else s.selfPlayerId = id;
    saveSettings(s);
    return true;
  }

  /** その人が自分か */
  function isSelf(id) {
    return !!id && getSelfId() === id;
  }

  /* ---- 設定 ---- */
  function getSettings() {
    return readJSON(KEY_SETTINGS, {});
  }

  function saveSettings(s) {
    return writeJSON(KEY_SETTINGS, s);
  }

  /* ---- エクスポート / インポート ---- */
  function exportAll() {
    const idx = readJSON(KEY_INDEX, []);
    const matches = idx
      .map(function (e) {
        return loadMatch(e.id);
      })
      .filter(Boolean);
    return {
      format: "pool-score-export",
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      players: listPlayers(),
      matches: matches,
    };
  }

  function importAll(data) {
    if (!data || data.format !== "pool-score-export") {
      throw new Error("このファイルはビリヤードスコアのバックアップではありません。");
    }
    const matches = data.matches || [];
    let added = 0;
    matches.forEach(function (m) {
      if (!m || !m.id) return;
      if (loadMatch(m.id)) return; // 既存はスキップ（IDが衝突しない設計）
      if (saveMatch(m)) added++;
    });
    if (data.players) {
      const cur = listPlayers();
      data.players.forEach(function (p) {
        if (!cur.find(function (c) { return c.name === p.name; })) cur.push(p);
      });
      writeJSON(KEY_PLAYERS, cur);
    }
    return { added: added, total: matches.length };
  }

  /**
   * 種目（フォーマット）ごとの成績。
   *
   * @param {string|null} playerId 集計する人。null なら全試合をまとめて数える
   * @returns {{scope:string, games:Array, partners:Array}}
   *
   * ・平均イニング数 … 上り（試合終了）までにかかったイニング数の平均
   * ・マスワリ率     … マスワリ回数 ÷ ブレイク回数
   * ・1イニング平均得点 … JPA 9ボールのみ。得点 ÷ イニング数
   * 実施したことのない種目は配列に入れない（画面に出さないため）。
   */
  function gameStats(playerId) {
    const byGame = {};
    const partners = {};

    listMatches().forEach(function (idx) {
      if (!idx.finished) return;
      const m = loadMatch(idx.id);
      if (!m || !m.result) return;

      // どちら側を数えるか。playerId が無ければ両側をまとめて数える
      let side = null;
      if (playerId) {
        if ((m.sides[0].playerIds || []).indexOf(playerId) >= 0) side = "A";
        else if ((m.sides[1].playerIds || []).indexOf(playerId) >= 0) side = "B";
        if (!side) return;
      }

      const g = GAMES[m.gameId];
      const r = g ? g : null;
      const row = byGame[m.gameId] || {
        gameId: m.gameId,
        label: idx.gameLabel,
        isJpa9: !!(g && g.goal === "jpaSL"),
        matches: 0, wins: 0, losses: 0,
        innings: 0, score: 0,
        masuwari: 0, breaks: 0, safety: 0,
      };

      const res = m.result;
      const per = res.perSide || {};
      const sides = side ? [side] : ["A", "B"];

      row.matches++;
      if (side) {
        if (res.winner === side) row.wins++;
        else if (res.winner) row.losses++;
      } else if (res.winner) {
        row.wins++; // 全体集計では「決着がついた試合」の数として使う
      }
      // イニングは試合に1つの値なので、側で割らずそのまま足す。
      // 古い記録に inningsPlayed が無ければ完了イニング数 +1 で補う
      row.innings += res.inningsPlayed != null ? res.inningsPlayed : (res.innings || 0) + 1;
      sides.forEach(function (s) {
        const st = per[s] || {};
        row.masuwari += st.masuwari || 0;
        row.breaks += st.breaks || 0;
        row.safety += st.safety || 0;
        row.score += (res.scores && res.scores[s]) || 0;
      });
      byGame[m.gameId] = row;

      // ダブルスのパートナー別成績
      if (side && g && g.playersPerSide === 2) {
        const mem = m.sides[side === "A" ? 0 : 1].members || [];
        const me = findPlayerById(playerId);
        const myName = me ? me.name : null;
        mem.forEach(function (nm) {
          if (!nm || nm === myName) return;
          const p = partners[nm] || { name: nm, matches: 0, wins: 0, games: {} };
          p.matches++;
          if (res.winner === side) p.wins++;
          p.games[idx.gameLabel] = true;
          partners[nm] = p;
        });
      }
    });

    const games = Object.keys(byGame).map(function (k) {
      const row = byGame[k];
      row.winRate = row.matches ? row.wins / row.matches : null;
      row.avgInnings = row.matches ? row.innings / row.matches : null;
      row.masuwariRate = row.breaks ? row.masuwari / row.breaks : null;
      // JPA 9ボールだけ、1イニングあたり何点取れているかを出す
      row.pointsPerInning = row.isJpa9 && row.innings ? row.score / row.innings : null;
      return row;
    }).sort(function (a, b) { return b.matches - a.matches; });

    const partnerList = Object.keys(partners).map(function (k) {
      const p = partners[k];
      p.winRate = p.matches ? p.wins / p.matches : null;
      p.gameLabels = Object.keys(p.games);
      return p;
    }).sort(function (a, b) { return b.matches - a.matches; });

    return { games: games, partners: partnerList };
  }

  /** 保存に使っている文字数（＝概算のバイト数） */
  function bytesUsed() {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf("pool_") === 0) {
        total += (localStorage.getItem(k) || "").length;
      }
    }
    return total;
  }

  /** 概算の使用容量（KB） */
  function usageKB() {
    return Math.round(bytesUsed() / 1024);
  }

  /* ============================================================
   * 保存容量の掃除（本人の指示 2026-08-22「保存容量をもっと軽くしたい」）
   *
   * 2つのことをする。
   *   1. 消した試合の本体を、本当に消す（purgeDeleted）
   *   2. 古い試合の1球ごとの記録を間引く（trimOldEvents）
   *
   * どちらも入口は compact()。**必ずスコア表データの移行を先に通す**。
   * 順番を間違えるとボウラード・JPAのスコア表が永久に失われる。
   * ============================================================ */

  /** 何試合ぶんの1球ごとの記録を残すか（本人の確認済み） */
  const KEEP_RECENT_DEFAULT = 30;

  /** 新しい順に並べるための日付。無い記録でも比較できるよう文字列で返す */
  function sortKeyOf(e) {
    return String((e && (e.createdAt || e.updatedAt || e.endedAt)) || "");
  }

  /**
   * 論理削除済みの試合を、本当に消す。
   *
   * 元はサーバー同期のために本体を残していたが、そのサーバーは無い
   * （本人の確認 2026-08-22）。索引からも行ごと消す。
   * 索引に載っていない本体（どこからも辿れない残骸）も一緒に片付ける。
   *
   * @returns {{purged:number, orphans:number, freed:number}}
   */
  function purgeDeleted() {
    const before = bytesUsed();
    const idx = readJSON(KEY_INDEX, []);
    const alive = [];
    const keep = {};
    let purged = 0;

    idx.forEach(function (e) {
      if (!e || !e.id) return;
      if (e.deletedAt) {
        localStorage.removeItem(KEY_MATCH + e.id);
        purged++;
        return;
      }
      keep[e.id] = true;
      alive.push(e);
    });
    if (purged) writeJSON(KEY_INDEX, alive);

    // 索引から辿れない本体（過去の不整合や、途中で止まった保存の残り）。
    // 一覧にも成績にも書き出しにも出てこないので、残しておく意味がない
    const orphanKeys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k.indexOf(KEY_MATCH) !== 0) continue;
      if (!keep[k.slice(KEY_MATCH.length)]) orphanKeys.push(k);
    }
    orphanKeys.forEach(function (k) { localStorage.removeItem(k); });

    return {
      purged: purged,
      orphans: orphanKeys.length,
      freed: Math.max(0, before - bytesUsed()),
    };
  }

  /**
   * 古い試合の1球ごとの記録を間引く。
   *
   * 決め（本人の確認 2026-08-22）:
   *   ・新しい順に keepRecent 件（既定30）は、そのまま残す
   *   ・それより古い**終わった試合**だけ、イベント列を最初の1件にする
   *   ・最初の1件（MATCH_START）は必ず残す。
   *     成績の集計（gameDetail のローテーションA/Bハイラン判定）が
   *     m.events[0].d.firstSide を読んでいるため（js/store.js 内で確認済み）
   *
   * 安全のため、次のものには触らない:
   *   ・進行中の試合（result が無い）… 再開できなくなる
   *   ・スコア表のある種目なのに result.sheet がまだ無い試合
   *     … 表が永久に失われる。移行が済むまで待つ
   *
   * @param {number} keepRecent 残す件数
   * @returns {{ran:boolean, scanned:number, trimmed:number, skipped:number,
   *            keepRecent:number, freed:number, reason?:string}}
   */
  function trimOldEvents(keepRecent) {
    const keep = Math.max(0, keepRecent == null ? KEEP_RECENT_DEFAULT : keepRecent);
    const out = {
      ran: false, scanned: 0, trimmed: 0, skipped: 0,
      keepRecent: keep, freed: 0,
    };

    // ---- 間引きの前に、必ずスコア表データの移行を通す ----
    // まだなら今ここで走らせる。それでも印が立たないときは何もしない
    if (!(getSettings() || {})[SHEET_MIGRATION_FLAG]) {
      try {
        migrateSheetData();
      } catch (e) {
        /* 下の印の確認で弾く */
      }
    }
    if (!(getSettings() || {})[SHEET_MIGRATION_FLAG]) {
      out.reason = "migrationPending";
      return out;
    }

    const before = bytesUsed();
    const list = readJSON(KEY_INDEX, [])
      .filter(function (e) { return e && e.id && !e.deletedAt; })
      .sort(function (a, b) {
        const d = sortKeyOf(b).localeCompare(sortKeyOf(a));
        return d !== 0 ? d : String(b.id).localeCompare(String(a.id));
      });

    // 直近 keep 件は手を付けない
    const old = list.slice(keep);
    old.forEach(function (e) {
      out.scanned++;
      try {
        const m = loadMatch(e.id);
        if (!m) { out.skipped++; return; }
        // 進行中は絶対に触らない（再開できなくなる）
        if (!m.result) { out.skipped++; return; }
        if (!m.events || m.events.length <= 1) return; // すでに軽い
        // スコア表のある種目で、まだ表が保存されていないものは残す
        let kind = null;
        try { kind = sheetKindOf(m); } catch (err) { kind = null; }
        if (kind && !m.result.sheet) { out.skipped++; return; }

        m.events = [m.events[0]];
        m.eventsTrimmedAt = new Date().toISOString();
        if (writeJSON(KEY_MATCH + m.id, m)) out.trimmed++;
        else out.skipped++;
      } catch (err) {
        out.skipped++; // 壊れている記録で止まらない
      }
    });

    out.ran = true;
    out.freed = Math.max(0, before - bytesUsed());
    return out;
  }

  /**
   * 保存容量の掃除をまとめて行う入口。
   *
   * 呼ぶ順番に意味がある:
   *   1. migrateSheetData … スコア表を結果に写す（間引きより必ず先）
   *   2. purgeDeleted     … 消した試合の本体を実際に消す
   *   3. trimOldEvents    … 古い試合の1球ごとの記録を間引く
   *
   * before は移行が済んだあとの大きさを測る。
   * こうすると saved が「掃除で減ったぶん」だけになる。
   *
   * @param {{keepRecent?:number}} opts
   * @returns {{before:number, after:number, saved:number,
   *            purged:number, trimmed:number,
   *            orphans:number, scanned:number, skipped:number, keepRecent:number}}
   */
  function compact(opts) {
    const keep = (opts && opts.keepRecent != null) ? opts.keepRecent : KEEP_RECENT_DEFAULT;
    try {
      migrateSheetData();
    } catch (e) {
      console.warn("スコア表データの移行に失敗しました", e);
    }
    const before = bytesUsed();
    const p = purgeDeleted();
    const t = trimOldEvents(keep);
    const after = bytesUsed();
    return {
      before: before,
      after: after,
      saved: before - after,
      purged: p.purged,
      trimmed: t.trimmed,
      orphans: p.orphans,
      scanned: t.scanned,
      skipped: t.skipped,
      keepRecent: t.keepRecent,
    };
  }

  return {
    listMatches: listMatches,
    saveMatch: saveMatch,
    loadMatch: loadMatch,
    deleteMatch: deleteMatch,
    setMatchNote: setMatchNote,
    sheetOf: sheetOf,
    migrateSheetData: migrateSheetData,
    listMoneyResults: listMoneyResults,
    saveMoneyResult: saveMoneyResult,
    deleteMoneyResult: deleteMoneyResult,
    listMemos: listMemos,
    loadMemo: loadMemo,
    saveMemo: saveMemo,
    deleteMemo: deleteMemo,
    listLayouts: listLayouts,
    saveLayout: saveLayout,
    loadLayout: loadLayout,
    deleteLayout: deleteLayout,
    findOngoing: findOngoing,
    listPlayers: listPlayers,
    upsertPlayer: upsertPlayer,
    findPlayerByName: findPlayerByName,
    findPlayerById: findPlayerById,
    touchPlayer: touchPlayer,
    setPlayerSkill: setPlayerSkill,
    setPlayerProfile: setPlayerProfile,
    classOfName: classOfName,
    PLAYER_CLASSES: PLAYER_CLASSES,
    CLASS_LABELS: CLASS_LABELS,
    deletePlayer: deletePlayer,
    renamePlayer: renamePlayer,
    playerStats: playerStats,
    gameDetail: gameDetail,
    gameStats: gameStats,
    getSelf: getSelf,
    getSelfId: getSelfId,
    setSelf: setSelf,
    isSelf: isSelf,
    getSettings: getSettings,
    saveSettings: saveSettings,
    exportAll: exportAll,
    importAll: importAll,
    usageKB: usageKB,
    bytesUsed: bytesUsed,
    purgeDeleted: purgeDeleted,
    trimOldEvents: trimOldEvents,
    compact: compact,
    KEEP_RECENT_DEFAULT: KEEP_RECENT_DEFAULT,
  };
})();

/*
 * スコア表データの移行は「読み込んだ直後・1回だけ」走らせる。
 * イベント列を間引く処理より先に必ず通す必要があるため、
 * 画面側の呼び出しに頼らず、ここで済ませておく（本人の指示 2026-08-22）。
 * 2回目以降は設定の印を見るだけで抜ける。
 */
try {
  STORE.migrateSheetData();
} catch (e) {
  console.warn("スコア表データの移行に失敗しました", e);
}
