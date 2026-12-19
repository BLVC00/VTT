(function () {
  "use strict";

  const PLUGIN_ID = "token_sheet";
  const LIB_STORAGE_KEY = "vtt_token_library_v1";

  const ZONE_SHAPES = [
    { id: "aura",   icon: "⭕", name: "Аура" },
    { id: "circle", icon: "🎯", name: "Сфера" },
    { id: "cone",   icon: "📐", name: "Конус" },
    { id: "line",   icon: "📏", name: "Линия" },
    { id: "square", icon: "⬜", name: "Куб" }
  ];

  const ZONE_COLORS = ["#d4836a", "#5e9eff", "#76a69e", "#8fa372", "#a389a6", "#ffd27d"];
  const LIGHT_COLORS = ["#ffd27d", "#ff8c42", "#9fd8ff", "#8fa372", "#c59bff", "#ff5e7e"];
  const TAG_COLORS = ["#d9a75c", "#76a69e", "#d4836a", "#8fa372", "#a389a6", "#5e9eff"];

  const SPELL_PRESETS = [
    { name: "Удар оружием", icon: "⚔️", res: "none", cost: 0, zShape: "",       zSize: 1, color: "#d9a75c", desc: "Ближняя или дальняя атака без затрат ресурсов." },
    { name: "Огненный шар", icon: "🔥", res: "mana", cost: 3, zShape: "circle", zSize: 4, color: "#d4836a", desc: "Взрыв пламени по области." },
    { name: "Ледяной конус",icon: "❄️", res: "mana", cost: 2, zShape: "cone",   zSize: 3, color: "#5e9eff", desc: "Волна холода веером перед заклинателем." },
    { name: "Молния",       icon: "⚡", res: "mana", cost: 2, zShape: "line",   zSize: 6, color: "#ffd27d", desc: "Пробивающий разряд по прямой линии." },
    { name: "Исцеление",    icon: "💚", res: "mana", cost: 2, zShape: "",       zSize: 1, color: "#8fa372", desc: "Восстанавливает здоровье цели." },
    { name: "Аура защиты",  icon: "🛡️", res: "stam", cost: 2, zShape: "aura",   zSize: 2, color: "#76a69e", desc: "Защитное поле вокруг персонажа." }
  ];

  const S = {
    zones: {},
    activeAim: null,
    rotZoneId: null,
    selectedZoneId: null,

    dockTab: "skills",     // skills | zones | stats
    dockCollapsed: false,
    zoneDraftShape: "circle",
    zoneDraftSize: 3,
    zoneDraftColor: "#d4836a",
    zoneDraftLabel: "",

    libSearch: "",
    library: []
  };

  let core = null;
  let zonesCanvas = null;
  let fxCanvas = null;
  let hudLayer = null;
  let bottomDock = null;
  let libCardEl = null;
  let notesModalEl = null;
  let spellModalEl = null;
  let tagPopoverEl = null;
  let modalTokId = null;
  let spellModalState = null;
  let domObs = null;
  let rafId = 0;
  let eventsReady = false;
  let ctxHookReady = false;
  let lastRenderSig = "";

  const floaters = [];
  const pulses = [];

  const uid = (p) => (p || "zn_") + Math.random().toString(36).slice(2, 9);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function hexToRgba(hex, alpha) {
    let h = String(hex || "#d4836a").replace("#", "").trim();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    if (isNaN(n)) return `rgba(212, 131, 106, ${alpha})`;
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${clamp(alpha, 0, 1)})`;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m]);
  }

  function normalizeTags(rawTags) {
    if (!Array.isArray(rawTags)) return [];
    return rawTags
      .map((t, i) => {
        if (!t) return null;
        if (typeof t === "string") {
          return { name: t.trim(), desc: "", color: TAG_COLORS[i % TAG_COLORS.length] };
        }
        return {
          name: String(t.name || "").trim(),
          desc: String(t.desc || "").trim(),
          color: t.color || TAG_COLORS[i % TAG_COLORS.length]
        };
      })
      .filter((t) => t && t.name);
  }

  function normalizeSpells(rawSpells) {
    if (!Array.isArray(rawSpells)) return [];
    return rawSpells.map((sp) => ({
      id: sp.id || uid("sp_"),
      name: String(sp.name || "Заклинание"),
      icon: String(sp.icon || "✨"),
      res: sp.res || "mana",
      cost: Math.max(0, Number(sp.cost) || 0),
      zShape: sp.zShape || "",
      zSize: Math.max(1, Math.min(25, Number(sp.zSize) || 3)),
      color: sp.color || (sp.res === "mana" ? "#5e9eff" : sp.res === "stam" ? "#ffd27d" : "#d4836a"),
      desc: String(sp.desc || "")
    }));
  }

  // =========================================================================
  // БИБЛИОТЕКА ШАБЛОНОВ ТОКЕНОВ (В ОТДЕЛЬНОМ ОКНЕ БАБЛ-МЕНЮ)
  // =========================================================================
  function loadLibrary() {
    try {
      const raw = JSON.parse(localStorage.getItem(LIB_STORAGE_KEY) || "[]");
      S.library = Array.isArray(raw) ? raw : [];
    } catch (e) {
      S.library = [];
    }
  }

  function saveLibrary() {
    try {
      localStorage.setItem(LIB_STORAGE_KEY, JSON.stringify(S.library));
    } catch (e) {}
  }

  function saveTokenToLibrary(tok) {
    if (!tok) return;
    const statsCopy = JSON.parse(JSON.stringify(getTokenStats(tok)));
    const entry = {
      libId: uid("lib_"),
      name: tok.name || "Герой",
      img: tok.img || "",
      w: tok.w || 60,
      h: tok.h || 60,
      imgZoom: tok.imgZoom || 100,
      imgX: tok.imgX || 0,
      imgY: tok.imgY || 0,
      lightRadius: tok.lightRadius || 0,
      lightColor: tok.lightColor || "#ffd27d",
      lightFlicker: !!tok.lightFlicker,
      stats: statsCopy
    };
    S.library.unshift(entry);
    if (S.library.length > 50) S.library.length = 50;
    saveLibrary();

    const r = getLiveTokenRect(tok);
    spawnFloater(r.cx, r.y - 14, "📚 Сохранено в библиотеку", "#ffd27d");
    renderLibraryCard();
  }

  function duplicateTokenOnMap(tok) {
    if (!tok || !core) return;
    const sc = core.getScene();
    const step = Math.max(20, Number(sc.grid) || 60);
    const statsCopy = JSON.parse(JSON.stringify(getTokenStats(tok)));
    const newId = uid("tok_");

    core.spawnItem({
      id: newId,
      scene: sc.id,
      kind: "tok",
      name: tok.name || "Копия",
      img: tok.img || "",
      x: Math.min(sc.w - (tok.w || step), Math.round(tok.x + step)),
      y: Math.round(tok.y),
      w: tok.w || step,
      h: tok.h || step,
      imgZoom: tok.imgZoom || 100,
      imgX: tok.imgX || 0,
      imgY: tok.imgY || 0,
      lightRadius: tok.lightRadius || 0,
      lightColor: tok.lightColor || "#ffd27d",
      lightFlicker: !!tok.lightFlicker,
      gmOnly: !!(tok.gmOnly && core.isGm()),
      gmProtected: !!(tok.gmProtected && core.isGm()),
      stats: statsCopy
    });

    core.selectItem(newId);
    spawnPulse(tok.x + step + (tok.w || step) / 2, tok.y + (tok.h || step) / 2, (tok.w || step) * 0.9, "#76a69e");
  }

  function spawnFromLibrary(entry) {
    if (!entry || !core) return;
    const sc = core.getScene();
    const cam = core.getCamera();
    const vp = core.getViewportEl()?.getBoundingClientRect();
    const cx = vp ? (vp.width / 2 - cam.x) / cam.zoom : sc.w / 2;
    const cy = vp ? (vp.height / 2 - cam.y) / cam.zoom : sc.h / 2;
    const step = Math.max(20, Number(sc.grid) || 60);
    const w = entry.w || step;
    const h = entry.h || step;
    const newId = uid("tok_");

    core.spawnItem({
      id: newId,
      scene: sc.id,
      kind: "tok",
      name: entry.name || "Герой",
      img: entry.img || "",
      x: Math.round(cx - w / 2),
      y: Math.round(cy - h / 2),
      w,
      h,
      imgZoom: entry.imgZoom || 100,
      imgX: entry.imgX || 0,
      imgY: entry.imgY || 0,
      lightRadius: entry.lightRadius || 0,
      lightColor: entry.lightColor || "#ffd27d",
      lightFlicker: !!entry.lightFlicker,
      stats: JSON.parse(JSON.stringify(entry.stats || {}))
    });

    core.selectItem(newId);
    spawnPulse(cx, cy, w * 0.9, "#8fa372");
  }

  function renderLibraryCard() {
    if (!libCardEl) return;
    const tok = getSelectedToken();
    const q = S.libSearch.trim().toLowerCase();
    const filtered = S.library
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        if (!q) return true;
        const nm = String(item.name || "").toLowerCase();
        const tags = normalizeTags(item.stats?.tags)
          .map((t) => `${t.name} ${t.desc}`)
          .join(" ")
          .toLowerCase();
        return nm.includes(q) || tags.includes(q);
      });

    const listHtml = filtered.length
      ? filtered.map(({ item, idx }) => {
          const s = item.stats || {};
          const spCnt = Array.isArray(s.spells) ? s.spells.length : 0;
          const normTags = normalizeTags(s.tags);
          const tagsHtml = normTags.length
            ? `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:3px">${normTags.slice(0, 4).map((t) => `<span title="${escapeHtml(t.name + (t.desc ? ": " + t.desc : ""))}" style="display:inline-block;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom;background:#1c1916;border:1px solid ${t.color};color:${t.color};border-radius:99px;padding:0 6px;font-size:10px;font-weight:700">#${escapeHtml(t.name)}</span>`).join("")}</div>`
            : "";
          return (
            `<div style="display:flex;align-items:center;gap:10px;background:#23201d;border:1.5px solid #52493d;border-radius:12px;padding:8px 10px">` +
              (item.img
                ? `<img src="${escapeHtml(item.img)}" style="width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid #d9a75c;flex-shrink:0">`
                : `<div style="width:42px;height:42px;border-radius:50%;background:#1c1916;border:2px solid #756856;display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0">🎭</div>`) +
              `<div style="flex:1;min-width:0">` +
                `<div style="font-size:13.5px;font-weight:700;color:#efe6d5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(item.name || "Без имени")}</div>` +
                `<div style="font-size:12px;color:#b3a794;margin-top:2px">❤️ ${s.maxHp || 20} &nbsp;🛡️ ${s.ac || 12} &nbsp;💧 ${s.maxMana || 0} &nbsp;✨ ${spCnt}</div>` +
                tagsHtml +
              `</div>` +
              `<div style="display:flex;flex-direction:column;gap:5px;flex-shrink:0">` +
                `<button type="button" class="btn-a vlb-spawn" data-idx="${idx}" style="padding:6px 10px;font-size:12px">+ На стол</button>` +
                `<button type="button" class="btn-d vlb-del" data-idx="${idx}" style="padding:4px 8px;font-size:11px">🗑 Удалить</button>` +
              `</div>` +
            `</div>`
          );
        }).join("")
      : `<div style="font-size:13px;color:#b3a794;text-align:center;padding:16px 8px">` +
          `${S.library.length ? "Ничего не найдено по запросу." : "Библиотека пуста. Выделите токен на столе и нажмите кнопку сохранения выше."}` +
        `</div>`;

    libCardEl.style.width = "min(390px, calc(100vw - 85px))";
    libCardEl.innerHTML =
      `<div class="bbl-hdr">` +
        `<b style="font-size:14.5px">📚 Библиотека токенов (${S.library.length})</b>` +
        `<button type="button" class="sub-x" style="padding:4px 9px;font-size:12px">✕</button>` +
      `</div>` +
      `<div class="bbl-sec" style="gap:8px">` +
        (tok
          ? `<div style="display:flex;gap:6px">` +
              `<button type="button" class="btn-p" id="vlb-save-cur" style="flex:1;padding:8px 10px;font-size:12.5px">📥 Сохранить «${escapeHtml(tok.name || "Токен")}»</button>` +
              `<button type="button" class="btn-t" id="vlb-dup-cur" style="padding:8px 10px;font-size:12.5px" title="Копировать выделенный токен на стол">👯 Копия</button>` +
            `</div>`
          : `<div style="font-size:12px;color:#b3a794">Выделите любой токен на карте, чтобы сохранить его шаблон со всеми статами, тегами и скиллами.</div>`) +
        `<input type="text" id="vlb-search" value="${escapeHtml(S.libSearch)}" placeholder="🔍 Поиск по имени, #тегу или описанию..." style="padding:8px 10px;font-size:13px">` +
      `</div>` +
      `<div style="display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow-y:auto;padding-right:2px">${listHtml}</div>`;

    libCardEl.querySelectorAll(".sub-x").forEach((b) => {
      b.onclick = () => libCardEl.classList.remove("open");
    });

    const saveCurBtn = document.getElementById("vlb-save-cur");
    if (saveCurBtn && tok) saveCurBtn.onclick = () => saveTokenToLibrary(tok);

    const dupCurBtn = document.getElementById("vlb-dup-cur");
    if (dupCurBtn && tok) dupCurBtn.onclick = () => duplicateTokenOnMap(tok);

    const searchInp = document.getElementById("vlb-search");
    if (searchInp) {
      searchInp.oninput = () => {
        S.libSearch = searchInp.value;
        const pos = searchInp.selectionStart;
        renderLibraryCard();
        const nextInp = document.getElementById("vlb-search");
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(pos, pos);
        }
      };
    }

    libCardEl.querySelectorAll(".vlb-spawn").forEach((b) => {
      b.onclick = () => {
        const entry = S.library[Number(b.dataset.idx)];
        if (entry) spawnFromLibrary(entry);
      };
    });

    libCardEl.querySelectorAll(".vlb-del").forEach((b) => {
      b.onclick = () => {
        S.library.splice(Number(b.dataset.idx), 1);
        saveLibrary();
        renderLibraryCard();
      };
    });
  }

  // =========================================================================
  // РАБОТА С ТОКЕНАМИ, СТАТАМИ, СВЕТОМ И КАСТОМ ЗАКЛИНАНИЙ
  // =========================================================================
  function getSelectedToken() {
    if (!core) return null;
    const id = core.getSelectedId();
    if (!id) return null;
    const it = (core.getItems() || {})[id];
    return it && it.kind === "tok" ? it : null;
  }

  function canEditToken(tok) {
    if (!tok || !core) return false;
    if (core.isGm()) return true;
    return !tok.gmProtected && !tok.gmOnly;
  }

  function getLiveTokenRect(tok) {
    const el = document.querySelector(`.vtt-item[data-id="${tok.id}"]`);
    let x = tok.x;
    let y = tok.y;
    if (el && el.style.transform) {
      const m = /translate3d\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px/.exec(el.style.transform);
      if (m) {
        x = Number(m[1]);
        y = Number(m[2]);
      }
    }
    const w = (el && el.offsetWidth) || tok.w || 60;
    const h = (el && el.offsetHeight) || tok.h || 60;
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, r: Math.max(w, h) / 2 };
  }

  function getTokenStats(tok) {
    const st = (tok && tok.stats) || {};
    return {
      hp: st.hp !== undefined ? Number(st.hp) : 20,
      maxHp: st.maxHp !== undefined ? Number(st.maxHp) : 20,
      tempHp: st.tempHp !== undefined ? Number(st.tempHp) : 0,
      ac: st.ac !== undefined ? Number(st.ac) : 12,
      mana: st.mana !== undefined ? Number(st.mana) : 10,
      maxMana: st.maxMana !== undefined ? Number(st.maxMana) : 10,
      stam: st.stam !== undefined ? Number(st.stam) : 10,
      maxStam: st.maxStam !== undefined ? Number(st.maxStam) : 10,
      showBars: st.showBars !== false,
      hideFromPlayers: !!st.hideFromPlayers,
      spells: normalizeSpells(st.spells),
      tags: normalizeTags(st.tags),
      bio: st.bio !== undefined ? String(st.bio) : "",
      notes: st.notes !== undefined ? String(st.notes) : "",
      lastLightRadius: st.lastLightRadius !== undefined ? Number(st.lastLightRadius) : 300
    };
  }

  function updateTokenStats(tok, patch, skipDockRerender) {
    if (!tok || !core || !canEditToken(tok)) return;
    const next = Object.assign({}, getTokenStats(tok), patch);
    tok.stats = next;
    core.updateItem(tok.id, { stats: next });
    if (!skipDockRerender) renderBottomDock(true);
    scheduleRender();
  }

  function toggleTokenLight(tok) {
    if (!tok || !core || !canEditToken(tok)) return;
    const st = getTokenStats(tok);
    const curRad = Number(tok.lightRadius) || 0;
    const rect = getLiveTokenRect(tok);

    if (curRad > 0) {
      tok.lightRadius = 0;
      updateTokenStats(tok, { lastLightRadius: curRad }, true);
      core.updateItem(tok.id, { lightRadius: 0 });
      spawnFloater(rect.cx, rect.y - 12, "🌑 Свет выкл.", "#b3a794");
    } else {
      const nextRad = Math.max(60, st.lastLightRadius || 300);
      const nextCol = tok.lightColor || "#ffd27d";
      tok.lightRadius = nextRad;
      tok.lightColor = nextCol;
      core.updateItem(tok.id, {
        lightRadius: nextRad,
        lightColor: nextCol,
        lightIntensity: tok.lightIntensity !== undefined ? tok.lightIntensity : 0.92,
        lightFlicker: tok.lightFlicker !== undefined ? !!tok.lightFlicker : true
      });
      spawnFloater(rect.cx, rect.y - 12, `🕯️ Свет (${nextRad} px)`, "#ffd27d");
      spawnPulse(rect.cx, rect.cy, rect.r * 1.6, nextCol);
    }
    renderBottomDock(true);
    scheduleRender();
  }

  function applyStatDelta(tok, field, delta) {
    if (!tok || !core || !canEditToken(tok) || !delta) return;
    const st = getTokenStats(tok);
    const rect = getLiveTokenRect(tok);

    if (field === "hp") {
      let hp = st.hp;
      let tmp = st.tempHp;
      if (delta < 0) {
        let dmg = -delta;
        if (tmp > 0) {
          const abs = Math.min(tmp, dmg);
          tmp -= abs;
          dmg -= abs;
          spawnFloater(rect.cx, rect.y - 8, `🛡️-${abs}`, "#5e9eff");
        }
        if (dmg > 0) {
          hp -= dmg;
          spawnFloater(rect.cx, rect.y - 12, `-${dmg}`, "#ff6b5b");
        }
        spawnPulse(rect.cx, rect.cy, rect.r * 1.45, "#ff5e5e");
      } else {
        const healed = Math.min(st.maxHp - hp, delta);
        hp += healed;
        spawnFloater(rect.cx, rect.y - 12, `+${healed || delta}`, "#82e07b");
        spawnPulse(rect.cx, rect.cy, rect.r * 1.4, "#82e07b");
      }
      updateTokenStats(tok, { hp, tempHp: tmp });
    } else if (field === "mana") {
      const next = clamp(st.mana + delta, 0, st.maxMana);
      const diff = next - st.mana;
      if (diff !== 0) {
        spawnFloater(rect.cx, rect.y - 10, `${diff > 0 ? "+" : ""}${diff} 💧`, "#6eb5ff");
        updateTokenStats(tok, { mana: next });
      }
    } else if (field === "stam") {
      const next = clamp(st.stam + delta, 0, st.maxStam);
      const diff = next - st.stam;
      if (diff !== 0) {
        spawnFloater(rect.cx, rect.y - 10, `${diff > 0 ? "+" : ""}${diff} ⚡`, "#ffd27d");
        updateTokenStats(tok, { stam: next });
      }
    }
  }

  function castTokenSpell(tok, spellIndex) {
    if (!tok || !core) return;
    const st = getTokenStats(tok);
    const sp = st.spells[spellIndex];
    if (!sp) return;

    const rect = getLiveTokenRect(tok);
    const cost = Number(sp.cost) || 0;

    if (sp.res === "mana" && cost > 0) {
      if (st.mana < cost) {
        spawnFloater(rect.cx, rect.y - 14, "❌ Мало маны!", "#ff6b5b");
        return;
      }
      applyStatDelta(tok, "mana", -cost);
    } else if (sp.res === "stam" && cost > 0) {
      if (st.stam < cost) {
        spawnFloater(rect.cx, rect.y - 14, "❌ Мало вынос.!", "#ff6b5b");
        return;
      }
      applyStatDelta(tok, "stam", -cost);
    }

    const fxColor = sp.color || (sp.res === "mana" ? "#5e9eff" : "#ffd27d");
    spawnFloater(rect.cx, rect.y - 18, `${sp.icon || "✨"} ${sp.name}`, "#fff2d6");
    spawnPulse(rect.cx, rect.cy, rect.r * 1.9, fxColor);

    if (sp.zShape) {
      startAimZone(tok, {
        shape: sp.zShape,
        sizeCells: Number(sp.zSize) || 3,
        color: fxColor,
        label: sp.name
      });
    }
  }

  function spawnFloater(x, y, text, color) {
    floaters.push({ x: x + (Math.random() - 0.5) * 14, y, text, color, t0: performance.now(), dur: 1150 });
    scheduleRender();
  }

  function spawnPulse(x, y, maxR, color) {
    pulses.push({ x, y, maxR, color, t0: performance.now(), dur: 650 });
    scheduleRender();
  }

  function cleanupOrphanZones() {
    if (!core) return;
    const items = core.getItems() || {};
    let changed = false;

    Object.values(S.zones || {}).forEach((zn) => {
      if (!zn) return;
      const boundId = zn.tokenId || zn.ownerTokenId;
      if (boundId && !items[boundId]) {
        delete S.zones[zn.id];
        if (S.selectedZoneId === zn.id) S.selectedZoneId = null;
        core.setPluginPath(PLUGIN_ID, `zones/${zn.id}`, null);
        changed = true;
      }
    });

    if (S.activeAim) {
      const aimOwner = S.activeAim.tokenId || S.activeAim.ownerTokenId;
      if (aimOwner && !items[aimOwner]) {
        S.activeAim = null;
        const vp = core.getViewportEl();
        if (vp) vp.style.cursor = "";
        changed = true;
      }
    }

    if (changed) {
      renderBottomDock(true);
      scheduleRender();
    }
  }

  // =========================================================================
  // МОДАЛЬНОЕ ОКНО БЫСТРОГО ТЕГА (НАЗВАНИЕ + ЦВЕТ + ОПИСАНИЕ)
  // =========================================================================
  function ensureTagPopover() {
    if (tagPopoverEl) return tagPopoverEl;
    tagPopoverEl = document.createElement("div");
    tagPopoverEl.id = "vtt-tag-popover";
    tagPopoverEl.className = "modal-overlay";
    tagPopoverEl.style.zIndex = "995";
    tagPopoverEl.addEventListener("pointerdown", (e) => {
      if (e.target === tagPopoverEl) closeTagPopover();
    });
    document.body.appendChild(tagPopoverEl);
    return tagPopoverEl;
  }

  function closeTagPopover() {
    if (tagPopoverEl) tagPopoverEl.style.display = "none";
  }

  function openTagPopover(tokId, tagIdx) {
    const tok = (core?.getItems() || {})[tokId];
    if (!tok || tok.kind !== "tok") return;
    const st = getTokenStats(tok);
    const isEdit = tagIdx >= 0 && st.tags[tagIdx];
    const curTag = isEdit
      ? Object.assign({}, st.tags[tagIdx])
      : { name: "", desc: "", color: TAG_COLORS[st.tags.length % TAG_COLORS.length] };

    const pop = ensureTagPopover();
    pop.style.display = "flex";

    const renderPop = () => {
      const editable = canEditToken(tok);
      pop.innerHTML =
        `<div class="modal-box" style="width:min(380px, 100%);gap:10px">` +
          `<div class="bbl-hdr">` +
            `<b style="font-size:14.5px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${isEdit ? `🏷️ #${escapeHtml(curTag.name)}` : "🏷️ Новый тег токена"}</b>` +
            `<button type="button" id="vtp-close" style="padding:3px 8px;font-size:12px">✕</button>` +
          `</div>` +
          `<div class="field">` +
            `<label>Название тега</label>` +
            `<input type="text" id="vtp-name" maxlength="40" value="${escapeHtml(curTag.name)}" placeholder="Например: Отравлен, Щит веры, Босс..." ${!editable ? "disabled" : ""}>` +
          `</div>` +
          `<div style="display:flex;align-items:center;justify-content:space-between">` +
            `<span class="bbl-lbl">Цвет метки:</span>` +
            `<div style="display:flex;gap:6px">` +
              TAG_COLORS.map((c) => `<button type="button" class="swatch vtp-col ${curTag.color === c ? "on" : ""}" data-c="${c}" style="width:22px;height:22px;background:${c}" ${!editable ? "disabled" : ""}></button>`).join("") +
            `</div>` +
          `</div>` +
          `<div class="field">` +
            `<label>Описание / эффект тега</label>` +
            `<textarea id="vtp-desc" rows="3" placeholder="Пояснение, длительность, бонусы или правила..." style="resize:vertical;font-size:12.5px;line-height:1.35" ${!editable ? "disabled" : ""}>${escapeHtml(curTag.desc)}</textarea>` +
          `</div>` +
          `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">` +
            (isEdit && editable
              ? `<button type="button" class="btn-d" id="vtp-del" style="padding:6px 10px;font-size:12px">🗑 Удалить</button>`
              : `<span></span>`) +
            `<div style="display:flex;gap:6px">` +
              `<button type="button" class="btn-s" id="vtp-cancel" style="padding:6px 12px;font-size:12.5px">Закрыть</button>` +
              (editable ? `<button type="button" class="btn-p" id="vtp-save" style="padding:6px 14px;font-size:12.5px">💾 Сохранить</button>` : "") +
            `</div>` +
          `</div>` +
        `</div>`;

      document.getElementById("vtp-close").onclick = closeTagPopover;
      document.getElementById("vtp-cancel").onclick = closeTagPopover;

      pop.querySelectorAll(".vtp-col").forEach((b) => {
        b.onclick = () => {
          curTag.name = document.getElementById("vtp-name")?.value || curTag.name;
          curTag.desc = document.getElementById("vtp-desc")?.value || curTag.desc;
          curTag.color = b.dataset.c;
          renderPop();
        };
      });

      const delBtn = document.getElementById("vtp-del");
      if (delBtn) {
        delBtn.onclick = () => {
          const freshSt = getTokenStats(tok);
          updateTokenStats(tok, { tags: freshSt.tags.filter((_, i) => i !== tagIdx) });
          closeTagPopover();
          if (modalTokId === tok.id && notesModalEl?.style.display === "flex") renderNotesModal();
        };
      }

      const saveBtn = document.getElementById("vtp-save");
      if (saveBtn) {
        const commit = () => {
          const cleanName = (document.getElementById("vtp-name")?.value || "").trim().replace(/^#+/, "");
          if (!cleanName) return;
          const cleanDesc = (document.getElementById("vtp-desc")?.value || "").trim();
          const freshSt = getTokenStats(tok);
          const item = { name: cleanName, desc: cleanDesc, color: curTag.color };
          const nextTags = isEdit
            ? freshSt.tags.map((t, i) => (i === tagIdx ? item : t))
            : freshSt.tags.concat([item]);
          updateTokenStats(tok, { tags: nextTags });
          closeTagPopover();
          if (modalTokId === tok.id && notesModalEl?.style.display === "flex") renderNotesModal();
        };
        saveBtn.onclick = commit;
        document.getElementById("vtp-name").onkeydown = (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        };
      }
    };

    renderPop();
    setTimeout(() => document.getElementById("vtp-name")?.focus(), 20);
  }

  // =========================================================================
  // МОДАЛЬНОЕ ОКНО СОЗДАНИЯ / РЕДАКТИРОВАНИЯ ЗАКЛИНАНИЯ ИЛИ СКИЛЛА
  // =========================================================================
  function ensureSpellModal() {
    if (spellModalEl) return spellModalEl;
    spellModalEl = document.createElement("div");
    spellModalEl.id = "vtt-spell-modal";
    spellModalEl.className = "modal-overlay";
    spellModalEl.style.zIndex = "992";
    spellModalEl.addEventListener("pointerdown", (e) => {
      if (e.target === spellModalEl) closeSpellModal();
    });
    document.body.appendChild(spellModalEl);
    return spellModalEl;
  }

  function closeSpellModal() {
    if (spellModalEl) spellModalEl.style.display = "none";
    spellModalState = null;
  }

  function openSpellModal(tokId, editIndex) {
    const tok = (core?.getItems() || {})[tokId];
    if (!tok || tok.kind !== "tok") return;
    const st = getTokenStats(tok);
    const existing = editIndex >= 0 ? st.spells[editIndex] : null;

    spellModalState = {
      tokId,
      editIndex: editIndex >= 0 ? editIndex : -1,
      draft: existing
        ? Object.assign({}, existing)
        : {
            id: uid("sp_"),
            name: "",
            icon: "✨",
            res: "mana",
            cost: 2,
            zShape: "",
            zSize: 3,
            color: "#5e9eff",
            desc: ""
          }
    };

    const modal = ensureSpellModal();
    modal.style.display = "flex";
    renderSpellModal();
  }

  function renderSpellModal() {
    if (!spellModalEl || !spellModalState) return;
    const tok = (core?.getItems() || {})[spellModalState.tokId];
    if (!tok) {
      closeSpellModal();
      return;
    }

    const d = spellModalState.draft;
    const isEdit = spellModalState.editIndex >= 0;
    const icons = ["✨", "⚔️", "🏹", "🔥", "❄️", "⚡", "💚", "🛡️", "💀", "🌪️", "🔮", "🧪"];

    spellModalEl.innerHTML =
      `<div class="modal-box" style="width:min(480px, 100%);max-height:90vh;overflow-y:auto;gap:11px">` +
        `<div class="bbl-hdr">` +
          `<b style="font-size:15px">${isEdit ? "✏️ Редактирование умения" : "✨ Новое заклинание / умение"}</b>` +
          `<button type="button" id="vsm-close" style="padding:4px 9px;font-size:12px">✕</button>` +
        `</div>` +

        (!isEdit
          ? `<div class="bbl-sec" style="gap:6px">` +
              `<div class="bbl-lbl" style="font-size:11.5px">⚡ Быстрый шаблон (нажмите, чтобы заполнить):</div>` +
              `<div style="display:flex;flex-wrap:wrap;gap:5px">` +
                SPELL_PRESETS.map((p, idx) =>
                  `<button type="button" class="btn-s vsm-preset" data-pidx="${idx}" style="padding:5px 9px;font-size:12px">${p.icon} ${p.name}</button>`
                ).join("") +
              `</div>` +
            `</div>`
          : "") +

        `<div class="bbl-sec" style="gap:8px">` +
          `<div>` +
            `<div class="bbl-lbl" style="margin-bottom:4px">Название</div>` +
            `<input type="text" id="vsm-name" value="${escapeHtml(d.name)}" placeholder="Например: Огненный шар..." style="padding:8px 10px;font-size:13.5px;font-weight:700">` +
          `</div>` +

          `<div>` +
            `<div class="bbl-lbl" style="margin-bottom:4px">Иконка</div>` +
            `<div style="display:flex;flex-wrap:wrap;gap:5px">` +
              icons.map((ic) =>
                `<button type="button" class="btn-s vsm-ico" data-ic="${ic}" style="padding:5px 8px;font-size:15px;${d.icon === ic ? "background:#d9a75c;color:#171512;border-color:#fff2d6" : ""}">${ic}</button>`
              ).join("") +
            `</div>` +
          `</div>` +

          `<div class="row-2">` +
            `<div>` +
              `<div class="bbl-lbl" style="margin-bottom:4px">Ресурс</div>` +
              `<select id="vsm-res" style="padding:7px 9px;font-size:13px">` +
                `<option value="mana" ${d.res === "mana" ? "selected" : ""}>💧 Мана</option>` +
                `<option value="stam" ${d.res === "stam" ? "selected" : ""}>⚡ Выносливость</option>` +
                `<option value="none" ${d.res === "none" ? "selected" : ""}>Без затрат</option>` +
              `</select>` +
            `</div>` +
            `<div>` +
              `<div class="bbl-lbl" style="margin-bottom:4px">Стоимость</div>` +
              `<input type="number" id="vsm-cost" value="${d.cost}" min="0" max="99" style="padding:7px 9px;font-size:13.5px;font-weight:700;text-align:center" ${d.res === "none" ? "disabled" : ""}>` +
            `</div>` +
          `</div>` +
        `</div>` +

        `<div class="bbl-sec" style="gap:8px">` +
          `<div class="bbl-lbl" style="font-size:12px">🎯 Зона поражения на карте (необязательно)</div>` +
          `<div class="row-2">` +
            `<div>` +
              `<div class="bbl-lbl" style="margin-bottom:4px">Форма зоны</div>` +
              `<select id="vsm-zshape" style="padding:7px 9px;font-size:13px">` +
                `<option value="" ${!d.zShape ? "selected" : ""}>Без зоны на карте</option>` +
                `<option value="circle" ${d.zShape === "circle" ? "selected" : ""}>🎯 Сфера / Круг</option>` +
                `<option value="cone" ${d.zShape === "cone" ? "selected" : ""}>📐 Конус от токена</option>` +
                `<option value="line" ${d.zShape === "line" ? "selected" : ""}>📏 Линия / Луч</option>` +
                `<option value="aura" ${d.zShape === "aura" ? "selected" : ""}>⭕ Аура вокруг токена</option>` +
                `<option value="square" ${d.zShape === "square" ? "selected" : ""}>⬜ Куб / Квадрат</option>` +
              `</select>` +
            `</div>` +
            `<div>` +
              `<div class="bbl-lbl" style="margin-bottom:4px">Размер (в клетках)</div>` +
              `<input type="number" id="vsm-zsize" value="${d.zSize}" min="1" max="25" style="padding:7px 9px;font-size:13.5px;font-weight:700;text-align:center" ${!d.zShape ? "disabled" : ""}>` +
            `</div>` +
          `</div>` +
          `<div style="display:flex;align-items:center;justify-content:space-between">` +
            `<span class="bbl-lbl">Цвет эффекта и зоны:</span>` +
            `<div style="display:flex;gap:6px">` +
              ZONE_COLORS.map((c) => `<button type="button" class="swatch vsm-col ${d.color === c ? "on" : ""}" data-col="${c}" style="width:24px;height:24px;background:${c}"></button>`).join("") +
            `</div>` +
          `</div>` +
        `</div>` +

        `<div class="bbl-sec" style="gap:6px">` +
          `<div class="bbl-lbl" style="font-size:12px">📜 Описание, урон и правила</div>` +
          `<textarea id="vsm-desc" rows="3" placeholder="Например: 8d6 урона огнём, спасбросок Ловкости..." style="resize:vertical;padding:8px 10px;font-size:13px;line-height:1.35">${escapeHtml(d.desc)}</textarea>` +
        `</div>` +

        `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">` +
          (isEdit
            ? `<button type="button" class="btn-d" id="vsm-del" style="padding:8px 12px;font-size:12.5px">🗑 Удалить</button>`
            : `<span></span>`) +
          `<div style="display:flex;gap:8px">` +
            `<button type="button" class="btn-s" id="vsm-cancel" style="padding:8px 14px;font-size:13px">Отмена</button>` +
            `<button type="button" class="btn-p" id="vsm-save" style="padding:8px 18px;font-size:13px">💾 Сохранить</button>` +
          `</div>` +
        `</div>` +
      `</div>`;

    document.getElementById("vsm-close").onclick = closeSpellModal;
    document.getElementById("vsm-cancel").onclick = closeSpellModal;

    const syncDraftFromInputs = () => {
      d.name = document.getElementById("vsm-name")?.value || "";
      d.res = document.getElementById("vsm-res")?.value || "mana";
      d.cost = Math.max(0, Number(document.getElementById("vsm-cost")?.value) || 0);
      d.zShape = document.getElementById("vsm-zshape")?.value || "";
      d.zSize = Math.max(1, Math.min(25, Number(document.getElementById("vsm-zsize")?.value) || 3));
      d.desc = document.getElementById("vsm-desc")?.value || "";
    };

    spellModalEl.querySelectorAll(".vsm-preset").forEach((b) => {
      b.onclick = () => {
        const p = SPELL_PRESETS[Number(b.dataset.pidx)];
        if (!p) return;
        Object.assign(d, p);
        renderSpellModal();
      };
    });

    spellModalEl.querySelectorAll(".vsm-ico").forEach((b) => {
      b.onclick = () => {
        syncDraftFromInputs();
        d.icon = b.dataset.ic;
        renderSpellModal();
      };
    });

    spellModalEl.querySelectorAll(".vsm-col").forEach((b) => {
      b.onclick = () => {
        syncDraftFromInputs();
        d.color = b.dataset.col;
        renderSpellModal();
      };
    });

    const resSel = document.getElementById("vsm-res");
    if (resSel) {
      resSel.onchange = () => {
        syncDraftFromInputs();
        renderSpellModal();
      };
    }

    const zSel = document.getElementById("vsm-zshape");
    if (zSel) {
      zSel.onchange = () => {
        syncDraftFromInputs();
        renderSpellModal();
      };
    }

    const delBtn = document.getElementById("vsm-del");
    if (delBtn && isEdit) {
      delBtn.onclick = () => {
        const curSt = getTokenStats(tok);
        updateTokenStats(tok, {
          spells: curSt.spells.filter((_, i) => i !== spellModalState.editIndex)
        });
        closeSpellModal();
      };
    }

    document.getElementById("vsm-save").onclick = () => {
      syncDraftFromInputs();
      const finalSpell = {
        id: d.id || uid("sp_"),
        name: d.name.trim() || "Заклинание",
        icon: d.icon || "✨",
        res: d.res,
        cost: d.res === "none" ? 0 : Math.max(0, Number(d.cost) || 0),
        zShape: d.zShape,
        zSize: Math.max(1, Math.min(25, Number(d.zSize) || 3)),
        color: d.color || "#5e9eff",
        desc: d.desc.trim()
      };

      const curSt = getTokenStats(tok);
      const nextSpells = isEdit
        ? curSt.spells.map((item, i) => (i === spellModalState.editIndex ? finalSpell : item))
        : curSt.spells.concat([finalSpell]);

      updateTokenStats(tok, { spells: nextSpells });
      closeSpellModal();
    };
  }

  // =========================================================================
  // МОДАЛЬНОЕ ОКНО ОПИСАНИЯ, КОМПАКТНЫХ ТЕГОВ И БЛОКНОТА ТОКЕНА
  // =========================================================================
  function ensureNotesModal() {
    if (notesModalEl) return notesModalEl;
    notesModalEl = document.createElement("div");
    notesModalEl.id = "vtt-tok-notes-modal";
    notesModalEl.className = "modal-overlay";
    notesModalEl.style.zIndex = "990";
    notesModalEl.addEventListener("pointerdown", (e) => {
      if (e.target === notesModalEl) closeNotesModal();
    });
    document.body.appendChild(notesModalEl);
    return notesModalEl;
  }

  function closeNotesModal() {
    if (notesModalEl) notesModalEl.style.display = "none";
    modalTokId = null;
  }

  function openNotesModal(tokId) {
    const tok = (core?.getItems() || {})[tokId];
    if (!tok || tok.kind !== "tok") return;
    modalTokId = tokId;
    const modal = ensureNotesModal();
    modal.style.display = "flex";
    renderNotesModal();
  }

  function renderNotesModal() {
    if (!notesModalEl || !modalTokId) return;
    const tok = (core?.getItems() || {})[modalTokId];
    if (!tok) {
      closeNotesModal();
      return;
    }

    const st = getTokenStats(tok);
    const editable = canEditToken(tok);

    const chipsHtml = st.tags.map((t, idx) =>
      `<button type="button" class="vtm-chip" data-idx="${idx}" title="${escapeHtml(t.name + (t.desc ? " — " + t.desc : ""))}" style="display:inline-flex;align-items:center;gap:4px;max-width:210px;padding:4px 9px;border-radius:99px;background:#1c1916;border:1.5px solid ${t.color};color:${t.color};font-size:12px;font-weight:800">` +
        `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">#${escapeHtml(t.name)}</span>` +
        (t.desc ? `<span style="opacity:0.75;font-size:10.5px;flex-shrink:0">ⓘ</span>` : "") +
      `</button>`
    ).join("");

    notesModalEl.innerHTML =
      `<div class="modal-box" style="width:min(480px, 100%);max-height:88vh;overflow-y:auto;gap:10px">` +
        `<div class="bbl-hdr">` +
          `<b style="font-size:15px">📝 ${escapeHtml(tok.name || "Токен")} — Теги и блокнот</b>` +
          `<button type="button" id="vtm-close" style="padding:4px 9px;font-size:12px">✕</button>` +
        `</div>` +

        `<div class="bbl-sec" style="gap:7px">` +
          `<div style="display:flex;justify-content:space-between;align-items:center">` +
            `<span class="bbl-lbl" style="font-size:11.5px">🏷️ ТЕГИ (нажмите на тег для просмотра/правки)</span>` +
            (editable ? `<button type="button" class="btn-p" id="vtm-add-tag" style="padding:3px 9px;font-size:11.5px">+ Тег</button>` : "") +
          `</div>` +
          `<div style="display:flex;flex-wrap:wrap;gap:5px;min-height:26px;align-items:center">` +
            (chipsHtml || `<span style="font-size:12px;color:#b3a794">Тегов пока нет</span>`) +
          `</div>` +
        `</div>` +

        `<div class="bbl-sec" style="gap:5px">` +
          `<div class="bbl-lbl" style="font-size:11.5px">📋 ОПИСАНИЕ ПЕРСОНАЖА</div>` +
          `<textarea id="vtm-bio" rows="3" placeholder="Внешность, характер, снаряжение..." style="resize:vertical;padding:7px 9px;font-size:13px;line-height:1.35" ${!editable ? "disabled" : ""}>${escapeHtml(st.bio)}</textarea>` +
        `</div>` +

        `<div class="bbl-sec" style="gap:5px">` +
          `<div class="bbl-lbl" style="font-size:11.5px">📓 БЛОКНОТ И ЗАМЕТКИ</div>` +
          `<textarea id="vtm-notes" rows="4" placeholder="Заметки по ходу игры, состояния, цели..." style="resize:vertical;padding:7px 9px;font-size:13px;line-height:1.35" ${!editable ? "disabled" : ""}>${escapeHtml(st.notes)}</textarea>` +
        `</div>` +

        `<div style="display:flex;justify-content:flex-end;gap:8px">` +
          `<button type="button" class="btn-p" id="vtm-save-done" style="padding:7px 16px;font-size:13px">💾 Сохранить и закрыть</button>` +
        `</div>` +
      `</div>`;

    document.getElementById("vtm-close").onclick = closeNotesModal;

    const syncTextFields = () => {
      if (!editable) return;
      const bioVal = document.getElementById("vtm-bio")?.value ?? st.bio;
      const notesVal = document.getElementById("vtm-notes")?.value ?? st.notes;
      updateTokenStats(tok, { bio: bioVal, notes: notesVal }, true);
    };

    const addTagBtn = document.getElementById("vtm-add-tag");
    if (addTagBtn) {
      addTagBtn.onclick = () => {
        syncTextFields();
        openTagPopover(tok.id, -1);
      };
    }

    notesModalEl.querySelectorAll(".vtm-chip").forEach((b) => {
      b.onclick = () => {
        syncTextFields();
        openTagPopover(tok.id, Number(b.dataset.idx));
      };
    });

    document.getElementById("vtm-save-done").onclick = () => {
      syncTextFields();
      closeNotesModal();
    };
  }

  // =========================================================================
  // КРУГОВОЙ HUD НА ТОКЕНАХ (БЕЗ ВИСЯЩИХ ТЕГОВ ПОД ТОКЕНОМ)
  // =========================================================================
  function ensureLayers() {
    if (!core) return;
    const stage = core.getStageEl();
    if (!stage) return;

    if (!zonesCanvas) {
      zonesCanvas = document.createElement("canvas");
      zonesCanvas.id = "vtt-zones-cvs";
      zonesCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;";
      stage.appendChild(zonesCanvas);
    }

    if (!hudLayer) {
      hudLayer = document.createElement("div");
      hudLayer.id = "vtt-tok-rings";
      hudLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:6;";
      stage.appendChild(hudLayer);
    }

    if (!fxCanvas) {
      fxCanvas = document.createElement("canvas");
      fxCanvas.id = "vtt-tok-fx";
      fxCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:8;";
      stage.appendChild(fxCanvas);
    }

    if (!domObs) {
      const itemsLayer = document.getElementById("items-layer");
      if (itemsLayer) {
        domObs = new MutationObserver(() => scheduleRender());
        domObs.observe(itemsLayer, { attributes: true, subtree: true, attributeFilter: ["style", "class"] });
      }
    }
  }

  function scheduleRender() {
    if (rafId) return;
    rafId = requestAnimationFrame(renderFrame);
  }

  function renderFrame(now) {
    rafId = 0;
    if (!core) return;
    ensureLayers();

    renderTokenCircularHud();
    renderZones(now || performance.now());
    const hasFx = renderCombatFx(now || performance.now());

    const sc = core.getScene();
    const hasAnimatedZones = !!S.activeAim || Object.values(S.zones || {}).some((z) => z && z.scene === sc.id);
    if (hasFx || hasAnimatedZones) {
      scheduleRender();
    }
  }

  function describeArc(cx, cy, r, startDeg, endDeg) {
    const rad = (deg) => ((deg - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(rad(startDeg));
    const y1 = cy + r * Math.sin(rad(startDeg));
    const x2 = cx + r * Math.cos(rad(endDeg));
    const y2 = cy + r * Math.sin(rad(endDeg));
    const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }

  function renderTokenCircularHud() {
    if (!core || !hudLayer) return;
    const sc = core.getScene();
    const isGm = core.isGm();
    const items = Object.values(core.getItems() || {});
    const activeIds = new Set();

    items.forEach((it) => {
      if (!it || it.kind !== "tok" || it.scene !== sc.id) return;
      if (it.gmOnly && !isGm) return;
      if (!it.stats && !(it.lightRadius > 0)) return;

      const st = getTokenStats(it);
      const hasLight = (Number(it.lightRadius) || 0) > 0;
      if (!st.showBars && !hasLight) return;
      if (st.hideFromPlayers && !isGm) return;

      activeIds.add(it.id);
      let node = hudLayer.querySelector(`[data-ring-for="${it.id}"]`);
      if (!node) {
        node = document.createElement("div");
        node.dataset.ringFor = it.id;
        node.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;";
        hudLayer.appendChild(node);
      }

      const rect = getLiveTokenRect(it);
      const pad = 18;
      const boxW = rect.w + pad * 2;
      const boxH = rect.h + pad * 2;
      node.style.width = `${boxW}px`;
      node.style.height = `${boxH}px`;
      node.style.transform = `translate3d(${Math.round(rect.x - pad)}px, ${Math.round(rect.y - pad)}px, 0)`;

      const cx = boxW / 2;
      const cy = boxH / 2;
      const rMain = rect.r + 5;
      const rSub = rect.r + 10;

      const hpRatio = st.maxHp > 0 ? clamp(st.hp / st.maxHp, 0, 1) : 0;
      const hpColor = hpRatio > 0.5 ? "#72b868" : hpRatio > 0.25 ? "#e3a444" : "#e05a4c";
      const hpEnd = -135 + 270 * hpRatio;

      const manaRatio = st.maxMana > 0 ? clamp(st.mana / st.maxMana, 0, 1) : 0;
      const stamRatio = st.maxStam > 0 ? clamp(st.stam / st.maxStam, 0, 1) : 0;

      const sig = [
        st.hp, st.maxHp, st.tempHp, st.ac,
        st.mana, st.maxMana, st.stam, st.maxStam,
        st.showBars ? 1 : 0, hasLight ? 1 : 0, it.lightColor || "",
        Math.round(rect.w)
      ].join("|");

      if (node.dataset.sig !== sig) {
        node.dataset.sig = sig;

        const manaArc = st.showBars && st.maxMana > 0
          ? `<path d="${describeArc(cx, cy, rSub, -135, -15)}" stroke="rgba(20,25,38,0.8)" stroke-width="3.5" fill="none" stroke-linecap="round"/>` +
            (manaRatio > 0 ? `<path d="${describeArc(cx, cy, rSub, -135, -135 + 120 * manaRatio)}" stroke="#579bff" stroke-width="3.5" fill="none" stroke-linecap="round"/>` : "")
          : "";

        const stamArc = st.showBars && st.maxStam > 0
          ? `<path d="${describeArc(cx, cy, rSub, 15, 135)}" stroke="rgba(38,30,18,0.8)" stroke-width="3.5" fill="none" stroke-linecap="round"/>` +
            (stamRatio > 0 ? `<path d="${describeArc(cx, cy, rSub, 15, 15 + 120 * stamRatio)}" stroke="#f0be54" stroke-width="3.5" fill="none" stroke-linecap="round"/>` : "")
          : "";

        const arcsSvg = st.showBars
          ? `<svg width="${boxW}" height="${boxH}" style="overflow:visible;display:block">` +
              `<path d="${describeArc(cx, cy, rMain, -135, 135)}" stroke="rgba(18,16,13,0.85)" stroke-width="4.5" fill="none" stroke-linecap="round"/>` +
              (hpRatio > 0 ? `<path d="${describeArc(cx, cy, rMain, -135, hpEnd)}" stroke="${hpColor}" stroke-width="4.5" fill="none" stroke-linecap="round"/>` : "") +
              manaArc +
              stamArc +
            `</svg>`
          : "";

        const hpBadge = st.showBars
          ? `<div style="position:absolute;left:50%;top:0;transform:translateX(-50%);background:rgba(20,18,15,0.94);border:1.5px solid ${hpColor};color:#fff;border-radius:99px;padding:0 6px;font-size:10px;font-weight:800;line-height:15px;white-space:nowrap;box-shadow:0 2px 5px rgba(0,0,0,0.85)">` +
              `${st.hp}${st.tempHp > 0 ? `<span style="color:#6eb5ff">+${st.tempHp}</span>` : ""}/${st.maxHp}` +
            `</div>`
          : "";

        const acBadge = st.showBars
          ? `<div style="position:absolute;left:0;top:2px;background:#1c1916;border:1.5px solid #d9a75c;color:#ffd27d;border-radius:99px;padding:0 5px;font-size:10px;font-weight:800;line-height:15px;box-shadow:0 2px 5px rgba(0,0,0,0.85)">🛡️${st.ac}</div>`
          : "";

        const lightBadge = hasLight
          ? `<div style="position:absolute;right:0;top:2px;background:#1c1916;border:1.5px solid ${it.lightColor || "#ffd27d"};color:#ffd27d;border-radius:99px;padding:0 4px;font-size:10px;line-height:15px;box-shadow:0 0 8px ${it.lightColor || "#ffd27d"}">🕯️</div>`
          : "";

        const manaBadge = st.showBars && st.maxMana > 0
          ? `<div style="position:absolute;left:-2px;bottom:8px;background:rgba(16,24,38,0.94);border:1px solid #579bff;color:#9fd0ff;border-radius:99px;padding:0 5px;font-size:9.5px;font-weight:800;line-height:14px;white-space:nowrap;box-shadow:0 2px 5px rgba(0,0,0,0.85)">💧${st.mana}/${st.maxMana}</div>`
          : "";

        const stamBadge = st.showBars && st.maxStam > 0
          ? `<div style="position:absolute;right:-2px;bottom:8px;background:rgba(34,27,15,0.94);border:1px solid #f0be54;color:#ffe08a;border-radius:99px;padding:0 5px;font-size:9.5px;font-weight:800;line-height:14px;white-space:nowrap;box-shadow:0 2px 5px rgba(0,0,0,0.85)">⚡${st.stam}/${st.maxStam}</div>`
          : "";

        node.innerHTML = arcsSvg + hpBadge + acBadge + lightBadge + manaBadge + stamBadge;
      }
    });

    Array.from(hudLayer.children).forEach((el) => {
      if (!activeIds.has(el.dataset.ringFor)) el.remove();
    });
  }

  function getZoneGeometry(zn, sc) {
    const step = Math.max(20, Number(sc.grid) || 60);
    let ox = zn.x;
    let oy = zn.y;
    let tokenPad = 0;

    if (zn.tokenId) {
      const tok = (core.getItems() || {})[zn.tokenId];
      if (tok && tok.scene === sc.id) {
        const r = getLiveTokenRect(tok);
        ox = r.cx;
        oy = r.cy;
        tokenPad = r.r;
      }
    }

    const lenPx = (Number(zn.sizeCells) || 3) * step + (zn.shape === "aura" ? tokenPad : 0);
    const widPx = Math.max(16, (Number(zn.widthCells) || 1) * step);
    const angle = Number(zn.angle) || 0;
    return { ox, oy, lenPx, widPx, angle, step };
  }

  function isPointInZone(px, py, zn, g) {
    const dx = px - g.ox;
    const dy = py - g.oy;
    const dist = Math.hypot(dx, dy);

    if (zn.shape === "aura" || zn.shape === "circle") return dist <= g.lenPx;
    if (zn.shape === "cone") {
      if (dist > g.lenPx) return false;
      let diff = Math.atan2(dy, dx) - g.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      return Math.abs(diff) <= Math.atan(0.5);
    }
    if (zn.shape === "line") {
      const cos = Math.cos(-g.angle);
      const sin = Math.sin(-g.angle);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      return lx >= 0 && lx <= g.lenPx && Math.abs(ly) <= g.widPx / 2;
    }
    if (zn.shape === "square") {
      const half = g.lenPx / 2;
      return Math.abs(dx) <= half && Math.abs(dy) <= half;
    }
    return false;
  }

  function drawZone(ctx, zn, sc, now, isPreview) {
    const g = getZoneGeometry(zn, sc);
    const col = zn.color || "#d4836a";
    const pulse = 0.18 + Math.sin(now * 0.004) * 0.05;
    const selTok = getSelectedToken();
    const isSel = isPreview || zn.id === S.selectedZoneId || (selTok && zn.tokenId === selTok.id);

    ctx.save();
    ctx.fillStyle = hexToRgba(col, isPreview ? pulse + 0.08 : pulse);
    ctx.strokeStyle = isSel ? "#fff2d6" : hexToRgba(col, 0.9);
    ctx.lineWidth = isSel ? 2.5 : 2;
    if (zn.shape === "aura" || isPreview) ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -(now * 0.025) % 28;

    if (zn.shape === "aura" || zn.shape === "circle") {
      ctx.beginPath();
      ctx.arc(g.ox, g.oy, Math.max(12, g.lenPx), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (zn.shape === "cone") {
      const half = Math.atan(0.5);
      ctx.beginPath();
      ctx.moveTo(g.ox, g.oy);
      ctx.arc(g.ox, g.oy, Math.max(16, g.lenPx), g.angle - half, g.angle + half);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (zn.shape === "line") {
      ctx.save();
      ctx.translate(g.ox, g.oy);
      ctx.rotate(g.angle);
      ctx.fillRect(0, -g.widPx / 2, Math.max(16, g.lenPx), g.widPx);
      ctx.strokeRect(0, -g.widPx / 2, Math.max(16, g.lenPx), g.widPx);
      ctx.restore();
    } else if (zn.shape === "square") {
      const side = Math.max(20, g.lenPx);
      ctx.fillRect(g.ox - side / 2, g.oy - side / 2, side, side);
      ctx.strokeRect(g.ox - side / 2, g.oy - side / 2, side, side);
    }

    if (isPreview) {
      let hitCount = 0;
      const items = Object.values(core.getItems() || {});
      for (const it of items) {
        if (!it || it.kind !== "tok" || it.scene !== sc.id || it.id === zn.ownerTokenId) continue;
        if (it.gmOnly && !core.isGm()) continue;
        const r = getLiveTokenRect(it);
        if (isPointInZone(r.cx, r.cy, zn, g)) {
          hitCount++;
          ctx.save();
          ctx.setLineDash([]);
          ctx.strokeStyle = "#ffdf73";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(r.cx, r.cy, r.r + 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      const txt = `${zn.label ? zn.label + " • " : ""}${zn.sizeCells} кл. (${(zn.sizeCells * 1.5).toFixed(1)} м)` + (hitCount ? ` • 🎯 Целей: ${hitCount}` : "");
      ctx.setLineDash([]);
      ctx.font = "bold 12px sans-serif";
      const tw = ctx.measureText(txt).width + 14;
      const lx = g.ox + (zn.shape === "cone" || zn.shape === "line" ? Math.cos(g.angle) * (g.lenPx * 0.6) : 0);
      const ly = g.oy + (zn.shape === "cone" || zn.shape === "line" ? Math.sin(g.angle) * (g.lenPx * 0.6) : -g.lenPx - 14);
      ctx.fillStyle = "rgba(20, 18, 15, 0.94)";
      ctx.strokeStyle = "#ffd27d";
      ctx.lineWidth = 1.5;
      ctx.fillRect(lx - tw / 2, ly - 11, tw, 22);
      ctx.strokeRect(lx - tw / 2, ly - 11, tw, 22);
      ctx.fillStyle = "#fff2d6";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, lx, ly);
    }

    if (!isPreview && isSel && (zn.shape === "cone" || zn.shape === "line")) {
      const hx = g.ox + Math.cos(g.angle) * g.lenPx;
      const hy = g.oy + Math.sin(g.angle) * g.lenPx;
      ctx.setLineDash([]);
      ctx.fillStyle = "#76a69e";
      ctx.strokeStyle = "#171512";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  function renderZones(now) {
    if (!core || !zonesCanvas) return;
    const sc = core.getScene();
    if (zonesCanvas.width !== sc.w || zonesCanvas.height !== sc.h) {
      zonesCanvas.width = sc.w;
      zonesCanvas.height = sc.h;
    }
    const ctx = zonesCanvas.getContext("2d");
    ctx.clearRect(0, 0, sc.w, sc.h);

    const items = core.getItems() || {};
    const isGm = core.isGm();

    Object.values(S.zones || {}).forEach((zn) => {
      if (!zn || zn.scene !== sc.id) return;
      const boundId = zn.tokenId || zn.ownerTokenId;
      if (boundId) {
        const tok = items[boundId];
        if (!tok) return;
        if (tok.gmOnly && !isGm) return;
      }
      drawZone(ctx, zn, sc, now, false);
    });

    if (S.activeAim) {
      drawZone(ctx, S.activeAim, sc, now, true);
    }
  }

  function renderCombatFx(now) {
    if (!core || !fxCanvas) return false;
    const sc = core.getScene();
    if (fxCanvas.width !== sc.w || fxCanvas.height !== sc.h) {
      fxCanvas.width = sc.w;
      fxCanvas.height = sc.h;
    }
    const ctx = fxCanvas.getContext("2d");
    ctx.clearRect(0, 0, sc.w, sc.h);

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      const t = (now - p.t0) / p.dur;
      if (t >= 1) {
        pulses.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.strokeStyle = hexToRgba(p.color, 1 - t);
      ctx.lineWidth = 4 * (1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.maxR * (0.4 + t * 0.8), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      const t = (now - f.t0) / f.dur;
      if (t >= 1) {
        floaters.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const y = f.y - ease * 42;
      const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = "900 19px Trebuchet MS, sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(18, 16, 13, 0.95)";
      ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, y);
      ctx.restore();
    }

    return pulses.length > 0 || floaters.length > 0;
  }

  // =========================================================================
  // КОМПАКТНАЯ НИЖНЯЯ ВЫДВИЖНАЯ ПАНЕЛЬ (ХОТБАР + ОБРЕЗКА ДЛИННЫХ ТЕГОВ)
  // =========================================================================
  function ensureBottomDock() {
    if (bottomDock) return bottomDock;
    bottomDock = document.createElement("div");
    bottomDock.id = "vtt-bottom-dock";
    bottomDock.style.cssText =
      "position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:805;" +
      "width:min(880px, calc(100vw - 130px));background:rgba(32,28,24,0.97);" +
      "border:2px solid #d9a75c;border-radius:18px;box-shadow:0 16px 40px rgba(0,0,0,0.8);" +
      "display:none;flex-direction:column;overflow:hidden;pointer-events:auto;";
    document.body.appendChild(bottomDock);
    return bottomDock;
  }

  function renderBottomDock(force) {
    if (!core?.isSessionActive()) return;
    const dock = ensureBottomDock();
    const tok = getSelectedToken();

    if (!tok) {
      dock.style.display = "none";
      lastRenderSig = "";
      return;
    }

    dock.style.display = "flex";
    const st = getTokenStats(tok);

    if (
      !force &&
      dock.contains(document.activeElement) &&
      (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA")
    ) {
      return;
    }

    const lightOn = (Number(tok.lightRadius) || 0) > 0;
    const sig = JSON.stringify({
      tokId: tok.id,
      tokName: tok.name || "",
      lightRadius: tok.lightRadius || 0,
      lightColor: tok.lightColor || "#ffd27d",
      lightFlicker: !!tok.lightFlicker,
      st,
      tab: S.dockTab,
      col: S.dockCollapsed,
      zShp: S.zoneDraftShape,
      zSz: S.zoneDraftSize,
      zCol: S.zoneDraftColor,
      zCnt: Object.keys(S.zones || {}).length
    });

    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    const editable = canEditToken(tok);
    const tabBtn = (id, label) => {
      const on = S.dockTab === id && !S.dockCollapsed;
      return `<button type="button" class="vbd-tab" data-tab="${id}" style="padding:7px 12px;font-size:12.5px;border-radius:10px;${on ? "background:#d9a75c;color:#171512;border-color:#fff2d6" : "background:#23201d"}">${label}</button>`;
    };

    const inlineTagsHtml = st.tags.map((t, idx) =>
      `<button type="button" class="vbd-tag-chip" data-tidx="${idx}" title="${escapeHtml(t.name + (t.desc ? " — " + t.desc : ""))}" style="display:inline-block;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 8px;border-radius:99px;background:#1c1916;border:1.5px solid ${t.color};color:${t.color};font-size:11.5px;font-weight:800">#${escapeHtml(t.name)}</button>`
    ).join("");

    const addTagChipHtml = editable
      ? `<button type="button" id="vbd-tag-plus" title="Добавить тег с описанием" style="padding:2px 7px;border-radius:99px;background:#1c1916;border:1px dashed #756856;color:#b3a794;font-size:11px;font-weight:700;flex-shrink:0">+ Тег</button>`
      : "";

    const headerHtml =
      `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 13px;background:#26221d;border-bottom:${S.dockCollapsed ? "none" : "1.5px solid #52493d"};flex-wrap:wrap">` +
        `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;flex:1">` +
          `<b style="color:#ffd27d;font-size:14px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">🎭 ${escapeHtml(tok.name || "Токен")}</b>` +
          `<span style="background:#1c1916;border:1.5px solid #d9a75c;color:#ffd27d;border-radius:8px;padding:3px 8px;font-size:12.5px;font-weight:800">🛡️ ${st.ac}</span>` +
          `<button type="button" id="vbd-light-toggle" title="${lightOn ? "Выключить свет токена" : "Включить свет на токене"}" style="padding:4px 9px;font-size:12.5px;border-radius:9px;${lightOn ? "background:#d9a75c;color:#171512;border-color:#fff2d6;box-shadow:0 0 10px rgba(255,210,125,0.45)" : "background:#1c1916;color:#b3a794"}">🕯️ ${lightOn ? "Свет ВКЛ" : "Свет"}</button>` +
          `<div style="display:flex;align-items:center;gap:3px;background:#1c1916;border:1.5px solid #52493d;border-radius:10px;padding:3px 5px">` +
            `<button type="button" class="btn-d vbd-step" data-f="hp" data-d="-5" style="padding:4px 7px;font-size:12px">-5</button>` +
            `<button type="button" class="btn-d vbd-step" data-f="hp" data-d="-1" style="padding:4px 8px;font-size:12px">-1</button>` +
            `<span style="padding:0 6px;font-size:13px;font-weight:800;color:#82e07b">❤️ ${st.hp}${st.tempHp > 0 ? "+" + st.tempHp : ""}/${st.maxHp}</span>` +
            `<button type="button" class="btn-a vbd-step" data-f="hp" data-d="1" style="padding:4px 8px;font-size:12px">+1</button>` +
            `<button type="button" class="btn-a vbd-step" data-f="hp" data-d="5" style="padding:4px 7px;font-size:12px">+5</button>` +
          `</div>` +
          (st.maxMana > 0
            ? `<div style="display:flex;align-items:center;gap:3px;background:#1c1916;border:1.5px solid #3c4a63;border-radius:10px;padding:3px 5px">` +
                `<button type="button" class="btn-s vbd-step" data-f="mana" data-d="-1" style="padding:4px 7px;font-size:12px">-</button>` +
                `<span style="padding:0 5px;font-size:12.5px;font-weight:800;color:#6eb5ff">💧 ${st.mana}/${st.maxMana}</span>` +
                `<button type="button" class="btn-t vbd-step" data-f="mana" data-d="1" style="padding:4px 7px;font-size:12px">+</button>` +
              `</div>`
            : "") +
          (st.maxStam > 0
            ? `<div style="display:flex;align-items:center;gap:3px;background:#1c1916;border:1.5px solid #594c33;border-radius:10px;padding:3px 5px">` +
                `<button type="button" class="btn-s vbd-step" data-f="stam" data-d="-1" style="padding:4px 7px;font-size:12px">-</button>` +
                `<span style="padding:0 5px;font-size:12.5px;font-weight:800;color:#ffd27d">⚡ ${st.stam}/${st.maxStam}</span>` +
                `<button type="button" class="btn-p vbd-step" data-f="stam" data-d="1" style="padding:4px 7px;font-size:12px">+</button>` +
              `</div>`
            : "") +
          inlineTagsHtml +
          addTagChipHtml +
        `</div>` +
        `<div style="display:flex;align-items:center;gap:5px;flex-shrink:0">` +
          tabBtn("skills", "✨ Скиллы") +
          tabBtn("zones", "🎯 Зоны") +
          tabBtn("stats", "⚙️ Статы") +
          `<button type="button" id="vbd-open-notes" title="Описание, теги и блокнот" style="padding:7px 10px;font-size:12.5px">📝</button>` +
          `<button type="button" id="vbd-toggle-col" title="${S.dockCollapsed ? "Развернуть панель" : "Свернуть панель"}" style="padding:7px 10px;font-size:12.5px">${S.dockCollapsed ? "▲" : "▼"}</button>` +
        `</div>` +
      `</div>`;

    let bodyHtml = "";
    if (!S.dockCollapsed) {
      if (S.dockTab === "skills") {
        const slotsHtml = st.spells.map((sp, i) => {
          const notEnough =
            (sp.res === "mana" && sp.cost > 0 && st.mana < sp.cost) ||
            (sp.res === "stam" && sp.cost > 0 && st.stam < sp.cost);

          const costBadge = sp.res === "mana" && sp.cost > 0
            ? `<span style="color:#6eb5ff;font-weight:800">💧${sp.cost}</span>`
            : sp.res === "stam" && sp.cost > 0
              ? `<span style="color:#ffd27d;font-weight:800">⚡${sp.cost}</span>`
              : `<span style="color:#8fa372;font-weight:700">Беспл.</span>`;

          const shpObj = ZONE_SHAPES.find((z) => z.id === sp.zShape);
          const zoneBadge = shpObj ? `<span style="color:#b3a794">${shpObj.icon}${sp.zSize}кл</span>` : "";
          const hotkeyBadge = i < 9
            ? `<span style="position:absolute;top:4px;left:6px;font-size:10px;font-weight:800;color:#b3a794;background:rgba(23,21,18,0.85);padding:0 4px;border-radius:4px">${i + 1}</span>`
            : "";

          return (
            `<div title="${escapeHtml(sp.desc || sp.name)}" style="position:relative;display:flex;align-items:stretch;background:#23201d;border:1.5px solid ${notEnough ? "#7a3b35" : (sp.color || "#52493d")};border-radius:12px;overflow:hidden;flex-shrink:0;opacity:${notEnough ? "0.65" : "1"}">` +
              `<button type="button" class="vbd-cast" data-i="${i}" style="background:transparent;border:none;padding:9px 12px 9px ${i < 9 ? "24px" : "12px"};display:flex;align-items:center;gap:8px;text-align:left;border-radius:0">` +
                hotkeyBadge +
                `<span style="font-size:21px;line-height:1">${escapeHtml(sp.icon || "✨")}</span>` +
                `<div style="display:flex;flex-direction:column;gap:2px">` +
                  `<span style="font-size:13px;font-weight:800;color:#efe6d5;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(sp.name)}</span>` +
                  `<div style="display:flex;align-items:center;gap:6px;font-size:11.5px">${costBadge} ${zoneBadge}</div>` +
                `</div>` +
              `</button>` +
              (editable
                ? `<button type="button" class="vbd-spedit" data-i="${i}" title="Настроить заклинание" style="background:#1c1916;border:none;border-left:1px solid #52493d;border-radius:0;padding:0 8px;font-size:12px;color:#b3a794">✏️</button>`
                : "") +
            `</div>`
          );
        }).join("");

        const addSlotBtn = editable
          ? `<button type="button" id="vbd-sp-new" style="padding:10px 14px;border-radius:12px;border:1.5px dashed #d9a75c;background:#1c1916;color:#ffd27d;font-size:13px;flex-shrink:0;display:flex;align-items:center;gap:6px">` +
              `<span style="font-size:16px">➕</span><span>Создать умение</span>` +
            `</button>`
          : "";

        bodyHtml =
          `<div style="padding:10px 14px;display:flex;align-items:center;gap:8px;overflow-x:auto">` +
            slotsHtml +
            addSlotBtn +
            (!st.spells.length && !editable
              ? `<span style="font-size:13px;color:#b3a794">У этого токена нет способностей.</span>`
              : "") +
          `</div>`;
      } else if (S.dockTab === "zones") {
        const sc = core.getScene();
        const sceneZones = Object.values(S.zones || {}).filter((z) => z && z.scene === sc.id);
        const zChips = sceneZones.length
          ? sceneZones.map((z) =>
              `<div style="display:flex;align-items:center;gap:6px;background:#23201d;border:1px solid #52493d;border-radius:10px;padding:5px 10px;font-size:12.5px;flex-shrink:0">` +
                `<span style="color:${z.color};font-size:14px">●</span>` +
                `<span style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(z.label || z.shape)} (${z.sizeCells} кл.)</span>` +
                `<button type="button" class="btn-d vbd-zdel" data-zid="${z.id}" style="padding:3px 7px;font-size:11.5px">✕</button>` +
              `</div>`
            ).join("")
          : `<span style="font-size:12.5px;color:#b3a794">Активных зон на сцене нет</span>`;

        bodyHtml =
          `<div style="padding:10px 14px;display:flex;flex-direction:column;gap:9px">` +
            `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">` +
              `<div style="display:flex;gap:5px">` +
                ZONE_SHAPES.map((z) => {
                  const on = S.zoneDraftShape === z.id;
                  return `<button type="button" class="btn-s vbd-zshp" data-zs="${z.id}" style="padding:7px 11px;font-size:12.5px;${on ? "background:#d9a75c;color:#171512;border-color:#fff2d6" : ""}">${z.icon} ${z.name}</button>`;
                }).join("") +
              `</div>` +
              `<label style="display:flex;align-items:center;gap:5px;font-size:12.5px;color:#b3a794">` +
                `<span>Размер (кл.):</span>` +
                `<input type="number" id="vbd-zsz" value="${S.zoneDraftSize}" min="1" max="25" style="width:58px;padding:6px;text-align:center;font-size:13px;font-weight:700">` +
              `</label>` +
              `<div style="display:flex;gap:5px">` +
                ZONE_COLORS.map((c) => `<button type="button" class="swatch vbd-zcol ${S.zoneDraftColor === c ? "on" : ""}" data-zc="${c}" style="width:24px;height:24px;background:${c}"></button>`).join("") +
              `</div>` +
              `<input type="text" id="vbd-zlbl" value="${escapeHtml(S.zoneDraftLabel)}" placeholder="Подпись..." style="width:130px;padding:6px 9px;font-size:12.5px">` +
              `<button type="button" class="btn-p" id="vbd-zplace" style="padding:7px 14px;font-size:13px">🎯 Навести на карту</button>` +
            `</div>` +
            `<div style="display:flex;align-items:center;gap:6px;overflow-x:auto">${zChips}</div>` +
          `</div>`;
      } else if (S.dockTab === "stats") {
        const curLightRad = Number(tok.lightRadius) || 0;
        const curLightCol = tok.lightColor || "#ffd27d";

        bodyHtml =
          `<div style="padding:10px 14px;display:flex;flex-direction:column;gap:9px">` +
            `<div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:8px">` +
              `<div style="background:#23201d;border:1.5px solid #52493d;border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:6px">` +
                `<label style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:#ffd27d;font-weight:700">🛡️ Броня <input type="number" id="vbd-ac" value="${st.ac}" style="width:58px;padding:5px;text-align:center;font-size:13.5px;font-weight:700"></label>` +
                `<label style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:#5e9eff;font-weight:700">💠 Вр.ХП <input type="number" id="vbd-tmp" min="0" value="${st.tempHp}" style="width:58px;padding:5px;text-align:center;font-size:13.5px;font-weight:700"></label>` +
              `</div>` +
              `<div style="background:#23201d;border:1.5px solid #52493d;border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:6px">` +
                `<div style="font-size:12.5px;color:#82e07b;font-weight:700">❤️ Здоровье (Тек / Макс)</div>` +
                `<div style="display:flex;align-items:center;gap:5px">` +
                  `<input type="number" id="vbd-hp" value="${st.hp}" style="width:100%;padding:5px;text-align:center;font-size:13.5px;font-weight:700">` +
                  `<span style="font-size:14px">/</span>` +
                  `<input type="number" id="vbd-mhp" min="1" value="${st.maxHp}" style="width:100%;padding:5px;text-align:center;font-size:13.5px;font-weight:700">` +
                `</div>` +
              `</div>` +
              `<div style="background:#23201d;border:1.5px solid #52493d;border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:6px">` +
                `<div style="font-size:12.5px;color:#6eb5ff;font-weight:700">💧 Мана (Тек / Макс)</div>` +
                `<div style="display:flex;align-items:center;gap:5px">` +
                  `<input type="number" id="vbd-mn" min="0" value="${st.mana}" style="width:100%;padding:5px;text-align:center;font-size:13.5px;font-weight:700">` +
                  `<span style="font-size:14px">/</span>` +
                  `<input type="number" id="vbd-mmn" min="0" value="${st.maxMana}" style="width:100%;padding:5px;text-align:center;font-size:13.5px;font-weight:700">` +
                `</div>` +
              `</div>` +
              `<div style="background:#23201d;border:1.5px solid #52493d;border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:6px">` +
                `<div style="font-size:12.5px;color:#ffd27d;font-weight:700">⚡ Вынос. (Тек / Макс)</div>` +
                `<div style="display:flex;align-items:center;gap:5px">` +
                  `<input type="number" id="vbd-st" min="0" value="${st.stam}" style="width:100%;padding:5px;text-align:center;font-size:13.5px;font-weight:700">` +
                  `<span style="font-size:14px">/</span>` +
                  `<input type="number" id="vbd-mst" min="0" value="${st.maxStam}" style="width:100%;padding:5px;text-align:center;font-size:13.5px;font-weight:700">` +
                `</div>` +
              `</div>` +
            `</div>` +

            `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:#23201d;border:1.5px solid #52493d;border-radius:12px;padding:7px 10px">` +
              `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">` +
                `<b style="font-size:12.5px;color:#ffd27d">🕯️ Свет токена:</b>` +
                `<label style="display:flex;align-items:center;gap:5px;font-size:12.5px;color:#b3a794">Радиус: <input type="number" id="vbd-lrad" min="0" max="1600" step="20" value="${curLightRad}" style="width:68px;padding:4px;text-align:center;font-weight:700"> px</label>` +
                `<div style="display:flex;gap:4px">${LIGHT_COLORS.map((c) => `<button type="button" class="swatch vbd-lcol ${curLightCol.toLowerCase() === c.toLowerCase() ? "on" : ""}" data-lc="${c}" style="width:20px;height:20px;background:${c}"></button>`).join("")}</div>` +
                `<label class="chk-row" style="font-size:12px"><input type="checkbox" id="vbd-lflick" ${tok.lightFlicker ? "checked" : ""}> 🔥 Мерцание</label>` +
              `</div>` +
              `<div style="display:flex;align-items:center;gap:10px">` +
                `<label class="chk-row" style="font-size:12px"><input type="checkbox" id="vbd-bars" ${st.showBars ? "checked" : ""}> Дуги</label>` +
                (core.isGm() ? `<label class="chk-row" style="font-size:12px"><input type="checkbox" id="vbd-hide" ${st.hideFromPlayers ? "checked" : ""}> 🕵️ Скрыть</label>` : "") +
              `</div>` +
            `</div>` +

            `<div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap">` +
              `<button type="button" class="btn-s" id="vbd-rest" style="padding:6px 11px;font-size:12.5px" ${!editable ? "disabled" : ""}>🏕️ Полный отдых</button>` +
              `<button type="button" class="btn-t" id="vbd-dup" style="padding:6px 11px;font-size:12.5px">👯 Копировать на стол</button>` +
              `<button type="button" class="btn-p" id="vbd-savelib" style="padding:6px 11px;font-size:12.5px">📚 В библиотеку</button>` +
            `</div>` +
          `</div>`;
      }
    }

    dock.innerHTML = headerHtml + bodyHtml;
    bindBottomDockEvents(dock, tok);
  }

  function bindBottomDockEvents(dock, tok) {
    const colBtn = document.getElementById("vbd-toggle-col");
    if (colBtn) {
      colBtn.onclick = () => {
        S.dockCollapsed = !S.dockCollapsed;
        renderBottomDock(true);
      };
    }

    const openNotesBtn = document.getElementById("vbd-open-notes");
    if (openNotesBtn && tok) {
      openNotesBtn.onclick = () => openNotesModal(tok.id);
    }

    const addTagChip = document.getElementById("vbd-tag-plus");
    if (addTagChip && tok) {
      addTagChip.onclick = () => openTagPopover(tok.id, -1);
    }

    dock.querySelectorAll(".vbd-tag-chip").forEach((b) => {
      b.onclick = () => {
        if (!tok) return;
        openTagPopover(tok.id, Number(b.dataset.tidx));
      };
    });

    const lightBtn = document.getElementById("vbd-light-toggle");
    if (lightBtn && tok) {
      lightBtn.disabled = !canEditToken(tok);
      lightBtn.onclick = () => toggleTokenLight(tok);
    }

    dock.querySelectorAll(".vbd-tab").forEach((b) => {
      b.onclick = () => {
        S.dockTab = b.dataset.tab;
        S.dockCollapsed = false;
        renderBottomDock(true);
      };
    });

    dock.querySelectorAll(".vbd-step").forEach((b) => {
      b.disabled = !tok || !canEditToken(tok);
      b.onclick = () => applyStatDelta(tok, b.dataset.f, Number(b.dataset.d) || 0);
    });

    const newSpBtn = document.getElementById("vbd-sp-new");
    if (newSpBtn && tok) {
      newSpBtn.onclick = () => openSpellModal(tok.id, -1);
    }

    dock.querySelectorAll(".vbd-cast").forEach((b) => {
      b.onclick = () => {
        if (!tok) return;
        castTokenSpell(tok, Number(b.dataset.i));
      };
    });

    dock.querySelectorAll(".vbd-spedit").forEach((b) => {
      b.onclick = () => {
        if (!tok) return;
        openSpellModal(tok.id, Number(b.dataset.i));
      };
    });

    dock.querySelectorAll(".vbd-zshp").forEach((b) => {
      b.onclick = () => {
        S.zoneDraftShape = b.dataset.zs;
        if (S.activeAim) {
          S.activeAim.shape = S.zoneDraftShape;
          S.activeAim.tokenId = (S.zoneDraftShape === "cone" || S.zoneDraftShape === "line") ? S.activeAim.ownerTokenId : null;
          scheduleRender();
        }
        renderBottomDock(true);
      };
    });

    const zSzInp = document.getElementById("vbd-zsz");
    if (zSzInp) {
      zSzInp.oninput = () => {
        S.zoneDraftSize = Math.max(1, Math.min(25, Number(zSzInp.value) || 3));
        if (S.activeAim) {
          S.activeAim.sizeCells = S.zoneDraftSize;
          scheduleRender();
        }
      };
    }

    const zLblInp = document.getElementById("vbd-zlbl");
    if (zLblInp) {
      zLblInp.oninput = () => {
        S.zoneDraftLabel = zLblInp.value;
        if (S.activeAim) {
          S.activeAim.label = S.zoneDraftLabel;
          scheduleRender();
        }
      };
    }

    dock.querySelectorAll(".vbd-zcol").forEach((b) => {
      b.onclick = () => {
        S.zoneDraftColor = b.dataset.zc;
        if (S.activeAim) {
          S.activeAim.color = S.zoneDraftColor;
          scheduleRender();
        }
        renderBottomDock(true);
      };
    });

    const zPlaceBtn = document.getElementById("vbd-zplace");
    if (zPlaceBtn) {
      zPlaceBtn.onclick = () => {
        const curSize = zSzInp ? Math.max(1, Math.min(25, Number(zSzInp.value) || 3)) : S.zoneDraftSize;
        const curLbl = zLblInp ? zLblInp.value.trim() : S.zoneDraftLabel;
        S.zoneDraftSize = curSize;
        S.zoneDraftLabel = curLbl;
        startAimZone(tok, {
          shape: S.zoneDraftShape,
          sizeCells: curSize,
          color: S.zoneDraftColor,
          label: curLbl
        });
      };
    }

    dock.querySelectorAll(".vbd-zdel").forEach((b) => {
      b.onclick = () => {
        const zid = b.dataset.zid;
        delete S.zones[zid];
        core?.setPluginPath(PLUGIN_ID, `zones/${zid}`, null);
        renderBottomDock(true);
        scheduleRender();
      };
    });

    if (tok && S.dockTab === "stats") {
      const editable = canEditToken(tok);
      const bindStatInput = (id, key, minV) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.disabled = !editable;
        el.oninput = () => {
          const val = Math.max(minV, Number(el.value) || 0);
          updateTokenStats(tok, { [key]: val }, true);
        };
        el.onblur = () => renderBottomDock(true);
      };

      bindStatInput("vbd-ac", "ac", 0);
      bindStatInput("vbd-tmp", "tempHp", 0);
      bindStatInput("vbd-hp", "hp", -999);
      bindStatInput("vbd-mhp", "maxHp", 1);
      bindStatInput("vbd-mn", "mana", 0);
      bindStatInput("vbd-mmn", "maxMana", 0);
      bindStatInput("vbd-st", "stam", 0);
      bindStatInput("vbd-mst", "maxStam", 0);

      const lRadInp = document.getElementById("vbd-lrad");
      if (lRadInp) {
        lRadInp.disabled = !editable;
        lRadInp.oninput = () => {
          const rad = Math.max(0, Math.min(1600, Number(lRadInp.value) || 0));
          tok.lightRadius = rad;
          if (rad > 0) updateTokenStats(tok, { lastLightRadius: rad }, true);
          core.updateItem(tok.id, {
            lightRadius: rad,
            lightColor: tok.lightColor || "#ffd27d",
            lightIntensity: tok.lightIntensity !== undefined ? tok.lightIntensity : 0.92
          });
          scheduleRender();
        };
        lRadInp.onblur = () => renderBottomDock(true);
      }

      dock.querySelectorAll(".vbd-lcol").forEach((b) => {
        b.disabled = !editable;
        b.onclick = () => {
          const col = b.dataset.lc;
          tok.lightColor = col;
          const rad = (Number(tok.lightRadius) || 0) > 0 ? tok.lightRadius : Math.max(60, getTokenStats(tok).lastLightRadius || 300);
          tok.lightRadius = rad;
          core.updateItem(tok.id, { lightRadius: rad, lightColor: col });
          renderBottomDock(true);
          scheduleRender();
        };
      });

      const lFlickChk = document.getElementById("vbd-lflick");
      if (lFlickChk) {
        lFlickChk.disabled = !editable;
        lFlickChk.onchange = () => {
          tok.lightFlicker = lFlickChk.checked;
          core.updateItem(tok.id, { lightFlicker: lFlickChk.checked });
        };
      }

      const barsChk = document.getElementById("vbd-bars");
      if (barsChk) {
        barsChk.disabled = !editable;
        barsChk.onchange = () => updateTokenStats(tok, { showBars: barsChk.checked });
      }
      const hideChk = document.getElementById("vbd-hide");
      if (hideChk) {
        hideChk.onchange = () => updateTokenStats(tok, { hideFromPlayers: hideChk.checked });
      }
      const restBtn = document.getElementById("vbd-rest");
      if (restBtn) {
        restBtn.onclick = () => {
          const st = getTokenStats(tok);
          const r = getLiveTokenRect(tok);
          spawnFloater(r.cx, r.y - 12, "🏕️ Отдых", "#82e07b");
          spawnPulse(r.cx, r.cy, r.r * 1.7, "#82e07b");
          updateTokenStats(tok, { hp: st.maxHp, tempHp: 0, mana: st.maxMana, stam: st.maxStam });
        };
      }
      const dupBtn = document.getElementById("vbd-dup");
      if (dupBtn) dupBtn.onclick = () => duplicateTokenOnMap(tok);
      const saveLibBtn = document.getElementById("vbd-savelib");
      if (saveLibBtn) saveLibBtn.onclick = () => saveTokenToLibrary(tok);
    }
  }

  // =========================================================================
  // ДОБАВЛЕНИЕ КНОПКИ В КОНТЕКСТНОЕ МЕНЮ ТОКЕНА ПО ПКМ
  // =========================================================================
  function ensureContextMenuHook() {
    if (ctxHookReady) return;
    const ctxMenu = document.getElementById("ctx-menu");
    if (!ctxMenu) return;
    ctxHookReady = true;

    const obs = new MutationObserver(() => {
      if (ctxMenu.style.display === "none" || !ctxMenu.children.length) return;
      if (ctxMenu.querySelector("[data-vtt-notes-btn]")) return;

      const tok = getSelectedToken();
      if (!tok) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ctx-btn";
      btn.dataset.vttNotesBtn = "1";
      btn.textContent = "📝 Описание, теги и блокнот";
      btn.onclick = () => {
        ctxMenu.style.display = "none";
        openNotesModal(tok.id);
      };

      if (ctxMenu.children.length > 1) {
        ctxMenu.insertBefore(btn, ctxMenu.children[1]);
      } else {
        ctxMenu.appendChild(btn);
      }
    });

    obs.observe(ctxMenu, { childList: true, attributes: true, attributeFilter: ["style"] });
  }

  // =========================================================================
  // ПРИЦЕЛИВАНИЕ И ПОВОРОТ ШАБЛОНОВ НА КАРТЕ
  // =========================================================================
  function startAimZone(tok, opts) {
    if (!core) return;
    const sc = core.getScene();
    const vp = core.getViewportEl();
    const cam = core.getCamera();
    const fallbackX = vp ? (vp.clientWidth / 2 - cam.x) / cam.zoom : sc.w / 2;
    const fallbackY = vp ? (vp.clientHeight / 2 - cam.y) / cam.zoom : sc.h / 2;
    const r = tok ? getLiveTokenRect(tok) : { cx: fallbackX, cy: fallbackY, r: 30 };

    if (opts.shape === "aura" && tok) {
      const zid = uid("zn_");
      const zn = {
        id: zid,
        scene: sc.id,
        tokenId: tok.id,
        ownerTokenId: tok.id,
        shape: "aura",
        color: opts.color || "#76a69e",
        sizeCells: Number(opts.sizeCells) || 2,
        widthCells: 1,
        angle: 0,
        x: r.cx,
        y: r.cy,
        label: opts.label || "Аура"
      };
      S.zones[zid] = zn;
      core.setPluginPath(PLUGIN_ID, `zones/${zid}`, zn);
      spawnPulse(r.cx, r.cy, (Number(opts.sizeCells) || 2) * (sc.grid || 60), opts.color || "#76a69e");
      renderBottomDock(true);
      scheduleRender();
      return;
    }

    S.activeAim = {
      tokenId: tok && (opts.shape === "cone" || opts.shape === "line") ? tok.id : null,
      ownerTokenId: tok ? tok.id : null,
      shape: opts.shape || "circle",
      color: opts.color || "#d4836a",
      sizeCells: Number(opts.sizeCells) || 3,
      widthCells: 1,
      angle: 0,
      x: r.cx,
      y: r.cy,
      label: opts.label || ""
    };
    if (vp) vp.style.cursor = "crosshair";
    scheduleRender();
  }

  function bindGlobalEvents() {
    if (eventsReady) return;
    const vp = core?.getViewportEl();
    if (!vp) return;
    eventsReady = true;

    vp.addEventListener("pointermove", (e) => {
      if (!core) return;
      const sc = core.getScene();
      const pt = core.screenToStage(e.clientX, e.clientY);

      if (S.activeAim) {
        const aim = S.activeAim;
        const owner = aim.ownerTokenId ? (core.getItems() || {})[aim.ownerTokenId] : null;
        if ((aim.shape === "cone" || aim.shape === "line") && owner) {
          const r = getLiveTokenRect(owner);
          aim.x = r.cx;
          aim.y = r.cy;
          aim.angle = Math.atan2(pt.y - aim.y, pt.x - aim.x);
        } else if (aim.shape === "cone" || aim.shape === "line") {
          aim.angle = Math.atan2(pt.y - aim.y, pt.x - aim.x);
        } else {
          aim.x = Math.round(pt.x);
          aim.y = Math.round(pt.y);
        }
        scheduleRender();
        return;
      }

      if (S.rotZoneId) {
        const zn = S.zones[S.rotZoneId];
        if (zn) {
          const g = getZoneGeometry(zn, sc);
          zn.angle = Math.atan2(pt.y - g.oy, pt.x - g.ox);
          scheduleRender();
        }
      }
    }, true);

    vp.addEventListener("pointerdown", (e) => {
      if (!core) return;
      const sc = core.getScene();
      const pt = core.screenToStage(e.clientX, e.clientY);

      if (S.activeAim) {
        e.stopPropagation();
        e.preventDefault();
        if (e.button === 2) {
          S.activeAim = null;
          vp.style.cursor = "";
          scheduleRender();
          return;
        }
        if (e.button === 0) {
          const aim = S.activeAim;
          S.activeAim = null;
          vp.style.cursor = "";
          const zid = uid("zn_");
          const zn = {
            id: zid,
            scene: sc.id,
            tokenId: aim.tokenId || null,
            ownerTokenId: aim.ownerTokenId || null,
            shape: aim.shape,
            color: aim.color,
            sizeCells: aim.sizeCells,
            widthCells: 1,
            angle: aim.angle,
            x: aim.x,
            y: aim.y,
            label: aim.label
          };
          S.zones[zid] = zn;
          core.setPluginPath(PLUGIN_ID, `zones/${zid}`, zn);
          spawnPulse(aim.x, aim.y, aim.sizeCells * (sc.grid || 60) * 0.6, aim.color);
          renderBottomDock(true);
          scheduleRender();
        }
        return;
      }

      if (e.button === 0) {
        const selTok = getSelectedToken();
        if (selTok && canEditToken(selTok)) {
          for (const zn of Object.values(S.zones || {})) {
            if (!zn || zn.scene !== sc.id || zn.tokenId !== selTok.id) continue;
            if (zn.shape !== "cone" && zn.shape !== "line") continue;
            const g = getZoneGeometry(zn, sc);
            const hx = g.ox + Math.cos(g.angle) * g.lenPx;
            const hy = g.oy + Math.sin(g.angle) * g.lenPx;
            if (Math.hypot(pt.x - hx, pt.y - hy) <= 18) {
              e.stopPropagation();
              e.preventDefault();
              S.rotZoneId = zn.id;
              return;
            }
          }
        }
      }
    }, true);

    window.addEventListener("pointerup", () => {
      if (S.rotZoneId) {
        const id = S.rotZoneId;
        S.rotZoneId = null;
        const zn = S.zones[id];
        if (zn) core?.setPluginPath(PLUGIN_ID, `zones/${id}/angle`, zn.angle);
      }
    }, true);

    window.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "Escape") {
        if (tagPopoverEl && tagPopoverEl.style.display === "flex") {
          closeTagPopover();
          return;
        }
        if (spellModalEl && spellModalEl.style.display === "flex") {
          closeSpellModal();
          return;
        }
        if (notesModalEl && notesModalEl.style.display === "flex") {
          closeNotesModal();
          return;
        }
        if (S.activeAim) {
          S.activeAim = null;
          vp.style.cursor = "";
          scheduleRender();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === "KeyD") {
        const tok = getSelectedToken();
        if (tok) {
          e.preventDefault();
          duplicateTokenOnMap(tok);
        }
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code.startsWith("Digit")) {
        const num = Number(e.code.replace("Digit", ""));
        if (num >= 1 && num <= 9) {
          const tok = getSelectedToken();
          if (tok) {
            const st = getTokenStats(tok);
            if (st.spells[num - 1]) {
              e.preventDefault();
              castTokenSpell(tok, num - 1);
            }
          }
        }
      }
    });
  }

  // =========================================================================
  // РЕГИСТРАЦИЯ В VTT_CORE (БИБЛИОТЕКА В ОТДЕЛЬНОМ ОКНЕ НА БАБЛЕ)
  // =========================================================================
  const pluginDef = {
    id: PLUGIN_ID,
    icon: "📚",
    title: "Библиотека токенов",
    accent: "var(--avocado)",
    buttonsHtml:
      '<button type="button" class="cap-circle" id="vlb-bar-open" title="Открыть окно библиотеки">📚</button>' +
      '<button type="button" class="cap-circle" id="vlb-bar-save" title="Сохранить выделенный токен в библиотеку">📥</button>' +
      '<button type="button" class="cap-circle" id="vlb-bar-dup" title="Копировать выделенный токен на стол">👯</button>',
    cardHtml: "",

    onMount({ capsuleEl: cap, cardEl: card }) {
      libCardEl = card;
      if (libCardEl) {
        libCardEl.classList.add("open");
        renderLibraryCard();
      }

      const openBtn = cap.querySelector("#vlb-bar-open");
      if (openBtn && libCardEl) {
        openBtn.onclick = () => {
          libCardEl.classList.toggle("open");
          if (libCardEl.classList.contains("open")) renderLibraryCard();
        };
      }

      const saveBtn = cap.querySelector("#vlb-bar-save");
      if (saveBtn) {
        saveBtn.onclick = () => {
          const tok = getSelectedToken();
          if (tok) saveTokenToLibrary(tok);
        };
      }

      const dupBtn = cap.querySelector("#vlb-bar-dup");
      if (dupBtn) {
        dupBtn.onclick = () => {
          const tok = getSelectedToken();
          if (tok) duplicateTokenOnMap(tok);
        };
      }
    },

    onToggle(isOpen) {
      if (isOpen && libCardEl) {
        libCardEl.classList.add("open");
        renderLibraryCard();
      }
    },

    onData(data) {
      S.zones = (data && data.zones) || {};
      cleanupOrphanZones();
      renderBottomDock(false);
      scheduleRender();
    },

    onSync() {
      cleanupOrphanZones();
      renderBottomDock(false);
      if (libCardEl && libCardEl.classList.contains("open")) renderLibraryCard();
      if (modalTokId && notesModalEl && notesModalEl.style.display === "flex") {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== "INPUT" && activeTag !== "TEXTAREA") renderNotesModal();
      }
      scheduleRender();
    }
  };

  function boot() {
    if (!window.VTT_CORE) return;
    core = window.VTT_CORE;
    loadLibrary();

    core.on("ready", () => {
      ensureLayers();
      bindGlobalEvents();
      ensureContextMenuHook();
      renderBottomDock(true);
      scheduleRender();
    });

    core.on("select", () => {
      renderBottomDock(true);
      if (libCardEl && libCardEl.classList.contains("open")) renderLibraryCard();
      scheduleRender();
    });

    core.on("sync", () => {
      cleanupOrphanZones();
      renderBottomDock(false);
      if (libCardEl && libCardEl.classList.contains("open")) renderLibraryCard();
      scheduleRender();
    });

    core.registerPlugin(pluginDef);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
