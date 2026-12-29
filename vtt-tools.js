(function () {
  "use strict";

  const PLUGIN_ID = "env_tools";

  const TIME_PRESETS = [
    { id: "dawn",  icon: "🌅", name: "Рассвет", dark: 0.35, tint: "#ff9e7d", tintOp: 0.16 },
    { id: "day",   icon: "☀️", name: "День",    dark: 0.00, tint: "#ffffff", tintOp: 0.00 },
    { id: "dusk",  icon: "🌆", name: "Закат",   dark: 0.52, tint: "#e87a5d", tintOp: 0.22 },
    { id: "night", icon: "🌑", name: "Ночь",    dark: 0.88, tint: "#1a264a", tintOp: 0.30 },
    { id: "abyss", icon: "🕳️", name: "Тьма",    dark: 0.96, tint: "#09070f", tintOp: 0.40 }
  ];

  const LIGHT_SWATCHES = [
    "#ffd27d", "#ff8c42", "#fff6d6", "#9fd8ff", "#76a69e", "#98e690",
    "#c59bff", "#ff5e7e", "#4a3b69", "#2a1f3d", "#141824", "#000000"
  ];

  const S = {
    tool: "select",       // select | fog_reveal | fog_hide | wall_seg | wall_poly | wall_door | light_add
    fogShape: "rect",     // brush | rect | poly (по умолчанию удобное растягивание прямоугольником)
    brushSize: 100,

    // Глобальные настройки тумана (влияют на весь туман на сцене одновременно)
    fogEnabled: false,
    fogBlur: 14,          // 0..50 px размытие границ всего тумана
    fogColor: "#0c0b0a",  // цвет тумана
    playerFogOp: 1.0,     // непрозрачность тумана для игроков (0.5..1.0)
    gmFogOp: 0.45,        // полупрозрачность тумана для ГМ (0.1..0.85)

    // Глобальные настройки освещения и времени суток
    darkness: 0.0,
    tintColor: "#1a264a",
    tintAlpha: 0.0,
    gmDarkOp: 0.58,

    defRadius: 300,
    defInt: 0.92,
    defColor: "#ffd27d",
    defFlicker: false,

    fogOps: {},
    walls: {},
    lights: {},
    liveLights: {},
    sceneSettings: {},

    isDrawing: false,
    curPts: [],
    rectA: null,
    rectB: null,
    polyPts: [],
    mouse: null,

    selWallId: null,
    selWallSeg: -1,
    selLightId: null,
    dragLight: null,
    dragWall: null,
    dragItem: null,
    drawerOpen: false
  };

  let core = null;
  let cDark = null, cLight = null, cColor = null;
  let cFog = null, cFogRaw = null, cFogWork = null;
  let cursorEl = null, drawerEl = null, domObs = null;
  let rafId = 0, fogDirty = true, lastW = 0, lastH = 0;

  const uid = (p) => (p || "id_") + Math.random().toString(36).slice(2, 9);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function hexToRgb(hex) {
    let h = String(hex || "#ffd27d").replace("#", "").trim();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    return isNaN(n) ? { r: 255, g: 210, b: 125 } : { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgba(hex, a) {
    const c = hexToRgb(hex);
    return `rgba(${c.r},${c.g},${c.b},${clamp(a, 0, 1)})`;
  }

  function hsvToHex(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    const f = (n) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
    return "#" + f(r) + f(g) + f(b);
  }

  function hexToHsv(hex) {
    const { r: r0, g: g0, b: b0 } = hexToRgb(hex);
    const r = r0 / 255, g = g0 / 255, b = b0 / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    return { h: Math.round(h), s: max ? d / max : 0, v: max };
  }

  function getZoom() {
    if (!core) return 1;
    const cam = core.getCamera ? core.getCamera() : null;
    if (cam && cam.zoom) return cam.zoom;
    const stg = core.getStageEl(), sc = core.getScene();
    return stg && sc && sc.w ? stg.getBoundingClientRect().width / sc.w : 1;
  }

  // Читаем актуальную позицию токена прямо из DOM (чтобы свет двигался плавно во время перетаскивания)
  function getLiveItemCenter(it) {
    const el = document.querySelector(`.vtt-item[data-id="${it.id}"]`);
    if (el && el.style.transform) {
      const m = /translate3d\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px/.exec(el.style.transform);
      if (m) {
        return { x: Number(m[1]) + it.w / 2, y: Number(m[2]) + it.h / 2 };
      }
    }
    return { x: it.x + it.w / 2, y: it.y + it.h / 2 };
  }

  // =========================================================================
  // 1. ИНИЦИАЛИЗАЦИЯ СЛОЁВ И ОТСЛЕЖИВАНИЕ ПЕРЕМЕЩЕНИЯ ТОКЕНОВ
  // =========================================================================
  function makeCvs(id, parent, z) {
    const c = document.createElement("canvas");
    if (id) c.id = id;
    if (parent) {
      c.style.cssText = `position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:${z};`;
      parent.appendChild(c);
    }
    return c;
  }

  function ensureLayers() {
    if (!core) return;
    const host = core.getStageEl() || core.getPluginLayersEl();
    if (!host) return;

    if (!cDark) cDark = makeCvs("vt-dark-cvs", host, 7);
    if (!cFog) cFog = makeCvs("vt-fog-cvs", host, 8);
    if (!cLight) cLight = makeCvs();
    if (!cColor) cColor = makeCvs();
    if (!cFogRaw) cFogRaw = makeCvs();
    if (!cFogWork) cFogWork = makeCvs();

    // Наблюдатель за движением токенов в DOM — мгновенно перерисовывает свет и обзор при перетаскивании токена любым инструментом
    if (!domObs) {
      const itemsLayer = document.getElementById("items-layer");
      if (itemsLayer) {
        domObs = new MutationObserver(() => {
          if (S.darkness > 0.01 || S.fogEnabled || Object.keys(S.lights).length || Object.keys(S.fogOps).length) {
            scheduleRender();
          }
        });
        domObs.observe(itemsLayer, { attributes: true, subtree: true, attributeFilter: ["style"] });
      }
    }

    if (!cursorEl) {
      cursorEl = document.createElement("div");
      cursorEl.style.cssText =
        "position:fixed;pointer-events:none;z-index:850;display:none;" +
        "border-radius:50%;box-sizing:border-box;transform:translate(-50%,-50%);";
      document.body.appendChild(cursorEl);
    }
    ensureDrawer();
  }

function syncSizes(w, h) {
  if (!w || !h) return;
  if (cDark && cDark.width === w && cDark.height === h && lastW === w && lastH === h) return;
  lastW = w; lastH = h; fogDirty = true;
  [cDark, cLight, cColor, cFog, cFogRaw, cFogWork].forEach((c) => {
    if (c) { c.width = w; c.height = h; }
  });
}

  // =========================================================================
  // 2. ПРАВАЯ ПАНЕЛЬ ДИСПЕТЧЕРА ОБЪЕКТОВ
  // =========================================================================
  function ensureDrawer() {
    if (drawerEl) return;
    drawerEl = document.createElement("div");
    drawerEl.style.cssText = "position:fixed;top:14px;right:14px;z-index:790;display:flex;align-items:flex-start;gap:8px;pointer-events:none;";
    drawerEl.innerHTML =
      '<div id="vt-obj-panel" style="pointer-events:auto;display:none;width:270px;max-height:calc(100vh - 40px);background:rgba(44,40,35,0.97);border:2px solid #756856;border-radius:18px;padding:11px;box-shadow:0 12px 32px rgba(0,0,0,0.55);flex-direction:column;gap:8px;overflow:hidden;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #52493d;padding-bottom:6px;font-size:13px;"><b>📦 Объекты на столе</b><button type="button" id="vt-obj-x" style="padding:2px 7px;font-size:11px">✕</button></div>' +
        '<input type="text" id="vt-obj-q" placeholder="Поиск..." style="padding:5px 8px;font-size:12px">' +
        '<div style="display:flex;gap:4px">' +
          '<button type="button" class="vt-flt" data-f="all" style="flex:1;padding:4px;font-size:11px;background:#d9a75c;color:#1c1a17">Все</button>' +
          '<button type="button" class="vt-flt" data-f="tok" style="flex:1;padding:4px;font-size:11px">Токены</button>' +
          '<button type="button" class="vt-flt" data-f="art" style="flex:1;padding:4px;font-size:11px">Арты</button>' +
          '<button type="button" class="vt-flt" data-f="env" style="flex:1;padding:4px;font-size:11px">Свет/Стены</button>' +
        '</div>' +
        '<div id="vt-obj-list" style="display:flex;flex-direction:column;gap:5px;overflow-y:auto;max-height:55vh"></div>' +
      '</div>' +
      '<button type="button" id="vt-obj-btn" class="cap-circle" style="pointer-events:auto;box-shadow:0 8px 20px rgba(0,0,0,0.5)" title="Список объектов">📦</button>';
    document.body.appendChild(drawerEl);

    let flt = "all";
    const panel = document.getElementById("vt-obj-panel");
    document.getElementById("vt-obj-btn").onclick = () => {
      S.drawerOpen = !S.drawerOpen;
      panel.style.display = S.drawerOpen ? "flex" : "none";
      if (S.drawerOpen) renderDrawer(flt);
    };
    document.getElementById("vt-obj-x").onclick = () => { S.drawerOpen = false; panel.style.display = "none"; };
    document.getElementById("vt-obj-q").oninput = () => renderDrawer(flt);
    drawerEl.querySelectorAll(".vt-flt").forEach((b) => {
      b.onclick = () => {
        flt = b.dataset.f;
        drawerEl.querySelectorAll(".vt-flt").forEach((x) => {
          x.style.background = x === b ? "#d9a75c" : "";
          x.style.color = x === b ? "#1c1a17" : "";
        });
        renderDrawer(flt);
      };
    });
    drawerEl._refresh = () => { if (S.drawerOpen) renderDrawer(flt); };
  }

  function renderDrawer(flt) {
    const list = document.getElementById("vt-obj-list");
    if (!list || !core) return;
    const sc = core.getScene(), isGm = core.isGm();
    const q = (document.getElementById("vt-obj-q").value || "").trim().toLowerCase();
    const rows = [];

    if (flt === "all" || flt === "tok" || flt === "art") {
      Object.values(core.getItems() || {}).forEach((it) => {
        if (!it || it.scene !== sc.id || (it.gmOnly && !isGm)) return;
        if (flt !== "all" && it.kind !== flt) return;
        const nm = it.name || (it.kind === "tok" ? "Токен" : "Арт");
        if (q && !nm.toLowerCase().includes(q)) return;
        rows.push({ id: it.id, type: it.kind, icon: it.kind === "tok" ? "🎭" : "🖼️", title: nm });
      });
    }
    if (isGm && (flt === "all" || flt === "env")) {
      Object.values(S.lights || {}).forEach((lt, i) => {
        if (!lt || lt.scene !== sc.id) return;
        const nm = `Лампа #${i + 1}`;
        if (!q || nm.toLowerCase().includes(q)) rows.push({ id: lt.id, type: "light", icon: "🕯️", title: nm });
      });
      Object.values(S.walls || {}).forEach((w, i) => {
        if (!w || w.scene !== sc.id) return;
        const nm = `${w.kind === "door" ? "Дверь" : "Стена"} #${i + 1}`;
        if (!q || nm.toLowerCase().includes(q)) rows.push({ id: w.id, type: "wall", icon: w.kind === "door" ? "🚪" : "🧱", title: nm });
      });
    }

    list.innerHTML = rows.length ? "" : '<div style="font-size:11.5px;color:#b3a794;padding:6px">Пусто</div>';
    rows.forEach((r) => {
      const el = document.createElement("div");
      el.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;background:#36312b;border:1px solid #52493d;border-radius:8px;padding:5px 7px;font-size:12px;";
      el.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.icon} ${r.title.replace(/</g, "&lt;")}</span>` +
        `<div style="display:flex;gap:4px"><button type="button" data-p="1" style="padding:2px 6px;font-size:11px">🎯</button><button type="button" data-d="1" style="padding:2px 6px;font-size:11px;background:#c95b4b;color:#fff">🗑</button></div>`;
      el.querySelector("[data-p]").onclick = () => {
        S.selLightId = r.type === "light" ? r.id : null;
        S.selWallId = r.type === "wall" ? r.id : null;
        S.selWallSeg = r.type === "wall" ? 0 : -1;
        core.selectItem(r.type === "tok" || r.type === "art" ? r.id : null);
        syncCardSelection(); scheduleRender();
      };
      el.querySelector("[data-d]").onclick = () => {
        if (r.type === "tok" || r.type === "art") core.deleteItem(r.id);
        else core.setPluginPath(PLUGIN_ID, `${r.type === "light" ? "lights" : "walls"}/${r.id}`, null);
      };
      list.appendChild(el);
    });
  }

  // =========================================================================
  // 3. МАТЕМАТИКА ТЕНИ И ПОЛИГОНА ВИДИМОСТИ (2D RAYCASTING)
  // =========================================================================
  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function getSegments(scId) {
    const segs = [];
    Object.values(S.walls || {}).forEach((w) => {
      if (!w || w.scene !== scId || !Array.isArray(w.pts) || (w.kind === "door" && w.open)) return;
      for (let i = 0; i < w.pts.length - 1; i++) {
        const a = w.pts[i], b = w.pts[i + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
      }
    });
    return segs;
  }

  function castRay(ox, oy, dx, dy, ax, ay, bx, by) {
    const sx = bx - ax, sy = by - ay, den = dx * sy - dy * sx;
    if (Math.abs(den) < 1e-8) return null;
    const qx = ax - ox, qy = ay - oy;
    const t = (qx * sy - qy * sx) / den;
    if (t < 0) return null;
    const u = (qx * dy - qy * dx) / den;
    return u >= -1e-6 && u <= 1 + 1e-6 ? t : null;
  }

  function buildVisibilityPoly(ox, oy, radius, allSegs) {
    const segs = allSegs.filter((s) => distToSeg(ox, oy, s.ax, s.ay, s.bx, s.by) <= radius + 2);
    if (!segs.length) return null;

    const box = radius * 1.15;
    const x0 = ox - box, y0 = oy - box, x1 = ox + box, y1 = oy + box;
    segs.push(
      { ax: x0, ay: y0, bx: x1, by: y0 },
      { ax: x1, ay: y0, bx: x1, by: y1 },
      { ax: x1, ay: y1, bx: x0, by: y1 },
      { ax: x0, ay: y1, bx: x0, by: y0 }
    );

    const angles = [];
    for (let i = 0; i < 64; i++) angles.push((i / 64) * Math.PI * 2 - Math.PI);
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const a1 = Math.atan2(s.ay - oy, s.ax - ox), a2 = Math.atan2(s.by - oy, s.bx - ox);
      angles.push(a1 - 3e-4, a1, a1 + 3e-4, a2 - 3e-4, a2, a2 + 3e-4);
    }

    for (let i = 0; i < angles.length; i++) {
      let a = angles[i];
      while (a >= Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      angles[i] = a;
    }
    angles.sort((a, b) => a - b);

    const pts = [];
    let prev = -999;
    for (let i = 0; i < angles.length; i++) {
      const ang = angles[i];
      if (Math.abs(ang - prev) < 1e-5) continue;
      prev = ang;
      const dx = Math.cos(ang), dy = Math.sin(ang);
      let minT = box;
      for (let j = 0; j < segs.length; j++) {
        const t = castRay(ox, oy, dx, dy, segs[j].ax, segs[j].ay, segs[j].bx, segs[j].by);
        if (t !== null && t < minT) minT = t;
      }
      pts.push({ x: ox + dx * minT, y: oy + dy * minT });
    }
    return pts;
  }

  function clipPoly(ctx, poly) {
    if (!poly || poly.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
    ctx.closePath();
    ctx.clip();
  }

  // =========================================================================
  // 4. РЕНДЕР ОСВЕЩЕНИЯ И ЕДИНОГО ТУМАНА ВОЙНЫ
  // =========================================================================
  function scheduleRender() {
    if (!rafId) rafId = requestAnimationFrame(renderAll);
  }

function renderAll(now) {
  rafId = 0;
  if (!core || !core.isSessionActive()) return; // Ждём полной инициализации комнаты
  ensureLayers();
  const sc = core.getScene();
  if (!sc || !sc.w || !sc.h) return;

    syncSizes(sc.w, sc.h);
    const isGm = core.isGm();
    const segs = getSegments(sc.id);
    const items = Object.values(core.getItems() || {}).filter((it) => it && it.scene === sc.id);

    const lights = [];
    const visions = [];
    let hasFlicker = false;

    Object.values(S.lights || {}).forEach((lt) => {
      if (!lt || lt.scene !== sc.id) return;
      const live = S.liveLights && S.liveLights[lt.id];
      if (lt.flicker) hasFlicker = true;
      lights.push({
        x: live ? live.x : lt.x,
        y: live ? live.y : lt.y,
        r: Math.max(20, Number(lt.radius) || 300),
        int: clamp(lt.intensity !== undefined ? Number(lt.intensity) : 0.92, 0.05, 1),
        col: lt.color || "#ffd27d",
        flicker: !!lt.flicker,
        seed: lt.x * 0.13 + lt.y * 0.07
      });
    });

    items.forEach((it) => {
      const pos = getLiveItemCenter(it);
      if (it.lightRadius > 0) {
        if (it.lightFlicker) hasFlicker = true;
        lights.push({
          x: pos.x, y: pos.y, r: Number(it.lightRadius),
          int: clamp(it.lightIntensity !== undefined ? Number(it.lightIntensity) : 0.92, 0.05, 1),
          col: it.lightColor || "#ffd27d", flicker: !!it.lightFlicker, seed: pos.x * 0.1
        });
      }
      if (it.visionRadius > 0) visions.push({ x: pos.x, y: pos.y, r: Number(it.visionRadius) });
    });

    renderLighting(sc, isGm, segs, lights, now || performance.now());
    renderFog(sc, isGm, segs, visions, items);
    if (isGm) drawGmGuides(cFog.getContext("2d"), sc);

    if (hasFlicker) scheduleRender();
  }

  function renderLighting(sc, isGm, segs, lights, now) {
    const dctx = cDark.getContext("2d");
    dctx.clearRect(0, 0, sc.w, sc.h);

    const rawDark = clamp(Number(S.darkness) || 0, 0, 0.96);
    if (rawDark <= 0.01 && !lights.length) return;

    const effDark = isGm ? Math.min(rawDark, S.gmDarkOp) : rawDark;
    const actx = cLight.getContext("2d");
    const cctx = cColor.getContext("2d");
    actx.clearRect(0, 0, sc.w, sc.h);
    cctx.clearRect(0, 0, sc.w, sc.h);

    actx.globalCompositeOperation = "lighter";
    cctx.globalCompositeOperation = "screen";

    let hasDarkAura = false;

    lights.forEach((ls) => {
      const pulse = ls.flicker ? 1 + Math.sin(now * 0.008 + ls.seed) * 0.05 + Math.cos(now * 0.019 + ls.seed) * 0.03 : 1;
      const r = ls.r * pulse;
      const poly = buildVisibilityPoly(ls.x, ls.y, r, segs);
      const rgb = hexToRgb(ls.col);
      const lum = (rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114) / 255;

      if (lum < 0.22) {
        hasDarkAura = true;
        return;
      }

      actx.save();
      clipPoly(actx, poly);
      const g = actx.createRadialGradient(ls.x, ls.y, r * 0.04, ls.x, ls.y, r);
      g.addColorStop(0, `rgba(255,255,255,${ls.int})`);
      g.addColorStop(0.5, `rgba(255,255,255,${ls.int * 0.68})`);
      g.addColorStop(0.82, `rgba(255,255,255,${ls.int * 0.24})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      actx.fillStyle = g;
      actx.beginPath();
      actx.arc(ls.x, ls.y, r, 0, Math.PI * 2);
      actx.fill();
      actx.restore();

      if (ls.col.toLowerCase() !== "#ffffff") {
        cctx.save();
        clipPoly(cctx, poly);
        const cg = cctx.createRadialGradient(ls.x, ls.y, 0, ls.x, ls.y, r);
        cg.addColorStop(0, rgba(ls.col, 0.42 * ls.int));
        cg.addColorStop(0.55, rgba(ls.col, 0.16 * ls.int));
        cg.addColorStop(1, rgba(ls.col, 0));
        cctx.fillStyle = cg;
        cctx.beginPath();
        cctx.arc(ls.x, ls.y, r, 0, Math.PI * 2);
        cctx.fill();
        cctx.restore();
      }
    });

    if (effDark > 0.01) {
      dctx.save();
      dctx.fillStyle = `rgba(10, 12, 20, ${effDark})`;
      dctx.fillRect(0, 0, sc.w, sc.h);

      if (S.tintAlpha > 0.01) {
        dctx.fillStyle = rgba(S.tintColor, isGm ? S.tintAlpha * 0.6 : S.tintAlpha);
        dctx.fillRect(0, 0, sc.w, sc.h);
      }

      dctx.globalCompositeOperation = "destination-out";
      dctx.drawImage(cLight, 0, 0);
      dctx.restore();
    }

    if (lights.length) {
      dctx.save();
      dctx.globalCompositeOperation = "screen";
      dctx.drawImage(cColor, 0, 0);
      dctx.restore();
    }

    if (hasDarkAura) {
      lights.forEach((ls) => {
        const rgb = hexToRgb(ls.col);
        const lum = (rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114) / 255;
        if (lum >= 0.22) return;
        const poly = buildVisibilityPoly(ls.x, ls.y, ls.r, segs);
        dctx.save();
        clipPoly(dctx, poly);
        const dg = dctx.createRadialGradient(ls.x, ls.y, ls.r * 0.1, ls.x, ls.y, ls.r);
        const maxA = isGm ? 0.55 : 0.94 * ls.int;
        dg.addColorStop(0, rgba(ls.col, maxA));
        dg.addColorStop(0.7, rgba(ls.col, maxA * 0.7));
        dg.addColorStop(1, rgba(ls.col, 0));
        dctx.fillStyle = dg;
        dctx.beginPath();
        dctx.arc(ls.x, ls.y, ls.r, 0, Math.PI * 2);
        dctx.fill();
        dctx.restore();
      });
    }
  }

  // Строим чёткую геометрическую маску тумана (без per-stroke blur, чтобы не было багов при изменении настроек)
  function rebuildRawFog(sc) {
    fogDirty = false;
    const rctx = cFogRaw.getContext("2d");
    rctx.clearRect(0, 0, sc.w, sc.h);

    if (S.fogEnabled) {
      rctx.fillStyle = "#ffffff";
      rctx.fillRect(0, 0, sc.w, sc.h);
    }

    const ops = Object.values(S.fogOps || {}).filter((o) => o && o.scene === sc.id);
    ops.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    ops.forEach((op) => rasterizeFogShape(rctx, op));
  }

  function rasterizeFogShape(ctx, op) {
    if (!op) return;
    ctx.save();
    ctx.globalCompositeOperation = op.mode === "reveal" ? "destination-out" : "source-over";
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#ffffff";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (op.shape === "rect" && op.rect) {
      const r = op.rect;
      ctx.fillRect(Math.min(r.x1, r.x2), Math.min(r.y1, r.y2), Math.abs(r.x2 - r.x1), Math.abs(r.y2 - r.y1));
    } else if (op.shape === "poly" && Array.isArray(op.pts) && op.pts.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(op.pts[0].x, op.pts[0].y);
      for (let i = 1; i < op.pts.length; i++) ctx.lineTo(op.pts[i].x, op.pts[i].y);
      ctx.closePath();
      ctx.fill();
    } else if (Array.isArray(op.pts) && op.pts.length) {
      ctx.lineWidth = op.size || 100;
      ctx.beginPath();
      ctx.moveTo(op.pts[0].x, op.pts[0].y);
      if (op.pts.length === 1) ctx.lineTo(op.pts[0].x + 0.1, op.pts[0].y);
      else for (let i = 1; i < op.pts.length; i++) ctx.lineTo(op.pts[i].x, op.pts[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

   function renderFog(sc, isGm, segs, visions, items) {
    const hasOps = Object.values(S.fogOps || {}).some((o) => o && o.scene === sc.id);
    const isDrawingFog = S.isDrawing && (S.tool === "fog_hide" || S.tool === "fog_reveal");

    // Если туман выключен и нет нарисованных зон — полностью очищаем слой и выходим
    if (!S.fogEnabled && !hasOps && !isDrawingFog) {
      const fctx = cFog.getContext("2d");
      fctx.clearRect(0, 0, sc.w, sc.h);
      items.forEach((it) => {
        const el = document.querySelector(`.vtt-item[data-id="${it.id}"]`);
        if (el) {
          el.style.opacity = it.gmOnly ? "0.62" : "1";
          el.style.filter = "";
          el.style.pointerEvents = "auto";
        }
      });
      return;
    }

    if (fogDirty) rebuildRawFog(sc);

    // 1. Копируем базовую геометрию тумана в рабочий буфер
    const wctx = cFogWork.getContext("2d");
    wctx.clearRect(0, 0, sc.w, sc.h);
    wctx.drawImage(cFogRaw, 0, 0);

    // 2. Накладываем текущий предпросмотр рисования/растягивания тумана
    if (isDrawingFog) {
      rasterizeFogShape(wctx, {
        mode: S.tool === "fog_reveal" ? "reveal" : "hide",
        shape: S.fogShape,
        size: S.brushSize,
        pts: S.curPts,
        rect: S.rectA && S.rectB ? { x1: S.rectA.x, y1: S.rectA.y, x2: S.rectB.x, y2: S.rectB.y } : null
      });
    }

    // 3. Вырезаем динамический обзор токенов (с учётом стен)
    if (visions.length) {
      wctx.save();
      wctx.globalCompositeOperation = "destination-out";
      visions.forEach((vs) => {
        const poly = buildVisibilityPoly(vs.x, vs.y, vs.r, segs);
        wctx.save();
        clipPoly(wctx, poly);
        wctx.fillStyle = "#ffffff";
        wctx.beginPath();
        wctx.arc(vs.x, vs.y, vs.r, 0, Math.PI * 2);
        wctx.fill();
        wctx.restore();
      });
      wctx.restore();
    }

    // 4. Отрисовываем итоговый туман на сцену с применением ГЛОБАЛЬНЫХ настроек (размытие, цвет, плотность)
    const fctx = cFog.getContext("2d");
    fctx.clearRect(0, 0, sc.w, sc.h);

    const targetOp = isGm ? clamp(S.gmFogOp, 0.1, 0.85) : clamp(S.playerFogOp, 0.3, 1.0);
    fctx.save();
    fctx.globalAlpha = targetOp;
    if (S.fogBlur > 0) fctx.filter = `blur(${S.fogBlur}px)`;
    fctx.drawImage(cFogWork, 0, 0);

    // Перекрашиваем маску тумана в выбранный глобальный цвет (fogColor)
    fctx.filter = "none";
    fctx.globalCompositeOperation = "source-in";
    fctx.fillStyle = S.fogColor || "#0c0b0a";
    fctx.fillRect(0, 0, sc.w, sc.h);
    fctx.restore();

    // 5. Прячем объекты под туманом для игроков (проверяем по чёткой маске cFogWork)
    const readCtx = cFogWork.getContext("2d", { willReadFrequently: true });
    items.forEach((it) => {
      const el = document.querySelector(`.vtt-item[data-id="${it.id}"]`);
      if (!el) return;
      if (it.ignoreFog || it.visionRadius > 0) {
        el.style.opacity = it.gmOnly ? "0.62" : "1";
        el.style.filter = "";
        el.style.pointerEvents = "auto";
        return;
      }
      const pos = getLiveItemCenter(it);
      const cx = clamp(Math.round(pos.x), 0, cFogWork.width - 1);
      const cy = clamp(Math.round(pos.y), 0, cFogWork.height - 1);
      const a = readCtx.getImageData(cx, cy, 1, 1).data[3] / 255;

      if (isGm) {
        el.style.opacity = it.gmOnly ? "0.62" : "1";
        el.style.filter = a > 0.35 ? "drop-shadow(0 0 6px rgba(217,167,92,0.85))" : "";
      } else {
        el.style.opacity = a > 0.5 ? "0" : "1";
        el.style.filter = "";
        el.style.pointerEvents = a > 0.5 ? "none" : "auto";
      }
    });
  }

  function drawGmGuides(ctx, sc) {
    ctx.save();

    // Визуальная рамка при растягивании прямоугольника тумана
    if (S.isDrawing && S.fogShape === "rect" && S.rectA && S.rectB) {
      const x = Math.min(S.rectA.x, S.rectB.x), y = Math.min(S.rectA.y, S.rectB.y);
      const w = Math.abs(S.rectB.x - S.rectA.x), h = Math.abs(S.rectB.y - S.rectA.y);
      ctx.save();
      ctx.strokeStyle = S.tool === "fog_reveal" ? "#ffd27d" : "#a389a6";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }

    // Стены и двери
    Object.values(S.walls || {}).forEach((w) => {
      if (!w || w.scene !== sc.id || !Array.isArray(w.pts) || w.pts.length < 2) return;
      const sel = w.id === S.selWallId, door = w.kind === "door";
      for (let i = 0; i < w.pts.length - 1; i++) {
        ctx.save();
        ctx.strokeStyle = door ? (w.open ? "#8fa372" : "#76a69e") : (sel ? "#ffd27d" : "#d4836a");
        if (door && w.open) ctx.setLineDash([7, 6]);
        ctx.lineWidth = sel ? 5 : 3.5;
        ctx.beginPath();
        ctx.moveTo(w.pts[i].x, w.pts[i].y);
        ctx.lineTo(w.pts[i + 1].x, w.pts[i + 1].y);
        ctx.stroke();
        if (door) {
          const mx = (w.pts[i].x + w.pts[i + 1].x) / 2, my = (w.pts[i].y + w.pts[i + 1].y) / 2;
          ctx.fillStyle = "#1c1916";
          ctx.beginPath(); ctx.arc(mx, my, 10, 0, Math.PI * 2); ctx.fill();
          ctx.font = "12px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(w.open ? "🔓" : "🚪", mx, my + 1);
        }
        ctx.restore();
      }
      w.pts.forEach((p) => {
        ctx.fillStyle = sel ? "#fff2d6" : (door ? "#76a69e" : "#d4836a");
        ctx.beginPath(); ctx.arc(p.x, p.y, sel ? 5.5 : 4, 0, Math.PI * 2); ctx.fill();
      });
    });

    // Контур многоугольника (стена или полигон тумана)
    if (S.polyPts.length) {
      ctx.save();
      ctx.strokeStyle = "#ffd27d"; ctx.lineWidth = 2.5; ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(S.polyPts[0].x, S.polyPts[0].y);
      for (let i = 1; i < S.polyPts.length; i++) ctx.lineTo(S.polyPts[i].x, S.polyPts[i].y);
      if (S.mouse) ctx.lineTo(S.mouse.x, S.mouse.y);
      ctx.stroke();
      S.polyPts.forEach((p) => {
        ctx.fillStyle = "#ffd27d";
        ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill();
      });
      ctx.restore();
    }

    // Маркеры источников света
    Object.values(S.lights || {}).forEach((lt) => {
      if (!lt || lt.scene !== sc.id) return;
      const live = S.liveLights && S.liveLights[lt.id];
      const lx = live ? live.x : lt.x, ly = live ? live.y : lt.y;
      const sel = lt.id === S.selLightId;
      if (sel) {
        ctx.strokeStyle = "rgba(255,210,125,0.65)"; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
        ctx.beginPath(); ctx.arc(lx, ly, lt.radius || 300, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.fillStyle = sel ? "#ffd27d" : "rgba(44,40,35,0.94)";
      ctx.strokeStyle = lt.color || "#ffd27d"; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(lx, ly, 13, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = "14px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("🕯️", lx, ly + 1);
    });
    ctx.restore();
  }

  // =========================================================================
  // 5. ВЗАИМОДЕЙСТВИЕ С МЫШЬЮ И КУРСОР
  // =========================================================================
  function updateCursor(cx, cy) {
    if (!cursorEl) return;
    const vp = core ? core.getViewportEl() : document.getElementById("viewport");
    if (S.tool === "select" || !vp || vp.classList.contains("panning")) {
      cursorEl.style.display = "none";
      if (vp) vp.style.cursor = "";
      return;
    }
    const el = document.elementFromPoint(cx, cy);
    if (el && (el.closest("#menu-dock") || el.closest(".modal-overlay"))) {
      cursorEl.style.display = "none"; vp.style.cursor = ""; return;
    }
    vp.style.cursor = "none";
    cursorEl.style.display = "flex"; cursorEl.style.alignItems = "center"; cursorEl.style.justifyContent = "center";
    cursorEl.style.left = Math.round(cx) + "px"; cursorEl.style.top = Math.round(cy) + "px";

    if ((S.tool === "fog_hide" || S.tool === "fog_reveal") && S.fogShape === "brush") {
      const sz = Math.max(12, Math.round(S.brushSize * getZoom()));
      cursorEl.style.width = sz + "px"; cursorEl.style.height = sz + "px";
      cursorEl.style.border = S.tool === "fog_reveal" ? "2px dashed #ffd27d" : "2px solid #a389a6";
      cursorEl.style.background = S.tool === "fog_reveal" ? "rgba(255,210,125,0.12)" : "rgba(163,137,166,0.15)";
      cursorEl.textContent = "";
    } else {
      cursorEl.style.width = "28px"; cursorEl.style.height = "28px";
      cursorEl.style.border = "1.5px solid #ffd27d"; cursorEl.style.background = "rgba(23,21,18,0.85)";
      const ic = { fog_hide: "⬛", fog_reveal: "☀️", wall_seg: "🧱", wall_poly: "📐", wall_door: "🚪", light_add: "🕯️" };
      cursorEl.style.fontSize = "13px"; cursorEl.textContent = ic[S.tool] || "+";
    }
  }

  function hitLight(x, y, scId) {
    return Object.values(S.lights || {}).reverse().find((lt) => lt && lt.scene === scId && Math.hypot(x - lt.x, y - lt.y) <= 20) || null;
  }

  function hitWall(x, y, scId) {
    const list = Object.values(S.walls || {}).reverse();
    for (const w of list) {
      if (!w || w.scene !== scId || !Array.isArray(w.pts)) continue;
      for (let p = 0; p < w.pts.length; p++) {
        if (Math.hypot(x - w.pts[p].x, y - w.pts[p].y) <= 12) return { wall: w, ptIdx: p, segIdx: Math.min(p, w.pts.length - 2) };
      }
      for (let s = 0; s < w.pts.length - 1; s++) {
        if (distToSeg(x, y, w.pts[s].x, w.pts[s].y, w.pts[s + 1].x, w.pts[s + 1].y) <= 10) return { wall: w, ptIdx: -1, segIdx: s };
      }
    }
    return null;
  }

  function hitItem(x, y, scId) {
    return Object.values(core.getItems() || {}).reverse().find((it) =>
      it && it.scene === scId && (!it.gmOnly || core.isGm()) && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h
    ) || null;
  }

  const handlers = {
    onPointerDown(e, x, y) {
      if (!core) return;
      const sc = core.getScene(), isGm = core.isGm();

      if (e.button === 2 && S.polyPts.length) {
        if ((S.tool === "wall_poly" || S.tool === "wall_seg") && S.polyPts.length >= 2) commitWall(sc.id, S.polyPts, "wall");
        else if ((S.tool === "fog_hide" || S.tool === "fog_reveal") && S.fogShape === "poly" && S.polyPts.length >= 3) commitFogPoly(sc.id, S.polyPts);
        S.polyPts = []; scheduleRender(); return;
      }
      if (e.button !== 0) return;

      if (S.tool === "select") {
        if (isGm) {
          const lt = hitLight(x, y, sc.id);
          if (lt) {
            S.selLightId = lt.id; S.selWallId = null; core.selectItem(null);
            S.dragLight = { id: lt.id, ox: x - lt.x, oy: y - lt.y, cx: lt.x, cy: lt.y, ts: 0 };
            syncCardSelection(); scheduleRender(); return;
          }
          const wh = hitWall(x, y, sc.id);
          if (wh) {
            if (wh.wall.kind === "door" && e.shiftKey) {
              core.setPluginPath(PLUGIN_ID, `walls/${wh.wall.id}/open`, !wh.wall.open);
              return;
            }
            S.selWallId = wh.wall.id; S.selWallSeg = wh.segIdx; S.selLightId = null; core.selectItem(null);
            S.dragWall = { id: wh.wall.id, ptIdx: wh.ptIdx, segIdx: wh.segIdx, sx: x, sy: y, orig: wh.wall.pts.map((p) => ({ x: p.x, y: p.y })) };
            syncCardSelection(); scheduleRender(); return;
          }
        }
        const it = hitItem(x, y, sc.id);
        if (it) {
          S.selLightId = null; S.selWallId = null; core.selectItem(it.id);
          const canMove = isGm ? !(it.kind === "art" && it.locked) : (!it.gmProtected && !(it.kind === "art" && it.locked));
          if (canMove) S.dragItem = { id: it.id, ox: x - it.x, oy: y - it.y, cx: it.x, cy: it.y };
          syncCardSelection(); scheduleRender(); return;
        }
        S.selLightId = null; S.selWallId = null; core.selectItem(null);
        syncCardSelection(); scheduleRender(); return;
      }

      if (!isGm) return;

      if (S.tool === "fog_hide" || S.tool === "fog_reveal") {
        if (S.fogShape === "poly") { S.polyPts.push({ x: Math.round(x), y: Math.round(y) }); scheduleRender(); return; }
        S.isDrawing = true;
        if (S.fogShape === "rect") { S.rectA = { x, y }; S.rectB = { x, y }; }
        else S.curPts = [{ x: Math.round(x), y: Math.round(y) }];
        scheduleRender(); return;
      }

      if (S.tool === "wall_seg" || S.tool === "wall_door") {
        const k = S.tool === "wall_door" ? "door" : "wall";
        if (!S.polyPts.length) S.polyPts = [{ x: Math.round(x), y: Math.round(y) }];
        else { S.polyPts.push({ x: Math.round(x), y: Math.round(y) }); commitWall(sc.id, S.polyPts, k); S.polyPts = []; }
        scheduleRender(); return;
      }

      if (S.tool === "wall_poly") { S.polyPts.push({ x: Math.round(x), y: Math.round(y) }); scheduleRender(); return; }

      if (S.tool === "light_add") {
        const lid = uid("lt_");
        core.setPluginPath(PLUGIN_ID, `lights/${lid}`, {
          id: lid, scene: sc.id, x: Math.round(x), y: Math.round(y),
          radius: S.defRadius, intensity: S.defInt, color: S.defColor, flicker: S.defFlicker
        });
        S.selLightId = lid; S.selWallId = null; syncCardSelection();
      }
    },

    onPointerMove(e, x, y) {
      S.mouse = { x, y };
      updateCursor(e.clientX, e.clientY);

      if (S.dragLight) {
        const nx = Math.round(x - S.dragLight.ox), ny = Math.round(y - S.dragLight.oy);
        S.dragLight.cx = nx; S.dragLight.cy = ny;
        S.liveLights[S.dragLight.id] = { x: nx, y: ny };
        scheduleRender();
        if (Date.now() - S.dragLight.ts > 40) {
          S.dragLight.ts = Date.now();
          core.setPluginPath(PLUGIN_ID, `liveLights/${S.dragLight.id}`, { x: nx, y: ny });
        }
        return;
      }
      if (S.dragWall) {
        const dw = S.dragWall, w = S.walls[dw.id];
        if (w) {
          const dx = Math.round(x - dw.sx), dy = Math.round(y - dw.sy);
          const pts = dw.orig.map((p) => ({ x: p.x, y: p.y }));
          if (dw.ptIdx >= 0 && pts[dw.ptIdx]) { pts[dw.ptIdx].x += dx; pts[dw.ptIdx].y += dy; }
          else if (dw.segIdx >= 0 && pts[dw.segIdx] && pts[dw.segIdx + 1]) {
            pts[dw.segIdx].x += dx; pts[dw.segIdx].y += dy; pts[dw.segIdx + 1].x += dx; pts[dw.segIdx + 1].y += dy;
          }
          w.pts = pts; scheduleRender();
        }
        return;
      }
      if (S.dragItem) {
        const nx = Math.round(x - S.dragItem.ox), ny = Math.round(y - S.dragItem.oy);
        S.dragItem.cx = nx; S.dragItem.cy = ny;
        const el = document.querySelector(`.vtt-item[data-id="${S.dragItem.id}"]`);
        if (el) el.style.transform = `translate3d(${nx}px,${ny}px,0)`;
        scheduleRender(); return;
      }
      if (S.isDrawing) {
        if (S.fogShape === "rect") S.rectB = { x: Math.round(x), y: Math.round(y) };
        else {
          const last = S.curPts[S.curPts.length - 1];
          if (!last || Math.hypot(x - last.x, y - last.y) >= 8) S.curPts.push({ x: Math.round(x), y: Math.round(y) });
        }
        scheduleRender(); return;
      }
      if (S.polyPts.length) scheduleRender();
    },

    onPointerUp() {
      if (S.dragLight) {
        const dl = S.dragLight; S.dragLight = null;
        delete S.liveLights[dl.id];
        core.setPluginPath(PLUGIN_ID, `liveLights/${dl.id}`, null);
        if (S.lights[dl.id]) core.setPluginPath(PLUGIN_ID, `lights/${dl.id}`, Object.assign({}, S.lights[dl.id], { x: dl.cx, y: dl.cy }));
      }
      if (S.dragWall) {
        const dw = S.dragWall; S.dragWall = null;
        if (S.walls[dw.id]) core.setPluginPath(PLUGIN_ID, `walls/${dw.id}`, S.walls[dw.id]);
      }
      if (S.dragItem) {
        const di = S.dragItem; S.dragItem = null;
        core.updateItem(di.id, { x: di.cx, y: di.cy });
      }
      if (S.isDrawing) {
        S.isDrawing = false;
        const sc = core.getScene(), fid = uid("fg_");
        const op = { id: fid, scene: sc.id, mode: S.tool === "fog_reveal" ? "reveal" : "hide", shape: S.fogShape, size: S.brushSize, ts: Date.now() };
        if (S.fogShape === "rect" && S.rectA && S.rectB) {
          op.rect = { x1: Math.round(S.rectA.x), y1: Math.round(S.rectA.y), x2: Math.round(S.rectB.x), y2: Math.round(S.rectB.y) };
          S.rectA = S.rectB = null;
        } else { op.pts = S.curPts; S.curPts = []; }
        core.setPluginPath(PLUGIN_ID, `fogOps/${fid}`, op);
      }
    },

    onPointerLeave() { if (cursorEl) cursorEl.style.display = "none"; }
  };

  function commitWall(scId, pts, kind) {
    const wid = uid("wl_");
    core.setPluginPath(PLUGIN_ID, `walls/${wid}`, {
      id: wid, scene: scId, kind: kind || "wall", open: false,
      pts: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
    });
  }

  function commitFogPoly(scId, pts) {
    const fid = uid("fg_");
    core.setPluginPath(PLUGIN_ID, `fogOps/${fid}`, {
      id: fid, scene: scId, mode: S.tool === "fog_reveal" ? "reveal" : "hide",
      shape: "poly", pts: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })), ts: Date.now()
    });
  }

  // =========================================================================
  // 6. ПАЛИТРА И ГЛОБАЛЬНЫЕ НАСТРОЙКИ МОДУЛЯ
  // =========================================================================
  const CARD_HTML =
    '<div class="bbl-hdr"><b>🌫️ Свет, тени, время суток и туман</b><button type="button" class="sub-x" style="padding:2px 7px;font-size:11px">✕</button></div>' +

    '<div class="bbl-sec" id="vt-sec-fog">' +
      '<div class="bbl-lbl">Туман войны (настройки влияют на весь туман)</div>' +
      '<label class="chk-row" style="font-weight:700;color:#efe6d5"><input type="checkbox" id="vt-chk-fogen"> 🌫️ Вся карта под туманом (открывать области)</label>' +
      '<div style="display:flex;gap:5px">' +
        '<button type="button" class="btn-s vt-shp" data-s="rect" style="flex:1;padding:5px;font-size:11px">⬛ Натянуть</button>' +
        '<button type="button" class="btn-s vt-shp" data-s="brush" style="flex:1;padding:5px;font-size:11px">🖌️ Кисть</button>' +
        '<button type="button" class="btn-s vt-shp" data-s="poly" style="flex:1;padding:5px;font-size:11px">📐 Контур</button>' +
      '</div>' +
      '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Размер кисти тумана: <b id="vt-lbl-bsz" style="color:#efe6d5">100 px</b></span><input type="range" id="vt-rng-bsz" min="20" max="320" value="100"></label>' +
      '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Размытие краёв всего тумана: <b id="vt-lbl-soft" style="color:#efe6d5">14 px</b></span><input type="range" id="vt-rng-soft" min="0" max="50" value="14"></label>' +
      '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Плотность для игроков: <b id="vt-lbl-plop" style="color:#efe6d5">100%</b></span><input type="range" id="vt-rng-plop" min="40" max="100" value="100"></label>' +
      '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Видимость для ГМ: <b id="vt-lbl-gmop" style="color:#efe6d5">45%</b></span><input type="range" id="vt-rng-gmop" min="10" max="85" value="45"></label>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px">' +
        '<span style="color:#b3a794">Цвет тумана:</span>' +
        '<input type="color" id="vt-col-fog" value="#0c0b0a" style="width:44px;height:22px;padding:1px">' +
      '</div>' +
      '<div style="display:flex;gap:5px">' +
        '<button type="button" class="btn-s" id="vt-fog-all" style="flex:1;padding:5px;font-size:11px">🌫️ Затянуть всё</button>' +
        '<button type="button" class="btn-d" id="vt-fog-clr" style="flex:1;padding:5px;font-size:11px">☀️ Снять всё</button>' +
      '</div>' +
      '<button type="button" class="btn-a" id="vt-poly-fin" style="display:none;padding:5px;font-size:11.5px">✅ Завершить контур (ПКМ)</button>' +
    '</div>' +

    '<div class="bbl-sec" id="vt-sec-time">' +
      '<div class="bbl-lbl">Время суток и атмосфера сцены</div>' +
      '<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:4px">' +
        TIME_PRESETS.map((t) => `<button type="button" class="btn-s vt-time-btn" data-tid="${t.id}" style="padding:5px 2px;font-size:10.5px" title="${t.name}">${t.icon}<br>${t.name}</button>`).join("") +
      '</div>' +
      '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794">' +
        '<span>Глобальная темнота: <b id="vt-lbl-dark" style="color:#efe6d5">0%</b></span>' +
        '<input type="range" id="vt-rng-dark" min="0" max="96" value="0">' +
      '</label>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;gap:6px">' +
        '<span style="color:#b3a794">Оттенок атмосферы:</span>' +
        '<div style="display:flex;align-items:center;gap:6px">' +
          '<input type="color" id="vt-col-tint" value="#1a264a" style="width:36px;height:22px;padding:1px">' +
          '<input type="range" id="vt-rng-tint" min="0" max="55" value="0" style="width:85px" title="Плотность оттенка">' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="bbl-sec" id="vt-sec-pal">' +
      '<div style="display:flex;justify-content:space-between;align-items:center">' +
        '<span class="bbl-lbl">Палитра света и тёмных аур</span>' +
        '<b id="vt-pal-hex" style="font-size:11px;color:#efe6d5">#FFD27D</b>' +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
        '<div style="position:relative;width:112px;height:112px;flex-shrink:0;touch-action:none">' +
          '<canvas id="vt-lwheel" width="112" height="112" style="border-radius:50%;cursor:crosshair;display:block;border:1.5px solid #756856"></canvas>' +
          '<div id="vt-lpin" style="position:absolute;width:11px;height:11px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 3px #000;transform:translate(-50%,-50%);pointer-events:none"></div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:6px;flex:1">' +
          '<label style="display:grid;gap:2px;font-size:11px;color:#b3a794"><span>Яркость (в т.ч. тёмные): <b id="vt-lval-lbl" style="color:#efe6d5">100%</b></span><input type="range" id="vt-lval" min="0" max="100" value="100"></label>' +
          '<div id="vt-lswatches" style="display:grid;grid-template-columns:repeat(6,1fr);gap:4px"></div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="bbl-sec" id="vt-sel-box">' +
      '<div class="bbl-lbl" id="vt-sel-title">Выделенный объект</div>' +
      '<div id="vt-sel-empty" style="font-size:11.5px;color:#b3a794">Кликните по токену, арту, лампе или стене.</div>' +

      '<div id="vt-item-props" style="display:none;flex-direction:column;gap:6px">' +
        '<label class="chk-row"><input type="checkbox" id="vt-chk-ignfog"> Всегда виден сквозь туман</label>' +
        '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Радиус обзора в тумане: <b id="vt-lbl-vis" style="color:#efe6d5">0 px</b></span><input type="range" id="vt-rng-vis" min="0" max="900" step="20" value="0"></label>' +
        '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Свет от объекта: <b id="vt-lbl-tl" style="color:#efe6d5">0 px</b></span><input type="range" id="vt-rng-tl" min="0" max="900" step="20" value="0"></label>' +
        '<label class="chk-row"><input type="checkbox" id="vt-chk-tflick"> 🔥 Живое мерцание факела</label>' +
      '</div>' +

      '<div id="vt-light-props" style="display:none;flex-direction:column;gap:6px">' +
        '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Радиус света / ауры: <b id="vt-lbl-lrad" style="color:#efe6d5">300 px</b></span><input type="range" id="vt-rng-lrad" min="40" max="1400" step="20" value="300"></label>' +
        '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794"><span>Интенсивность: <b id="vt-lbl-lint" style="color:#efe6d5">92%</b></span><input type="range" id="vt-rng-lint" min="15" max="100" value="92"></label>' +
        '<label class="chk-row"><input type="checkbox" id="vt-chk-lflick"> 🔥 Мерцание огня</label>' +
        '<button type="button" class="btn-d" id="vt-del-light" style="padding:5px;font-size:11.5px">🗑 Удалить источник</button>' +
      '</div>' +

      '<div id="vt-wall-props" style="display:none;flex-direction:column;gap:6px">' +
        '<button type="button" class="btn-t" id="vt-tog-door" style="display:none;padding:5px;font-size:11.5px">🚪 Открыть / Закрыть дверь</button>' +
        '<button type="button" class="btn-d" id="vt-del-wall" style="padding:5px;font-size:11.5px">🗑 Удалить стену / дверь</button>' +
      '</div>' +
    '</div>';

  let wHue = 38, wSat = 0.51, wVal = 1.0;

  function drawWheel(cvs) {
    if (!cvs) return;
    const ctx = cvs.getContext("2d"), r = cvs.width / 2;
    const img = ctx.createImageData(cvs.width, cvs.height), d = img.data;
    for (let y = 0; y < cvs.height; y++) {
      for (let x = 0; x < cvs.width; x++) {
        const dx = x - r, dy = y - r, dist = Math.hypot(dx, dy);
        const i = (y * cvs.width + x) * 4;
        if (dist > r) { d[i + 3] = 0; continue; }
        let deg = Math.atan2(dy, dx) * (180 / Math.PI);
        if (deg < 0) deg += 360;
        const hex = hsvToHex(deg, Math.min(1, dist / r), wVal);
        const rgb = hexToRgb(hex);
        d[i] = rgb.r; d[i + 1] = rgb.g; d[i + 2] = rgb.b; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function applyPickedColor(hex) {
    S.defColor = hex;
    const lbl = document.getElementById("vt-pal-hex");
    if (lbl) lbl.textContent = hex.toUpperCase();
    const pin = document.getElementById("vt-lpin"), wh = document.getElementById("vt-lwheel");
    if (pin && wh) {
      const r = wh.width / 2, rad = wHue * (Math.PI / 180);
      pin.style.left = `${r + Math.cos(rad) * wSat * r}px`;
      pin.style.top = `${r + Math.sin(rad) * wSat * r}px`;
      pin.style.background = hex;
    }
    const valLbl = document.getElementById("vt-lval-lbl");
    if (valLbl) valLbl.textContent = `${Math.round(wVal * 100)}%`;

    if (S.selLightId && S.lights[S.selLightId]) {
      S.lights[S.selLightId].color = hex;
      scheduleRender();
      core.setPluginPath(PLUGIN_ID, `lights/${S.selLightId}/color`, hex);
    } else if (core && core.getSelectedId()) {
      core.updateItem(core.getSelectedId(), { lightColor: hex });
    }
  }

  function bindCard(card) {
    if (!card || !core) return;
    const isGm = core.isGm(), sc = core.getScene();
    ["vt-sec-time", "vt-sec-fog"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.style.display = isGm ? "flex" : "none";
    });

    const saveSceneSetting = (patch) => {
      core.updatePluginPath(PLUGIN_ID, `sceneSettings/${sc.id}`, patch);
    };

    const resetAllFog = (en) => {
      S.fogEnabled = en;
      const chkEl = document.getElementById("vt-chk-fogen");
      if (chkEl) chkEl.checked = en;
      Object.keys(S.fogOps || {}).forEach((k) => {
        const o = S.fogOps[k];
        if (o && o.scene === sc.id) {
          delete S.fogOps[k];
          core.setPluginPath(PLUGIN_ID, `fogOps/${k}`, null);
        }
      });
      fogDirty = true;
      scheduleRender();
      saveSceneSetting({ fogEnabled: en });
    };

    // Настройки тумана (влияют на весь туман на сцене)
    const chkFog = document.getElementById("vt-chk-fogen");
    if (chkFog) {
      chkFog.checked = !!S.fogEnabled;
      chkFog.onchange = () => {
        resetAllFog(chkFog.checked);
      };
    }

    card.querySelectorAll(".vt-shp").forEach((b) => {
      b.style.background = b.dataset.s === S.fogShape ? "#d9a75c" : "";
      b.style.color = b.dataset.s === S.fogShape ? "#1c1a17" : "";
      b.onclick = () => {
        S.fogShape = b.dataset.s; S.polyPts = [];
        card.querySelectorAll(".vt-shp").forEach((x) => { x.style.background = x === b ? "#d9a75c" : ""; x.style.color = x === b ? "#1c1a17" : ""; });
        updatePolyBtn();
      };
    });

    const bindRng = (id, lblId, key, unit, syncDbKey) => {
      const r = document.getElementById(id), l = document.getElementById(lblId);
      if (!r) return;
      r.value = unit === "%" ? Math.round(S[key] * 100) : S[key];
      if (l) l.textContent = `${r.value} ${unit}`;
      r.oninput = () => {
        const v = Number(r.value) || 0;
        S[key] = unit === "%" ? v / 100 : v;
        if (l) l.textContent = `${v} ${unit}`;
        scheduleRender();
        if (syncDbKey) saveSceneSetting({ [syncDbKey]: S[key] });
      };
    };
    bindRng("vt-rng-bsz", "vt-lbl-bsz", "brushSize", "px", null);
    bindRng("vt-rng-soft", "vt-lbl-soft", "fogBlur", "px", "fogBlur");
    bindRng("vt-rng-plop", "vt-lbl-plop", "playerFogOp", "%", "playerFogOp");
    bindRng("vt-rng-gmop", "vt-lbl-gmop", "gmFogOp", "%", null);

    const colFog = document.getElementById("vt-col-fog");
    if (colFog) {
      colFog.value = S.fogColor || "#0c0b0a";
      colFog.oninput = () => {
        S.fogColor = colFog.value;
        scheduleRender();
        saveSceneSetting({ fogColor: S.fogColor });
      };
    }

    const bAll = document.getElementById("vt-fog-all"), bClr = document.getElementById("vt-fog-clr");
    if (bAll) bAll.onclick = () => resetAllFog(true);
    if (bClr) bClr.onclick = () => resetAllFog(false);

    // Настройки времени суток и темноты
    const rngDark = document.getElementById("vt-rng-dark");
    const colTint = document.getElementById("vt-col-tint");
    const rngTint = document.getElementById("vt-rng-tint");

    if (rngDark) {
      rngDark.value = Math.round(S.darkness * 100);
      document.getElementById("vt-lbl-dark").textContent = `${Math.round(S.darkness * 100)}%`;
      rngDark.oninput = () => {
        S.darkness = (Number(rngDark.value) || 0) / 100;
        document.getElementById("vt-lbl-dark").textContent = `${Math.round(S.darkness * 100)}%`;
        scheduleRender();
        saveSceneSetting({ darkness: S.darkness });
      };
    }
    if (colTint && rngTint) {
      colTint.value = S.tintColor || "#1a264a";
      rngTint.value = Math.round((S.tintAlpha || 0) * 100);
      const syncTint = () => {
        S.tintColor = colTint.value;
        S.tintAlpha = (Number(rngTint.value) || 0) / 100;
        scheduleRender();
        saveSceneSetting({ tintColor: S.tintColor, tintAlpha: S.tintAlpha });
      };
      colTint.oninput = syncTint;
      rngTint.oninput = syncTint;
    }

    card.querySelectorAll(".vt-time-btn").forEach((b) => {
      b.onclick = () => {
        const pr = TIME_PRESETS.find((p) => p.id === b.dataset.tid);
        if (!pr) return;
        S.darkness = pr.dark; S.tintColor = pr.tint; S.tintAlpha = pr.tintOp;
        if (rngDark) { rngDark.value = Math.round(pr.dark * 100); document.getElementById("vt-lbl-dark").textContent = `${Math.round(pr.dark * 100)}%`; }
        if (colTint) colTint.value = pr.tint;
        if (rngTint) rngTint.value = Math.round(pr.tintOp * 100);
        scheduleRender();
        saveSceneSetting({ darkness: pr.dark, tintColor: pr.tint, tintAlpha: pr.tintOp });
      };
    });

    // Палитра + цветовой круг с тёмными оттенками
    const wh = document.getElementById("vt-lwheel"), vRng = document.getElementById("vt-lval"), swWrap = document.getElementById("vt-lswatches");
    if (wh && swWrap) {
      drawWheel(wh);
      let pick = false;
      const onPick = (e) => {
        const r = wh.getBoundingClientRect(), radPx = r.width / 2;
        const dx = e.clientX - (r.left + radPx), dy = e.clientY - (r.top + radPx);
        let deg = Math.atan2(dy, dx) * (180 / Math.PI);
        if (deg < 0) deg += 360;
        wHue = Math.round(deg); wSat = Math.min(1, Math.hypot(dx, dy) / radPx);
        applyPickedColor(hsvToHex(wHue, wSat, wVal));
      };
      wh.onpointerdown = (e) => { pick = true; onPick(e); };
      window.addEventListener("pointermove", (e) => { if (pick) onPick(e); });
      window.addEventListener("pointerup", () => { pick = false; });

      if (vRng) {
        vRng.value = Math.round(wVal * 100);
        vRng.oninput = () => {
          wVal = (Number(vRng.value) || 0) / 100;
          drawWheel(wh);
          applyPickedColor(hsvToHex(wHue, wSat, wVal));
        };
      }

      swWrap.innerHTML = "";
      LIGHT_SWATCHES.forEach((hex) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "swatch"; b.style.cssText = `width:18px;height:18px;background:${hex};`;
        b.onclick = () => {
          const hsv = hexToHsv(hex);
          wHue = hsv.h; wSat = hsv.s; wVal = hsv.v;
          if (vRng) vRng.value = Math.round(wVal * 100);
          drawWheel(wh);
          applyPickedColor(hex);
        };
        swWrap.appendChild(b);
      });
      applyPickedColor(S.defColor);
    }

    updatePolyBtn();
    syncCardSelection();
  }

  function updatePolyBtn() {
    const btn = document.getElementById("vt-poly-fin");
    if (!btn) return;
    const show = S.tool === "wall_poly" || ((S.tool === "fog_hide" || S.tool === "fog_reveal") && S.fogShape === "poly");
    btn.style.display = show ? "block" : "none";
    btn.onclick = () => {
      const sc = core.getScene();
      if (S.tool === "wall_poly" && S.polyPts.length >= 2) commitWall(sc.id, S.polyPts, "wall");
      else if (S.polyPts.length >= 3) commitFogPoly(sc.id, S.polyPts);
      S.polyPts = []; scheduleRender();
    };
  }

  function syncCardSelection() {
    if (!core) return;
    const empty = document.getElementById("vt-sel-empty"), ip = document.getElementById("vt-item-props"),
          lp = document.getElementById("vt-light-props"), wp = document.getElementById("vt-wall-props"),
          ttl = document.getElementById("vt-sel-title");
    if (!empty) return;
    empty.style.display = ip.style.display = lp.style.display = wp.style.display = "none";

    const selId = core.getSelectedId();
    const it = selId ? (core.getItems() || {})[selId] : null;
    if (it) {
      ttl.textContent = `${it.kind === "tok" ? "🎭" : "🖼️"} ${it.name || "Объект"}`;
      ip.style.display = "flex";
      const cIgn = document.getElementById("vt-chk-ignfog"), rVis = document.getElementById("vt-rng-vis"),
            rTl = document.getElementById("vt-rng-tl"), cFl = document.getElementById("vt-chk-tflick");
      cIgn.checked = !!it.ignoreFog;
      cIgn.onchange = () => core.updateItem(it.id, { ignoreFog: cIgn.checked });
      rVis.value = it.visionRadius || 0;
      document.getElementById("vt-lbl-vis").textContent = `${rVis.value} px`;
      rVis.oninput = () => { document.getElementById("vt-lbl-vis").textContent = `${rVis.value} px`; core.updateItem(it.id, { visionRadius: Number(rVis.value) || 0 }); };
      rTl.value = it.lightRadius || 0;
      document.getElementById("vt-lbl-tl").textContent = `${rTl.value} px`;
      rTl.oninput = () => { document.getElementById("vt-lbl-tl").textContent = `${rTl.value} px`; core.updateItem(it.id, { lightRadius: Number(rTl.value) || 0, lightColor: it.lightColor || S.defColor }); };
      cFl.checked = !!it.lightFlicker;
      cFl.onchange = () => core.updateItem(it.id, { lightFlicker: cFl.checked });
      return;
    }

    const lt = S.selLightId ? S.lights[S.selLightId] : null;
    if (lt) {
      ttl.textContent = "🕯️ Источник света / ауры";
      lp.style.display = "flex";
      const rRad = document.getElementById("vt-rng-lrad"), rInt = document.getElementById("vt-rng-lint"), cFl = document.getElementById("vt-chk-lflick");
      rRad.value = lt.radius || 300;
      document.getElementById("vt-lbl-lrad").textContent = `${rRad.value} px`;
      rRad.oninput = () => {
        S.defRadius = lt.radius = Number(rRad.value) || 300;
        document.getElementById("vt-lbl-lrad").textContent = `${lt.radius} px`;
        scheduleRender(); core.setPluginPath(PLUGIN_ID, `lights/${lt.id}/radius`, lt.radius);
      };
      const pct = Math.round((lt.intensity !== undefined ? lt.intensity : 0.92) * 100);
      rInt.value = pct; document.getElementById("vt-lbl-lint").textContent = `${pct}%`;
      rInt.oninput = () => {
        S.defInt = lt.intensity = (Number(rInt.value) || 92) / 100;
        document.getElementById("vt-lbl-lint").textContent = `${Math.round(lt.intensity * 100)}%`;
        scheduleRender(); core.setPluginPath(PLUGIN_ID, `lights/${lt.id}/intensity`, lt.intensity);
      };
      cFl.checked = !!lt.flicker;
      cFl.onchange = () => {
        S.defFlicker = lt.flicker = cFl.checked;
        scheduleRender(); core.setPluginPath(PLUGIN_ID, `lights/${lt.id}/flicker`, lt.flicker);
      };
      document.getElementById("vt-del-light").onclick = () => {
        const id = lt.id; S.selLightId = null;
        core.setPluginPath(PLUGIN_ID, `lights/${id}`, null); syncCardSelection();
      };
      return;
    }

    const wl = S.selWallId ? S.walls[S.selWallId] : null;
    if (wl) {
      const door = wl.kind === "door";
      ttl.textContent = door ? (wl.open ? "🔓 Дверь (открыта)" : "🚪 Дверь (закрыта)") : "🧱 Теневая стена";
      wp.style.display = "flex";
      const bDoor = document.getElementById("vt-tog-door");
      bDoor.style.display = door ? "block" : "none";
      bDoor.textContent = wl.open ? "🚪 Закрыть дверь" : "🔓 Открыть дверь";
      bDoor.onclick = () => core.setPluginPath(PLUGIN_ID, `walls/${wl.id}/open`, !wl.open);
      document.getElementById("vt-del-wall").onclick = () => {
        const id = wl.id; S.selWallId = null;
        core.setPluginPath(PLUGIN_ID, `walls/${id}`, null); syncCardSelection();
      };
      return;
    }

    ttl.textContent = "Выделенный объект";
    empty.style.display = "block";
  }

  // =========================================================================
  // 7. РЕГИСТРАЦИЯ В ЯДРЕ VTT_CORE
  // =========================================================================
  function getButtonsHtml() {
    if (!core || !core.isGm()) return '<button type="button" class="cap-circle" id="vt-open-btn" title="Настройки обзора">⚙️</button>';
    const list = [
      ["select", "👆", "Выбор объектов, стен, дверей и ламп"],
      ["fog_hide", "🌫️", "Натянуть / нарисовать туман войны"],
      ["fog_reveal", "☀️", "Открыть область от тумана"],
      ["wall_seg", "🧱", "Теневая стена (отрезок)"],
      ["wall_poly", "📐", "Ломаная теневая стена"],
      ["wall_door", "🚪", "Дверь (Shift+клик чтобы открыть)"],
      ["light_add", "🕯️", "Поставить свет или тёмную ауру"]
    ];
    return list.map(([t, ic, title]) => `<button type="button" class="cap-circle ${S.tool === t ? "active" : ""}" data-vt="${t}" title="${title}">${ic}</button>`).join("") +
      '<button type="button" class="cap-circle" id="vt-open-btn" title="Настройки">⚙️</button>';
  }

  const pluginDef = {
    id: PLUGIN_ID,
    icon: "🌫️",
    title: "Свет, тени, время суток и туман",
    accent: "var(--plum)",
    get buttonsHtml() { return getButtonsHtml(); },
    cardHtml: CARD_HTML,

    onMount(ctx) {
      ensureLayers();
      const cap = ctx.capsuleEl, card = ctx.cardEl;
      cap.querySelectorAll("[data-vt]").forEach((b) => {
        b.onclick = () => {
          S.tool = b.dataset.vt; S.polyPts = [];
          cap.querySelectorAll("[data-vt]").forEach((x) => x.classList.toggle("active", x === b));
          if (card) { card.classList.add("open"); bindCard(card); }
          scheduleRender();
        };
      });
      const ob = document.getElementById("vt-open-btn");
      if (ob && card) ob.onclick = () => { const open = card.classList.toggle("open"); if (open) bindCard(card); };
      if (card) { card.classList.add("open"); bindCard(card); }
    },

    onToggle(active) {
      ensureLayers();
      if (active) core.setPluginTool(handlers);
      else {
        S.isDrawing = false; S.polyPts = [];
        if (cursorEl) cursorEl.style.display = "none";
        const vp = core ? core.getViewportEl() : document.getElementById("viewport");
        if (vp) vp.style.cursor = "";
      }
      scheduleRender();
    },

    onData(data) {
      ensureLayers();
      const d = data || {};
      S.fogOps = d.fogOps || d.fogStrokes || {};
      S.walls = d.walls || {};
      S.lights = d.lights || {};
      S.liveLights = d.liveLights || {};
      S.sceneSettings = d.sceneSettings || {};
      applySceneSettings();
      fogDirty = true; scheduleRender();
      if (drawerEl && drawerEl._refresh) drawerEl._refresh();
      syncCardSelection();
    },

    onSync() {
      ensureLayers();
      applySceneSettings();
      fogDirty = true; scheduleRender();
      if (drawerEl && drawerEl._refresh) drawerEl._refresh();
      syncCardSelection();
    }
  };

  function applySceneSettings() {
    if (!core) return;
    const sc = core.getScene();
    const st = sc && S.sceneSettings[sc.id];
    S.darkness = st && st.darkness !== undefined ? Number(st.darkness) : 0;
    S.tintColor = st && st.tintColor ? st.tintColor : "#1a264a";
    S.tintAlpha = st && st.tintAlpha !== undefined ? Number(st.tintAlpha) : 0;
    S.fogEnabled = !!(st && st.fogEnabled);
    S.fogBlur = st && st.fogBlur !== undefined ? Number(st.fogBlur) : 14;
    S.fogColor = st && st.fogColor ? st.fogColor : "#0c0b0a";
    S.playerFogOp = st && st.playerFogOp !== undefined ? Number(st.playerFogOp) : 1.0;
  }

  if (window.VTT_CORE) { core = window.VTT_CORE; core.registerPlugin(pluginDef); }
  else { (window.VTT_PLUGINS = window.VTT_PLUGINS || []).push(pluginDef); }
})();
