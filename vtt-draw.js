(function () {
  const SWATCHES = [
    "#000000", "#23201d", "#5c554e", "#a39a8c", "#efe6d5", "#ffffff",
    "#c96f6f", "#d4836a", "#d9a75c", "#8fa372", "#76a69e", "#a389a6"
  ];

  const BRUSH_VARIANTS = [
    { id: "solid",      name: "Обычная",         icon: "●" },
    { id: "soft",       name: "Аэрограф",        icon: "◌" },
    { id: "calli",      name: "Каллиграфия",     icon: "✒️" },
    { id: "neon",       name: "Неон",            icon: "✨" },
    { id: "bristle",    name: "Ворс / Шерсть",   icon: "🌾" },
    { id: "chalk",      name: "Мел / Уголь",     icon: "▒" },
    { id: "flame",      name: "Пламя",           icon: "🔥" },
    { id: "oil",        name: "Масло (Paint)",   icon: "🎨" },
    { id: "watercolor", name: "Акварель (Paint)",icon: "💧" }
  ];

  let core = null;
  let tool = "pen";        // pen | fill | colorize | eraser | line | rect | circle
  let brushVariant = "solid";
  let hue = 36, sat = 0.58, val = 0.85;
  let color = "#d9a75c";
  let size = 6;
  let opacity = 1;

  let isDrawing = false;
  let curStroke = null;
  let targetId = null;
  let liveTimer = null;
  let redrawRaf = null;

  let strokes = {};
  let liveStrokes = {};
  let isPluginActive = false;

  let staticBgCanvas = null;
  let staticBgDirty = true;

  let drawCanvas = null;
  let cursorEl = null;
  let cardEl = null;
  let capsuleEl = null;
  let brushBarEl = null;

  const stampCache = {};

  function uid(p) {
    return (p || "st_") + Math.random().toString(36).slice(2, 9);
  }

  function hsvToHex(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60)       { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else              { r = c; g = 0; b = x; }
    const toHex = function (n) {
      return Math.round((n + m) * 255).toString(16).padStart(2, "0");
    };
    return "#" + toHex(r) + toHex(g) + toHex(b);
  }

  function hexToHsv(hex) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ""));
    if (!m) return { h: 0, s: 0, v: 0 };
    const r = parseInt(m[1], 16) / 255;
    const g = parseInt(m[2], 16) / 255;
    const b = parseInt(m[3], 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r)      h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else                h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    const s = max === 0 ? 0 : d / max;
    return { h: Math.round(h), s: s, v: max };
  }

  function hexToRgb(hex) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ""));
    if (!m) return { r: 217, g: 167, b: 92 };
    return {
      r: parseInt(m[1], 16),
      g: parseInt(m[2], 16),
      b: parseInt(m[3], 16)
    };
  }

  // Генератор круглых пучковых штампов для Масла и Акварели (без квадратов, поворачивается по направлению движения)
  function getPaintBrushStamp(type, col, sz, wetStep) {
    const qSz = Math.max(4, Math.round(sz));
    const qWet = Math.max(0, Math.min(12, Math.round(wetStep * 12)));
    const key = type + "|" + col + "|" + qSz + "|" + qWet;
    if (stampCache[key]) return stampCache[key];

    const keys = Object.keys(stampCache);
    if (keys.length > 340) delete stampCache[keys[0]];

    const pad = 2;
    const dim = qSz + pad * 2;
    const c = document.createElement("canvas");
    c.width = dim;
    c.height = dim;
    const sctx = c.getContext("2d");
    const cx = dim / 2;
    const cy = dim / 2;
    const r = qSz / 2;
    const rgb = hexToRgb(col);
    const wet = qWet / 12;

    const img = sctx.createImageData(dim, dim);
    const d = img.data;
    const fiberFreq = Math.max(5, qSz * 0.65);

    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        const nx = (x - cx) / r;
        const ny = (y - cy) / r;
        const dist2 = nx * nx + ny * ny;
        if (dist2 > 1) continue;

        const dist = Math.sqrt(dist2);
        const f1 = Math.sin(ny * fiberFreq * Math.PI) * 0.5 + 0.5;
        const f2 = Math.sin(ny * fiberFreq * 2.4 * Math.PI + 1.3) * 0.5 + 0.5;
        const f3 = Math.cos(ny * fiberFreq * 0.7 * Math.PI - 0.8) * 0.5 + 0.5;
        const fiber = f1 * 0.52 + f2 * 0.28 + f3 * 0.2;

        const organicR = 0.82 + fiber * 0.18;
        if (dist > organicR) continue;

        const radialFade = 1 - Math.pow(dist / organicR, 2.2);

        if (type === "oil") {
          const dryThreshold = (1 - wet) * 0.74 + Math.pow(Math.abs(ny), 2.4) * 0.32;
          if (fiber < dryThreshold) continue;

          const shade = (fiber - 0.5) * 44 - ny * 10;
          const pr = Math.max(0, Math.min(255, Math.round(rgb.r + shade)));
          const pg = Math.max(0, Math.min(255, Math.round(rgb.g + shade)));
          const pb = Math.max(0, Math.min(255, Math.round(rgb.b + shade)));

          const a = radialFade * (0.26 + 0.44 * wet) * (0.62 + 0.38 * fiber);
          const idx = (y * dim + x) * 4;
          d[idx] = pr;
          d[idx + 1] = pg;
          d[idx + 2] = pb;
          d[idx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
        } else if (type === "watercolor") {
          const dryThreshold = (1 - wet) * 0.58 + Math.pow(Math.abs(ny), 2.4) * 0.28;
          if (fiber < dryThreshold * 0.72) continue;

          const paper = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
          const rim = dist > 0.65 ? 1.28 : 0.94;
          const a = radialFade * rim * (0.04 + 0.085 * wet) * (0.72 + fiber * 0.18 + paper * 0.1);

          const idx = (y * dim + x) * 4;
          d[idx] = rgb.r;
          d[idx + 1] = rgb.g;
          d[idx + 2] = rgb.b;
          d[idx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
        }
      }
    }

    sctx.putImageData(img, 0, 0);
    stampCache[key] = c;
    return c;
  }

  function smoothPoints(pts, iterations) {
    if (!pts || pts.length < 3) return pts;
    let res = pts;
    for (let it = 0; it < iterations; it++) {
      const next = [res[0]];
      for (let i = 0; i < res.length - 1; i++) {
        const p0 = res[i], p1 = res[i + 1];
        next.push([p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25]);
        next.push([p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75]);
      }
      next.push(res[res.length - 1]);
      res = next;
    }
    return res;
  }

  // Перевод координат точки на объекте в нормализованный вид (0..1) и обратно для адаптивного ресайза
  function toLocalPoint(hit, sx, sy) {
    const w = Math.max(1, Number(hit.w) || 1);
    const h = Math.max(1, Number(hit.h) || 1);
    const lx = Math.max(0, Math.min(w, sx - hit.x));
    const ly = Math.max(0, Math.min(h, sy - hit.y));
    return [
      Number((lx / w).toFixed(5)),
      Number((ly / h).toFixed(5))
    ];
  }

  function resolveStrokeForTarget(st, targetW, targetH) {
    if (!st || !st.target || !Array.isArray(st.pts)) return st;
    const w = Math.max(1, Number(targetW) || 1);
    const h = Math.max(1, Number(targetH) || 1);

    if (st.norm) {
      const refW = Math.max(1, Number(st.refW) || w);
      const refH = Math.max(1, Number(st.refH) || h);
      const scaleAvg = Math.sqrt((w * h) / (refW * refH));
      return Object.assign({}, st, {
        s: Math.max(0.8, (Number(st.s) || 6) * scaleAvg),
        pts: st.pts.map(function (p) {
          return [p[0] * w, p[1] * h];
        })
      });
    }

    // Обратная совместимость со старыми ненормализованными штрихами
    if (st.refW && st.refH) {
      const sx = w / Math.max(1, st.refW);
      const sy = h / Math.max(1, st.refH);
      const scaleAvg = Math.sqrt(sx * sy);
      return Object.assign({}, st, {
        s: Math.max(0.8, (Number(st.s) || 6) * scaleAvg),
        pts: st.pts.map(function (p) {
          return [p[0] * sx, p[1] * sy];
        })
      });
    }

    return st;
  }

  function getZoomFactor() {
    const stg = core ? core.getStageEl() : null;
    if (!stg || !stg.style.transform) return 1;
    const m = /scale\(([0-9.]+)\)/.exec(stg.style.transform);
    return m ? (Number(m[1]) || 1) : 1;
  }

  function ensureStageLayer() {
    if (!core) return null;
    const layers = core.getPluginLayersEl();
    if (!layers) return null;
    const sc = core.getScene();
    if (!drawCanvas) {
      drawCanvas = document.createElement("canvas");
      drawCanvas.id = "vtt-draw-layer";
      drawCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;";
      layers.appendChild(drawCanvas);
    }
    if (drawCanvas.width !== sc.w || drawCanvas.height !== sc.h) {
      drawCanvas.width = sc.w;
      drawCanvas.height = sc.h;
      staticBgDirty = true;
    }
    if (!staticBgCanvas) {
      staticBgCanvas = document.createElement("canvas");
    }
    if (staticBgCanvas.width !== sc.w || staticBgCanvas.height !== sc.h) {
      staticBgCanvas.width = sc.w;
      staticBgCanvas.height = sc.h;
      staticBgDirty = true;
    }
    return drawCanvas;
  }

  function ensureCursor() {
    if (cursorEl) return cursorEl;
    cursorEl = document.createElement("div");
    cursorEl.id = "vtt-draw-cursor";
    cursorEl.style.cssText = "position:fixed;pointer-events:none;z-index:850;display:none;transform:translate(-50%,-50%);box-sizing:border-box;";
    document.body.appendChild(cursorEl);
    return cursorEl;
  }

  function isPointerOverUi(cx, cy) {
    const el = document.elementFromPoint(cx, cy);
    if (!el) return false;
    return !!(el.closest("#menu-dock") || el.closest("#ctx-menu") || el.closest("#modal-bg.open") || el.closest("#art-modal-bg.open"));
  }

  function updateCursor(cx, cy) {
    if (!isPluginActive) return;
    const vp = document.getElementById("viewport");
    const c = ensureCursor();

    if (typeof cx === "number" && typeof cy === "number") {
      if (isPointerOverUi(cx, cy)) {
        hideCursor();
        if (vp) vp.style.cursor = "default";
        return;
      }
      if (vp) vp.style.cursor = "none";
      c.style.left = cx + "px";
      c.style.top = cy + "px";
      c.style.display = "block";
    }

    const z = getZoomFactor();
    const visualSz = Math.max(6, Math.round(size * z));
    c.innerHTML = "";
    c.style.transform = "translate(-50%,-50%)";

    if (tool === "eraser") {
      c.style.width = visualSz + "px";
      c.style.height = visualSz + "px";
      c.style.borderRadius = "50%";
      c.style.background = "rgba(239, 230, 213, 0.12)";
      c.style.opacity = "1";
      c.style.border = "2px dashed #efe6d5";
      c.style.boxShadow = "0 0 0 1px #1c1a17";
    } else if (tool === "fill") {
      c.style.width = "24px";
      c.style.height = "24px";
      c.style.borderRadius = "50%";
      c.style.background = color;
      c.style.opacity = "1";
      c.style.border = "2px solid #efe6d5";
      c.style.boxShadow = "0 2px 6px rgba(0,0,0,.85)";
      c.innerHTML = '<span style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:12px;filter:drop-shadow(0 1px 1px #000)">🪣</span>';
    } else if (tool === "colorize") {
      c.style.width = visualSz + "px";
      c.style.height = visualSz + "px";
      c.style.borderRadius = "50%";
      c.style.background = "transparent";
      c.style.opacity = "1";
      c.style.border = "2px solid " + color;
      c.style.boxShadow = "inset 0 0 0 2px #1c1a17, 0 0 0 1px #efe6d5";
    } else if (tool === "line" || tool === "rect" || tool === "circle") {
      c.style.width = "16px";
      c.style.height = "16px";
      c.style.borderRadius = tool === "circle" ? "50%" : "2px";
      c.style.background = "transparent";
      c.style.opacity = "1";
      c.style.border = "2px solid " + color;
      c.style.boxShadow = "0 0 0 1px #1c1a17";
    } else {
      c.style.width = visualSz + "px";
      c.style.height = visualSz + "px";
      c.style.opacity = String(Math.max(0.28, opacity));
      const rgb = hexToRgb(color);

      if (brushVariant === "calli") {
        c.style.height = Math.max(4, Math.round(visualSz * 0.28)) + "px";
        c.style.borderRadius = "50%";
        c.style.transform = "translate(-50%,-50%) rotate(-36deg)";
        c.style.background = color;
        c.style.border = "1.5px solid #efe6d5";
        c.style.boxShadow = "0 0 0 1px #1c1a17";
      } else if (brushVariant === "soft") {
        c.style.borderRadius = "50%";
        c.style.background = "radial-gradient(circle, rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0.95) 15%, rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0.25) 65%, transparent 100%)";
        c.style.border = "1px dashed rgba(239, 230, 213, 0.7)";
        c.style.boxShadow = "none";
      } else if (brushVariant === "neon") {
        c.style.borderRadius = "50%";
        c.style.background = "radial-gradient(circle, rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",1) 25%, rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0.2) 85%, transparent 100%)";
        c.style.border = "1.5px solid " + color;
        c.style.boxShadow = "0 0 8px " + color;
      } else if (brushVariant === "bristle") {
        c.style.borderRadius = "50%";
        c.style.background = "repeating-linear-gradient(45deg, " + color + " 0 2px, transparent 2px 5px)";
        c.style.border = "1.5px dashed #efe6d5";
        c.style.boxShadow = "0 0 0 1px #1c1a17";
      } else if (brushVariant === "chalk") {
        c.style.borderRadius = "50%";
        c.style.background = "repeating-radial-gradient(circle, " + color + " 0 1.5px, transparent 1.5px 3.5px)";
        c.style.border = "1.5px dotted #efe6d5";
        c.style.boxShadow = "0 0 0 1px #1c1a17";
      } else if (brushVariant === "flame") {
        c.style.borderRadius = "50% 50% 50% 10%";
        c.style.transform = "translate(-50%,-50%) rotate(135deg)";
        c.style.background = "radial-gradient(circle at 35% 35%, #ffe680, " + color + " 70%)";
        c.style.border = "1.5px solid #ffd27d";
        c.style.boxShadow = "0 0 8px " + color;
      } else if (brushVariant === "oil") {
        c.style.borderRadius = "50%";
        c.style.background = "repeating-linear-gradient(45deg, " + color + " 0 2px, rgba(0,0,0,0.25) 2px 3.5px)";
        c.style.border = "1.5px solid #efe6d5";
        c.style.boxShadow = "inset 0 0 4px rgba(0,0,0,0.4)";
      } else if (brushVariant === "watercolor") {
        c.style.borderRadius = "50%";
        c.style.background = "radial-gradient(circle, rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0.45) 45%, rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0.12) 85%, transparent 100%)";
        c.style.border = "1px dashed " + color;
        c.style.boxShadow = "none";
      } else {
        c.style.borderRadius = "50%";
        c.style.background = color;
        c.style.border = "1.5px solid #efe6d5";
        c.style.boxShadow = "0 0 0 1px #1c1a17";
      }
    }
  }

  function hideCursor() {
    if (cursorEl) cursorEl.style.display = "none";
  }

  function traceSmoothPath(ctx, pts) {
    if (!pts.length) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) {
      ctx.lineTo(pts[0][0] + 0.1, pts[0][1]);
    } else if (pts.length === 2) {
      ctx.lineTo(pts[1][0], pts[1][1]);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    }
  }

  function renderSingleStroke(ctx, st) {
    if (!st || !Array.isArray(st.pts) || !st.pts.length) return;
    ctx.save();

    if (st.mode === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.fillStyle = "rgba(0,0,0,1)";
      ctx.lineWidth = st.s || 12;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (st.pts.length === 1) {
        ctx.beginPath();
        ctx.arc(st.pts[0][0], st.pts[0][1], (st.s || 12) / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        traceSmoothPath(ctx, st.pts);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    const alpha = Math.max(0.05, Math.min(1, Number(st.a !== undefined ? st.a : 1)));
    const variant = st.v || "solid";
    const col = st.c || "#d9a75c";
    const sz = Math.max(0.8, Number(st.s) || 6);

    if (st.mode === "colorize") {
      ctx.globalCompositeOperation = "source-atop";
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = sz;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (st.pts.length === 1) {
        ctx.beginPath();
        ctx.arc(st.pts[0][0], st.pts[0][1], sz / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        traceSmoothPath(ctx, st.pts);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = sz;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowBlur = 0;

    if (st.mode === "line" && st.pts.length >= 2) {
      const p0 = st.pts[0], p1 = st.pts[st.pts.length - 1];
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.stroke();
    } else if (st.mode === "rect" && st.pts.length >= 2) {
      const p0 = st.pts[0], p1 = st.pts[st.pts.length - 1];
      ctx.strokeRect(Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.abs(p1[0] - p0[0]), Math.abs(p1[1] - p0[1]));
    } else if (st.mode === "circle" && st.pts.length >= 2) {
      const p0 = st.pts[0], p1 = st.pts[st.pts.length - 1];
      const rx = Math.abs(p1[0] - p0[0]) / 2;
      const ry = Math.abs(p1[1] - p0[1]) / 2;
      ctx.beginPath();
      ctx.ellipse((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (st.mode === "fill") {
      fastScanlineFill(ctx, st.pts[0][0], st.pts[0][1], col, alpha);
    } else if (variant === "soft") {
      const rgb = hexToRgb(col);
      const rad = Math.max(2, sz / 2);
      for (let i = 0; i < st.pts.length; i++) {
        const px = st.pts[i][0], py = st.pts[i][1];
        const grad = ctx.createRadialGradient(px, py, 0, px, py, rad);
        grad.addColorStop(0, "rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + "," + (alpha * 0.45) + ")");
        grad.addColorStop(0.65, "rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + "," + (alpha * 0.16) + ")");
        grad.addColorStop(1, "rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (variant === "neon") {
      const rgb = hexToRgb(col);
      const softCoreCol = "rgb(" +
        Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.65)) + "," +
        Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.65)) + "," +
        Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.65)) + ")";

      traceSmoothPath(ctx, st.pts);
      const layers = [
        { mult: 1.65, a: 0.06, c: col },
        { mult: 1.40, a: 0.11, c: col },
        { mult: 1.18, a: 0.18, c: col },
        { mult: 0.96, a: 0.32, c: col },
        { mult: 0.74, a: 0.55, c: col },
        { mult: 0.52, a: 0.85, c: col },
        { mult: 0.16, a: 0.75, c: softCoreCol }
      ];
      for (let l = 0; l < layers.length; l++) {
        ctx.strokeStyle = layers[l].c;
        ctx.globalAlpha = alpha * layers[l].a;
        ctx.lineWidth = Math.max(0.8, sz * layers[l].mult);
        ctx.stroke();
      }
    } else if (variant === "bristle") {
      const rgb = hexToRgb(col);
      const hairCount = Math.max(7, Math.min(30, Math.round(sz * 1.05)));
      const rad = sz * 0.5;
      const hairWidth = Math.max(0.9, Math.min(1.8, sz * 0.075));

      if (st.pts.length === 1) {
        const px = st.pts[0][0], py = st.pts[0][1];
        for (let h = 0; h < hairCount; h++) {
          const ang = (h / hairCount) * Math.PI * 2;
          const dist = ((h % 3) / 3) * rad;
          ctx.beginPath();
          ctx.arc(px + Math.cos(ang) * dist, py + Math.sin(ang) * dist, hairWidth * 0.6, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const pts = smoothPoints(st.pts, 2);
        const normals = [];
        for (let i = 0; i < pts.length; i++) {
          let tx = 0, ty = 0;
          if (i > 0) {
            const dx0 = pts[i][0] - pts[i - 1][0];
            const dy0 = pts[i][1] - pts[i - 1][1];
            const l0 = Math.hypot(dx0, dy0) || 1;
            tx += dx0 / l0;
            ty += dy0 / l0;
          }
          if (i < pts.length - 1) {
            const dx1 = pts[i + 1][0] - pts[i][0];
            const dy1 = pts[i + 1][1] - pts[i][1];
            const l1 = Math.hypot(dx1, dy1) || 1;
            tx += dx1 / l1;
            ty += dy1 / l1;
          }
          const tl = Math.hypot(tx, ty) || 1;
          normals.push([-ty / tl, tx / tl]);
        }

        ctx.lineWidth = hairWidth;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        for (let h = 0; h < hairCount; h++) {
          const seed = Math.sin(h * 19.31 + 7.13) * 43758.5453;
          const frac = seed - Math.floor(seed);
          const baseOffset = ((h / (hairCount - 1)) - 0.5) * 2 * rad + (frac - 0.5) * (rad * 0.16);
          const shade = (h % 3 === 0) ? 1.12 : (h % 3 === 1 ? 0.86 : 1.0);

          ctx.strokeStyle = "rgb(" +
            Math.min(255, Math.round(rgb.r * shade)) + "," +
            Math.min(255, Math.round(rgb.g * shade)) + "," +
            Math.min(255, Math.round(rgb.b * shade)) + ")";
          ctx.globalAlpha = alpha * (0.58 + frac * 0.42);

          ctx.beginPath();
          for (let i = 0; i < pts.length; i++) {
            const wave = Math.sin(i * 0.22 + h * 1.7) * (rad * 0.06);
            const off = baseOffset + wave;
            const hx = pts[i][0] + normals[i][0] * off;
            const hy = pts[i][1] + normals[i][1] * off;
            if (i === 0) ctx.moveTo(hx, hy);
            else ctx.lineTo(hx, hy);
          }
          ctx.stroke();
        }
      }
    } else if (variant === "calli") {
      const angle = -Math.PI / 5;
      const rx = Math.max(1.5, sz * 0.52);
      const ry = Math.max(0.8, sz * 0.15);

      const stampNib = function (x, y) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
        ctx.fill();
      };

      if (st.pts.length === 1) {
        stampNib(st.pts[0][0], st.pts[0][1]);
      } else {
        for (let i = 0; i < st.pts.length - 1; i++) {
          const p1 = st.pts[i], p2 = st.pts[i + 1];
          const dist = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
          const steps = Math.max(1, Math.ceil(dist / 0.85));
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            stampNib(p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t);
          }
        }
      }
    } else if (variant === "flame") {
      const rgb = hexToRgb(col);
      const coreRgb = {
        r: Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.72)),
        g: Math.min(255, Math.round(rgb.g + (245 - rgb.g) * 0.65)),
        b: Math.min(255, Math.round(rgb.b + (180 - rgb.b) * 0.45))
      };

      for (let i = 0; i < st.pts.length; i++) {
        const px = st.pts[i][0], py = st.pts[i][1];
        const prev = i > 0 ? st.pts[i - 1] : [px, py + 1];
        const vx = px - prev[0], vy = py - prev[1];
        const moveLen = Math.hypot(vx, vy) || 1;
        const dirX = (vx / moveLen) * 0.35;
        const dirY = (vy / moveLen) * 0.35 - 0.65;

        const seed1 = Math.sin(px * 0.17 + py * 0.31 + i * 1.9) * 43758.5453;
        const f1 = seed1 - Math.floor(seed1);
        const seed2 = Math.cos(px * 0.29 - py * 0.13 + i * 2.7) * 24634.6345;
        const f2 = seed2 - Math.floor(seed2);

        const rad = sz * (0.42 + f1 * 0.24);
        const ox = px + dirX * sz * (0.18 + f2 * 0.25) + (f1 - 0.5) * sz * 0.22;
        const oy = py + dirY * sz * (0.22 + f1 * 0.32);

        const grad = ctx.createRadialGradient(px, py, rad * 0.05, ox, oy, rad);
        grad.addColorStop(0, "rgba(" + coreRgb.r + "," + coreRgb.g + "," + coreRgb.b + "," + (alpha * 0.55) + ")");
        grad.addColorStop(0.45, "rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + "," + (alpha * 0.35) + ")");
        grad.addColorStop(1, "rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + ",0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(ox, oy, rad, 0, Math.PI * 2);
        ctx.fill();

        if (i % 2 === 0) {
          const tipX = ox + dirX * sz * (0.55 + f2 * 0.45) + (f2 - 0.5) * sz * 0.3;
          const tipY = oy + dirY * sz * (0.65 + f1 * 0.5);
          ctx.fillStyle = "rgba(" + rgb.r + "," + rgb.g + "," + rgb.b + "," + (alpha * 0.28) + ")";
          ctx.beginPath();
          ctx.moveTo(px - rad * 0.45, py);
          ctx.quadraticCurveTo(ox, oy - rad * 0.4, tipX, tipY);
          ctx.quadraticCurveTo(ox + rad * 0.3, oy, px + rad * 0.45, py);
          ctx.closePath();
          ctx.fill();
        }
        if (i % 4 === 0) {
          ctx.fillStyle = "rgba(" + coreRgb.r + "," + coreRgb.g + "," + coreRgb.b + "," + (alpha * 0.7) + ")";
          ctx.beginPath();
          ctx.arc(ox + (f2 - 0.5) * sz * 1.1, oy + dirY * sz * (0.8 + f1 * 0.6), Math.max(0.8, sz * 0.06), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (variant === "oil" || variant === "watercolor") {
      const pts = smoothPoints(st.pts, 2);
      const maxDist = Math.max(300, sz * 30);
      ctx.globalAlpha = alpha;

      const drawDirectedStamp = function (x, y, ang, curSz, wet) {
        const stamp = getPaintBrushStamp(variant, col, curSz, wet);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        ctx.drawImage(stamp, -stamp.width / 2, -stamp.height / 2);
        ctx.restore();
      };

      if (pts.length === 1) {
        drawDirectedStamp(pts[0][0], pts[0][1], 0, sz, 1.0);
      } else {
        let traveled = 0;
        const stepPx = Math.max(0.85, sz * 0.08);
        let prevAng = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);

        for (let i = 0; i < pts.length - 1; i++) {
          const p1 = pts[i], p2 = pts[i + 1];
          const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
          const dist = Math.hypot(dx, dy);
          if (dist < 0.01) continue;

          const segAng = Math.atan2(dy, dx);
          let diff = segAng - prevAng;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;

          const steps = Math.max(1, Math.ceil(dist / stepPx));
          for (let s = 0; s < steps; s++) {
            const t = s / steps;
            const curDist = traveled + dist * t;
            const wet = Math.max(0, 1 - curDist / maxDist);
            if (wet <= 0.03) break;

            const px = p1[0] + dx * t;
            const py = p1[1] + dy * t;
            const curAng = prevAng + diff * t;
            const curSz = sz * (0.62 + 0.38 * wet);
            drawDirectedStamp(px, py, curAng, curSz, wet);
          }

          prevAng = segAng;
          traveled += dist;
        }
      }
    } else if (variant === "chalk") {
      const grainR = Math.max(0.8, Math.min(2.0, sz * 0.08));
      const density = Math.min(22, Math.max(6, Math.round(sz * 0.7)));
      const rad = sz * 0.48;

      for (let i = 0; i < st.pts.length; i++) {
        const px = st.pts[i][0], py = st.pts[i][1];
        for (let k = 0; k < density; k++) {
          const s1 = Math.sin(px * 12.9898 + py * 78.233 + k * 43.12) * 43758.5453;
          const r1 = s1 - Math.floor(s1);
          const s2 = Math.sin(px * 39.346 + py * 11.135 + k * 17.7) * 24634.6345;
          const r2 = s2 - Math.floor(s2);
          const ang = r1 * Math.PI * 2;
          const dist = Math.sqrt(r2) * rad;
          ctx.beginPath();
          ctx.arc(px + Math.cos(ang) * dist, py + Math.sin(ang) * dist, grainR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      if (st.pts.length === 1) {
        ctx.beginPath();
        ctx.arc(st.pts[0][0], st.pts[0][1], sz / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        traceSmoothPath(ctx, st.pts);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function fastScanlineFill(ctx, sx, sy, hexColor, alpha) {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    const x0 = Math.round(sx), y0 = Math.round(sy);
    if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return;

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const idx0 = (y0 * w + x0) * 4;
    const tr = data[idx0], tg = data[idx0 + 1], tb = data[idx0 + 2], ta = data[idx0 + 3];

    const rgb = hexToRgb(hexColor);
    const fr = rgb.r, fg = rgb.g, fb = rgb.b;
    const fa = Math.round(alpha * 255);

    if (Math.abs(tr - fr) < 10 && Math.abs(tg - fg) < 10 && Math.abs(tb - fb) < 10 && Math.abs(ta - fa) < 15) return;

    const visited = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let sp = 0;
    stack[sp++] = y0 * w + x0;

    const tolColor = 42;
    const tolAlpha = 68;

    function matches(pos) {
      if (visited[pos]) return false;
      const i = pos << 2;
      return (
        Math.abs(data[i] - tr) <= tolColor &&
        Math.abs(data[i + 1] - tg) <= tolColor &&
        Math.abs(data[i + 2] - tb) <= tolColor &&
        Math.abs(data[i + 3] - ta) <= tolAlpha
      );
    }

    while (sp > 0) {
      const startPos = stack[--sp];
      if (visited[startPos]) continue;

      const y = (startPos / w) | 0;
      let lx = startPos - y * w;
      let rx = lx;
      const rowOffset = y * w;

      while (lx > 0 && matches(rowOffset + lx - 1)) lx--;
      while (rx < w - 1 && matches(rowOffset + rx + 1)) rx++;

      let spanAbove = false;
      let spanBelow = false;

      for (let x = lx; x <= rx; x++) {
        const pos = rowOffset + x;
        visited[pos] = 1;
        const i = pos << 2;
        data[i] = fr;
        data[i + 1] = fg;
        data[i + 2] = fb;
        data[i + 3] = fa;

        if (y > 0) {
          const upPos = pos - w;
          if (!spanAbove && matches(upPos)) {
            stack[sp++] = upPos;
            spanAbove = true;
          } else if (spanAbove && !matches(upPos)) {
            spanAbove = false;
          }
        }

        if (y < h - 1) {
          const dnPos = pos + w;
          if (!spanBelow && matches(dnPos)) {
            stack[sp++] = dnPos;
            spanBelow = true;
          } else if (spanBelow && !matches(dnPos)) {
            spanBelow = false;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  function scheduleRedraw() {
    if (redrawRaf) return;
    redrawRaf = requestAnimationFrame(function () {
      redrawRaf = null;
      redrawAllImmediate();
    });
  }

  function redrawAllImmediate() {
    if (!core) return;
    const sc = core.getScene();
    const bgCvs = ensureStageLayer();
    if (!bgCvs) return;

    const itemLayers = {};

    if (staticBgDirty) {
      staticBgDirty = false;
      const sCtx = staticBgCanvas.getContext("2d");
      sCtx.clearRect(0, 0, staticBgCanvas.width, staticBgCanvas.height);

      const saved = Object.values(strokes)
        .filter(function (s) { return s && s.scene === sc.id; })
        .sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });

      saved.forEach(function (st) {
        if (!st.target) renderSingleStroke(sCtx, st);
      });
    }

    const bgCtx = bgCvs.getContext("2d");
    bgCtx.clearRect(0, 0, bgCvs.width, bgCvs.height);
    bgCtx.drawImage(staticBgCanvas, 0, 0);

    Object.values(strokes).forEach(function (st) {
      if (st && st.scene === sc.id && st.target) {
        if (!itemLayers[st.target]) itemLayers[st.target] = [];
        itemLayers[st.target].push(st);
      }
    });

    Object.entries(liveStrokes).forEach(function (e) {
      const uidKey = e[0], st = e[1];
      if (uidKey === core.getMyUid() || !st || st.scene !== sc.id) return;
      if (!st.target) renderSingleStroke(bgCtx, st);
      else {
        if (!itemLayers[st.target]) itemLayers[st.target] = [];
        itemLayers[st.target].push(st);
      }
    });

    if (curStroke && curStroke.scene === sc.id) {
      if (!curStroke.target) renderSingleStroke(bgCtx, curStroke);
      else {
        if (!itemLayers[curStroke.target]) itemLayers[curStroke.target] = [];
        itemLayers[curStroke.target].push(curStroke);
      }
    }

    const items = core.getItems();
    Object.keys(items).forEach(function (id) {
      const list = itemLayers[id];
      const it = items[id];
      if (!it) return;

      // Используем актуальные размеры элемента (в том числе в процессе растягивания за уголок)
      const domEl = document.querySelector('.vtt-item[data-id="' + id + '"]');
      const curW = Math.max(1, Math.round((domEl && domEl.offsetWidth) || it.w || 60));
      const curH = Math.max(1, Math.round((domEl && domEl.offsetHeight) || it.h || 60));

      const cvs = core.getItemCanvas(id, !!(list && list.length));
      if (!cvs) return;
      if (cvs.width !== curW || cvs.height !== curH) {
        cvs.width = curW;
        cvs.height = curH;
      }
      const ctx = cvs.getContext("2d");
      ctx.clearRect(0, 0, cvs.width, cvs.height);
      if (list && list.length) {
        list.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
        list.forEach(function (st) {
          const resolved = resolveStrokeForTarget(st, curW, curH);
          renderSingleStroke(ctx, resolved);
        });
      }
    });
  }

  function hitObjectAt(x, y) {
    const items = core.getItems();
    const sc = core.getScene();
    const gm = core.isGm();
    let best = null, bestZ = -1;

    Object.values(items).forEach(function (it) {
      if (it.scene !== sc.id || (it.gmOnly && !gm)) return;
      if (it.gmProtected && !gm) return;
      if (x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h) {
        if (it.kind === "tok") {
          const rx = it.w / 2, ry = it.h / 2;
          const dx = (x - (it.x + rx)) / rx;
          const dy = (y - (it.y + ry)) / ry;
          if (dx * dx + dy * dy > 1) return;
        }
        const z = it.kind === "tok" ? 6 : 3;
        if (z >= bestZ) {
          bestZ = z;
          best = it;
        }
      }
    });
    return best;
  }

  function pushLiveStroke() {
    if (!curStroke || !core || liveTimer) return;
    liveTimer = setTimeout(function () {
      liveTimer = null;
      if (!curStroke) return;
      core.setPluginPath("draw", "live/" + core.getMyUid(), curStroke);
    }, 45);
  }

  function drawColorWheel(wheelCvs) {
    if (!wheelCvs) return;
    const ctx = wheelCvs.getContext("2d");
    const r = wheelCvs.width / 2;
    const img = ctx.createImageData(wheelCvs.width, wheelCvs.height);
    const d = img.data;

    for (let y = 0; y < wheelCvs.height; y++) {
      for (let x = 0; x < wheelCvs.width; x++) {
        const dx = x - r, dy = y - r;
        const dist = Math.hypot(dx, dy);
        const idx = (y * wheelCvs.width + x) * 4;
        if (dist > r) {
          d[idx + 3] = 0;
          continue;
        }
        let deg = Math.atan2(dy, dx) * (180 / Math.PI);
        if (deg < 0) deg += 360;
        const s = Math.min(1, dist / r);
        const hex = hsvToHex(deg, s, val);
        d[idx]     = parseInt(hex.slice(1, 3), 16);
        d[idx + 1] = parseInt(hex.slice(3, 5), 16);
        d[idx + 2] = parseInt(hex.slice(5, 7), 16);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function syncColorUi() {
    color = hsvToHex(hue, sat, val);
    if (capsuleEl) {
      const dot = capsuleEl.querySelector("#vtt-drv-dot");
      if (dot) {
        dot.style.background = color;
        dot.style.opacity = String(opacity);
      }
    }
    if (!cardEl) return;

    const preview = cardEl.querySelector("#vtt-drv-cur-col");
    const hexLbl = cardEl.querySelector("#vtt-drv-hex");
    const pin = cardEl.querySelector("#vtt-wheel-pin");
    const wheel = cardEl.querySelector("#vtt-color-wheel");
    const valRng = cardEl.querySelector("#vtt-drv-val");
    const valLbl = cardEl.querySelector("#vtt-drv-val-lbl");

    if (preview) {
      preview.style.background = color;
      preview.style.opacity = String(opacity);
    }
    if (hexLbl) hexLbl.textContent = color.toUpperCase();
    if (valRng) valRng.value = String(Math.round(val * 100));
    if (valLbl) valLbl.textContent = Math.round(val * 100) + "%";

    if (wheel && pin) {
      const r = wheel.width / 2;
      const rad = hue * (Math.PI / 180);
      const px = r + Math.cos(rad) * sat * r;
      const py = r + Math.sin(rad) * sat * r;
      pin.style.left = px + "px";
      pin.style.top = py + "px";
      pin.style.background = color;
    }

    cardEl.querySelectorAll(".vtt-drv-sw").forEach(function (b) {
      b.classList.toggle("on", b.dataset.col.toLowerCase() === color.toLowerCase());
    });
    updateCursor();
  }

  function syncToolUi() {
    if (capsuleEl) {
      capsuleEl.querySelectorAll("[data-dtool]").forEach(function (b) {
        b.classList.toggle("active", b.dataset.dtool === tool);
      });
    }
    if (brushBarEl) {
      brushBarEl.querySelectorAll("[data-bvar]").forEach(function (b) {
        b.classList.toggle("active", b.dataset.bvar === brushVariant && tool === "pen");
      });
    }
    updateCursor();
  }

  function activateDrawingMode() {
    isPluginActive = true;
    const vp = document.getElementById("viewport");
    if (vp) vp.style.cursor = "none";
    if (brushBarEl) brushBarEl.style.display = "flex";
    if (cardEl) cardEl.classList.add("open");

    core.setPluginTool({
      onPointerDown: function (e, sx, sy) {
        if (e.button !== 0 || isPointerOverUi(e.clientX, e.clientY)) return;
        const hit = hitObjectAt(sx, sy);
        targetId = hit ? hit.id : null;
        const pt = hit
          ? toLocalPoint(hit, sx, sy)
          : [Math.round(sx), Math.round(sy)];

        curStroke = {
          id: uid("st_"),
          scene: core.getScene().id,
          target: targetId,
          norm: !!hit,
          refW: hit ? Math.max(1, Math.round(hit.w)) : null,
          refH: hit ? Math.max(1, Math.round(hit.h)) : null,
          mode: tool,
          v: brushVariant,
          c: color,
          s: size,
          a: opacity,
          by: core.getMyUid(),
          ts: Date.now(),
          pts: [pt]
        };

        if (tool === "fill") {
          strokes[curStroke.id] = curStroke;
          staticBgDirty = true;
          core.setPluginPath("draw", "strokes/" + curStroke.id, curStroke);
          curStroke = null;
          scheduleRedraw();
          return;
        }

        isDrawing = true;
        scheduleRedraw();
        pushLiveStroke();
      },
      onPointerMove: function (e, sx, sy) {
        updateCursor(e.clientX, e.clientY);
        if (!isDrawing || !curStroke) return;

        const items = core.getItems();
        const hit = targetId ? items[targetId] : null;
        const pt = hit
          ? toLocalPoint(hit, sx, sy)
          : [Math.round(sx), Math.round(sy)];

        if (tool === "line" || tool === "rect" || tool === "circle") {
          curStroke.pts = [curStroke.pts[0], pt];
        } else {
          const last = curStroke.pts[curStroke.pts.length - 1];
          if (!last) {
            curStroke.pts.push(pt);
          } else if (hit) {
            const dxPx = (pt[0] - last[0]) * (hit.w || 60);
            const dyPx = (pt[1] - last[1]) * (hit.h || 60);
            const step = Math.max(1.5, Math.min(4, size * 0.16));
            if (Math.hypot(dxPx, dyPx) >= step) {
              curStroke.pts.push(pt);
            }
          } else {
            const step = Math.max(2, Math.min(5, size * 0.18));
            if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= step) {
              curStroke.pts.push(pt);
            }
          }
        }
        scheduleRedraw();
        pushLiveStroke();
      },
      onPointerUp: function () {
        if (!isDrawing || !curStroke) return;
        isDrawing = false;
        const finished = curStroke;
        curStroke = null;
        clearTimeout(liveTimer);
        liveTimer = null;

        strokes[finished.id] = finished;
        staticBgDirty = true;
        scheduleRedraw();
        core.setPluginPath("draw", "live/" + core.getMyUid(), null);
        core.setPluginPath("draw", "strokes/" + finished.id, finished);
      },
      onPointerLeave: hideCursor
    });
  }

  function deactivateDrawingMode() {
    isPluginActive = false;
    isDrawing = false;
    curStroke = null;
    hideCursor();
    if (brushBarEl) brushBarEl.style.display = "none";
    if (cardEl) cardEl.classList.remove("open");
    const vp = document.getElementById("viewport");
    if (vp) vp.style.cursor = "";
  }

  let itemsObserver = null;

  function initDrawPlugin() {
    if (!window.VTT_CORE) return;
    core = window.VTT_CORE;

    // Отслеживаем живое изменение размеров (style.width / style.height) токенов и артов в DOM
    if (!itemsObserver) {
      const itemsLayer = document.getElementById("items-layer");
      if (itemsLayer) {
        itemsObserver = new MutationObserver(function () {
          scheduleRedraw();
        });
        itemsObserver.observe(itemsLayer, { attributes: true, subtree: true, attributeFilter: ["style"] });
      }
    }

    const menuDock = document.getElementById("menu-dock");
    if (menuDock) menuDock.style.pointerEvents = "none";
    const vCap = document.getElementById("v-capsule");
    if (vCap) vCap.style.pointerEvents = "auto";
    const hCol = document.getElementById("h-capsules-col");
    if (hCol) hCol.style.pointerEvents = "none";
    const cham = document.getElementById("chameleon-capsule");
    if (cham) cham.style.pointerEvents = "auto";

    const variantsButtonsHtml = BRUSH_VARIANTS.map(function (v) {
      return '<button type="button" class="cap-circle ' + (v.id === brushVariant ? "active" : "") + '" data-bvar="' + v.id + '" title="Кисть: ' + v.name + '">' + v.icon + '</button>';
    }).join("");

    core.registerPlugin({
      id: "draw",
      icon: "✏️",
      title: "Рисование и раскраска",
      accent: "#a389a6",
      buttonsHtml:
        '<button type="button" class="cap-circle active" data-dtool="pen" title="Кисть">✏️</button>' +
        '<button type="button" class="cap-circle" data-dtool="colorize" title="Раскраска внутри нарисованного">🖌️</button>' +
        '<button type="button" class="cap-circle" data-dtool="fill" title="Заливка замкнутой области">🪣</button>' +
        '<button type="button" class="cap-circle" data-dtool="eraser" title="Ластик">🧽</button>' +
        '<button type="button" class="cap-circle" data-dtool="line" title="Прямая линия">╱</button>' +
        '<button type="button" class="cap-circle" data-dtool="rect" title="Прямоугольник">▭</button>' +
        '<button type="button" class="cap-circle" data-dtool="circle" title="Круг">◯</button>' +
        '<button type="button" class="cap-circle" id="vtt-drv-pal-btn" title="Показать / скрыть палитру">' +
          '<span id="vtt-drv-dot" style="width:20px;height:20px;border-radius:50%;background:' + color + ';border:2px solid #efe6d5;display:block"></span>' +
        '</button>' +
        '<button type="button" class="cap-circle" id="vtt-drv-undo" title="Отменить последний штрих">↩️</button>' +
        '<button type="button" class="cap-circle" id="vtt-drv-clr" title="Очистить мои рисунки на сцене">🗑️</button>',
      cardHtml:
        '<div class="bbl-hdr"><b>🎨 Палитра, размер и прозрачность</b><button type="button" class="sub-x" style="padding:2px 7px;font-size:11px">✕</button></div>' +
        '<div class="bbl-sec">' +
          '<div style="display:flex;justify-content:space-between;align-items:center">' +
            '<span class="bbl-lbl">Цветовой круг</span>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<span id="vtt-drv-cur-col" style="width:18px;height:18px;border-radius:50%;background:' + color + ';border:1.5px solid #efe6d5;display:inline-block"></span>' +
              '<b id="vtt-drv-hex" style="font-size:11.5px;color:var(--cream)">' + color.toUpperCase() + '</b>' +
            '</div>' +
          '</div>' +
          '<div style="position:relative;width:164px;height:164px;margin:2px auto;touch-action:none">' +
            '<canvas id="vtt-color-wheel" width="164" height="164" style="border-radius:50%;cursor:crosshair;display:block;border:2px solid var(--brd)"></canvas>' +
            '<div id="vtt-wheel-pin" style="position:absolute;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 4px #000;transform:translate(-50%,-50%);pointer-events:none"></div>' +
          '</div>' +
          '<label style="display:grid;gap:3px;font-size:12px;color:var(--mut)">' +
            '<span>Яркость (от чёрного к светлому): <b id="vtt-drv-val-lbl" style="color:var(--cream)">85%</b></span>' +
            '<input type="range" id="vtt-drv-val" min="0" max="100" value="85">' +
          '</label>' +
          '<div id="vtt-drv-swatches" style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;justify-items:center;margin-top:2px"></div>' +
        '</div>' +
        '<div class="bbl-sec">' +
          '<label style="display:grid;gap:3px;font-size:12px;color:var(--mut)">' +
            '<span>Размер инструмента: <b id="vtt-drv-sz-lbl" style="color:var(--cream)">' + size + ' px</b></span>' +
            '<input type="range" id="vtt-drv-sz" min="2" max="54" value="' + size + '">' +
          '</label>' +
          '<label style="display:grid;gap:3px;font-size:12px;color:var(--mut)">' +
            '<span>Прозрачность: <b id="vtt-drv-op-lbl" style="color:var(--cream)">100%</b></span>' +
            '<input type="range" id="vtt-drv-op" min="5" max="100" value="100">' +
          '</label>' +
        '</div>',
      onMount: function (ctx) {
        capsuleEl = ctx.capsuleEl;
        cardEl = ctx.cardEl;

        if (cardEl) cardEl.style.pointerEvents = "auto";
        document.querySelectorAll(".sub-card").forEach(function (sc) { sc.style.pointerEvents = "auto"; });

        if (hCol) {
          brushBarEl = document.createElement("div");
          brushBarEl.className = "h-capsule";
          brushBarEl.id = "vtt-brush-variants-bar";
          brushBarEl.style.cssText = "display:none;border-color:#a389a6;pointer-events:auto;";
          brushBarEl.innerHTML = variantsButtonsHtml;
          hCol.insertBefore(brushBarEl, cardEl || null);

          brushBarEl.querySelectorAll("[data-bvar]").forEach(function (b) {
            b.onclick = function () {
              brushVariant = b.dataset.bvar;
              tool = "pen";
              syncToolUi();
              activateDrawingMode();
            };
          });
        }

        capsuleEl.querySelectorAll("[data-dtool]").forEach(function (b) {
          b.onclick = function () {
            tool = b.dataset.dtool;
            syncToolUi();
            activateDrawingMode();
          };
        });

        const palBtn = capsuleEl.querySelector("#vtt-drv-pal-btn");
        if (palBtn && cardEl) {
          palBtn.onclick = function () {
            cardEl.classList.toggle("open");
          };
        }

        const undoBtn = capsuleEl.querySelector("#vtt-drv-undo");
        if (undoBtn) {
          undoBtn.onclick = function () {
            const sc = core.getScene();
            const myUid = core.getMyUid();
            const mine = Object.values(strokes)
              .filter(function (s) { return s && s.scene === sc.id && s.by === myUid; })
              .sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
            if (mine.length) {
              const last = mine[0];
              delete strokes[last.id];
              staticBgDirty = true;
              scheduleRedraw();
              core.setPluginPath("draw", "strokes/" + last.id, null);
            }
          };
        }

        const clrBtn = capsuleEl.querySelector("#vtt-drv-clr");
        if (clrBtn) {
          clrBtn.onclick = function () {
            const sc = core.getScene();
            const myUid = core.getMyUid();
            Object.values(strokes).forEach(function (s) {
              if (s && s.scene === sc.id && s.by === myUid) {
                delete strokes[s.id];
                core.setPluginPath("draw", "strokes/" + s.id, null);
              }
            });
            staticBgDirty = true;
            scheduleRedraw();
          };
        }

        if (cardEl) {
          const wheel = cardEl.querySelector("#vtt-color-wheel");
          drawColorWheel(wheel);

          let pickingWheel = false;
          const pickFromWheel = function (e) {
            const r = wheel.getBoundingClientRect();
            const radPx = r.width / 2;
            const dx = e.clientX - (r.left + radPx);
            const dy = e.clientY - (r.top + radPx);
            let deg = Math.atan2(dy, dx) * (180 / Math.PI);
            if (deg < 0) deg += 360;
            hue = Math.round(deg);
            sat = Math.min(1, Math.hypot(dx, dy) / radPx);
            if (val === 0) val = 0.85;
            if (tool === "eraser") tool = "pen";
            syncColorUi();
            syncToolUi();
            activateDrawingMode();
          };

          wheel.onpointerdown = function (e) {
            pickingWheel = true;
            pickFromWheel(e);
          };
          window.addEventListener("pointermove", function (e) {
            if (pickingWheel) pickFromWheel(e);
          });
          window.addEventListener("pointerup", function () {
            pickingWheel = false;
          });

          const valRng = cardEl.querySelector("#vtt-drv-val");
          if (valRng) {
            valRng.oninput = function () {
              val = Number(valRng.value) / 100;
              drawColorWheel(wheel);
              syncColorUi();
            };
          }

          const swWrap = cardEl.querySelector("#vtt-drv-swatches");
          SWATCHES.forEach(function (hex) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "swatch vtt-drv-sw";
            b.dataset.col = hex;
            b.style.background = hex;
            b.onclick = function () {
              const hsv = hexToHsv(hex);
              hue = hsv.h;
              sat = hsv.s;
              val = hsv.v;
              drawColorWheel(wheel);
              if (tool === "eraser") tool = "pen";
              syncColorUi();
              syncToolUi();
              activateDrawingMode();
            };
            swWrap.appendChild(b);
          });

          const szRng = cardEl.querySelector("#vtt-drv-sz");
          const szLbl = cardEl.querySelector("#vtt-drv-sz-lbl");
          if (szRng) {
            szRng.oninput = function () {
              size = Number(szRng.value) || 6;
              if (szLbl) szLbl.textContent = size + " px";
              updateCursor();
            };
          }

          const opRng = cardEl.querySelector("#vtt-drv-op");
          const opLbl = cardEl.querySelector("#vtt-drv-op-lbl");
          if (opRng) {
            opRng.oninput = function () {
              opacity = Math.max(0.05, Number(opRng.value) / 100);
              if (opLbl) opLbl.textContent = Math.round(opacity * 100) + "%";
              syncColorUi();
            };
          }

          syncColorUi();
        }
      },
      onToggle: function (isOpen) {
        if (isOpen) {
          syncToolUi();
          activateDrawingMode();
        } else {
          deactivateDrawingMode();
        }
      },
      onData: function (data) {
        strokes = (data && data.strokes && typeof data.strokes === "object") ? data.strokes : {};
        liveStrokes = (data && data.live && typeof data.live === "object") ? data.live : {};
        staticBgDirty = true;
        scheduleRedraw();
      },
      onSync: function () {
        staticBgDirty = true;
        scheduleRedraw();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initDrawPlugin);
  } else {
    initDrawPlugin();
  }
})();
