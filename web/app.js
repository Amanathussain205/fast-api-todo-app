/* =========================================================
   Todo — web frontend for the FastAPI Todo API
   No build step, no dependencies.
   ========================================================= */
(() => {
  "use strict";

  // ---------------------------------------------------------
  // Settings
  // ---------------------------------------------------------

  const DEFAULT_API = "http://127.0.0.1:8000";
  const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
  const MAX_TITLE = 100;

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : v; }
      catch { return fallback; }
    },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
  };

  // If this page is served by the API itself (http://host/app/), talk to that host.
  function defaultApiBase() {
    if (location.protocol.startsWith("http") && location.pathname.startsWith("/app")) {
      return location.origin;
    }
    return DEFAULT_API;
  }

  let API = store.get("todo.api", defaultApiBase()).replace(/\/+$/, "");

  // ---------------------------------------------------------
  // Account (token saved by login.html)
  // ---------------------------------------------------------

  const TOKEN_KEY = "todo.token";
  const USER_KEY = "todo.user";

  function readUser() {
    try { return JSON.parse(store.get(USER_KEY, "null")); } catch { return null; }
  }
  let user = readUser();

  function logout({ expired = false } = {}) {
    try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* ignore */ }
    location.replace(expired ? "login.html?expired=1" : "login.html");
  }

  // ---------------------------------------------------------
  // State
  // ---------------------------------------------------------

  const state = {
    todos: [],
    loaded: false,
    error: null,
    filter: store.get("todo.filter", "all"),
    sort: store.get("todo.sort", "newest"),
    query: "",
    pendingFile: null,
    editing: null,
  };

  // ---------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(node.dataset, v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  const ICON = {
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    clip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>',
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  };

  // ---------------------------------------------------------
  // API
  // ---------------------------------------------------------

  class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }

  async function api(path, { method = "GET", form } = {}) {
    let res;
    try {
      const token = store.get(TOKEN_KEY, "");
      res = await fetch(API + path, {
        method, body: form,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch {
      setConnection("offline");
      throw new ApiError(`Can't reach the API at ${API}.`, 0);
    }
    setConnection("online");
    if (res.status === 401) {
      logout({ expired: true });
      throw new ApiError("Please log in again.", 401);
    }
    let body = null;
    const text = await res.text();
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    if (!res.ok) {
      const detail = body && body.detail;
      const msg = typeof detail === "string" ? detail
        : Array.isArray(detail) ? detail.map(d => d.msg).join("; ")
        : `Request failed (HTTP ${res.status}).`;
      throw new ApiError(msg, res.status);
    }
    return body;
  }

  const Todos = {
    list: () => api("/todos"),
    create(title, file) {
      const f = new FormData();
      f.append("title", title);
      if (file) f.append("file", file);
      return api("/todos", { method: "POST", form: f });
    },
    update(id, { title, completed, file, removeFile } = {}) {
      const f = new FormData();
      if (title != null) f.append("title", title);
      if (completed != null) f.append("completed", String(completed));
      if (file) f.append("file", file);
      if (removeFile) f.append("remove_file", "true");
      return api(`/todos/${id}`, { method: "PUT", form: f });
    },
    remove: id => api(`/todos/${id}`, { method: "DELETE" }),
    removeAll: () => api("/todos", { method: "DELETE" }),
  };

  function fileUrl(path) {
    const name = path.split("/").pop();
    return `${API}/uploads/${encodeURIComponent(name)}`;
  }

  // ---------------------------------------------------------
  // Formatting
  // ---------------------------------------------------------

  // FastAPI returns naive datetimes (server local time); treat them as local.
  const parseDate = s => new Date(s);

  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  function relTime(date) {
    const diff = (date.getTime() - Date.now()) / 1000;
    const abs = Math.abs(diff);
    if (abs < 45) return "just now";
    const units = [[60, "second"], [60, "minute"], [24, "hour"], [7, "day"], [4.35, "week"], [12, "month"], [Infinity, "year"]];
    let value = diff, unit = "second";
    for (const [step, name] of units) {
      unit = name;
      if (Math.abs(value) < step) break;
      value /= step;
    }
    return rtf.format(Math.round(value), unit);
  }

  const fullDate = d => d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  function displayName(path) {
    const name = path.split("/").pop();
    const ext = name.includes(".") ? name.split(".").pop().toUpperCase() : "FILE";
    return `${ext} file`;
  }

  // ---------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------

  const list = $("#list");

  // ---------------------------------------------------------
  // Motion: small, quick, and only where it explains a change.
  // Everything here is skipped for people who ask their system
  // for reduced motion.
  // ---------------------------------------------------------

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const EASE = "cubic-bezier(.2, .8, .2, 1)";
  let firstListPaint = true;

  function animate(node, frames, options) {
    if (reduceMotion.matches || !node?.animate) return null;
    return node.animate(frames, { easing: EASE, fill: "backwards", ...options });
  }

  // Where every row is now, so the next render can glide from here.
  function rowPositions() {
    const map = new Map();
    if (reduceMotion.matches) return map;
    $$(".task", list).forEach(r => map.set(r.dataset.id, r.getBoundingClientRect().top));
    return map;
  }

  // FLIP: rows that moved slide from their old spot; new rows fade in.
  function animateRows(before) {
    const rows = $$(".task", list);
    if (firstListPaint) {
      // First load: rows settle in one after another.
      firstListPaint = false;
      rows.slice(0, 10).forEach((r, i) => animate(r,
        [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
        { duration: 320, delay: i * 35 }));
      return;
    }
    rows.forEach(r => {
      const old = before.get(r.dataset.id);
      if (old === undefined) {
        animate(r, [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: 240 });
        return;
      }
      const dy = old - r.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) {
        animate(r, [{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 300 });
      }
    });
  }

  // A number that changes gets a tiny nudge so the eye notices it.
  function setCount(node, value) {
    const text = String(value);
    if (node.textContent === text) return;
    const had = node.textContent !== "";
    node.textContent = text;
    if (had) animate(node, [{ transform: "translateY(-3px)", opacity: .4 }, { transform: "none", opacity: 1 }], { duration: 260 });
  }

  let lastHeadline = "";
  let lastOpen = null;

  function visibleTodos() {
    const q = state.query.trim().toLowerCase();
    let items = state.todos.filter(t =>
      (state.filter === "all" || (state.filter === "done") === t.completed) &&
      (!q || t.title.toLowerCase().includes(q))
    );
    const by = {
      newest: (a, b) => parseDate(b.created_at) - parseDate(a.created_at) || b.id - a.id,
      oldest: (a, b) => parseDate(a.created_at) - parseDate(b.created_at) || a.id - b.id,
      updated: (a, b) => parseDate(b.updated_at) - parseDate(a.updated_at),
      az: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
      open: (a, b) => (a.completed - b.completed) || parseDate(b.created_at) - parseDate(a.created_at),
    }[state.sort] || (() => 0);
    return items.sort(by);
  }

  function renderHeader() {
    const total = state.todos.length;
    const done = state.todos.filter(t => t.completed).length;
    const open = total - done;
    const pct = total ? Math.round((done / total) * 100) : 0;

    $("#progressInk").style.width = `${pct}%`;
    setCount($('[data-count="all"]'), total);
    setCount($('[data-count="pending"]'), open);
    setCount($('[data-count="done"]'), done);
    $("#clearAllBtn").hidden = total === 0;

    const headline = $("#headline");
    const summary = $("#summary");
    if (!state.loaded) return;

    if (total === 0) {
      headline.textContent = "A clean slate";
      summary.textContent = "Nothing on your list yet.";
    } else if (open === 0) {
      headline.textContent = "All done";
      summary.innerHTML = `You finished all <strong>${total}</strong> ${total === 1 ? "task" : "tasks"}.`;
    } else {
      headline.textContent = open === 1 ? "One thing left" : `${open} things to do`;
      summary.innerHTML = `<strong>${done}</strong> of ${total} done, ${pct}% of the way there.`;
    }
    document.title = open ? `(${open}) Todo` : "Todo";

    // The headline slides in when it says something new...
    if (headline.textContent !== lastHeadline) {
      if (lastHeadline) animate(headline, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 300 });
      lastHeadline = headline.textContent;
    }
    // ...and gets a highlighter swipe when the last task is ticked off.
    const finishedNow = lastOpen > 0 && open === 0 && total > 0;
    headline.classList.toggle("celebrate", open === 0 && total > 0);
    if (finishedNow && !reduceMotion.matches) {
      headline.classList.remove("swipe"); void headline.offsetWidth; headline.classList.add("swipe");
    }
    lastOpen = open;
  }

  function renderState(kind) {
    list.setAttribute("aria-busy", kind === "loading" ? "true" : "false");
    if (kind !== "loading") requestAnimationFrame(() =>
      animate(list.firstElementChild, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 280 }));
    if (kind === "loading") {
      list.replaceChildren(el("div", { class: "skeleton", "aria-label": "Loading tasks" },
        ...[86, 64, 74].map(w => el("div", { class: "skeleton-row" },
          el("i"), el("span", { style: `width:${w}%` }), el("span", { class: "short" })))));
      return;
    }
    if (kind === "error") {
      list.replaceChildren(el("div", { class: "state" },
        el("div", { class: "state-mark" }, "Offline"),
        el("h2", {}, "The API isn't answering"),
        el("p", {}, `Tried ${API}. Start the server from the project folder, then try again.`),
        el("pre", {}, "uvicorn todo_app:app --reload"),
        el("div", {},
          el("button", { class: "btn btn-ink", type: "button", onclick: load }, "Try again"), " ",
          el("button", { class: "btn btn-ghost", type: "button", onclick: openSettings }, "Change address")),
      ));
      return;
    }
    if (kind === "empty-all") {
      list.replaceChildren(el("div", { class: "state" },
        el("div", { class: "state-mark" }, "0"),
        el("h2", {}, "No tasks yet"),
        el("p", {}, "Type one into the box above and press Enter. You can attach an image or file to any task."),
      ));
      return;
    }
    const msg = state.query
      ? [`Nothing matches “${state.query}”`, "Try another word, or clear the search."]
      : state.filter === "done"
        ? ["Nothing finished yet", "Tick a task's circle when it's done and it shows up here."]
        : ["Nothing left to do", "Every task on your list is done."];
    list.replaceChildren(el("div", { class: "state" }, el("h2", {}, msg[0]), el("p", {}, msg[1])));
  }

  function taskRow(t) {
    const created = parseDate(t.created_at);
    const updated = parseDate(t.updated_at);
    const edited = Math.abs(updated - created) > 2000;
    const isImage = t.file_path && IMAGE_EXT.test(t.file_path);

    const row = el("article", { class: `task${t.completed ? " done" : ""}`, dataset: { id: t.id } });

    row.append(
      el("button", {
        class: "check-btn", type: "button", html: ICON.check,
        "aria-label": t.completed ? `Mark “${t.title}” as not done` : `Mark “${t.title}” as done`,
        "aria-pressed": String(t.completed),
        onclick: () => toggle(t, row),
      }),
      el("div", { class: "task-main" },
        el("h3", { class: "task-title" }, el("span", { class: "mark" }, t.title)),
        el("p", { class: "task-meta" },
          el("time", { datetime: t.created_at, title: `Added ${fullDate(created)}` }, `Added ${relTime(created)}`),
          edited ? el("span", { title: fullDate(updated) }, `edited ${relTime(updated)}`) : null,
          t.file_path && !isImage
            ? el("a", { class: "file-chip", href: fileUrl(t.file_path), target: "_blank", rel: "noopener", html: `${ICON.clip}<span></span>` })
            : null,
        ),
      ),
    );

    const chip = $(".file-chip span", row);
    if (chip) chip.textContent = displayName(t.file_path);

    row.append(isImage
      ? el("button", { class: "thumb", type: "button", "aria-label": `View image attached to “${t.title}”`, onclick: () => openViewer(fileUrl(t.file_path)) },
          el("img", { src: fileUrl(t.file_path), alt: "", loading: "lazy" }))
      : el("span"));

    const del = el("button", { class: "act", type: "button", html: ICON.trash, "aria-label": `Delete “${t.title}”`, title: "Delete" });
    del.addEventListener("click", () => armDelete(del, t, row));

    row.append(el("div", { class: "task-actions" },
      el("button", { class: "act", type: "button", html: ICON.edit, "aria-label": `Edit “${t.title}”`, title: "Edit", onclick: () => openEdit(t) }),
      del,
    ));
    return row;
  }

  function render() {
    renderHeader();
    if (!state.loaded) return renderState(state.error ? "error" : "loading");
    if (state.error) return renderState("error");
    if (!state.todos.length) return renderState("empty-all");
    const items = visibleTodos();
    if (!items.length) return renderState("empty-filter");
    list.setAttribute("aria-busy", "false");
    const before = rowPositions();
    list.replaceChildren(...items.map(taskRow));
    animateRows(before);
  }

  // ---------------------------------------------------------
  // Actions
  // ---------------------------------------------------------

  async function load() {
    state.error = null;
    if (!state.loaded) render();
    else renderState("loading");
    try {
      state.todos = await Todos.list();
      state.loaded = true;
    } catch (e) {
      state.error = e;
      state.loaded = true;
    }
    render();
  }

  function upsert(todo) {
    const i = state.todos.findIndex(t => t.id === todo.id);
    if (i === -1) state.todos.push(todo); else state.todos[i] = todo;
  }

  async function toggle(t, row) {
    const next = !t.completed;
    // Optimistic: tick and swipe the highlighter immediately.
    row.classList.toggle("done", next);
    row.classList.toggle("just-done", next);
    renderHeaderOptimistic(t.id, next);
    try {
      const saved = await Todos.update(t.id, { completed: next });
      upsert(saved);
      // Re-render once the swipe has played, so a filtered or "to do
      // first" view moves the row after you've seen it get ticked.
      setTimeout(render, 480);
    } catch (e) {
      row.classList.toggle("done", !next);
      toast(e.message, "error");
      render();
    }
  }

  function renderHeaderOptimistic(id, completed) {
    const t = state.todos.find(x => x.id === id);
    if (t) t.completed = completed;
    renderHeader();
  }

  function armDelete(btn, t, row) {
    if (btn.classList.contains("armed")) return doDelete(t, row);
    btn.classList.add("armed");
    btn.innerHTML = "Delete?";
    btn.setAttribute("aria-label", `Confirm deleting “${t.title}”`);
    btn._timer = setTimeout(() => {
      btn.classList.remove("armed");
      btn.innerHTML = ICON.trash;
      btn.setAttribute("aria-label", `Delete “${t.title}”`);
    }, 3000);
  }

  async function doDelete(t, row) {
    row.classList.add("busy");
    try {
      await Todos.remove(t.id);
      row.classList.remove("busy");
      state.todos = state.todos.filter(x => x.id !== t.id);
      const gone = animate(row,
        [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(24px)" }],
        { duration: 220, fill: "forwards" });
      if (gone) await gone.finished.catch(() => {});
      render();
      toast("Task deleted");
    } catch (e) {
      row.classList.remove("busy");
      toast(e.message, "error");
    }
  }

  // ---------------------------------------------------------
  // Composer
  // ---------------------------------------------------------

  const composer = $("#composer");
  const titleInput = $("#newTitle");
  const fileInput = $("#newFile");
  const counter = $("#counter");

  function updateCounter() {
    const left = MAX_TITLE - titleInput.value.length;
    counter.textContent = left <= 20 ? left : "";
    counter.classList.toggle("near", left <= 10);
  }

  function setPendingFile(file) {
    state.pendingFile = file || null;
    const box = $("#pendingFile");
    if (!file) { box.hidden = true; box.replaceChildren(); fileInput.value = ""; return; }
    const preview = file.type.startsWith("image/")
      ? el("img", { src: URL.createObjectURL(file), alt: "" })
      : el("span", { html: ICON.clip, class: "file-chip" });
    box.replaceChildren(
      preview,
      el("span", { class: "name" }, `${file.name} · ${formatSize(file.size)}`),
      el("button", { type: "button", onclick: () => setPendingFile(null) }, "Remove"),
    );
    box.hidden = false;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  }

  composer.addEventListener("submit", async e => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) { titleInput.focus(); toast("Write the task first, then press Enter."); return; }
    const btn = $("#addBtn");
    btn.disabled = true;
    try {
      const todo = await Todos.create(title, state.pendingFile);
      upsert(todo);
      titleInput.value = "";
      updateCounter();
      setPendingFile(null);
      if (state.filter === "done") setFilter("all");
      render();
      const row = $(`.task[data-id="${todo.id}"]`);
      animate(row, [{ backgroundColor: "color-mix(in srgb, #FFE14D 45%, transparent)" }, { backgroundColor: "transparent" }], { duration: 900, fill: "none" });
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      titleInput.focus();
    }
  });

  titleInput.addEventListener("input", updateCounter);
  fileInput.addEventListener("change", () => setPendingFile(fileInput.files[0]));

  // Drag and drop
  ["dragenter", "dragover"].forEach(type => composer.addEventListener(type, e => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    composer.classList.add("dragging");
  }));
  ["dragleave", "drop"].forEach(type => composer.addEventListener(type, e => {
    if (type === "dragleave" && composer.contains(e.relatedTarget)) return;
    composer.classList.remove("dragging");
  }));
  composer.addEventListener("drop", e => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    setPendingFile(file);
    titleInput.focus();
  });

  // Paste an image straight into the task box
  titleInput.addEventListener("paste", e => {
    const file = [...(e.clipboardData?.files || [])][0];
    if (file) { e.preventDefault(); setPendingFile(file); }
  });

  // ---------------------------------------------------------
  // Filters, search, sort
  // ---------------------------------------------------------

  function setFilter(f) {
    state.filter = f;
    store.set("todo.filter", f);
    $$(".tab").forEach(tab => tab.setAttribute("aria-selected", String(tab.dataset.filter === f)));
  }

  $$(".tab").forEach(tab => tab.addEventListener("click", () => { setFilter(tab.dataset.filter); render(); }));
  $(".tabs").addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const tabs = $$(".tab");
    const i = tabs.findIndex(t => t.dataset.filter === state.filter);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    setFilter(next.dataset.filter); render(); next.focus();
  });

  const search = $("#search");
  search.addEventListener("input", () => { state.query = search.value; render(); });

  const sort = $("#sort");
  sort.value = state.sort;
  sort.addEventListener("change", () => { state.sort = sort.value; store.set("todo.sort", sort.value); render(); });

  // ---------------------------------------------------------
  // Edit dialog
  // ---------------------------------------------------------

  const editDialog = $("#editDialog");
  const editInput = $("#editInput");
  const editFile = $("#editFile");
  const editRemove = $("#editRemove");

  function openEdit(t) {
    state.editing = t;
    editInput.value = t.title;
    $("#editDone").checked = t.completed;
    editFile.value = "";
    editRemove.checked = false;
    $("#editError").textContent = "";
    $("#editFileLabel").textContent = t.file_path ? "Replace file" : "Attach a file";
    $("#removeWrap").hidden = !t.file_path;
    renderEditAttachment();
    editDialog.showModal();
    editInput.select();
  }

  function renderEditAttachment() {
    const t = state.editing;
    const box = $("#editAttachment");
    const newFile = editFile.files[0];
    if (newFile) {
      box.replaceChildren(el("span", {}, `New file: ${newFile.name} (${formatSize(newFile.size)}). It replaces the current one when you save.`));
      editRemove.checked = false;
      return;
    }
    if (!t.file_path) { box.replaceChildren(el("span", {}, "No file attached.")); return; }
    if (editRemove.checked) { box.replaceChildren(el("span", {}, "The current file will be removed when you save.")); return; }
    box.replaceChildren(IMAGE_EXT.test(t.file_path)
      ? el("img", { src: fileUrl(t.file_path), alt: "Current attachment" })
      : el("a", { class: "file-chip", href: fileUrl(t.file_path), target: "_blank", rel: "noopener" }, displayName(t.file_path)));
  }

  editFile.addEventListener("change", renderEditAttachment);
  editRemove.addEventListener("change", () => {
    if (editRemove.checked) editFile.value = "";
    renderEditAttachment();
  });
  $("#editCancel").addEventListener("click", () => editDialog.close());

  $("#editForm").addEventListener("submit", async e => {
    e.preventDefault();
    const t = state.editing;
    const title = editInput.value.trim();
    if (!title) { $("#editError").textContent = "The task needs a title."; editInput.focus(); return; }
    const save = $("#editSave");
    save.disabled = true;
    try {
      const saved = await Todos.update(t.id, {
        title,
        completed: $("#editDone").checked,
        file: editFile.files[0],
        removeFile: editRemove.checked && !editFile.files[0],
      });
      upsert(saved);
      editDialog.close();
      render();
      toast("Changes saved");
    } catch (err) {
      $("#editError").textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });

  // ---------------------------------------------------------
  // Delete all
  // ---------------------------------------------------------

  const confirmDialog = $("#confirmDialog");
  $("#clearAllBtn").addEventListener("click", () => {
    const n = state.todos.length;
    $("#confirmText").textContent = `This removes ${n === 1 ? "your 1 task" : `all ${n} tasks`} and any attached files. It can't be undone.`;
    confirmDialog.showModal();
    $("#confirmNo").focus();
  });
  $("#confirmNo").addEventListener("click", () => confirmDialog.close());
  $("#confirmYes").addEventListener("click", async () => {
    const btn = $("#confirmYes");
    btn.disabled = true;
    try {
      await Todos.removeAll();
      state.todos = [];
      confirmDialog.close();
      render();
      toast("All tasks deleted");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // ---------------------------------------------------------
  // Settings (API address)
  // ---------------------------------------------------------

  const settingsDialog = $("#settingsDialog");
  function openSettings() {
    $("#apiInput").value = API;
    settingsDialog.showModal();
  }
  $("#settingsBtn").addEventListener("click", openSettings);
  $("#settingsCancel").addEventListener("click", () => settingsDialog.close());
  $("#settingsForm").addEventListener("submit", e => {
    e.preventDefault();
    const value = $("#apiInput").value.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(value)) { toast("Use a full address, like http://127.0.0.1:8000", "error"); return; }
    API = value;
    store.set("todo.api", API);
    $("#docsLink").href = `${API}/docs`;
    settingsDialog.close();
    state.loaded = false;
    load();
  });

  function setConnection(s) {
    const c = $("#conn");
    c.dataset.state = s;
    $(".conn-text", c).textContent = s === "online" ? "Connected" : "Offline";
    c.title = `API: ${API}`;
  }

  // ---------------------------------------------------------
  // Account button + dialog
  // ---------------------------------------------------------

  const accountDialog = $("#accountDialog");

  function initials(u) {
    const name = (u && (u.name || u.email)) || "?";
    return name.trim().charAt(0).toUpperCase() || "?";
  }

  function paintAccount() {
    $("#accountBtn").textContent = initials(user);
    $("#accountAvatar").textContent = initials(user);
    if (!user) return;
    $("#accountName").textContent = user.name;
    $("#accountEmail").textContent = user.email;
    $("#accountVia").textContent = user.has_google && user.has_password
      ? "You can log in with Google or your password."
      : user.has_google ? "You log in with Google." : "You log in with your email and password.";
    const first = (user.name || "").split(" ")[0];
    const date = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    $("#today").textContent = first ? `Hi ${first} · ${date}` : date;
  }

  $("#accountBtn").addEventListener("click", () => accountDialog.showModal());
  $("#accountClose").addEventListener("click", () => accountDialog.close());
  $("#logoutBtn").addEventListener("click", () => logout());

  // Refresh the saved profile (also catches tokens that expired)
  api("/auth/me").then(u => {
    user = u;
    store.set(USER_KEY, JSON.stringify(u));
    paintAccount();
  }).catch(() => { /* api() already handled 401 / offline */ });

  // ---------------------------------------------------------
  // Image viewer
  // ---------------------------------------------------------

  const viewer = $("#viewer");
  function openViewer(src) {
    $("#viewerImg").src = src;
    $("#viewerOpen").href = src;
    viewer.showModal();
  }
  $("#viewerClose").addEventListener("click", () => viewer.close());
  viewer.addEventListener("click", e => { if (e.target === viewer) viewer.close(); });

  // Close any dialog by clicking its backdrop
  $$(".dialog").forEach(d => d.addEventListener("click", e => {
    const r = d.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside && e.clientX !== 0) d.close();
  }));

  // ---------------------------------------------------------
  // Theme
  // ---------------------------------------------------------

  const themeBtn = $("#themeBtn");
  function currentTheme() {
    return document.documentElement.dataset.theme
      || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  }
  function paintThemeIcon() {
    themeBtn.innerHTML = currentTheme() === "dark" ? ICON.sun : ICON.moon;
  }
  themeBtn.addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    store.set("todo.theme", next);
    paintThemeIcon();
  });
  if (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) {
    document.documentElement.dataset.theme = "dark";
  }
  paintThemeIcon();

  // ---------------------------------------------------------
  // Toasts
  // ---------------------------------------------------------

  function toast(message, kind = "") {
    const t = el("div", { class: `toast ${kind}`, role: kind === "error" ? "alert" : "status" }, message);
    $("#toasts").append(t);
    setTimeout(() => t.remove(), kind === "error" ? 5000 : 2600);
  }

  // ---------------------------------------------------------
  // Keyboard shortcuts
  // ---------------------------------------------------------

  document.addEventListener("keydown", e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.querySelector("dialog[open]");
    if (typing || e.metaKey || e.ctrlKey || e.altKey) {
      if (e.key === "Escape" && document.activeElement === search && search.value) {
        search.value = ""; state.query = ""; render();
      }
      return;
    }
    if (e.key === "n" || e.key === "N") { e.preventDefault(); titleInput.focus(); }
    if (e.key === "/") { e.preventDefault(); search.focus(); }
  });

  // ---------------------------------------------------------
  // Start
  // ---------------------------------------------------------

  $("#today").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  $("#docsLink").href = `${API}/docs`;
  paintAccount();
  setFilter(state.filter);
  load();

  // Keep relative times fresh
  setInterval(() => {
    if (!document.querySelector("dialog[open]") && !list.contains(document.activeElement)) render();
  }, 60_000);
})();
