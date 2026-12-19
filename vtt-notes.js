(function () {
  "use strict";

  const PLUGIN_ID = "text_notes";
  const LOCAL_PAD_KEY = "vtt60_personal_pad";

  const NOTE_THEMES = [
    { id: "parchment", name: "Пергамент",  bg: "#efe6d5", fg: "#1c1916", brd: "#b3a794" },
    { id: "amber",     name: "Янтарь",     bg: "#d9a75c", fg: "#1c1916", brd: "#fff2d6" },
    { id: "dark",      name: "Тёмный",     bg: "#1c1916", fg: "#efe6d5", brd: "#756856" },
    { id: "teal",      name: "Изумруд",    bg: "#263d39", fg: "#e6fff9", brd: "#76a69e" },
    { id: "crimson",   name: "Бордо",      bg: "#4a2020", fg: "#ffece8", brd: "#d4836a" },
    { id: "clear",     name: "Прозрачный", bg: "transparent", fg: "#ffffff", brd: "transparent" }
  ];

  const S = {
    tool: "select",       // select | add_card | add_text
    themeId: "parchment",
    fontSize: 16,
    bold: false,
    shadow: true,
    gmOnly: false,
    snap: true,
    padOpen: false,
    padTab: "personal",   // personal | shared
    sharedText: "",
    notes: {},
    selectedId: null
  };

  let core = null;
  let layerEl = null;
  let padWidgetEl = null;
  let dragObj = null;
  let resizeObj = null;
  let eventsBound = false;
  let itemsObserver = null;
  let sharedSaveTimer = null;

  const nodes = new Map();
  const uid = (p) => (p || "nt_") + Math.random().toString(36).slice(2, 9);

  function getTheme(id) {
    return NOTE_THEMES.find((t) => t.id === id) || NOTE_THEMES[0];
  }

  // =========================================================================
  // 1. МАГНИТНОЕ ПРИЛИПАНИЕ К ОБЪЕКТАМ, СЕТКЕ И КРАЯМ СТОЛА
  // =========================================================================
  function getTargetBounds(targetId) {
    if (!targetId || !core) return null;
    const it = (core.getItems() || {})[targetId];
    if (!it) return null;

    const el = document.querySelector(`.vtt-item[data-id="${targetId}"]`);
    let x = it.x;
    let y = it.y;
    if (el && el.style.transform) {
      const m = /translate3d\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px/.exec(el.style.transform);
      if (m) {
        x = Number(m[1]);
        y = Number(m[2]);
      }
    }
    const w = (el && el.offsetWidth) || it.w || 60;
    const h = (el && el.offsetHeight) || it.h || 60;
    return { id: targetId, x, y, w, h };
  }

  function computeSnap(sx, sy, elW, elH) {
    if (!S.snap || !core) {
      return { x: Math.round(sx), y: Math.round(sy), targetId: null, rx: 0, ry: 0 };
    }

    const sc = core.getScene();
    const isGm = core.isGm();
    const items = Object.values(core.getItems() || {});
    const cx = sx + elW / 2;
    const cy = sy + elH / 2;

    let bestTarget = null;
    let bestDist = 36;
    let snapX = sx;
    let snapY = sy;

    for (const it of items) {
      if (!it || it.scene !== sc.id || (it.gmOnly && !isGm)) continue;
      const b = getTargetBounds(it.id);
      if (!b) continue;

      const anchors = [
        { ax: b.x + b.w / 2 - elW / 2, ay: b.y - elH - 4 },
        { ax: b.x + b.w / 2 - elW / 2, ay: b.y + b.h + 4 },
        { ax: b.x + b.w / 2 - elW / 2, ay: b.y + b.h / 2 - elH / 2 },
        { ax: b.x + b.w + 6,           ay: b.y + b.h / 2 - elH / 2 },
        { ax: b.x - elW - 6,           ay: b.y + b.h / 2 - elH / 2 }
      ];

      if (it.kind === "art" && cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) {
        bestTarget = b;
        snapX = sx;
        snapY = sy;
        bestDist = 0;
        break;
      }

      for (const a of anchors) {
        const d = Math.hypot(sx - a.ax, sy - a.ay);
        if (d < bestDist) {
          bestDist = d;
          bestTarget = b;
          snapX = a.ax;
          snapY = a.ay;
        }
      }
    }

    if (bestTarget) {
      return {
        x: Math.round(snapX),
        y: Math.round(snapY),
        targetId: bestTarget.id,
        rx: Number(((snapX - bestTarget.x) / Math.max(1, bestTarget.w)).toFixed(4)),
        ry: Number(((snapY - bestTarget.y) / Math.max(1, bestTarget.h)).toFixed(4))
      };
    }

    let gx = sx;
    let gy = sy;
    const step = Math.max(20, Number(sc.grid) || 60);
    const snapGx = Math.round(sx / step) * step;
    const snapGy = Math.round(sy / step) * step;
    if (Math.abs(sx - snapGx) < 10) gx = snapGx;
    if (Math.abs(sy - snapGy) < 10) gy = snapGy;

    if (Math.abs(gx) < 14) gx = 0;
    if (Math.abs(gy) < 14) gy = 0;
    if (Math.abs(gx + elW - sc.w) < 14) gx = sc.w - elW;
    if (Math.abs(gy + elH - sc.h) < 14) gy = sc.h - elH;

    return { x: Math.round(gx), y: Math.round(gy), targetId: null, rx: 0, ry: 0 };
  }

  // =========================================================================
  // 2. РЕНДЕР, УДОБНОЕ ПЕРЕТАСКИВАНИЕ И УДАЛЕНИЕ ЗАМЕТОК
  // =========================================================================
  function ensureStageLayer() {
    if (!core) return null;
    if (!layerEl) {
      const stage = core.getStageEl();
      if (!stage) return null;
      layerEl = document.createElement("div");
      layerEl.id = "vtt-notes-layer";
      layerEl.style.cssText = "position:absolute;inset:0;z-index:7;pointer-events:none;";
      stage.appendChild(layerEl);
    }
    return layerEl;
  }

  function canEdit(nt) {
    if (!nt || !core) return false;
    if (core.isGm()) return true;
    return !nt.gmOnly;
  }

  function deleteNoteById(id) {
    if (!id) return;
    if (S.selectedId === id) S.selectedId = null;
    delete S.notes[id];
    const el = nodes.get(id);
    if (el) {
      el.remove();
      nodes.delete(id);
    }
    core?.setPluginPath(PLUGIN_ID, `notes/${id}`, null);
    syncCardWithSelected();
  }

  function focusEditableAtEnd(el) {
    if (!el) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function renderNotes() {
    if (!core) return;
    const container = ensureStageLayer();
    if (!container) return;

    const sc = core.getScene();
    const isGm = core.isGm();
    const visible = new Set();

    Object.values(S.notes || {}).forEach((nt) => {
      if (!nt || nt.scene !== sc.id) return;
      if (nt.gmOnly && !isGm) return;
      visible.add(nt.id);

      const isPlain = nt.kind === "text";
      let el = nodes.get(nt.id);

      if (el && el.dataset.kind !== (isPlain ? "text" : "card")) {
        el.remove();
        nodes.delete(nt.id);
        el = null;
      }

      if (!el) {
        el = document.createElement("div");
        el.className = "vtt-note-node";
        el.dataset.id = nt.id;
        el.dataset.kind = isPlain ? "text" : "card";

        if (isPlain) {
          el.style.cssText =
            "position:absolute;left:0;top:0;pointer-events:auto;display:inline-flex;align-items:center;" +
            "padding:4px 8px;border-radius:8px;min-width:34px;min-height:26px;cursor:grab;user-select:none;";
          el.innerHTML =
            '<div class="vtt-nt-plain" contenteditable="false" spellcheck="false" ' +
              'style="outline:none;white-space:pre-wrap;word-break:break-word;min-width:20px;line-height:1.25;pointer-events:none;"></div>' +
            '<button type="button" class="vtt-nt-del" title="Удалить" ' +
              'style="display:none;margin-left:6px;padding:1px 5px;height:18px;font-size:10px;border-radius:4px;background:#c95b4b;color:#fff;border:none;flex-shrink:0;cursor:pointer">✕</button>';
        } else {
          el.style.cssText =
            "position:absolute;left:0;top:0;pointer-events:auto;border-radius:12px;" +
            "box-shadow:0 8px 22px rgba(0,0,0,0.5);display:flex;flex-direction:column;cursor:grab;";
          el.innerHTML =
            '<div class="vtt-nt-hdr" style="height:26px;padding:0 6px;display:flex;align-items:center;gap:4px;cursor:grab;border-bottom:1px solid rgba(128,128,128,0.28);border-radius:10px 10px 0 0;">' +
              '<span class="vtt-nt-ico" style="font-size:11px;flex-shrink:0">📝</span>' +
              '<input type="text" class="vtt-nt-title" maxlength="36" placeholder="Название..." style="flex:1;min-width:0;border:none;outline:none;background:transparent;color:inherit;font-weight:700;font-size:11.5px;padding:1px 3px;border-radius:4px;">' +
              '<button type="button" class="vtt-nt-del" title="Удалить" style="padding:0 4px;font-size:11px;border:none;background:transparent;color:inherit;flex-shrink:0;cursor:pointer">🗑</button>' +
            '</div>' +
            '<textarea class="vtt-nt-ta" placeholder="Двойной клик для ввода..." style="flex:1;width:100%;height:100%;resize:none;border:none;outline:none;background:transparent;color:inherit;padding:8px 10px;font-family:inherit;line-height:1.35;border-radius:0 0 10px 10px;cursor:grab;"></textarea>' +
            '<div class="vtt-nt-rsz" style="position:absolute;right:-6px;bottom:-6px;width:15px;height:15px;border-radius:50%;background:#d9a75c;border:2px solid #171512;cursor:nwse-resize;display:none;"></div>';
        }

        bindNoteEvents(el, nt.id);
        container.appendChild(el);
        nodes.set(nt.id, el);
      }

      const th = getTheme(nt.themeId);
      const isSel = nt.id === S.selectedId;
      const editable = canEdit(nt);

      if (!dragObj || dragObj.id !== nt.id) {
        let px = nt.x;
        let py = nt.y;
        if (nt.targetId) {
          const tb = getTargetBounds(nt.targetId);
          if (tb) {
            px = Math.round(tb.x + (nt.rx || 0) * tb.w);
            py = Math.round(tb.y + (nt.ry || 0) * tb.h);
          }
        }
        el.style.transform = `translate3d(${px}px, ${py}px, 0)`;
      }

      el.style.opacity = nt.gmOnly ? "0.78" : "1";

      if (isPlain) {
        const plainDiv = el.querySelector(".vtt-nt-plain");
        const delBtn = el.querySelector(".vtt-nt-del");
        const isEditing = plainDiv.getAttribute("contenteditable") === "true";

        el.style.background = th.id === "clear" ? "transparent" : th.bg;
        el.style.color = th.id === "clear" ? (nt.color || "#ffffff") : th.fg;
        el.style.border = isSel
          ? "1.5px dashed #ffd27d"
          : (th.id === "clear" ? "none" : `1.5px solid ${th.brd}`);
        el.style.fontSize = `${nt.fontSize || 22}px`;
        el.style.fontWeight = nt.bold ? "700" : "400";
        el.style.textShadow = nt.shadow !== false
          ? "0 2px 4px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.95)"
          : "none";
        el.style.cursor = isEditing ? "text" : "grab";

        delBtn.style.display = (isSel && (editable || isGm)) ? "inline-block" : "none";

        if (!isEditing && plainDiv.innerText !== (nt.text || "")) {
          plainDiv.innerText = nt.text || "";
        }
      } else {
        if (!resizeObj || resizeObj.id !== nt.id) {
          el.style.width = `${nt.w || 250}px`;
          el.style.height = `${nt.h || 145}px`;
        }
        el.style.background = th.id === "clear" ? "rgba(23,21,18,0.55)" : th.bg;
        el.style.color = th.id === "clear" ? (nt.color || "#ffffff") : th.fg;
        el.style.border = isSel
          ? "2.5px dashed #ffd27d"
          : `2px solid ${th.id === "clear" ? "rgba(239,230,213,0.45)" : th.brd}`;

        const ico = el.querySelector(".vtt-nt-ico");
        const titleInp = el.querySelector(".vtt-nt-title");
        const delBtn = el.querySelector(".vtt-nt-del");
        const ta = el.querySelector(".vtt-nt-ta");
        const rsz = el.querySelector(".vtt-nt-rsz");

        ico.textContent = nt.gmOnly ? "🕵️" : (nt.targetId ? "🧲" : "📝");
        titleInp.readOnly = !editable;
        if (document.activeElement !== titleInp && titleInp.value !== (nt.title || "")) {
          titleInp.value = nt.title || "";
        }

        delBtn.style.display = (editable || isGm) ? "inline-block" : "none";
        rsz.style.display = isSel && editable ? "block" : "none";

        ta.style.fontSize = `${nt.fontSize || 15}px`;
        ta.style.fontWeight = nt.bold ? "700" : "400";
        ta.readOnly = !editable;

        if (document.activeElement !== ta && ta.value !== (nt.text || "")) {
          ta.value = nt.text || "";
        }
      }
    });

    nodes.forEach((el, id) => {
      if (!visible.has(id)) {
        el.remove();
        nodes.delete(id);
      }
    });
  }

  function startNoteDrag(e, id, allowClickEdit) {
    const nt = S.notes[id];
    if (!nt || !canEdit(nt) || e.button !== 0) return;

    const pt = core.screenToStage(e.clientX, e.clientY);
    let curX = nt.x;
    let curY = nt.y;
    if (nt.targetId) {
      const tb = getTargetBounds(nt.targetId);
      if (tb) {
        curX = tb.x + (nt.rx || 0) * tb.w;
        curY = tb.y + (nt.ry || 0) * tb.h;
      }
    }

    dragObj = {
      id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      ox: pt.x - curX,
      oy: pt.y - curY,
      moved: false,
      allowClickEdit: !!allowClickEdit,
      snapRes: { x: curX, y: curY, targetId: nt.targetId || null, rx: nt.rx || 0, ry: nt.ry || 0 }
    };
  }

  function bindNoteEvents(el, id) {
    const delBtn = el.querySelector(".vtt-nt-del");

    if (delBtn) {
      delBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        e.preventDefault();
      });
      delBtn.onclick = (e) => {
        e.stopPropagation();
        deleteNoteById(id);
      };
    }

    const plainDiv = el.querySelector(".vtt-nt-plain");
    if (plainDiv) {
      const enablePlainEdit = () => {
        const nt = S.notes[id];
        if (!nt || !canEdit(nt)) return;
        plainDiv.setAttribute("contenteditable", "true");
        plainDiv.style.pointerEvents = "auto";
        plainDiv.style.userSelect = "text";
        el.style.cursor = "text";
        focusEditableAtEnd(plainDiv);
      };

      const disablePlainEdit = () => {
        plainDiv.setAttribute("contenteditable", "false");
        plainDiv.style.pointerEvents = "none";
        plainDiv.style.userSelect = "none";
        el.style.cursor = "grab";
      };

      el.addEventListener("pointerdown", (e) => {
        if (e.target === delBtn) return;
        e.stopPropagation();
        S.selectedId = id;
        syncCardWithSelected();
        renderNotes();

        if (plainDiv.getAttribute("contenteditable") === "true") return;
        startNoteDrag(e, id, true);
      });

      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        enablePlainEdit();
      });

      let tTimer = null;
      plainDiv.addEventListener("input", () => {
        const nt = S.notes[id];
        if (!nt || !canEdit(nt)) return;
        nt.text = plainDiv.innerText;
        clearTimeout(tTimer);
        tTimer = setTimeout(() => {
          core?.setPluginPath(PLUGIN_ID, `notes/${id}/text`, plainDiv.innerText);
        }, 160);
      });

      plainDiv.addEventListener("keydown", (e) => {
        if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          plainDiv.blur();
        }
      });

      plainDiv.addEventListener("blur", () => {
        disablePlainEdit();
        const nt = S.notes[id];
        if (nt && (!nt.text || !nt.text.trim())) {
          deleteNoteById(id);
        } else {
          renderNotes();
        }
      });
      return;
    }

    const hdr = el.querySelector(".vtt-nt-hdr");
    const titleInp = el.querySelector(".vtt-nt-title");
    const ta = el.querySelector(".vtt-nt-ta");
    const rsz = el.querySelector(".vtt-nt-rsz");

    el.addEventListener("pointerdown", (e) => {
      if (e.target === delBtn) return;
      e.stopPropagation();
      S.selectedId = id;
      syncCardWithSelected();
      renderNotes();
    });

    titleInp.addEventListener("pointerdown", (e) => e.stopPropagation());
    let titleTimer = null;
    titleInp.addEventListener("input", () => {
      const nt = S.notes[id];
      if (!nt || !canEdit(nt)) return;
      nt.title = titleInp.value;
      clearTimeout(titleTimer);
      titleTimer = setTimeout(() => {
        core?.setPluginPath(PLUGIN_ID, `notes/${id}/title`, titleInp.value);
      }, 180);
    });

    // Перетаскивание карточки за шапку
    hdr.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target === titleInp || e.target === delBtn) return;
      e.stopPropagation();
      startNoteDrag(e, id, false);
    });

    // Перетаскивание карточки за тело (пока не включён ввод текста двойным кликом)
    ta.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || document.activeElement === ta) return;
      e.preventDefault();
      e.stopPropagation();
      startNoteDrag(e, id, false);
    });

    ta.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      const nt = S.notes[id];
      if (!nt || !canEdit(nt)) return;
      ta.style.cursor = "text";
      ta.focus();
    });

    ta.addEventListener("blur", () => {
      ta.style.cursor = "grab";
    });

    rsz.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const nt = S.notes[id];
      if (!nt || !canEdit(nt)) return;
      e.stopPropagation();
      const pt = core.screenToStage(e.clientX, e.clientY);
      resizeObj = {
        id,
        sx: pt.x,
        sy: pt.y,
        ow: nt.w || 250,
        oh: nt.h || 145,
        cw: nt.w || 250,
        ch: nt.h || 145
      };
    });

    let typeTimer = null;
    ta.addEventListener("input", () => {
      const nt = S.notes[id];
      if (!nt || !canEdit(nt)) return;
      nt.text = ta.value;
      clearTimeout(typeTimer);
      typeTimer = setTimeout(() => {
        core?.setPluginPath(PLUGIN_ID, `notes/${id}/text`, ta.value);
      }, 180);
    });
  }

  function createNoteAt(sx, sy, kind, title, text) {
    if (!core) return;
    const sc = core.getScene();
    const id = uid("nt_");
    const isPlain = kind === "text";
    const snapped = computeSnap(sx, sy, isPlain ? 90 : 250, isPlain ? 28 : 145);

    const note = {
      id,
      scene: sc.id,
      kind: isPlain ? "text" : "card",
      x: snapped.x,
      y: snapped.y,
      w: 250,
      h: 145,
      targetId: snapped.targetId,
      rx: snapped.rx,
      ry: snapped.ry,
      title: title !== undefined ? title : (core.getNick() || "Заметка"),
      text: text || "",
      themeId: isPlain ? "clear" : S.themeId,
      color: "#ffffff",
      fontSize: isPlain ? Math.max(18, S.fontSize) : S.fontSize,
      bold: isPlain ? true : S.bold,
      shadow: S.shadow,
      gmOnly: core.isGm() ? S.gmOnly : false,
      by: core.getMyUid(),
      ts: Date.now()
    };

    S.notes[id] = note;
    S.selectedId = id;
    renderNotes();
    syncCardWithSelected();
    core.setPluginPath(PLUGIN_ID, `notes/${id}`, note);

    setTimeout(() => {
      const el = nodes.get(id);
      if (!el) return;
      if (isPlain) {
        const plainDiv = el.querySelector(".vtt-nt-plain");
        if (plainDiv) {
          plainDiv.setAttribute("contenteditable", "true");
          plainDiv.style.pointerEvents = "auto";
          plainDiv.style.userSelect = "text";
          el.style.cursor = "text";
          plainDiv.focus();
        }
      } else {
        const ta = el.querySelector(".vtt-nt-ta");
        if (ta) {
          ta.style.cursor = "text";
          ta.focus();
        }
      }
    }, 25);
  }

  // =========================================================================
  // 3. ПЛАВАЮЩИЙ ВИДЖЕТ БЛОКНОТА (ЛИЧНЫЙ + ОБЩИЙ) В ЛЕВОМ НИЖНЕМ УГЛУ
  // =========================================================================
  function ensureFloatingPadWidget() {
    if (padWidgetEl) return;
    padWidgetEl = document.createElement("div");
    padWidgetEl.id = "vtt-pad-widget";
    padWidgetEl.style.cssText =
      "position:fixed;left:14px;bottom:14px;z-index:795;display:flex;flex-direction:column;align-items:flex-start;gap:6px;pointer-events:none;";

    padWidgetEl.innerHTML =
      '<div id="vtt-pad-box" style="pointer-events:auto;display:none;width:305px;background:rgba(44,40,35,0.97);border:2px solid #76a69e;border-radius:16px;padding:10px;box-shadow:0 12px 30px rgba(0,0,0,0.6);flex-direction:column;gap:7px;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:5px;border-bottom:1px solid #52493d;padding-bottom:6px">' +
          '<div style="display:flex;gap:4px;flex:1">' +
            '<button type="button" class="vtt-ptab" data-ptab="personal" style="flex:1;padding:4px 6px;font-size:11px;background:#76a69e;color:#171d1c">🔒 Личный</button>' +
            '<button type="button" class="vtt-ptab" data-ptab="shared" style="flex:1;padding:4px 6px;font-size:11px">🌐 Общий</button>' +
          '</div>' +
          '<button type="button" id="vtt-pad-to-stage" title="Вынести текст карточкой на стол" style="padding:4px 7px;font-size:11px;background:#d9a75c;color:#1c1a17">📌 На стол</button>' +
          '<button type="button" id="vtt-pad-x" style="padding:4px 7px;font-size:11px">✕</button>' +
        '</div>' +
        '<textarea id="vtt-pad-ta" rows="6" placeholder="Ваши личные записи (видны только вам)..." style="resize:vertical;min-height:110px;max-height:260px;font-size:12.5px;line-height:1.4;background:#1c1916;color:#efe6d5;border:1.5px solid #756856;border-radius:10px;padding:8px"></textarea>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:#b3a794">' +
          '<span id="vtt-pad-stat">Хранится локально у вас</span>' +
          '<button type="button" id="vtt-pad-clr" style="padding:2px 7px;font-size:10.5px">Очистить</button>' +
        '</div>' +
      '</div>' +
      '<button type="button" id="vtt-pad-toggle" class="cap-circle" style="pointer-events:auto;box-shadow:0 8px 20px rgba(0,0,0,0.55);border-color:#76a69e" title="Личный и общий блокнот">📝</button>';

    document.body.appendChild(padWidgetEl);

    const box = document.getElementById("vtt-pad-box");
    const ta = document.getElementById("vtt-pad-ta");
    const stat = document.getElementById("vtt-pad-stat");

    const switchPadTab = (tab) => {
      S.padTab = tab;
      const isPers = tab === "personal";
      padWidgetEl.querySelectorAll(".vtt-ptab").forEach((b) => {
        const active = b.dataset.ptab === tab;
        b.style.background = active ? "#76a69e" : "";
        b.style.color = active ? "#171d1c" : "";
      });
      if (isPers) {
        ta.value = localStorage.getItem(LOCAL_PAD_KEY) || "";
        ta.placeholder = "Ваши личные записи (видны только вам)...";
        stat.textContent = "Хранится локально только у вас";
      } else {
        ta.value = S.sharedText || "";
        ta.placeholder = "Общие заметки комнаты (видят все игроки)...";
        stat.textContent = "Синхронизировано с комнатой";
      }
    };

    padWidgetEl.querySelectorAll(".vtt-ptab").forEach((b) => {
      b.onclick = () => {
        switchPadTab(b.dataset.ptab);
        ta.focus();
      };
    });

    document.getElementById("vtt-pad-toggle").onclick = () => {
      S.padOpen = !S.padOpen;
      box.style.display = S.padOpen ? "flex" : "none";
      if (S.padOpen) {
        switchPadTab(S.padTab);
        ta.focus();
      }
    };

    document.getElementById("vtt-pad-x").onclick = () => {
      S.padOpen = false;
      box.style.display = "none";
    };

    ta.addEventListener("input", () => {
      if (S.padTab === "personal") {
        localStorage.setItem(LOCAL_PAD_KEY, ta.value);
        stat.textContent = "Сохранено локально";
      } else {
        S.sharedText = ta.value;
        stat.textContent = "Сохранение...";
        clearTimeout(sharedSaveTimer);
        sharedSaveTimer = setTimeout(() => {
          core?.setPluginPath(PLUGIN_ID, "sharedPad", ta.value);
          stat.textContent = "Синхронизировано с комнатой";
        }, 220);
      }
    });

    document.getElementById("vtt-pad-to-stage").onclick = () => {
      if (!core) return;
      const vp = core.getViewportEl()?.getBoundingClientRect();
      const pt = vp
        ? core.screenToStage(vp.left + vp.width / 2, vp.top + vp.height / 2)
        : { x: 400, y: 300 };
      const title = S.padTab === "personal" ? (core.getNick() || "Заметка") : "Общая заметка";
      createNoteAt(pt.x - 125, pt.y - 70, "card", title, ta.value);
    };

    document.getElementById("vtt-pad-clr").onclick = () => {
      ta.value = "";
      if (S.padTab === "personal") {
        localStorage.removeItem(LOCAL_PAD_KEY);
      } else {
        S.sharedText = "";
        core?.setPluginPath(PLUGIN_ID, "sharedPad", "");
      }
    };

    switchPadTab("personal");
  }

  // =========================================================================
  // 4. ГЛОБАЛЬНЫЕ СОБЫТИЯ МЫШИ, КЛАВИШИ DELETE И СЛЕЖЕНИЕ ЗА ТОКЕНАМИ
  // =========================================================================
  function bindGlobalEvents() {
    if (eventsBound) return;
    eventsBound = true;

    window.addEventListener("pointermove", (e) => {
      if (!core) return;
      if (dragObj) {
        if (!dragObj.moved && Math.hypot(e.clientX - dragObj.startClientX, e.clientY - dragObj.startClientY) < 4) {
          return;
        }
        dragObj.moved = true;

        const pt = core.screenToStage(e.clientX, e.clientY);
        const rawX = pt.x - dragObj.ox;
        const rawY = pt.y - dragObj.oy;

        const el = nodes.get(dragObj.id);
        const elW = el ? el.offsetWidth : 80;
        const elH = el ? el.offsetHeight : 30;
        const sn = computeSnap(rawX, rawY, elW, elH);
        dragObj.snapRes = sn;

        if (el) {
          el.style.cursor = "grabbing";
          el.style.transform = `translate3d(${sn.x}px, ${sn.y}px, 0)`;
          el.style.outline = sn.targetId ? "2px solid #76a69e" : "1.5px dashed #ffd27d";
        }
      } else if (resizeObj) {
        const pt = core.screenToStage(e.clientX, e.clientY);
        resizeObj.cw = Math.max(140, Math.round(resizeObj.ow + (pt.x - resizeObj.sx)));
        resizeObj.ch = Math.max(75, Math.round(resizeObj.oh + (pt.y - resizeObj.sy)));
        const el = nodes.get(resizeObj.id);
        if (el) {
          el.style.width = `${resizeObj.cw}px`;
          el.style.height = `${resizeObj.ch}px`;
        }
      }
    });

    window.addEventListener("pointerup", () => {
      if (dragObj) {
        const d = dragObj;
        dragObj = null;
        const el = nodes.get(d.id);
        if (el) el.style.cursor = "grab";

        if (!d.moved) {
          return;
        }

        if (S.notes[d.id] && d.snapRes) {
          const patch = {
            x: d.snapRes.x,
            y: d.snapRes.y,
            targetId: d.snapRes.targetId,
            rx: d.snapRes.rx,
            ry: d.snapRes.ry
          };
          Object.assign(S.notes[d.id], patch);
          renderNotes();
          core?.updatePluginPath(PLUGIN_ID, `notes/${d.id}`, patch);
        }
      }

      if (resizeObj) {
        const r = resizeObj;
        resizeObj = null;
        if (S.notes[r.id]) {
          S.notes[r.id].w = r.cw;
          S.notes[r.id].h = r.ch;
          core?.updatePluginPath(PLUGIN_ID, `notes/${r.id}`, { w: r.cw, h: r.ch });
        }
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key !== "Delete") return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;
      if (S.selectedId && S.notes[S.selectedId] && (canEdit(S.notes[S.selectedId]) || core?.isGm())) {
        e.preventDefault();
        deleteNoteById(S.selectedId);
      }
    });

    const itemsLayer = document.getElementById("items-layer");
    if (itemsLayer && !itemsObserver) {
      itemsObserver = new MutationObserver(() => {
        if (Object.values(S.notes).some((n) => n && n.targetId)) {
          renderNotes();
        }
      });
      itemsObserver.observe(itemsLayer, { attributes: true, subtree: true, attributeFilter: ["style"] });
    }
  }

  // =========================================================================
  // 5. КАРТОЧКА НАСТРОЕК ОФОРМЛЕНИЯ И МАГНИТА
  // =========================================================================
  const CARD_HTML =
    '<div class="bbl-hdr"><b>📝 Стиль заметок и текста</b><button type="button" class="sub-x" style="padding:2px 7px;font-size:11px">✕</button></div>' +
    '<div class="bbl-sec">' +
      '<div class="bbl-lbl">Цвет фона / прозрачность</div>' +
      '<div id="vn-themes" style="display:flex;gap:6px;flex-wrap:wrap"></div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px">' +
        '<span style="color:#b3a794">Цвет букв (для прозрачного):</span>' +
        '<input type="color" id="vn-txt-col" value="#ffffff" style="width:42px;height:22px;padding:1px">' +
      '</div>' +
      '<label style="display:grid;gap:3px;font-size:11.5px;color:#b3a794">' +
        '<span>Размер шрифта: <b id="vn-fsz-lbl" style="color:#efe6d5">16 px</b></span>' +
        '<input type="range" id="vn-fsz-rng" min="11" max="64" value="16">' +
      '</label>' +
      '<label class="chk-row"><input type="checkbox" id="vn-chk-bold"> Полужирный шрифт</label>' +
      '<label class="chk-row"><input type="checkbox" id="vn-chk-shadow" checked> Тень букв (на прозрачном фоне)</label>' +
      '<label class="chk-row"><input type="checkbox" id="vn-chk-snap" checked> 🧲 Прилипать к объектам и сетке</label>' +
      '<label class="chk-row" id="vn-gm-row"><input type="checkbox" id="vn-chk-gmonly"> 🕵️ Видно только ГМ-у</label>' +
      '<button type="button" class="btn-d" id="vn-del-sel" style="display:none;padding:5px;font-size:11.5px;margin-top:2px">🗑 Удалить выбранное поле</button>' +
    '</div>';

  function syncCardWithSelected() {
    const nt = S.selectedId ? S.notes[S.selectedId] : null;
    const delBtn = document.getElementById("vn-del-sel");
    if (delBtn) delBtn.style.display = nt && (canEdit(nt) || core?.isGm()) ? "block" : "none";
    if (!nt) return;

    S.themeId = nt.themeId || "parchment";
    S.fontSize = nt.fontSize || 16;
    S.bold = !!nt.bold;
    S.shadow = nt.shadow !== false;
    S.gmOnly = !!nt.gmOnly;

    const fRng = document.getElementById("vn-fsz-rng");
    const fLbl = document.getElementById("vn-fsz-lbl");
    const cCol = document.getElementById("vn-txt-col");
    if (fRng) fRng.value = String(S.fontSize);
    if (fLbl) fLbl.textContent = `${S.fontSize} px`;
    if (cCol && nt.color) cCol.value = nt.color;
    if (document.getElementById("vn-chk-bold")) document.getElementById("vn-chk-bold").checked = S.bold;
    if (document.getElementById("vn-chk-shadow")) document.getElementById("vn-chk-shadow").checked = S.shadow;
    if (document.getElementById("vn-chk-gmonly")) document.getElementById("vn-chk-gmonly").checked = S.gmOnly;

    document.querySelectorAll("#vn-themes .swatch").forEach((b) => {
      b.classList.toggle("on", b.dataset.tid === S.themeId);
    });
  }

  function applyStylePatch(patch) {
    Object.assign(S, patch);
    if (S.selectedId && S.notes[S.selectedId] && (canEdit(S.notes[S.selectedId]) || core?.isGm())) {
      Object.assign(S.notes[S.selectedId], patch);
      renderNotes();
      core?.updatePluginPath(PLUGIN_ID, `notes/${S.selectedId}`, patch);
    }
  }

  function bindCard(card) {
    if (!card || !core) return;
    const gmRow = document.getElementById("vn-gm-row");
    if (gmRow) gmRow.style.display = core.isGm() ? "flex" : "none";

    const thWrap = document.getElementById("vn-themes");
    thWrap.innerHTML = "";
    NOTE_THEMES.forEach((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch" + (t.id === S.themeId ? " on" : "");
      b.dataset.tid = t.id;
      b.title = t.name;
      b.style.cssText = t.id === "clear"
        ? "width:22px;height:22px;background:repeating-conic-gradient(#52493d 0% 25%, #23201d 0% 50%) 50% / 8px 8px;border-color:#efe6d5;"
        : `width:22px;height:22px;background:${t.bg};border-color:${t.brd};`;
      b.onclick = () => {
        thWrap.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", x === b));
        applyStylePatch({ themeId: t.id });
      };
      thWrap.appendChild(b);
    });

    const cCol = document.getElementById("vn-txt-col");
    cCol.oninput = () => applyStylePatch({ color: cCol.value });

    const fRng = document.getElementById("vn-fsz-rng");
    const fLbl = document.getElementById("vn-fsz-lbl");
    fRng.value = String(S.fontSize);
    fLbl.textContent = `${S.fontSize} px`;
    fRng.oninput = () => {
      const v = Number(fRng.value) || 16;
      fLbl.textContent = `${v} px`;
      applyStylePatch({ fontSize: v });
    };

    document.getElementById("vn-chk-bold").onchange = (e) => applyStylePatch({ bold: e.target.checked });
    document.getElementById("vn-chk-shadow").onchange = (e) => applyStylePatch({ shadow: e.target.checked });
    document.getElementById("vn-chk-snap").onchange = (e) => { S.snap = e.target.checked; };
    document.getElementById("vn-chk-gmonly").onchange = (e) => applyStylePatch({ gmOnly: e.target.checked });

    document.getElementById("vn-del-sel").onclick = () => {
      if (S.selectedId) deleteNoteById(S.selectedId);
    };
    syncCardWithSelected();
  }

  // =========================================================================
  // 6. РЕГИСТРАЦИЯ В VTT_CORE
  // =========================================================================
  const toolHandlers = {
    onPointerDown(e, sx, sy) {
      if (e.button !== 0) return;
      if (S.tool === "add_card" || S.tool === "add_text") {
        const kind = S.tool === "add_text" ? "text" : "card";
        createNoteAt(sx - (kind === "card" ? 125 : 20), sy - (kind === "card" ? 70 : 12), kind);
        S.tool = "select";
        document.querySelectorAll("[data-vntool]").forEach((b) => {
          b.classList.toggle("active", b.dataset.vntool === "select");
        });
        const vp = core?.getViewportEl();
        if (vp) vp.style.cursor = "";
      } else if (S.selectedId) {
        S.selectedId = null;
        syncCardWithSelected();
        renderNotes();
      }
    }
  };

  const pluginDef = {
    id: PLUGIN_ID,
    icon: "📝",
    title: "Заметки и липнущий текст",
    accent: "var(--teal)",
    buttonsHtml:
      '<button type="button" class="cap-circle active" data-vntool="select" title="Выбор и перетаскивание">👆</button>' +
      '<button type="button" class="cap-circle" data-vntool="add_text" title="Липнущий текст без рамки (клик по карте)">🔤</button>' +
      '<button type="button" class="cap-circle" data-vntool="add_card" title="Карточка-стикер с заголовком (клик по карте)">🗒️</button>' +
      '<button type="button" class="cap-circle" id="vn-open-card" title="Стиль и настройки">⚙️</button>',
    cardHtml: CARD_HTML,

    onMount({ capsuleEl: cap, cardEl: card }) {
      ensureFloatingPadWidget();
      bindGlobalEvents();

      cap.querySelectorAll("[data-vntool]").forEach((b) => {
        b.onclick = () => {
          S.tool = b.dataset.vntool;
          cap.querySelectorAll("[data-vntool]").forEach((x) => x.classList.toggle("active", x === b));
          const vp = core?.getViewportEl();
          if (vp) vp.style.cursor = (S.tool === "add_text" || S.tool === "add_card") ? "text" : "";
        };
      });

      document.getElementById("vn-open-card").onclick = () => {
        if (card && card.classList.toggle("open")) bindCard(card);
      };

      if (card) {
        card.classList.add("open");
        bindCard(card);
      }
    },

    onToggle(active) {
      ensureFloatingPadWidget();
      if (active) {
        core?.setPluginTool(toolHandlers);
      } else {
        S.tool = "select";
        const vp = core?.getViewportEl();
        if (vp) vp.style.cursor = "";
      }
    },

    onData(data) {
      const d = data || {};
      S.notes = d.notes || {};
      if (typeof d.sharedPad === "string" && d.sharedPad !== S.sharedText) {
        S.sharedText = d.sharedPad;
        const ta = document.getElementById("vtt-pad-ta");
        if (ta && S.padTab === "shared" && document.activeElement !== ta) {
          ta.value = d.sharedPad;
        }
      }
      renderNotes();
    },

    onSync() {
      ensureFloatingPadWidget();
      bindGlobalEvents();
      renderNotes();
    }
  };

  function boot() {
    if (window.VTT_CORE?.registerPlugin) {
      core = window.VTT_CORE;
      core.on("ready", () => {
        ensureFloatingPadWidget();
        bindGlobalEvents();
        renderNotes();
      });
      core.registerPlugin(pluginDef);
    } else {
      (window.VTT_PLUGINS = window.VTT_PLUGINS || []).push(pluginDef);
    }
  }

  boot();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
})();
