(function () {
  "use strict";

  const PLUGIN_ID = "dice_3d";
  const THREE_CDN = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";
  const MAX_DICE = 20;

  const THEMES = [
    { id: "amber",    name: "Янтарь",   bg: "#d9a75c", fg: "#1c1916", edge: "#fff2d6", m: 0.22, r: 0.36 },
    { id: "obsidian", name: "Обсидиан", bg: "#1f1d24", fg: "#f3e5ab", edge: "#756856", m: 0.42, r: 0.28 },
    { id: "crimson",  name: "Кровь",    bg: "#8f2424", fg: "#ffffff", edge: "#e88e80", m: 0.18, r: 0.34 },
    { id: "emerald",  name: "Изумруд",  bg: "#265c42", fg: "#e6fff2", edge: "#8fa372", m: 0.28, r: 0.30 },
    { id: "azure",    name: "Лазурь",   bg: "#234a78", fg: "#e0f2ff", edge: "#76a69e", m: 0.32, r: 0.28 },
    { id: "amethyst", name: "Аметист",  bg: "#583575", fg: "#f5e6ff", edge: "#a389a6", m: 0.32, r: 0.30 },
    { id: "ivory",    name: "Кость",    bg: "#efe6d5", fg: "#23201d", edge: "#b3a794", m: 0.10, r: 0.48 },
    { id: "gold",     name: "Золото",   bg: "#c7922c", fg: "#171512", edge: "#fff6d6", m: 0.72, r: 0.24 }
  ];

  const SYSTEMS = {
    standard: {
      name: "Классика (d2–d100)",
      dice: [
        { type: "d2",   label: "d2",   sides: 2,  shape: "coin" },
        { type: "d4",   label: "d4",   sides: 4,  shape: "tetra" },
        { type: "d6",   label: "d6",   sides: 6,  shape: "cube" },
        { type: "d8",   label: "d8",   sides: 8,  shape: "octa" },
        { type: "d10",  label: "d10",  sides: 10, shape: "deca" },
        { type: "d12",  label: "d12",  sides: 12, shape: "dodeca" },
        { type: "d20",  label: "d20",  sides: 20, shape: "icosa" },
        { type: "d100", label: "d%",   sides: 10, shape: "deca", pct: true }
      ]
    },
    fate: {
      name: "FATE / Fudge",
      dice: [{ type: "dF", label: "dF", sides: 6, shape: "cube" }]
    },
    starwars: {
      name: "Star Wars / Genesys",
      dice: [
        { type: "sw_boost",   label: "Boost",   sides: 6,  shape: "cube",   bg: "#89cff0", fg: "#102536" },
        { type: "sw_setback", label: "Setback", sides: 6,  shape: "cube",   bg: "#222226", fg: "#ffffff" },
        { type: "sw_ability", label: "Ability", sides: 8,  shape: "octa",   bg: "#49a858", fg: "#ffffff" },
        { type: "sw_diff",    label: "Diff.",   sides: 8,  shape: "octa",   bg: "#6c3483", fg: "#ffffff" },
        { type: "sw_prof",    label: "Prof.",   sides: 12, shape: "dodeca", bg: "#f1c40f", fg: "#1c1916" },
        { type: "sw_chal",    label: "Chal.",   sides: 12, shape: "dodeca", bg: "#c0392b", fg: "#ffffff" },
        { type: "sw_force",   label: "Force",   sides: 12, shape: "dodeca", bg: "#f4f6f7", fg: "#171512" }
      ]
    },
    pools: {
      name: "WoD / YZE / Shadowrun",
      dice: [
        { type: "wod", label: "WoD", sides: 10, shape: "deca", bg: "#5e1924", fg: "#ffd27d" },
        { type: "yze", label: "YZE", sides: 6,  shape: "cube", bg: "#c98a2c", fg: "#171512" },
        { type: "sr",  label: "SR",  sides: 6,  shape: "cube", bg: "#1b4f5c", fg: "#7ef9ff" }
      ]
    }
  };

  const SPECIAL_FACES = {
    d2: ["ОРЁЛ", "РЕШКА"],
    dF: ["−", "−", " ", " ", "+", "+"],
    sw_boost:   [" ", " ", "✶", "✶▲", "▲▲", "▲"],
    sw_setback: [" ", " ", "▼", "▼", "✖", "✖"],
    sw_ability: [" ", "✶", "✶", "✶✶", "▲", "▲", "✶▲", "▲▲"],
    sw_diff:    [" ", "▼", "✖", "✖✖", "▼", "▼", "▼▼", "✖▼"],
    sw_prof:    [" ", "✶", "✶", "✶✶", "✶✶", "▲", "✶▲", "✶▲", "✶▲", "▲▲", "▲▲", "❂"],
    sw_chal:    [" ", "✖", "✖", "✖✖", "✖✖", "▼", "▼", "✖▼", "✖▼", "▼▼", "▼▼", "☣"],
    sw_force:   ["●", "●", "●", "●", "●", "●", "●●", "○", "○", "○○", "○○", "○○"]
  };

  const state = {
    system: "standard",
    themeId: "amber",
    scale: 1.0,
    sound: true,
    mode: "public",
    bonus: 0,
    pool: {}, // { [type]: count } — собираемая горсть перед броском
    poolSpawnedIds: [], // ID кубов и фишки, уже созданных текущим пулом на столе
    poolSpawnedSig: "", // Сигнатура состава пула при создании
    histOpen: false,
    histAutoOpen: true,
    histAutoCloseSec: 6,
    dice: [],
    selected: new Set(),
    history: {},
    remoteDice: {},
    remoteHands: {},
    remoteSim: null
  };

  let core = null;
  let THREE = null;
  let threePromise = null;
  let isRegistered = false;

  let cvs3d = null;
  let cvs2d = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let rafId = 0;
  let audioCtx = null;

  let hand = null;
  let handSeq = 0;
  let marquee = null;
  let eventsReady = false;
  let lastHandSync = 0;
  let activeSceneId = null;
  let activeReplay = null;

  let histWidgetEl = null;
  let histCloseTimer = null;
  let lastAnnouncedHistId = null;

  const playedSimIds = new Set();
  const remoteHandSeq = new Map();
  const matCache = new Map();
  const geoCache = new Map();

  const uid = (p) => (p || "d_") + Math.random().toString(36).slice(2, 9);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function getDieDef(type) {
    if (type === "bonus") {
      return { type: "bonus", label: "Бонус", sides: 2, shape: "coin" };
    }
    for (const k in SYSTEMS) {
      const found = SYSTEMS[k].dice.find((d) => d.type === type);
      if (found) return found;
    }
    return SYSTEMS.standard.dice[6];
  }

  function loadThree() {
    if (THREE) return Promise.resolve(THREE);
    if (window.THREE) {
      THREE = window.THREE;
      return Promise.resolve(THREE);
    }
    if (threePromise) return threePromise;

    threePromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = THREE_CDN;
      s.onload = () => {
        THREE = window.THREE;
        resolve(THREE);
      };
      s.onerror = reject;
      document.head.appendChild(s);
    });
    return threePromise;
  }

  function playClickSound(strength) {
    if (!state.sound || strength < 0.08) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
      if (!audioCtx) return;
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(150 + Math.random() * 80, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.045);
      gain.gain.setValueAtTime(clamp(strength * 0.18, 0.015, 0.2), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    } catch (e) {}
  }

  // =========================================================================
  // СБОР ПУЛА (ГОРСТИ) И ПОВТОРНЫЙ БРОСОК УЖЕ СОЗДАННЫХ КУБОВ
  // =========================================================================
  function getPoolSignature() {
    const keys = Object.keys(state.pool).filter((k) => (Number(state.pool[k]) || 0) > 0).sort();
    const parts = keys.map((k) => `${k}:${Number(state.pool[k])}`);
    return `${parts.join(",")}|b:${Number(state.bonus) || 0}|th:${state.themeId}`;
  }

  function getPoolMeshCount() {
    let total = 0;
    for (const t in state.pool) {
      const c = Number(state.pool[t]) || 0;
      if (c > 0) {
        const def = getDieDef(t);
        total += c * (def.pct ? 2 : 1);
      }
    }
    if (Number(state.bonus) !== 0) total += 1;
    return total;
  }

  function addToPool(type, delta) {
    const def = getDieDef(type);
    const weight = def.pct ? 2 : 1;
    const cur = Number(state.pool[type]) || 0;

    if (delta > 0) {
      const curMeshes = getPoolMeshCount();
      if (curMeshes + weight > MAX_DICE) return;
      state.pool[type] = cur + 1;
    } else if (delta < 0) {
      if (cur <= 1) delete state.pool[type];
      else state.pool[type] = cur - 1;
    }
    renderPoolUi();
  }

  function clearPool() {
    if (state.poolSpawnedIds.length) {
      removeDice(state.poolSpawnedIds.slice(), true);
      state.poolSpawnedIds = [];
      state.poolSpawnedSig = "";
    }
    state.pool = {};
    state.bonus = 0;
    const bonusIn = document.getElementById("vd-bonus");
    if (bonusIn) bonusIn.value = "0";
    renderPoolUi();
    updateReadout();
  }

  function getPoolFormulaLabel() {
    const parts = [];
    for (const t in state.pool) {
      const c = Number(state.pool[t]) || 0;
      if (c > 0) {
        const def = getDieDef(t);
        parts.push(`${c}${def.label}`);
      }
    }
    const b = Number(state.bonus) || 0;
    if (!parts.length) return b ? `Фишка ${formatBonus(b)}` : "";
    return parts.join(" + ") + (b ? ` ${formatBonus(b)}` : "");
  }

  function throwCollectedPool() {
    const meshCnt = getPoolMeshCount();
    if (!meshCnt) return;

    const label = getPoolFormulaLabel() || "Бросок";
    const sig = getPoolSignature();
    const sc = core?.getScene();

    // Проверяем, лежат ли уже на текущей сцене созданные этим пулом кубы
    const existing = state.poolSpawnedIds
      .map((id) => state.dice.find((d) => d.id === id && (!sc || d.sceneId === sc.id)))
      .filter(Boolean);

    if (existing.length === meshCnt && state.poolSpawnedSig === sig) {
      state.selected.clear();
      existing.forEach((d) => state.selected.add(d.id));
      throwList(existing, undefined, undefined, label);
      renderPoolUi();
      return;
    }

    // Если состав пула или бонус изменились — убираем прошлые кубы этого пула и спавним обновлённый набор
    if (state.poolSpawnedIds.length) {
      removeDice(state.poolSpawnedIds.slice(), true);
      state.poolSpawnedIds = [];
      state.poolSpawnedSig = "";
    }

    const specs = [];
    for (const t in state.pool) {
      const c = Number(state.pool[t]) || 0;
      if (c <= 0) continue;
      const def = getDieDef(t);

      for (let i = 0; i < c; i++) {
        if (def.pct) {
          specs.push({ type: "d100", pct: true });
          specs.push({ type: "d10", pct: false });
        } else {
          specs.push({ type: t, pct: false });
        }
      }
    }

    const b = Number(state.bonus) || 0;
    if (b !== 0) {
      specs.push({ type: "bonus", bonusVal: b });
    }

    if (!specs.length) return;
    spawnDice(specs, label).then((createdIds) => {
      state.poolSpawnedIds = createdIds || [];
      state.poolSpawnedSig = sig;
      renderPoolUi();
    });
  }

  function quickRollSingle(type) {
    const def = getDieDef(type);
    const specs = def.pct
      ? [{ type: "d100", pct: true }, { type: "d10", pct: false }]
      : [{ type, pct: false }];
    spawnDice(specs, `1${def.label}`);
  }

  function renderPoolUi() {
    // Обновляем сетку кубов в карточке
    const grid = document.getElementById("vd-grid");
    if (grid) {
      grid.querySelectorAll("[data-ptype]").forEach((btn) => {
        const t = btn.dataset.ptype;
        const cnt = Number(state.pool[t]) || 0;
        const cntTag = btn.querySelector(".vd-pcnt");
        btn.style.borderColor = cnt > 0 ? "#d9a75c" : "";
        btn.style.background = cnt > 0 ? "#3f3629" : "";
        if (cntTag) {
          cntTag.textContent = cnt > 0 ? `×${cnt}` : "+";
          cntTag.style.color = cnt > 0 ? "#ffd27d" : "#b3a794";
        }
      });
    }

    // Обновляем строку собранного пула и кнопку броска
    const poolBox = document.getElementById("vd-pool-box");
    const throwBtn = document.getElementById("vd-throw-pool");
    const meshCnt = getPoolMeshCount();

    if (poolBox) {
      if (!meshCnt) {
        poolBox.innerHTML = '<span style="color:#b3a794;font-size:11px">Нажимайте на кубы выше, чтобы собрать горсть (ПКМ — убрать).</span>';
      } else {
        const chips = Object.entries(state.pool)
          .filter(([, c]) => c > 0)
          .map(([t, c]) => {
            const def = getDieDef(t);
            return `<span data-rmpool="${t}" title="Нажмите, чтобы убрать 1" style="cursor:pointer;padding:2px 7px;border-radius:6px;background:#d9a75c;color:#171512;font-weight:700;font-size:11.5px">${c}${def.label} ✕</span>`;
          })
          .join(" ");
        const b = Number(state.bonus) || 0;
        const bChip = b
          ? `<span id="vd-rm-bonus" title="Нажмите, чтобы обнулить бонус" style="cursor:pointer;padding:2px 7px;border-radius:99px;background:${b > 0 ? "#2e5c44" : "#6e2b2b"};color:#fff2d6;border:1.5px solid #ffd27d;font-weight:800;font-size:11.5px">🪙 Фишка ${formatBonus(b)} ✕</span>`
          : "";
        poolBox.innerHTML =
          `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;font-size:11px;color:#b3a794">` +
            `<span>Собрано объектов: <b style="color:#efe6d5">${meshCnt}/${MAX_DICE}</b></span>` +
            `<button type="button" id="vd-pool-clr" style="padding:1px 6px;font-size:10px">Очистить</button>` +
          `</div>` +
          `<div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center">${chips} ${bChip}</div>`;

        poolBox.querySelectorAll("[data-rmpool]").forEach((el) => {
          el.onclick = () => addToPool(el.dataset.rmpool, -1);
        });
        const rmB = document.getElementById("vd-rm-bonus");
        if (rmB) {
          rmB.onclick = () => {
            state.bonus = 0;
            const bIn = document.getElementById("vd-bonus");
            if (bIn) bIn.value = "0";
            renderPoolUi();
            updateReadout();
          };
        }
        const clrBtn = document.getElementById("vd-pool-clr");
        if (clrBtn) clrBtn.onclick = clearPool;
      }
    }

    if (throwBtn) {
      const fLabel = getPoolFormulaLabel();
      throwBtn.disabled = meshCnt === 0;
      throwBtn.textContent = meshCnt > 0 ? `🎲 Бросить (${fLabel})` : "🎲 Выберите кубы";
    }
  }

  // =========================================================================
  // ГРАНИ, ПОДСЧЁТ С ФИШКОЙ БОНУСА И ТЕКСТУРЫ
  // =========================================================================
  function getFaceLabel(type, idx, isPct, bonusVal) {
    if (type === "bonus") return formatBonus(bonusVal) || "0";
    if (SPECIAL_FACES[type]) return SPECIAL_FACES[type][idx] || " ";
    if (isPct) return String(idx * 10).padStart(2, "0");
    if (type === "d10") return idx === 9 ? "0" : String(idx + 1);
    return String(idx + 1);
  }

  function evalFaceValue(type, idx, isPct, bonusVal) {
    if (type === "bonus") {
      const bv = Number(bonusVal) || 0;
      return { face: formatBonus(bv) || "0", num: bv };
    }
    const face = getFaceLabel(type, idx, isPct, bonusVal);
    if (type === "d2") return { face, num: idx === 0 ? 1 : 0 };
    if (type === "dF") return { face, num: [-1, -1, 0, 0, 1, 1][idx] || 0 };
    if (type.startsWith("sw_")) return { face, num: 0 };
    if (type === "wod") {
      const v = idx === 9 ? 10 : idx + 1;
      return { face: String(v), num: v === 10 ? 2 : v >= 8 ? 1 : 0 };
    }
    if (type === "yze") return { face: String(idx + 1), num: idx === 5 ? 1 : 0 };
    if (type === "sr") return { face: String(idx + 1), num: idx >= 4 ? 1 : 0 };
    return isPct ? { face, num: idx * 10 } : { face, num: idx + 1 };
  }

  function formatBonus(b) {
    const n = Number(b) || 0;
    if (!n) return "";
    return n > 0 ? `+${n}` : `${n}`;
  }

  function buildSummary(list) {
    let total = 0;
    let diceOnlySum = 0;
    let bonusChipSum = 0;
    let hasBonusChip = false;
    let isSw = false;
    const sw = { s: 0, f: 0, a: 0, t: 0, tr: 0, de: 0, l: 0, d: 0 };

    for (const d of list) {
      const val = Number(d.num) || 0;
      total += val;
      if (d.type === "bonus") {
        hasBonusChip = true;
        bonusChipSum += val;
      } else {
        diceOnlySum += val;
      }

      if (String(d.type).startsWith("sw_")) {
        isSw = true;
        for (const ch of String(d.face || "")) {
          if (ch === "✶") sw.s++;
          else if (ch === "✖") sw.f++;
          else if (ch === "▲") sw.a++;
          else if (ch === "▼") sw.t++;
          else if (ch === "❂") { sw.tr++; sw.s++; }
          else if (ch === "☣") { sw.de++; sw.f++; }
          else if (ch === "○") sw.l++;
          else if (ch === "●") sw.d++;
        }
      }
    }

    if (isSw) {
      const out = [];
      const ns = sw.s - sw.f + bonusChipSum;
      const na = sw.a - sw.t;
      if (ns > 0) out.push("✶ Успех: " + ns);
      else if (ns < 0) out.push("✖ Провал: " + (-ns));
      if (na > 0) out.push("▲ Преим.: " + na);
      else if (na < 0) out.push("▼ Угроза: " + (-na));
      if (sw.tr) out.push("❂ " + sw.tr);
      if (sw.de) out.push("☣ " + sw.de);
      if (sw.l) out.push("○ " + sw.l);
      if (sw.d) out.push("● " + sw.d);
      if (hasBonusChip && bonusChipSum) out.push(`(фишка ${formatBonus(bonusChipSum)})`);
      return out.length ? out.join(" • ") : "Ничья";
    }

    const isPool = list.some((d) => d.type === "wod" || d.type === "yze" || d.type === "sr");
    if (isPool) {
      return hasBonusChip && bonusChipSum
        ? `Успехов: ${total} (${diceOnlySum}${formatBonus(bonusChipSum)})`
        : `Успехов: ${total}`;
    }
    return hasBonusChip && bonusChipSum
      ? `Итог: ${total} (${diceOnlySum}${formatBonus(bonusChipSum)})`
      : `Итог: ${total}`;
  }

  function createFaceTexture(txt, bg, fg, edge, isCrit, isChip) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const ctx = c.getContext("2d");

    const n = parseInt(bg.replace("#", ""), 16);
    const dark = isNaN(n)
      ? bg
      : "#" + [16, 8, 0].map((s) => clamp(((n >> s) & 255) - 24, 0, 255).toString(16).padStart(2, "0")).join("");

    const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 136);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, dark);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    if (isChip) {
      ctx.save();
      ctx.strokeStyle = edge || "#ffd27d";
      ctx.lineWidth = 14;
      ctx.setLineDash([22, 18]);
      ctx.beginPath();
      ctx.arc(128, 128, 108, 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(128, 128, 86, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.strokeStyle = edge || "rgba(255,255,255,0.3)";
      ctx.lineWidth = 8;
      ctx.strokeRect(10, 10, 236, 236);
    }

    const str = String(txt || "");
    ctx.fillStyle = isCrit ? "#ffdf73" : fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const fontSize = isChip ? (str.length >= 3 ? 84 : 104) : (str.length >= 3 ? 60 : str.length === 2 ? 96 : 118);
    ctx.font = `900 ${fontSize}px "Trebuchet MS", "Segoe UI Symbol", sans-serif`;
    ctx.fillText(str, 128, 132);

    if (!isChip && (str === "6" || str === "9")) ctx.fillRect(96, 192, 64, 8);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }

  function getMaterials(type, isPct, themeId, bonusVal) {
    const def = getDieDef(type);
    const th = THEMES.find((t) => t.id === themeId) || THEMES[0];

    if (type === "bonus") {
      const bv = Number(bonusVal) || 0;
      const bg = bv >= 0 ? "#24543c" : "#6b2323";
      const fg = "#fff6d6";
      const edge = "#ffd27d";
      const key = `bonus|${bv}`;
      if (matCache.has(key)) return matCache.get(key);

      const lbl = formatBonus(bv) || "0";
      const faceTex = createFaceTexture(lbl, bg, fg, edge, false, true);
      const mats = [
        new THREE.MeshStandardMaterial({ color: edge, metalness: 0.72, roughness: 0.24 }),
        new THREE.MeshStandardMaterial({ map: faceTex, metalness: 0.25, roughness: 0.35 }),
        new THREE.MeshStandardMaterial({ map: faceTex, metalness: 0.25, roughness: 0.35 })
      ];
      matCache.set(key, mats);
      return mats;
    }

    const bg = def.bg || th.bg;
    const fg = def.fg || th.fg;
    const edge = th.edge;
    const key = `${type}|${isPct ? 1 : 0}|${bg}|${fg}|${edge}`;
    if (matCache.has(key)) return matCache.get(key);

    let mats;
    if (def.shape === "coin") {
      mats = [
        new THREE.MeshStandardMaterial({ color: edge, metalness: 0.65, roughness: 0.25 }),
        new THREE.MeshStandardMaterial({ map: createFaceTexture("ОРЁЛ", bg, fg, edge, false, false), metalness: th.m, roughness: th.r }),
        new THREE.MeshStandardMaterial({ map: createFaceTexture("РЕШКА", bg, fg, edge, false, false), metalness: th.m, roughness: th.r })
      ];
    } else {
      mats = Array.from({ length: def.sides }, (_, i) => new THREE.MeshStandardMaterial({
        map: createFaceTexture(getFaceLabel(type, i, isPct, 0), bg, fg, edge, type === "d20" && i === 19, false),
        metalness: th.m,
        roughness: th.r
      }));
    }

    matCache.set(key, mats);
    return mats;
  }

  function getGeometryData(shape) {
    if (geoCache.has(shape)) return geoCache.get(shape);

    let geom;
    let normals = [];
    let groundOffset = 0.72;
    let hitRadius = 0.85;

    if (shape === "coin") {
      geom = new THREE.CylinderGeometry(1.0, 1.0, 0.24, 28);
      normals = [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0)];
      groundOffset = 0.12;
      hitRadius = 1.0;
    } else if (shape === "cube") {
      geom = new THREE.BoxGeometry(1.42, 1.42, 1.42);
      normals = [
        new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
        new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)
      ];
      groundOffset = 0.71;
      hitRadius = 0.86;
    } else if (shape === "deca") {
      geom = new THREE.BufferGeometry();
      const pos = [], uvs = [];
      const r = 1.15, hT = r * 1.04, hR = r * 0.14;
      const top = new THREE.Vector3(0, hT, 0);
      const bot = new THREE.Vector3(0, -hT, 0);
      const ring = Array.from({ length: 10 }, (_, i) => new THREE.Vector3(
        Math.cos((i * Math.PI) / 5) * r,
        i % 2 ? -hR : hR,
        Math.sin((i * Math.PI) / 5) * r
      ));

      const pushTri = (a, b, c, u1, u2, u3) => {
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        uvs.push(u1[0], u1[1], u2[0], u2[1], u3[0], u3[1]);
      };

      for (let k = 0; k < 5; k++) {
        const p0 = ring[k * 2], p1 = ring[(k * 2 + 1) % 10], p2 = ring[(k * 2 + 2) % 10];
        pushTri(top, p2, p1, [0.5, 0.92], [0.16, 0.45], [0.5, 0.12]);
        pushTri(top, p1, p0, [0.5, 0.92], [0.5, 0.12], [0.84, 0.45]);
        normals.push(new THREE.Vector3().subVectors(p2, top).cross(new THREE.Vector3().subVectors(p1, top)).normalize());
      }
      for (let k = 0; k < 5; k++) {
        const p0 = ring[k * 2 + 1], p1 = ring[(k * 2 + 2) % 10], p2 = ring[(k * 2 + 3) % 10];
        pushTri(bot, p0, p1, [0.5, 0.92], [0.16, 0.45], [0.5, 0.12]);
        pushTri(bot, p1, p2, [0.5, 0.92], [0.5, 0.12], [0.84, 0.45]);
        normals.push(new THREE.Vector3().subVectors(p0, bot).cross(new THREE.Vector3().subVectors(p1, bot)).normalize());
      }
      geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geom.computeVertexNormals();
      for (let f = 0; f < 10; f++) geom.addGroup(f * 6, 6, f);
      groundOffset = 0.78;
      hitRadius = 0.96;
    } else {
      const cfg = shape === "tetra" ? [new THREE.TetrahedronGeometry(1.36), 1, 0.45, 0.85]
        : shape === "octa" ? [new THREE.OctahedronGeometry(1.22), 1, 0.70, 0.92]
        : shape === "dodeca" ? [new THREE.DodecahedronGeometry(1.16), 3, 0.92, 1.0]
        : [new THREE.IcosahedronGeometry(1.16), 1, 0.92, 1.02];

      geom = cfg[0].index ? cfg[0].toNonIndexed() : cfg[0].clone();
      const tpf = cfg[1];
      const pos = geom.attributes.position;
      const fc = Math.floor(pos.count / 3 / tpf);
      const uv = new Float32Array(pos.count * 2);
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();

      for (let f = 0; f < fc; f++) {
        const v0 = f * tpf * 3;
        geom.addGroup(v0, tpf * 3, f);
        a.fromBufferAttribute(pos, v0);
        b.fromBufferAttribute(pos, v0 + 1);
        c.fromBufferAttribute(pos, v0 + 2);
        const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
        normals.push(n);

        const ctr = new THREE.Vector3();
        for (let t = 0; t < tpf * 3; t++) ctr.add(new THREE.Vector3().fromBufferAttribute(pos, v0 + t));
        ctr.divideScalar(tpf * 3);

        const tg = new THREE.Vector3().subVectors(a, ctr).normalize();
        const bt = new THREE.Vector3().crossVectors(n, tg).normalize();
        let mr = 0.001;
        for (let t = 0; t < tpf * 3; t++) {
          mr = Math.max(mr, ctr.distanceTo(new THREE.Vector3().fromBufferAttribute(pos, v0 + t)));
        }
        for (let t = 0; t < tpf * 3; t++) {
          const rel = new THREE.Vector3().fromBufferAttribute(pos, v0 + t).sub(ctr);
          uv[(v0 + t) * 2] = 0.5 + rel.dot(tg) / (mr * 2.15);
          uv[(v0 + t) * 2 + 1] = 0.5 + rel.dot(bt) / (mr * 2.15);
        }
      }
      geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geom.computeVertexNormals();
      groundOffset = cfg[2];
      hitRadius = cfg[3];
    }

    const data = { geom, normals, groundOffset, hitRadius };
    geoCache.set(shape, data);
    return data;
  }

  function detectTopFaceFromQuat(type, isPct, normals, quat, bonusVal) {
    let bestIdx = 0;
    let bestDot = -Infinity;
    const wn = new THREE.Vector3();
    for (let i = 0; i < normals.length; i++) {
      wn.copy(normals[i]).applyQuaternion(quat);
      if (wn.y > bestDot) {
        bestDot = wn.y;
        bestIdx = i;
      }
    }
    return evalFaceValue(type, bestIdx, isPct, bonusVal);
  }

  function getHandSlotOffset(index, step) {
    if (index === 0) return { bx: 0, bz: 0 };
    const ring = Math.ceil((Math.sqrt(1 + (4 * index) / 3) - 1) / 2);
    const ang = index * 2.399963;
    return {
      bx: Math.cos(ang) * ring * step,
      bz: Math.sin(ang) * ring * step
    };
  }

  // =========================================================================
  // СЕРВЕРНО-СИНХРОННАЯ СИМУЛЯЦИЯ
  // =========================================================================
  function simulateThrowTracks(movingDice, allDice, hw, hh) {
    const SIM_FPS = 30;
    const SUB_STEPS = 4;
    const DT = 1 / (SIM_FPS * SUB_STEPS);
    const MAX_FRAMES = 95;

    const simBodies = allDice.map((d) => {
      const isMoving = movingDice.some((m) => m.id === d.id);
      return {
        id: d.id,
        type: d.type,
        isPct: d.isPct,
        bonusVal: d.bonusVal || 0,
        normals: d.normals,
        groundY: d.groundY,
        hitR: d.hitR,
        moving: isMoving,
        pos: d.pos.clone(),
        vel: isMoving ? d.vel.clone() : new THREE.Vector3(0, 0, 0),
        ang: isMoving ? d.ang.clone() : new THREE.Vector3(0, 0, 0),
        quat: d.mesh.quaternion.clone(),
        bounces: 0,
        age: 0,
        frames: [],
        sounds: []
      };
    });

    const recordFrame = (b) => {
      b.frames.push([
        Math.round(b.pos.x),
        Math.round(b.pos.y * 10) / 10,
        Math.round(b.pos.z),
        Math.round(b.quat.x * 10000) / 10000,
        Math.round(b.quat.y * 10000) / 10000,
        Math.round(b.quat.z * 10000) / 10000,
        Math.round(b.quat.w * 10000) / 10000
      ]);
    };

    simBodies.forEach((b) => { if (b.moving) recordFrame(b); });

    let frameIdx = 0;
    while (frameIdx < MAX_FRAMES) {
      frameIdx++;
      let anyMoving = false;

      for (let s = 0; s < SUB_STEPS; s++) {
        for (let i = 0; i < simBodies.length; i++) {
          const d = simBodies[i];
          if (!d.moving) continue;

          d.age += DT;
          const bx = hw - d.hitR;
          const bz = hh - d.hitR;

          d.vel.y += -2200 * DT;
          d.pos.addScaledVector(d.vel, DT);

          if (d.pos.x > bx) {
            d.pos.x = bx;
            if (Math.abs(d.vel.x) > 90) d.sounds.push([frameIdx, clamp(Math.abs(d.vel.x) / 700, 0.1, 1)]);
            d.vel.x *= -0.58;
            d.ang.z = -d.vel.x / d.hitR;
          } else if (d.pos.x < -bx) {
            d.pos.x = -bx;
            if (Math.abs(d.vel.x) > 90) d.sounds.push([frameIdx, clamp(Math.abs(d.vel.x) / 700, 0.1, 1)]);
            d.vel.x *= -0.58;
            d.ang.z = -d.vel.x / d.hitR;
          }

          if (d.pos.z > bz) {
            d.pos.z = bz;
            if (Math.abs(d.vel.z) > 90) d.sounds.push([frameIdx, clamp(Math.abs(d.vel.z) / 700, 0.1, 1)]);
            d.vel.z *= -0.58;
            d.ang.x = d.vel.z / d.hitR;
          } else if (d.pos.z < -bz) {
            d.pos.z = -bz;
            if (Math.abs(d.vel.z) > 90) d.sounds.push([frameIdx, clamp(Math.abs(d.vel.z) / 700, 0.1, 1)]);
            d.vel.z *= -0.58;
            d.ang.x = d.vel.z / d.hitR;
          }

          const onFloor = d.pos.y <= d.groundY;
          if (onFloor) {
            d.pos.y = d.groundY;
            const impact = Math.abs(d.vel.y);
            if (impact > 75 && d.bounces < 4) {
              d.vel.y = impact * 0.42;
              d.bounces++;
              d.sounds.push([frameIdx, clamp(impact / 650, 0.1, 1)]);
              d.vel.x *= 0.76;
              d.vel.z *= 0.76;
            } else {
              d.vel.y = 0;
              const friction = Math.pow(0.025, DT);
              d.vel.x *= friction;
              d.vel.z *= friction;
            }

            const targetAngX = d.vel.z / d.hitR;
            const targetAngZ = -d.vel.x / d.hitR;
            const grip = clamp(28 * DT, 0, 1);
            d.ang.x += (targetAngX - d.ang.x) * grip;
            d.ang.z += (targetAngZ - d.ang.z) * grip;
            d.ang.y *= Math.pow(0.03, DT);
          }

          const wLen = d.ang.length();
          if (wLen > 0.0001) {
            const axis = d.ang.clone().divideScalar(wLen);
            const dq = new THREE.Quaternion().setFromAxisAngle(axis, wLen * DT);
            d.quat.premultiply(dq).normalize();
          }

          const hSpd = Math.hypot(d.vel.x, d.vel.z);
          if (onFloor && d.vel.y === 0 && hSpd < 95) {
            let bestN = d.normals[0];
            let bestDot = -Infinity;
            const tn = new THREE.Vector3();
            for (const n of d.normals) {
              tn.copy(n).applyQuaternion(d.quat);
              if (tn.y > bestDot) {
                bestDot = tn.y;
                bestN = tn.clone();
              }
            }
            const alignQ = new THREE.Quaternion().setFromUnitVectors(bestN, new THREE.Vector3(0, 1, 0));
            const factor = clamp((95 - hSpd) / 95, 0.1, 0.65) * 22 * DT;
            d.quat.premultiply(new THREE.Quaternion().slerp(alignQ, factor)).normalize();
          }

          if (onFloor && d.vel.y === 0 && hSpd < 8 && wLen < 0.45 && d.age > 0.35) {
            d.vel.set(0, 0, 0);
            d.ang.set(0, 0, 0);
            d.moving = false;
          } else {
            anyMoving = true;
          }
        }

        for (let i = 0; i < simBodies.length; i++) {
          for (let j = i + 1; j < simBodies.length; j++) {
            const a = simBodies[i];
            const b = simBodies[j];
            if (!a.moving && !b.moving) continue;

            const dx = b.pos.x - a.pos.x;
            const dy = b.pos.y - a.pos.y;
            const dz = b.pos.z - a.pos.z;
            const dist = Math.hypot(dx, dy, dz);
            const minDist = (a.hitR + b.hitR) * 0.96;

            if (dist > 0.0001 && dist < minDist) {
              const nx = dx / dist;
              const ny = dy / dist;
              const nz = dz / dist;
              const overlap = minDist - dist;

              a.pos.x -= nx * overlap * 0.5;
              a.pos.y = Math.max(a.groundY, a.pos.y - ny * overlap * 0.5);
              a.pos.z -= nz * overlap * 0.5;

              b.pos.x += nx * overlap * 0.5;
              b.pos.y = Math.max(b.groundY, b.pos.y + ny * overlap * 0.5);
              b.pos.z += nz * overlap * 0.5;

              const vn = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny + (b.vel.z - a.vel.z) * nz;
              if (vn < 0) {
                const imp = -0.8 * vn;
                a.vel.x -= imp * nx;
                a.vel.y -= imp * ny;
                a.vel.z -= imp * nz;

                b.vel.x += imp * nx;
                b.vel.y += imp * ny;
                b.vel.z += imp * nz;

                a.moving = b.moving = true;
                anyMoving = true;
                if (Math.abs(vn) > 65) a.sounds.push([frameIdx, clamp(Math.abs(vn) / 600, 0.1, 1)]);
              }
            }
          }
        }
      }

      simBodies.forEach((b) => {
        if (b.moving || b.frames.length > 0) recordFrame(b);
      });

      if (!anyMoving) break;
    }

    const tracks = {};
    simBodies.forEach((b) => {
      if (!b.frames.length) return;
      const last = b.frames[b.frames.length - 1];
      const finalQ = new THREE.Quaternion(last[3], last[4], last[5], last[6]);
      const ev = detectTopFaceFromQuat(b.type, b.isPct, b.normals, finalQ, b.bonusVal);
      tracks[b.id] = {
        frames: b.frames,
        sounds: b.sounds,
        face: ev.face,
        num: ev.num
      };
    });

    return { fps: SIM_FPS, tracks };
  }

  // =========================================================================
  // РЕНДЕР СЦЕНЫ НА ЭКРАНЕ (0% НАГРУЗКИ В ПОКОЕ)
  // =========================================================================
  function ensureLayers() {
    const vp = core?.getViewportEl?.() || document.getElementById("viewport");
    if (!vp) return false;

    if (!cvs2d) {
      cvs2d = document.createElement("canvas");
      cvs2d.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:12;";
      vp.appendChild(cvs2d);

      cvs3d = document.createElement("canvas");
      cvs3d.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:13;";
      vp.appendChild(cvs3d);
    }

    if (!renderer) {
      renderer = new THREE.WebGLRenderer({
        canvas: cvs3d,
        alpha: true,
        antialias: true,
        powerPreference: "low-power"
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));

      scene = new THREE.Scene();
      camera = new THREE.OrthographicCamera(-500, 500, 400, -400, 1, 4000);
      camera.position.set(0, 1200, 0);
      camera.up.set(0, 0, -1);
      camera.lookAt(0, 0, 0);

      scene.add(new THREE.AmbientLight(0xfff4e0, 0.86));
      const dir = new THREE.DirectionalLight(0xffffff, 0.84);
      dir.position.set(350, 1200, 450);
      scene.add(dir);

      window.addEventListener("resize", () => {
        if (!state.dice.length && !marquee) return;
        syncCamera();
        renderAll();
      });
    }

    syncCamera();
    bindInput();
    ensureHistoryWidget();
    return true;
  }

  function syncCamera() {
    if (!renderer || !camera || !core) return;
    const vp = core.getViewportEl?.() || document.getElementById("viewport");
    const sc = core.getScene?.() || { w: 2400, h: 1600 };
    const camState = core.getCamera?.() || { x: 0, y: 0, zoom: 1 };
    const vw = vp ? vp.clientWidth : window.innerWidth;
    const vh = vp ? vp.clientHeight : window.innerHeight;

    if (cvs3d.width !== vw || cvs3d.height !== vh) {
      renderer.setSize(vw, vh, false);
      cvs2d.width = vw;
      cvs2d.height = vh;
    }

    const z = camState.zoom || 1;
    const hw = (sc.w || 2400) / 2;
    const hh = (sc.h || 1600) / 2;

    camera.left = (-camState.x) / z - hw;
    camera.right = (vw - camState.x) / z - hw;
    camera.top = hh - (-camState.y) / z;
    camera.bottom = hh - (vh - camState.y) / z;
    camera.updateProjectionMatrix();
  }

  function stageToScreen(sx, sy) {
    const c = core?.getCamera?.() || { x: 0, y: 0, zoom: 1 };
    const z = c.zoom || 1;
    return { x: sx * z + c.x, y: sy * z + c.y };
  }

  function renderAll() {
    if (!renderer || !scene || !camera || !core) return;

    if (!state.dice.length && !marquee) {
      const ctx = cvs2d?.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, cvs2d.width, cvs2d.height);
      renderer.clear();
      return;
    }

    syncCamera();
    renderer.render(scene, camera);

    const ctx = cvs2d.getContext("2d");
    ctx.clearRect(0, 0, cvs2d.width, cvs2d.height);

    const sc = core.getScene();
    const hw = (sc.w || 2400) / 2;
    const hh = (sc.h || 1600) / 2;
    const z = core.getCamera?.()?.zoom || 1;

    if (marquee) {
      const p1 = stageToScreen(marquee.x1, marquee.y1);
      const p2 = stageToScreen(marquee.x2, marquee.y2);
      ctx.save();
      ctx.fillStyle = "rgba(217, 167, 92, 0.14)";
      ctx.strokeStyle = "#d9a75c";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      const rx = Math.min(p1.x, p2.x);
      const ry = Math.min(p1.y, p2.y);
      ctx.fillRect(rx, ry, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
      ctx.strokeRect(rx, ry, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
      ctx.restore();
    }

    for (const d of state.dice) {
      const pt = stageToScreen(d.pos.x + hw, d.pos.z + hh);
      const rPx = d.hitR * z;
      const lift = Math.max(0, (d.pos.y - d.groundY) * z * 0.28);

      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.34)";
      ctx.beginPath();
      ctx.ellipse(pt.x + lift * 0.45, pt.y + lift * 0.65 + rPx * 0.14, rPx * 0.96, rPx * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const isSel = state.selected.has(d.id);
      if (d.holderNick || isSel) {
        ctx.save();
        ctx.strokeStyle = d.holderNick ? "#76a69e" : "#ffd27d";
        ctx.lineWidth = 2.2;
        if (!d.holderNick) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, rPx * 1.28, 0, Math.PI * 2);
        ctx.stroke();

        if (d.holderNick) {
          ctx.font = "bold 11px sans-serif";
          const tag = "✋ " + d.holderNick;
          const tw = ctx.measureText(tag).width + 8;
          ctx.fillStyle = "rgba(23, 21, 18, 0.9)";
          ctx.fillRect(pt.x - tw / 2, pt.y - rPx * 1.35 - 17, tw, 16);
          ctx.fillStyle = "#76a69e";
          ctx.textAlign = "center";
          ctx.fillText(tag, pt.x, pt.y - rPx * 1.35 - 5);
        }
        ctx.restore();
      }

      if (d.settled && !d.grabbed && !d.holderNick && d.face && rPx > 10) {
        const lbl = d.type === "bonus" ? `🪙 ${d.face}` : `${d.type.toUpperCase()}: ${d.face}`;
        ctx.save();
        ctx.font = "bold 11px sans-serif";
        const tw = ctx.measureText(lbl).width + 10;
        const bx = pt.x - tw / 2;
        const by = pt.y + rPx * 1.15;
        ctx.fillStyle = isSel ? "rgba(217, 167, 92, 0.95)" : "rgba(23, 21, 18, 0.86)";
        ctx.strokeStyle = isSel ? "#1c1916" : "#756856";
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, tw, 17);
        ctx.strokeRect(bx, by, tw, 17);
        ctx.fillStyle = isSel ? "#1c1916" : "#efe6d5";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(lbl, pt.x, by + 9);
        ctx.restore();
      }
    }
  }

  // =========================================================================
  // ЦИКЛ АНИМАЦИИ (АВТОМАТИЧЕСКИ ЗАСЫПАЕТ ПРИ ОСТАНОВКЕ КУБОВ)
  // =========================================================================
  function updateHeldDiePose(d, slotIdx, wx, wz, shake, now, dt, hw, hh) {
    const step = d.hitR * 1.95;
    const off = getHandSlotOffset(slotIdx, step);
    const jitter = shake * 12;
    const jx = jitter ? Math.sin(now * 0.042 + slotIdx * 2.1) * jitter : 0;
    const jz = jitter ? Math.cos(now * 0.049 + slotIdx * 1.7) * jitter : 0;

    const tx = clamp(wx + off.bx + jx, -hw + d.hitR, hw - d.hitR);
    const tz = clamp(wz + off.bz + jz, -hh + d.hitR, hh - d.hitR);
    const ty = d.groundY + d.hitR * 1.7 + Math.abs(jx) * 0.55;

    const smooth = 1 - Math.pow(0.0015, dt);
    d.pos.x += (tx - d.pos.x) * smooth;
    d.pos.y += (ty - d.pos.y) * smooth;
    d.pos.z += (tz - d.pos.z) * smooth;

    if (shake > 0.15) {
      const sp = shake * 11 * dt;
      const dq = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          sp * (slotIdx % 2 ? 1 : -0.8),
          sp * 0.7,
          sp * (slotIdx % 3 ? -1 : 0.9)
        )
      );
      d.mesh.quaternion.premultiply(dq).normalize();
    }
  }

  function startLoop() {
    if (rafId) return;
    let lastTime = performance.now();

    const frame = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const sc = core?.getScene?.() || { w: 2400, h: 1600 };
      const hw = (sc.w || 2400) / 2;
      const hh = (sc.h || 1600) / 2;
      let active = false;

      if (hand && hand.items.length) {
        active = true;
        hand.shake *= Math.pow(0.08, dt);
        for (let i = 0; i < hand.items.length; i++) {
          updateHeldDiePose(hand.items[i].die, i, hand.wx, hand.wz, hand.shake, now, dt, hw, hh);
        }
        syncHandToDb(false);
      }

      if (activeReplay) {
        const elapsed = Math.max(0, (now - activeReplay.startTime) / 1000);
        const exactFrame = elapsed * activeReplay.fps;
        const idx0 = Math.floor(exactFrame);
        const alpha = exactFrame - idx0;
        let stillPlaying = false;

        for (const dieId in activeReplay.tracks) {
          const tr = activeReplay.tracks[dieId];
          const d = state.dice.find((x) => x.id === dieId);
          if (!d || d.grabbed || d.holderNick) continue;

          if (Array.isArray(tr.sounds)) {
            for (const snd of tr.sounds) {
              if (!snd[2] && idx0 >= snd[0]) {
                snd[2] = true;
                playClickSound(snd[1]);
              }
            }
          }

          const frames = tr.frames;
          if (idx0 >= frames.length - 1) {
            const last = frames[frames.length - 1];
            d.pos.set(last[0], last[1], last[2]);
            d.mesh.quaternion.set(last[3], last[4], last[5], last[6]);
            d.settled = true;
            d.face = tr.face;
            d.num = tr.num;
          } else {
            stillPlaying = true;
            d.settled = false;
            const f0 = frames[idx0];
            const f1 = frames[idx0 + 1];
            d.pos.set(
              f0[0] + (f1[0] - f0[0]) * alpha,
              f0[1] + (f1[1] - f0[1]) * alpha,
              f0[2] + (f1[2] - f0[2]) * alpha
            );
            const q0 = new THREE.Quaternion(f0[3], f0[4], f0[5], f0[6]);
            const q1 = new THREE.Quaternion(f1[3], f1[4], f1[5], f1[6]);
            d.mesh.quaternion.copy(q0).slerp(q1, alpha);
          }
        }

        if (stillPlaying) {
          active = true;
        } else {
          const finishedReplay = activeReplay;
          activeReplay = null;
          updateReadout();
          if (finishedReplay.onComplete) finishedReplay.onComplete();
        }
      }

      for (const d of state.dice) {
        if (!d.grabbed && d.holderNick && d.netHand) {
          d.netHand.shake *= Math.pow(0.08, dt);
          updateHeldDiePose(d, d.netHand.slot, d.netHand.wx, d.netHand.wz, d.netHand.shake, now, dt, hw, hh);
          active = true;
        }
        d.mesh.position.copy(d.pos);
      }

      renderAll();

      if (active) {
        rafId = requestAnimationFrame(frame);
      } else {
        rafId = 0;
      }
    };

    rafId = requestAnimationFrame(frame);
  }

  // =========================================================================
  // СИНХРОНИЗАЦИЯ С FIREBASE
  // =========================================================================
  function executeUnifiedThrow(movingList, label) {
    if (!movingList.length || !core) return;
    const sc = core.getScene();
    const hw = (sc.w || 2400) / 2;
    const hh = (sc.h || 1600) / 2;

    const simResult = simulateThrowTracks(movingList, state.dice, hw, hh);
    const simId = uid("sim_");
    playedSimIds.add(simId);

    activeReplay = {
      simId,
      startTime: performance.now(),
      fps: simResult.fps,
      tracks: simResult.tracks,
      onComplete: () => {
        const rolled = state.dice.filter((d) => simResult.tracks[d.id]);
        if (rolled.length) recordRollHistory(rolled, label);
      }
    };

    updateReadout();
    startLoop();

    const dicePatch = {};
    for (const d of state.dice) {
      const tr = simResult.tracks[d.id];
      if (!tr || d.mode === "self") continue;
      const last = tr.frames[tr.frames.length - 1];
      dicePatch[d.id] = {
        id: d.id,
        sc: d.sceneId,
        t: d.type,
        pct: !!d.isPct,
        bv: d.bonusVal || 0,
        th: d.themeId,
        scale: +d.unitScale.toFixed(2),
        mode: d.mode,
        by: d.byUid,
        face: tr.face,
        num: tr.num,
        p: [last[0], last[1], last[2]],
        q: [last[3], last[4], last[5], last[6]]
      };
    }

    if (Object.keys(dicePatch).length) {
      core.updatePluginPath(PLUGIN_ID, "dice", dicePatch);
    }

    const sharedTracks = {};
    for (const id in simResult.tracks) {
      const d = state.dice.find((x) => x.id === id);
      if (d && d.mode !== "self") {
        sharedTracks[id] = simResult.tracks[id];
      }
    }

    if (Object.keys(sharedTracks).length) {
      core.setPluginPath(PLUGIN_ID, "lastSim", {
        id: simId,
        sc: sc.id,
        by: core.getMyUid(),
        mode: state.mode,
        fps: simResult.fps,
        ts: Date.now(),
        tracks: sharedTracks
      });
    }
  }

  function syncHandToDb(force) {
    if (!core) return;
    const me = core.getMyUid();
    if (!hand || !hand.items.length) {
      handSeq++;
      core.setPluginPath(PLUGIN_ID, "hands/" + me, null);
      return;
    }
    const now = Date.now();
    if (!force && now - lastHandSync < 45) return;
    lastHandSync = now;
    handSeq++;

    const ids = hand.items
      .filter((it) => it.die.mode !== "self")
      .map((it) => it.die.id);

    if (ids.length) {
      core.setPluginPath(PLUGIN_ID, "hands/" + me, {
        by: me,
        seq: handSeq,
        nick: core.getNick() || "Игрок",
        sc: core.getScene().id,
        mode: state.mode,
        wx: Math.round(hand.wx),
        wz: Math.round(hand.wz),
        shake: +hand.shake.toFixed(2),
        ids
      });
    }
  }

  function recordRollHistory(list, label) {
    if (!core || !list.length) return;
    const id = uid("h_");

    const entry = {
      id,
      by: core.getMyUid(),
      nick: core.getNick() || "Игрок",
      mode: state.mode,
      label: label || "Бросок",
      sum: buildSummary(list),
      ts: Date.now(),
      dice: list.map((d) => ({ t: d.type, f: d.face, th: d.themeId, bv: d.bonusVal || 0 }))
    };
    state.history[id] = entry;
    lastAnnouncedHistId = id;
    renderHistory(true);

    if (state.mode !== "self") {
      core.setPluginPath(PLUGIN_ID, "history/" + id, entry);
      const ks = Object.keys(state.history).sort();
      if (ks.length > 25) {
        ks.slice(0, ks.length - 25).forEach((k) => {
          delete state.history[k];
          core.setPluginPath(PLUGIN_ID, "history/" + k, null);
        });
      }
    }
  }

  // =========================================================================
  // КОМПАКТНОЕ ОКНО ИСТОРИИ В ПРАВОМ НИЖНЕМ УГЛУ С АВТООТКРЫТИЕМ/ЗАКРЫТИЕМ
  // =========================================================================
  function ensureHistoryWidget() {
    if (histWidgetEl) return;
    histWidgetEl = document.createElement("div");
    histWidgetEl.id = "vd-corner-hist";
    histWidgetEl.style.cssText =
      "position:fixed;right:14px;bottom:14px;z-index:795;display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:none;";

    histWidgetEl.innerHTML =
      '<div id="vd-hw-panel" style="pointer-events:auto;display:none;width:285px;max-height:320px;background:rgba(36,32,27,0.96);border:2px solid #d9a75c;border-radius:16px;padding:10px;box-shadow:0 12px 30px rgba(0,0,0,0.65);flex-direction:column;gap:7px;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #52493d;padding-bottom:5px;font-size:12.5px">' +
          '<b>📜 Броски</b>' +
          '<div style="display:flex;align-items:center;gap:4px">' +
            '<select id="vd-hw-auto" title="Автозакрытие окна после броска" style="padding:2px 4px;font-size:10.5px;width:auto;border-radius:7px">' +
              '<option value="0">Не закрывать</option>' +
              '<option value="4">Авто 4с</option>' +
              '<option value="6" selected>Авто 6с</option>' +
              '<option value="10">Авто 10с</option>' +
            '</select>' +
            '<button type="button" id="vd-hw-clr" title="Очистить историю" style="padding:2px 6px;font-size:10.5px">🧹</button>' +
            '<button type="button" id="vd-hw-x" style="padding:2px 6px;font-size:10.5px">✕</button>' +
          '</div>' +
        '</div>' +
        '<div id="vd-hw-list" style="display:flex;flex-direction:column;gap:5px;overflow-y:auto;max-height:245px;padding-right:2px"></div>' +
      '</div>' +
      '<button type="button" id="vd-hw-toggle" class="cap-circle" style="pointer-events:auto;box-shadow:0 8px 20px rgba(0,0,0,0.55);border-color:#d9a75c" title="История бросков">📜</button>';

    document.body.appendChild(histWidgetEl);

    const panel = document.getElementById("vd-hw-panel");
    const toggleBtn = document.getElementById("vd-hw-toggle");
    const autoSel = document.getElementById("vd-hw-auto");

    toggleBtn.onclick = () => {
      clearTimeout(histCloseTimer);
      state.histOpen = !state.histOpen;
      panel.style.display = state.histOpen ? "flex" : "none";
      if (state.histOpen) renderHistory(false);
    };

    document.getElementById("vd-hw-x").onclick = () => {
      clearTimeout(histCloseTimer);
      state.histOpen = false;
      panel.style.display = "none";
    };

    autoSel.value = String(state.histAutoCloseSec);
    autoSel.onchange = () => {
      state.histAutoCloseSec = Number(autoSel.value) || 0;
      if (!state.histAutoCloseSec) clearTimeout(histCloseTimer);
    };

    document.getElementById("vd-hw-clr").onclick = () => {
      const ks = Object.keys(state.history);
      state.history = {};
      renderHistory(false);
      ks.forEach((k) => core?.setPluginPath(PLUGIN_ID, "history/" + k, null));
    };
  }

  function triggerHistoryPopup() {
    ensureHistoryWidget();
    if (!state.histAutoOpen) return;

    const panel = document.getElementById("vd-hw-panel");
    if (!panel) return;

    state.histOpen = true;
    panel.style.display = "flex";
    clearTimeout(histCloseTimer);

    if (state.histAutoCloseSec > 0) {
      histCloseTimer = setTimeout(() => {
        state.histOpen = false;
        panel.style.display = "none";
      }, state.histAutoCloseSec * 1000);
    }
  }

  function renderHistory(isNewRoll) {
    ensureHistoryWidget();
    const el = document.getElementById("vd-hw-list");
    if (!el || !core) return;

    const me = core.getMyUid();
    const gm = core.isGm();
    const list = Object.values(state.history)
      .filter((h) => h && (h.by === me || (h.mode !== "self" && (h.mode !== "gm" || gm))))
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
      .slice(0, 20);

    if (isNewRoll && list.length) {
      triggerHistoryPopup();
    }

    if (!list.length) {
      el.innerHTML = '<div style="font-size:11px;color:#b3a794;padding:4px">Бросков пока нет.</div>';
      return;
    }

    el.innerHTML = list.map((h, idx) => {
      const chips = (h.dice || []).map((d) => {
        if (d.t === "bonus") {
          const bv = Number(d.bv) || 0;
          const bg = bv >= 0 ? "#24543c" : "#6b2323";
          return `<span style="padding:1px 6px;border-radius:99px;background:${bg};color:#fff6d6;border:1px solid #ffd27d;font-size:11px;font-weight:800">🪙 ${d.f}</span>`;
        }
        const th = THEMES.find((t) => t.id === d.th) || THEMES[0];
        const def = getDieDef(d.t);
        return `<span style="padding:1px 5px;border-radius:5px;background:${def.bg || th.bg};color:${def.fg || th.fg};border:1px solid #756856;font-size:11px;font-weight:700">${d.t.toUpperCase()}: ${d.f}</span>`;
      }).join(" ");
      const timeStr = new Date(h.ts || 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const highlight = idx === 0 ? "border-color:#d9a75c;background:#26211a;" : "border-color:#52493d;background:#1c1916;";
      return (
        `<div style="${highlight}border-width:1px;border-style:solid;border-radius:9px;padding:6px 8px;font-size:11.5px">` +
          `<div style="display:flex;justify-content:space-between;color:#b3a794;font-size:10.5px"><b>${String(h.nick || "Игрок").replace(/</g, "&lt;")}</b><span>${h.label || ""} • ${timeStr}</span></div>` +
          `<div style="margin:4px 0;display:flex;flex-wrap:wrap;gap:3px">${chips}</div>` +
          `<div style="color:#ffd27d;font-weight:700;font-size:12px">${h.sum || ""}</div>` +
        `</div>`
      );
    }).join("");
  }

  // =========================================================================
  // УПРАВЛЕНИЕ МЫШЬЮ И КЛАВИШАМИ
  // =========================================================================
  function hitDie(sx, sy) {
    if (!state.dice.length || !core) return null;
    const sc = core.getScene();
    const wx = sx - (sc.w || 2400) / 2;
    const wz = sy - (sc.h || 1600) / 2;

    let best = null;
    let bestD = Infinity;
    for (let i = state.dice.length - 1; i >= 0; i--) {
      const d = state.dice[i];
      const dist = Math.hypot(wx - d.pos.x, wz - d.pos.z);
      if (dist <= d.hitR * 1.4 && dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    return best;
  }

  function throwList(list, vx, vz, label) {
    if (!list.length || !core) return;
    const me = core.getMyUid();
    const ang0 = Math.random() * Math.PI * 2;
    const spd0 = 640 + Math.random() * 380;

    list.forEach((d) => {
      const a = ang0 + (Math.random() - 0.5) * 0.65;
      const sp = spd0 * (0.85 + Math.random() * 0.3);
      const fvx = vx !== undefined ? vx + (Math.random() - 0.5) * 180 : Math.cos(a) * sp;
      const fvz = vz !== undefined ? vz + (Math.random() - 0.5) * 180 : Math.sin(a) * sp;

      d.byUid = me;
      d.mode = state.mode;
      d.holderNick = "";
      d.netHand = null;
      d.pos.y = Math.max(d.pos.y, d.groundY + d.hitR * 1.5);
      d.vel.set(fvx, 220 + Math.random() * 180, fvz);
      d.ang.set(fvz / d.hitR, (Math.random() - 0.5) * 14, -fvx / d.hitR);
      d.settled = false;
      d.grabbed = false;
    });

    executeUnifiedThrow(list, label || "Бросок");
  }

  function removeDice(ids, syncDb) {
    const removedSet = new Set(ids);
    for (const id of ids) {
      const idx = state.dice.findIndex((d) => d.id === id);
      if (idx !== -1) {
        scene?.remove(state.dice[idx].mesh);
        state.dice.splice(idx, 1);
      }
      state.selected.delete(id);
      if (syncDb && core) core.setPluginPath(PLUGIN_ID, "dice/" + id, null);
    }
    if (state.poolSpawnedIds.length) {
      state.poolSpawnedIds = state.poolSpawnedIds.filter((id) => !removedSet.has(id));
      if (!state.poolSpawnedIds.length) state.poolSpawnedSig = "";
    }
    updateReadout();
    renderAll();
  }

  function bindInput() {
    if (eventsReady) return;
    const vp = core?.getViewportEl?.() || document.getElementById("viewport");
    if (!vp) return;
    eventsReady = true;

    vp.addEventListener("pointerdown", (e) => {
      if (e.altKey || !core?.screenToStage) return;
      const pt = core.screenToStage(e.clientX, e.clientY);
      const hit = hitDie(pt.x, pt.y);

      if (e.button === 2 && hit) {
        e.stopPropagation();
        e.preventDefault();
        removeDice([hit.id], true);
        return;
      }

      if (e.button !== 0) return;

      if (hit) {
        e.stopPropagation();
        e.preventDefault();

        if (e.shiftKey) {
          if (state.selected.has(hit.id)) state.selected.delete(hit.id);
          else state.selected.add(hit.id);
          updateReadout();
          renderAll();
          return;
        }

        if (!state.selected.has(hit.id)) {
          state.selected.clear();
          state.selected.add(hit.id);
        }

        const sc = core.getScene();
        const wx = pt.x - (sc.w || 2400) / 2;
        const wz = pt.y - (sc.h || 1600) / 2;
        const list = state.dice.filter((d) => state.selected.has(d.id));

        const items = list.map((d) => {
          d.grabbed = true;
          d.settled = false;
          d.holderNick = "";
          d.netHand = null;
          d.vel.set(0, 0, 0);
          d.ang.set(0, 0, 0);
          return { die: d };
        });

        const now = performance.now();
        hand = {
          items,
          wx,
          wz,
          hist: [{ x: wx, z: wz, t: now }],
          moved: false,
          t0: now,
          shake: 0.35
        };

        updateReadout();
        syncHandToDb(true);
        startLoop();
        return;
      }

      if (e.shiftKey && state.dice.length) {
        e.stopPropagation();
        e.preventDefault();
        marquee = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
        renderAll();
      } else if (state.selected.size) {
        state.selected.clear();
        updateReadout();
        renderAll();
      }
    }, true);

    window.addEventListener("pointermove", (e) => {
      if (!core?.screenToStage) return;

      if (marquee) {
        const pt = core.screenToStage(e.clientX, e.clientY);
        marquee.x2 = pt.x;
        marquee.y2 = pt.y;
        renderAll();
        return;
      }

      if (!hand) return;

      const sc = core.getScene();
      const pt = core.screenToStage(e.clientX, e.clientY);
      const wx = pt.x - (sc.w || 2400) / 2;
      const wz = pt.y - (sc.h || 1600) / 2;
      const dist = Math.hypot(wx - hand.wx, wz - hand.wz);
      if (dist > 4) hand.moved = true;

      hand.shake = clamp(hand.shake + dist * 0.012, 0, 2.2);
      hand.wx = wx;
      hand.wz = wz;

      const now = performance.now();
      hand.hist.push({ x: wx, z: wz, t: now });
      while (hand.hist.length > 6 && now - hand.hist[0].t > 140) hand.hist.shift();
    }, true);

    const release = () => {
      if (marquee) {
        const sc = core.getScene();
        const hw = (sc.w || 2400) / 2;
        const hh = (sc.h || 1600) / 2;
        const x1 = Math.min(marquee.x1, marquee.x2);
        const x2 = Math.max(marquee.x1, marquee.x2);
        const y1 = Math.min(marquee.y1, marquee.y2);
        const y2 = Math.max(marquee.y1, marquee.y2);

        state.selected.clear();
        state.dice.forEach((d) => {
          if (d.pos.x + hw >= x1 && d.pos.x + hw <= x2 && d.pos.z + hh >= y1 && d.pos.z + hh <= y2) {
            state.selected.add(d.id);
          }
        });
        marquee = null;
        updateReadout();
        renderAll();
        return;
      }

      if (!hand) return;
      const g = hand;
      hand = null;
      syncHandToDb(true);

      const now = performance.now();
      let vx = 0, vz = 0;
      if (g.hist.length >= 2 && now - g.hist[g.hist.length - 1].t < 130) {
        const dt = Math.max(0.016, (now - g.hist[0].t) / 1000);
        vx = clamp((g.hist[g.hist.length - 1].x - g.hist[0].x) / dt, -2200, 2200);
        vz = clamp((g.hist[g.hist.length - 1].z - g.hist[0].z) / dt, -2200, 2200);
      }

      const list = g.items.map((it) => it.die);
      if (!g.moved && now - g.t0 < 300) {
        throwList(list, undefined, undefined, "Подброс");
      } else if (Math.hypot(vx, vz) > 190 || g.shake > 0.7) {
        throwList(list, vx, vz, "Бросок рукой");
      } else {
        const me = core.getMyUid();
        const patch = {};
        list.forEach((d) => {
          d.byUid = me;
          d.grabbed = false;
          d.pos.y = d.groundY;
          d.settled = true;
          const ev = detectTopFaceFromQuat(d.type, d.isPct, d.normals, d.mesh.quaternion, d.bonusVal);
          d.face = ev.face;
          d.num = ev.num;
          if (d.mode !== "self") {
            patch[d.id] = {
              id: d.id,
              sc: d.sceneId,
              t: d.type,
              pct: !!d.isPct,
              bv: d.bonusVal || 0,
              th: d.themeId,
              scale: +d.unitScale.toFixed(2),
              mode: d.mode,
              by: me,
              face: d.face,
              num: d.num,
              p: [Math.round(d.pos.x), +d.pos.y.toFixed(1), Math.round(d.pos.z)],
              q: [
                +d.mesh.quaternion.x.toFixed(5),
                +d.mesh.quaternion.y.toFixed(5),
                +d.mesh.quaternion.z.toFixed(5),
                +d.mesh.quaternion.w.toFixed(5)
              ]
            };
          }
        });
        if (Object.keys(patch).length) core.updatePluginPath(PLUGIN_ID, "dice", patch);
        updateReadout();
        renderAll();
      }
    };

    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);

    window.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "KeyR") {
        if (hand) {
          e.preventDefault();
          hand.shake = 2.2;
          playClickSound(0.35);
          return;
        }
        if (state.selected.size) {
          e.preventDefault();
          throwList(state.dice.filter((d) => state.selected.has(d.id)), undefined, undefined, "Переброс (R)");
        }
      } else if (e.code === "Space" && state.selected.size) {
        e.preventDefault();
        throwList(state.dice.filter((d) => state.selected.has(d.id)), undefined, undefined, "Подброс");
      } else if ((e.key === "Delete" || e.key === "Backspace") && state.selected.size) {
        e.preventDefault();
        removeDice(Array.from(state.selected), true);
      }
    });
  }

  // =========================================================================
  // СОЗДАНИЕ И СИНХРОНИЗАЦИЯ КУБОВ И ФИШЕК БОНУСА (ЛИМИТ 20 ШТ. НА СЦЕНУ)
  // =========================================================================
  function createDieMeshAndRecord(spec) {
    const oldIdx = state.dice.findIndex((x) => x.id === spec.id);
    if (oldIdx !== -1) {
      scene?.remove(state.dice[oldIdx].mesh);
      state.dice.splice(oldIdx, 1);
    }

    const def = getDieDef(spec.t);
    const unitScale = Number(spec.scale) || 26;
    const bonusVal = Number(spec.bv) || 0;
    const gData = getGeometryData(def.shape);
    const mats = getMaterials(spec.t, !!spec.pct, spec.th || state.themeId, bonusVal);

    const mesh = new THREE.Mesh(gData.geom, mats);
    mesh.scale.setScalar(unitScale);
    if (Array.isArray(spec.p)) mesh.position.set(spec.p[0], spec.p[1], spec.p[2]);
    if (Array.isArray(spec.q)) mesh.quaternion.set(spec.q[0], spec.q[1], spec.q[2], spec.q[3]);
    scene.add(mesh);

    const die = {
      id: spec.id,
      sceneId: spec.sc,
      type: spec.t,
      isPct: !!spec.pct,
      bonusVal,
      themeId: spec.th || state.themeId,
      unitScale,
      groundY: gData.groundOffset * unitScale,
      hitR: gData.hitRadius * unitScale,
      mode: spec.mode || "public",
      byUid: spec.by || "",
      mesh,
      normals: gData.normals,
      pos: new THREE.Vector3(...(spec.p || [0, gData.groundOffset * unitScale, 0])),
      vel: new THREE.Vector3(0, 0, 0),
      ang: new THREE.Vector3(0, 0, 0),
      settled: true,
      grabbed: false,
      holderNick: "",
      netHand: null,
      face: spec.face || "",
      num: Number(spec.num) || 0
    };

    if (!die.face) {
      const ev = detectTopFaceFromQuat(die.type, die.isPct, die.normals, mesh.quaternion, bonusVal);
      die.face = ev.face;
      die.num = ev.num;
    }

    state.dice.push(die);
    return die;
  }

  async function spawnDice(specs, label) {
    if (!core || !specs.length) return [];
    await loadThree();
    const sc = core.getScene();
    if (!ensureLayers()) return [];

    const overflow = state.dice.length + specs.length - MAX_DICE;
    if (overflow > 0) {
      const oldestIds = state.dice.slice(0, overflow).map((d) => d.id);
      removeDice(oldestIds, true);
    }

    activeSceneId = sc.id;
    const gridStep = Math.max(30, Number(sc.grid) || 60);
    const unitScale = gridStep * 0.44 * clamp(state.scale, 0.65, 1.5);
    const vp = core.getViewportEl()?.getBoundingClientRect();
    const w = sc.w || 2400;
    const h = sc.h || 1600;
    const cPt = vp && core.screenToStage
      ? core.screenToStage(vp.left + vp.width / 2, vp.top + vp.height / 2)
      : { x: w / 2, y: h / 2 };

    const cx = clamp(cPt.x - w / 2, -w / 2 + 120, w / 2 - 120);
    const cz = clamp(cPt.y - h / 2, -h / 2 + 120, h / 2 - 120);
    const ang = Math.random() * Math.PI * 2;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);

    state.selected.clear();
    const created = [];

    specs.forEach((sp, idx) => {
      const id = uid(sp.type === "bonus" ? "b_" : "d_");
      const spread = (idx - (specs.length - 1) / 2) * unitScale * 2.1;
      const sx = cx - dx * 200 - dz * spread;
      const sz = cz - dz * 200 + dx * spread;
      const sy = unitScale * (2.6 + Math.random());
      const spd = 600 + Math.random() * 240;
      const vx = dx * spd;
      const vz = dz * spd;
      const hitR = getGeometryData(getDieDef(sp.type).shape).hitRadius * unitScale;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));

      const die = createDieMeshAndRecord({
        id,
        sc: sc.id,
        t: sp.type,
        pct: !!sp.pct,
        bv: sp.bonusVal || 0,
        th: state.themeId,
        scale: unitScale,
        mode: state.mode,
        by: core.getMyUid(),
        p: [sx, sy, sz],
        q: [q.x, q.y, q.z, q.w]
      });

      die.vel.set(vx, 180 + Math.random() * 140, vz);
      die.ang.set(vz / hitR, (Math.random() - 0.5) * 14, -vx / hitR);
      die.settled = false;

      state.selected.add(id);
      created.push(die);
    });

    executeUnifiedThrow(created, label);
    return created.map((d) => d.id);
  }

  function applyRemoteState(remoteDice, remoteHands, remoteSim) {
    if (!core || !THREE) return;
    const sc = core.getScene();
    if (!sc) return;

    const me = core.getMyUid();
    const gm = core.isGm();
    const valid = new Set();

    Object.values(remoteDice || {}).forEach((sp) => {
      if (!sp?.id) return;
      if (sp.sc && sp.sc !== sc.id) return;
      if (sp.mode === "self" && sp.by !== me) return;
      if (sp.mode === "gm" && !gm && sp.by !== me) return;
      valid.add(sp.id);
    });

    if (valid.size) {
      if (!ensureLayers()) return;
      activeSceneId = sc.id;
    }

    for (let i = state.dice.length - 1; i >= 0; i--) {
      const d = state.dice[i];
      if (d.mode === "self") continue;
      if (!valid.has(d.id)) {
        scene?.remove(d.mesh);
        state.selected.delete(d.id);
        state.dice.splice(i, 1);
      }
    }

    let hasIncomingSim = false;
    if (
      remoteSim &&
      remoteSim.id &&
      !playedSimIds.has(remoteSim.id) &&
      remoteSim.by !== me &&
      (!remoteSim.sc || remoteSim.sc === sc.id) &&
      remoteSim.mode !== "self" &&
      (remoteSim.mode !== "gm" || gm) &&
      Date.now() - (remoteSim.ts || 0) < 8000 &&
      remoteSim.tracks
    ) {
      playedSimIds.add(remoteSim.id);
      hasIncomingSim = true;
    }

    Object.values(remoteDice || {}).forEach((sp) => {
      if (!sp?.id || !valid.has(sp.id)) return;
      let d = state.dice.find((x) => x.id === sp.id);

      if (!d) {
        if (state.dice.length >= MAX_DICE) return;
        d = createDieMeshAndRecord(sp);
      } else if (!d.grabbed && !d.holderNick && (!activeReplay || !activeReplay.tracks[d.id]) && !hasIncomingSim) {
        if (Array.isArray(sp.p)) d.pos.set(...sp.p);
        if (Array.isArray(sp.q)) d.mesh.quaternion.set(...sp.q);
        d.mesh.position.copy(d.pos);
        d.settled = true;
        if (sp.face) {
          d.face = sp.face;
          d.num = Number(sp.num) || 0;
        } else {
          const ev = detectTopFaceFromQuat(d.type, d.isPct, d.normals, d.mesh.quaternion, d.bonusVal);
          d.face = ev.face;
          d.num = ev.num;
        }
      }
    });

    if (hasIncomingSim) {
      const clonedTracks = {};
      for (const id in remoteSim.tracks) {
        const src = remoteSim.tracks[id];
        if (!src || !Array.isArray(src.frames) || !src.frames.length) continue;
        const d = state.dice.find((x) => x.id === id);
        if (d) {
          d.holderNick = "";
          d.netHand = null;
        }
        clonedTracks[id] = {
          frames: src.frames,
          sounds: Array.isArray(src.sounds) ? src.sounds.map((s) => [s[0], s[1], false]) : [],
          face: src.face,
          num: src.num
        };
      }
      if (Object.keys(clonedTracks).length) {
        activeReplay = {
          simId: remoteSim.id,
          startTime: performance.now(),
          fps: remoteSim.fps || 30,
          tracks: clonedTracks
        };
      }
    }

    let anyHand = false;
    const held = new Map();
    Object.values(remoteHands || {}).forEach((h) => {
      if (!h?.by || h.by === me) return;
      if (h.sc && h.sc !== sc.id) return;
      if (h.mode === "self" || (h.mode === "gm" && !gm)) return;

      const prevSeq = remoteHandSeq.get(h.by) || 0;
      if (h.seq && h.seq < prevSeq) return;
      if (h.seq) remoteHandSeq.set(h.by, h.seq);

      const ids = Array.isArray(h.ids) ? h.ids : [];
      ids.forEach((id, slot) => {
        held.set(id, {
          nick: h.nick || "Игрок",
          slot,
          wx: Number(h.wx) || 0,
          wz: Number(h.wz) || 0,
          shake: Number(h.shake) || 0
        });
      });
    });

    state.dice.forEach((d) => {
      if (d.grabbed) return;
      const h = held.get(d.id);
      if (h) {
        d.holderNick = h.nick;
        d.settled = false;
        d.netHand = {
          slot: h.slot,
          wx: h.wx,
          wz: h.wz,
          shake: Math.max(d.netHand?.shake || 0, h.shake)
        };
        anyHand = true;
      } else if (d.holderNick) {
        d.holderNick = "";
        d.netHand = null;
      }
    });

    updateReadout();
    if (activeReplay || anyHand || (hand && hand.items.length)) {
      startLoop();
    } else if (renderer) {
      renderAll();
    }
  }

  function syncFromRemote(remoteDice, remoteHands, remoteSim) {
    if (!core) return;
    if (THREE) {
      applyRemoteState(remoteDice, remoteHands, remoteSim);
      return;
    }
    const hasAny = Object.keys(remoteDice || {}).length > 0;
    if (!hasAny) return;
    loadThree().then(() => {
      applyRemoteState(state.remoteDice, state.remoteHands, state.remoteSim);
    }).catch(() => {});
  }

  // =========================================================================
  // УДОБНОЕ МЕНЮ СО СБОРОМ ПУЛА, ФИШКОЙ БОНУСА И БЫСТРЫМИ ДЕЙСТВИЯМИ
  // =========================================================================
  function updateReadout() {
    const cntEl = document.getElementById("vd-cnt-lbl");
    if (cntEl) cntEl.textContent = `${state.dice.length}/${MAX_DICE}`;

    const box = document.getElementById("vd-readout");
    if (!box) return;
    const list = state.selected.size ? state.dice.filter((d) => state.selected.has(d.id)) : state.dice;
    if (!list.length) {
      box.innerHTML = '<span style="color:#b3a794">На столе пока нет кубов и фишек.</span>';
      return;
    }
    if (list.some((d) => !d.settled)) {
      box.innerHTML = '<span style="color:#d9a75c">🎲 Кубы бросаются...</span>';
      return;
    }
    const chips = list.map((d) => {
      if (d.type === "bonus") {
        const bg = (d.bonusVal || 0) >= 0 ? "#24543c" : "#6b2323";
        return `<span style="padding:2px 7px;border-radius:99px;background:${bg};border:1px solid #ffd27d;color:#fff6d6;font-size:11px;font-weight:700">🪙 ${d.face}</span>`;
      }
      return `<span style="padding:2px 6px;border-radius:6px;background:#36312b;border:1px solid #756856;font-size:11px">${d.type.toUpperCase()}: <b style="color:#ffd27d">${d.face}</b></span>`;
    }).join(" ");
    box.innerHTML =
      `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#b3a794;margin-bottom:4px">` +
        `<span>${state.selected.size ? "Выделено" : "На столе"} (${list.length})</span>` +
        `<b style="color:#ffd27d;font-size:12.5px">${buildSummary(list)}</b>` +
      `</div>` +
      `<div style="display:flex;flex-wrap:wrap;gap:4px">${chips}</div>`;
  }

  const CARD_HTML = `
    <div class="bbl-hdr">
      <b>🎲 3D-Кубы <span id="vd-cnt-lbl" style="font-size:11px;color:#b3a794;font-weight:400">0/${MAX_DICE}</span></b>
      <button type="button" class="sub-x" style="padding:2px 7px;font-size:11px">✕</button>
    </div>

    <div class="bbl-sec">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="bbl-lbl">1. Соберите пул кубов</span>
        <select id="vd-sys" style="padding:3px 7px;font-size:11.5px;width:auto">${Object.entries(SYSTEMS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("")}</select>
      </div>
      <div id="vd-grid" style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-top:2px"></div>
      <div id="vd-pool-box" style="margin-top:4px;padding:6px;background:#1c1916;border:1px solid #52493d;border-radius:9px;min-height:34px"></div>
    </div>

    <div class="bbl-sec">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span class="bbl-lbl">2. Фишка бонуса</span>
        <div style="display:flex;align-items:center;gap:3px">
          <button type="button" class="btn-s vd-bstep" data-d="-5" style="padding:3px 6px;font-size:11px">-5</button>
          <button type="button" class="btn-s vd-bstep" data-d="-1" style="padding:3px 7px;font-size:11px">-1</button>
          <input type="number" id="vd-bonus" value="0" min="-99" max="99" style="width:48px;padding:3px 4px;text-align:center;font-weight:700;font-size:12px">
          <button type="button" class="btn-s vd-bstep" data-d="1" style="padding:3px 7px;font-size:11px">+1</button>
          <button type="button" class="btn-s vd-bstep" data-d="5" style="padding:3px 6px;font-size:11px">+5</button>
        </div>
      </div>

      <button type="button" class="btn-p" id="vd-throw-pool" style="width:100%;padding:8px;font-size:12.5px;margin-top:4px">🎲 Выберите кубы</button>

      <div style="display:grid;grid-template-columns:auto 1fr auto;gap:5px;margin-top:4px">
        <button type="button" class="btn-s" id="vd-all" style="padding:5px 9px;font-size:11px" title="Выделить все кубы на столе">☑ Все</button>
        <button type="button" class="btn-s" id="vd-roll" style="padding:5px;font-size:11px">🔄 Перебросить выделенное</button>
        <button type="button" class="btn-d" id="vd-clr" style="padding:5px 9px;font-size:11px" title="Убрать все кубы со стола">🧹</button>
      </div>
    </div>

    <div class="bbl-sec" id="vd-readout" style="min-height:38px;font-size:11.5px"></div>

    <div class="bbl-sec">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="bbl-lbl">Цвет кубов</span>
        <div id="vd-themes" style="display:flex;gap:4px"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr auto auto;gap:6px;align-items:center;margin-top:3px">
        <select id="vd-mode" style="padding:4px 6px;font-size:11px"><option value="public">👁️ Видят все</option><option value="gm">👑 Только ГМ</option><option value="self">🕵️ Только мне</option></select>
        <label class="chk-row" style="font-size:11px"><input type="checkbox" id="vd-aopen" checked> 📜 Окно</label>
        <label class="chk-row" style="font-size:11px"><input type="checkbox" id="vd-snd" checked> 🔊</label>
      </div>
      <label style="display:grid;gap:2px;font-size:11px;color:#b3a794;margin-top:2px">
        <span>Размер кубов: <b id="vd-slbl" style="color:#efe6d5">100%</b></span>
        <input type="range" id="vd-srng" min="70" max="150" value="100">
      </label>
    </div>`;

  function bindCard(card) {
    if (!card) return;

    const sysSel = document.getElementById("vd-sys");
    const grid = document.getElementById("vd-grid");
    const renderGrid = () => {
      grid.innerHTML = "";
      (SYSTEMS[state.system] || SYSTEMS.standard).dice.forEach((d) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn-s";
        b.dataset.ptype = d.type;
        b.style.cssText = "padding:6px 4px;font-size:11.5px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:4px;";
        b.innerHTML = `<span>${d.label}</span><span class="vd-pcnt" style="font-size:11px;color:#b3a794">+</span>`;
        b.onclick = () => addToPool(d.type, 1);
        b.oncontextmenu = (e) => {
          e.preventDefault();
          addToPool(d.type, -1);
        };
        grid.appendChild(b);
      });
      renderPoolUi();
    };
    sysSel.value = state.system;
    sysSel.onchange = () => { state.system = sysSel.value; renderGrid(); };
    renderGrid();

    const bonusIn = document.getElementById("vd-bonus");
    bonusIn.value = String(state.bonus);
    const setBonus = (v) => {
      let next = clamp(Math.round(Number(v) || 0), -99, 99);
      if (state.bonus === 0 && next !== 0 && getPoolMeshCount() + 1 > MAX_DICE) {
        next = 0;
      }
      state.bonus = next;
      bonusIn.value = String(state.bonus);
      renderPoolUi();
      updateReadout();
    };
    bonusIn.oninput = () => setBonus(bonusIn.value);
    card.querySelectorAll(".vd-bstep").forEach((b) => {
      b.onclick = () => setBonus(state.bonus + Number(b.dataset.d));
    });

    document.getElementById("vd-throw-pool").onclick = throwCollectedPool;

    document.getElementById("vd-all").onclick = () => {
      const sc = core?.getScene();
      state.dice.forEach((d) => { if (!sc || d.sceneId === sc.id) state.selected.add(d.id); });
      updateReadout();
      renderAll();
    };
    document.getElementById("vd-roll").onclick = () => {
      if (!state.selected.size) document.getElementById("vd-all").onclick();
      throwList(state.dice.filter((d) => state.selected.has(d.id)), undefined, undefined, "Переброс");
    };
    document.getElementById("vd-clr").onclick = () => {
      removeDice(state.dice.map((d) => d.id), true);
      state.poolSpawnedIds = [];
      state.poolSpawnedSig = "";
    };

    const thWrap = document.getElementById("vd-themes");
    thWrap.innerHTML = "";
    THEMES.forEach((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch" + (t.id === state.themeId ? " on" : "");
      b.style.cssText = `width:18px;height:18px;background:${t.bg};border-color:${t.edge};`;
      b.title = t.name;
      b.onclick = () => {
        state.themeId = t.id;
        thWrap.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", x === b));
      };
      thWrap.appendChild(b);
    });

    const mode = document.getElementById("vd-mode");
    mode.value = state.mode;
    mode.onchange = () => { state.mode = mode.value; };

    const aopen = document.getElementById("vd-aopen");
    aopen.checked = state.histAutoOpen;
    aopen.onchange = () => { state.histAutoOpen = aopen.checked; };

    const snd = document.getElementById("vd-snd");
    snd.checked = state.sound;
    snd.onchange = () => { state.sound = snd.checked; };

    const rng = document.getElementById("vd-srng");
    const lbl = document.getElementById("vd-slbl");
    rng.value = Math.round(state.scale * 100);
    lbl.textContent = rng.value + "%";
    rng.oninput = () => {
      state.scale = (Number(rng.value) || 100) / 100;
      lbl.textContent = rng.value + "%";
    };

    renderPoolUi();
    updateReadout();
  }

  const plugin = {
    id: PLUGIN_ID,
    icon: "🎲",
    title: "Физичные 3D-кубы",
    accent: "var(--mustard)",
    cardHtml: CARD_HTML,
    buttonsHtml:
      ["d20", "d12", "d10", "d8", "d6", "d4", "d100", "dF"]
        .map((t) => `<button type="button" class="cap-circle" data-qd="${t}" title="Быстрый бросок 1${t}">${t === "d100" ? "%" : t === "dF" ? "F" : t.slice(1)}</button>`)
        .join("") +
      '<button type="button" class="cap-circle" id="vd-broll" title="Перебросить кубы на столе">🔄</button>' +
      '<button type="button" class="cap-circle" id="vd-bclr" title="Убрать все кубы со стола">🧹</button>' +
      '<button type="button" class="cap-circle" id="vd-bopen" title="Меню сборки пула и бонусов">⚙️</button>',

    onMount({ capsuleEl: cap, cardEl: card }) {
      ensureHistoryWidget();
      if (card) card.style.pointerEvents = "auto";
      cap.querySelectorAll("[data-qd]").forEach((b) => {
        b.onclick = () => quickRollSingle(b.dataset.qd);
      });
      document.getElementById("vd-broll").onclick = () => {
        if (!state.selected.size) state.dice.forEach((d) => state.selected.add(d.id));
        throwList(state.dice.filter((d) => state.selected.has(d.id)), undefined, undefined, "Переброс");
      };
      document.getElementById("vd-bclr").onclick = () => {
        removeDice(state.dice.map((d) => d.id), true);
        state.poolSpawnedIds = [];
        state.poolSpawnedSig = "";
      };
      document.getElementById("vd-bopen").onclick = () => {
        if (card && card.classList.toggle("open")) bindCard(card);
      };
      if (card) {
        card.classList.add("open");
        bindCard(card);
      }
      renderPoolUi();
    },

    onToggle(on) {
      ensureHistoryWidget();
      if (on) loadThree().then(() => core && ensureLayers()).catch(() => {});
    },

    onData(data) {
      const d = data || {};
      state.remoteDice = d.dice || {};
      state.remoteHands = d.hands || {};
      state.remoteSim = d.lastSim || null;

      const incHist = d.history || {};
      let newestId = null;
      let newestTs = 0;
      for (const k in incHist) {
        if (!state.history[k] && incHist[k]) {
          if ((incHist[k].ts || 0) > newestTs) {
            newestTs = incHist[k].ts || 0;
            newestId = k;
          }
        }
        state.history[k] = incHist[k];
      }

      const isFreshIncoming = newestId && newestId !== lastAnnouncedHistId && Date.now() - newestTs < 8000;
      if (isFreshIncoming) lastAnnouncedHistId = newestId;

      syncFromRemote(state.remoteDice, state.remoteHands, state.remoteSim);
      renderHistory(!!isFreshIncoming);
    },

    onSync() {
      const sc = core?.getScene();
      if (activeSceneId && sc && sc.id !== activeSceneId) {
        state.dice.forEach((d) => scene?.remove(d.mesh));
        state.dice = [];
        state.selected.clear();
        state.poolSpawnedIds = [];
        state.poolSpawnedSig = "";
        activeSceneId = sc.id;
        syncFromRemote(state.remoteDice, state.remoteHands, state.remoteSim);
      } else if (sc && renderer) {
        renderAll();
      }
    }
  };

  function boot() {
    if (isRegistered) return;
    if (window.VTT_CORE?.registerPlugin) {
      isRegistered = true;
      core = window.VTT_CORE;
      core.on("camera", () => { if (renderer && state.dice.length) renderAll(); });
      core.on("ready", () => { bindInput(); ensureHistoryWidget(); });
      core.on("sync", () => bindInput());
      core.registerPlugin(plugin);
    } else {
      (window.VTT_PLUGINS = window.VTT_PLUGINS || []).push(plugin);
    }
  }

  boot();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  setTimeout(boot, 250);
})();
