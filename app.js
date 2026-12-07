// 進能服策略層級知識庫前端邏輯
// 資安架構：純前端僅使用公開 anon key；所有簡報內容與團隊備忘皆透過 Supabase Edge Function 驗證 portal_members / skh_ 60天金鑰後回傳

const SUPABASE_URL = "https://cowljafosekwvxithwjd.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNvd2xqYWZvc2Vrd3Z4aXRod2pkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NTYzODcsImV4cCI6MjA5NDIzMjM4N30.c8YXP7EXDeTOw-mJEmnYZ_DJeZv6Qt6HVDzEf8J2K_I";
const API_URL = `${SUPABASE_URL}/functions/v1/strategy-knowledge-hub`;

const HOT_KEYWORDS = [
  "磐石", "飛輪", "百億", "B2B", "AI+", "O&M", "台達電", "國泰", "ATMOCE", "90 天", "SNEC", "POXA"
];

const NOTE_LABELS = {
  decision: "決策記錄",
  action: "行動項",
  feedback: "團隊回饋",
  question: "待討論問題",
};

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

const gate = document.getElementById("gate");
const appEl = document.getElementById("app");
const screen = document.getElementById("screen");
const nav = document.getElementById("nav");
const tabAccount = document.getElementById("tab-account");
const tabKey = document.getElementById("tab-key");
const loginAccountForm = document.getElementById("login-account");
const loginKeyForm = document.getElementById("login-key");
const loginMessage = document.getElementById("login-message");
const validityEl = document.getElementById("validity");
const expiryAlert = document.getElementById("expiry-alert");
const expiryAlertText = document.getElementById("expiry-alert-text");
const adminLink = document.getElementById("admin-link");
const logoutBtn = document.getElementById("logout-btn");

const state = {
  token: "",
  authType: "",
  member: null,
  decks: [],
  noteCount: 0,
  query: "",
  pillar: "",
  notesOpen: true,
  presentMode: false,
  deckCache: new Map(),
};

let navTicket = 0;

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (s) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[s]));
}

function highlight(text, query) {
  const safe = escapeHtml(text);
  const q = (query || "").trim();
  if (!q) return safe;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safe.replace(new RegExp(`(${escaped})`, "gi"), "<mark>$1</mark>");
}

function formatDateTime(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("zh-TW", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Taipei",
  }).format(new Date(iso));
}

function showLoginError(msg) {
  loginMessage.textContent = msg;
  loginMessage.hidden = false;
}

function clearLoginError() {
  loginMessage.hidden = true;
  loginMessage.textContent = "";
}

async function getActiveBearer() {
  if (state.authType === "supabase_auth") {
    const { data: { session } } = await sb.auth.getSession();
    if (session?.access_token) {
      state.token = session.access_token;
      return session.access_token;
    }
  }
  return state.token;
}

async function api(action, payload = {}, explicitToken = null) {
  const token = explicitToken ?? (await getActiveBearer());
  const res = await fetch(API_URL, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ...payload, action }),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function updateValidityUI(member) {
  if (!member) return;
  adminLink.hidden = member.role !== "admin";
  if (member.auth_type === "supabase_auth") {
    validityEl.textContent = `帳號登入：${member.label}（${member.email} · ${member.role === "admin" ? "系統管理者" : "授權成員"}）`;
    expiryAlert.hidden = true;
    return;
  }
  const days = member.days_remaining ?? 0;
  validityEl.textContent = `團隊金鑰：${member.label} ｜ 到期（台北）：${formatDateTime(member.expires_at)}（剩餘 ${days} 天）`;
  if (days <= 14) {
    expiryAlertText.textContent = `⚠ 提醒：您的團隊金鑰將於 ${days} 天後到期（${formatDateTime(member.expires_at)}），請管理者至帳號管理平台換發。`;
    expiryAlert.hidden = false;
  } else {
    expiryAlert.hidden = true;
  }
}

async function completeLogin(token, authType) {
  const data = await api("bootstrap", {}, token);
  state.token = token;
  state.authType = authType;
  state.member = data.member;
  state.decks = data.decks || [];
  state.noteCount = data.note_count || 0;
  state.deckCache.clear();
  if (authType === "key_60d") {
    sessionStorage.setItem("skh_team_key", token);
  }
  updateValidityUI(state.member);
  gate.hidden = true;
  appEl.hidden = false;
  clearLoginError();
  await render();
}

async function logout(message = "") {
  if (state.authType === "supabase_auth") {
    await sb.auth.signOut().catch(() => {});
  }
  sessionStorage.removeItem("skh_team_key");
  state.token = "";
  state.authType = "";
  state.member = null;
  state.decks = [];
  state.deckCache.clear();
  document.body.classList.remove("present-mode");
  appEl.hidden = true;
  gate.hidden = false;
  if (message) showLoginError(message);
}

// Auth tabs
tabAccount.addEventListener("click", () => {
  tabAccount.classList.add("active");
  tabKey.classList.remove("active");
  loginAccountForm.hidden = false;
  loginKeyForm.hidden = true;
  clearLoginError();
});

tabKey.addEventListener("click", () => {
  tabKey.classList.add("active");
  tabAccount.classList.remove("active");
  loginKeyForm.hidden = false;
  loginAccountForm.hidden = true;
  clearLoginError();
});

loginAccountForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearLoginError();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error || !data.session?.access_token) {
      showLoginError(error?.message || "登入失敗，請檢查 Email 與密碼。");
      return;
    }
    await completeLogin(data.session.access_token, "supabase_auth");
  } catch (err) {
    showLoginError(err.status === 401 ? "此帳號尚未授權存取策略層級知識庫，請洽管理者於帳號管理平台開通。" : "無法連線至驗證伺服器，請稍後再試。");
    await sb.auth.signOut().catch(() => {});
  }
});

loginKeyForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearLoginError();
  const key = document.getElementById("access-key").value.trim();
  if (!/^skh_[a-f0-9]{64}$/.test(key)) {
    showLoginError("金鑰格式不正確，請確認為 skh_ 開頭之 60 天團隊金鑰。");
    return;
  }
  try {
    await completeLogin(key, "key_60d");
  } catch {
    showLoginError("團隊金鑰無效、已過期或已撤銷，請洽管理者於帳號管理平台換發。");
  }
});

logoutBtn.addEventListener("click", () => logout());

// ================= SEARCH ENGINE =================
function searchKnowledge(query, pillarFilter) {
  const q = (query || "").trim().toLowerCase();
  const hits = [];
  for (const deck of state.decks) {
    if (pillarFilter && deck.pillar !== pillarFilter) continue;
    if (!q) continue;
    const deckText = [deck.title, deck.subtitle, deck.summary, ...(deck.tags || [])].join(" ").toLowerCase();
    deck.slides.forEach((s, idx) => {
      const hay = `${s.stage} ${s.title} ${s.text}`.toLowerCase();
      if (hay.includes(q) || (idx === 0 && deckText.includes(q))) {
        const pos = s.text.toLowerCase().indexOf(q);
        const snippet = pos >= 0
          ? (pos > 35 ? "…" : "") + s.text.slice(Math.max(0, pos - 35), pos + 95) + "…"
          : s.text.slice(0, 120) + "…";
        hits.push({
          deckId: deck.id,
          pillar: deck.pillar_name,
          deckTitle: deck.title,
          slideIndex: idx + 1,
          stage: s.stage,
          slideTitle: s.title,
          snippet,
        });
      }
    });
  }
  return hits;
}

// ================= VIEWS =================
function renderHome() {
  const totalSlides = state.decks.reduce((acc, d) => acc + d.slides.length, 0);
  const totalSvgs = state.decks.reduce((acc, d) => acc + (d.svg_count || 0), 0);
  const filteredDecks = state.pillar ? state.decks.filter((d) => d.pillar === state.pillar) : state.decks;
  const hits = searchKnowledge(state.query, state.pillar);

  screen.innerHTML = `
    <section class="hero-banner">
      <p class="hero-eyebrow">ACMEPOINT EXECUTIVE STRATEGY KNOWLEDGE HUB · FY2027</p>
      <h1>進能服・策略層級知識庫（1.0–1.4 磐石 × 飛輪）</h1>
      <p>依麥肯錫金字塔原理完整萃取 Notion《1. 策略層級》至《1.4 研討展覽》，每大模組提供 10 分鐘高階簡報、客製 SVG 視覺圖表、跨頁關鍵字全文搜尋與 Supabase 團隊協作備忘。</p>
      <div class="hero-stats">
        <div class="hero-stat"><strong>${state.decks.length} 份</strong><span>麥肯錫 10 分鐘完整簡報</span></div>
        <div class="hero-stat"><strong>${totalSlides} 頁</strong><span>金字塔結構化簡報投影片</span></div>
        <div class="hero-stat"><strong>${totalSvgs} 張</strong><span>客製繪製策略 SVG 圖表</span></div>
        <div class="hero-stat"><strong>${state.noteCount} 則</strong><span>Supabase 團隊決策備忘</span></div>
      </div>
    </section>

    <section class="search-panel">
      <div class="search-bar-row">
        <input id="global-search" class="search-input" type="search" placeholder="🔍 搜尋關鍵字（例如：磐石、飛輪、百億、O&M、AI+、台達電、國泰、ATMOCE、90 天、SNEC…）" value="${escapeHtml(state.query)}" />
        <select id="pillar-filter" class="select-input">
          <option value="">全部策略模組（1.0–1.4）</option>
          ${state.decks.map((d) => `<option value="${d.pillar}" ${state.pillar === d.pillar ? "selected" : ""}>${escapeHtml(d.pillar_name)}</option>`).join("")}
        </select>
        <button id="clear-search-btn" type="button" class="btn">重設</button>
      </div>
      <div class="hot-keywords">
        <span>熱門檢索：</span>
        ${HOT_KEYWORDS.map((kw) => `<button type="button" class="chip ${state.query === kw ? "active" : ""}" data-kw="${escapeHtml(kw)}">${escapeHtml(kw)}</button>`).join("")}
      </div>
      ${state.query.trim() ? `
        <div class="search-hits">
          <div style="font-size:12.5px;font-weight:700;color:#0F766E;">找到 ${hits.length} 筆符合「${escapeHtml(state.query)}」的簡報內容：</div>
          ${hits.length === 0 ? `<div class="empty-box" style="padding:18px;">查無符合關鍵字的內容，請嘗試其他詞彙。</div>` : hits.map((h) => `
            <div class="hit-card">
              <div>
                <div style="font-size:11px;font-weight:800;color:#0D9488;margin-bottom:2px;">${escapeHtml(h.pillar)} · 第 ${h.slideIndex} 頁（${escapeHtml(h.stage)}）</div>
                <h4>${highlight(h.slideTitle, state.query)}</h4>
                <p>${highlight(h.snippet, state.query)}</p>
              </div>
              <a class="btn primary sm" href="#deck/${h.deckId}/${h.slideIndex}">直達此頁 →</a>
            </div>
          `).join("")}
        </div>
      ` : ""}
    </section>

    <section class="deck-grid">
      ${filteredDecks.map((d) => `
        <article class="deck-card">
          <div>
            <div class="deck-badges">
              <span class="badge">${escapeHtml(d.pillar_name)}</span>
              <span class="badge teal">10 分鐘簡報 · ${d.slides.length} 頁</span>
              <span class="badge amber">${d.svg_count || 0} 張 SVG</span>
            </div>
            <h3>${escapeHtml(d.title)}</h3>
            <p class="subtitle">${escapeHtml(d.subtitle)}</p>
            <p class="summary">${escapeHtml(d.summary)}</p>
            <div class="tag-list">${(d.tags || []).map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join("")}</div>
          </div>
          <div>
            <div class="deck-meta">
              <span>受眾：${escapeHtml((d.audience || []).join(" / "))}</span>
              <span>更新：${escapeHtml(d.date)}</span>
            </div>
            <a class="btn primary full" href="#deck/${d.id}/1">開啟麥肯錫 10 分鐘簡報 →</a>
          </div>
        </article>
      `).join("")}
    </section>
  `;

  const searchInput = document.getElementById("global-search");
  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value;
    renderHome();
    const el = document.getElementById("global-search");
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  });
  document.getElementById("pillar-filter").addEventListener("change", (e) => {
    state.pillar = e.target.value;
    renderHome();
  });
  document.getElementById("clear-search-btn").addEventListener("click", () => {
    state.query = "";
    state.pillar = "";
    renderHome();
  });
  screen.querySelectorAll(".chip[data-kw]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.query = btn.dataset.kw;
      renderHome();
    });
  });
}

async function loadDeck(deckId) {
  if (state.deckCache.has(deckId)) return state.deckCache.get(deckId);
  const res = await api("deck", { id: deckId });
  state.deckCache.set(deckId, res);
  return res;
}

function renderDeck(deck, notes, slideNum) {
  const total = deck.slides.length;
  const idx = Math.max(1, Math.min(total, slideNum));
  const slide = deck.slides[idx - 1];
  const slideNotes = notes.filter((n) => Number(n.slide_index) === idx);

  screen.innerHTML = `
    <div class="deck-header">
      <div>
        <div style="font-size:12px;font-weight:800;color:#0D9488;">${escapeHtml(deck.pillar_name)} · 麥肯錫 10 分鐘完整簡報</div>
        <h1>${escapeHtml(deck.title)}</h1>
      </div>
      <div class="deck-controls">
        <a class="btn sm" href="#home">← 返回知識庫</a>
        <button id="toggle-notes-btn" type="button" class="btn sm">${state.notesOpen ? "隱藏講稿 (N)" : "顯示講稿 (N)"}</button>
        <button id="present-btn" type="button" class="btn teal sm">全螢幕簡報 (F)</button>
        <button id="print-btn" type="button" class="btn sm">列印 / PDF</button>
      </div>
    </div>

    <div class="deck-layout">
      <article class="slide-stage">
        <div class="slide-top-meta">
          <span>${escapeHtml(slide.stage)}</span>
          <span>第 ${idx} / ${total} 頁 · 建議講述 ${slide.seconds || 120} 秒</span>
        </div>
        <h2 class="slide-action-title">${escapeHtml(slide.title)}</h2>
        <p class="slide-lead">${escapeHtml(slide.lead)}</p>

        ${slide.metrics?.length ? `
          <div class="metrics-row">
            ${slide.metrics.map((m) => `
              <div class="metric-box ${escapeHtml(m.tone || "")}">
                <strong>${escapeHtml(m.value)}</strong>
                <span>${escapeHtml(m.label)}</span>
              </div>
            `).join("")}
          </div>
        ` : ""}

        ${slide.figure?.svg ? `
          <figure class="svg-figure">
            <div class="svg-wrap">${slide.figure.svg}</div>
            <figcaption class="svg-caption">${escapeHtml(slide.figure.caption)}</figcaption>
          </figure>
        ` : ""}

        ${slide.points?.length ? `
          <div class="points-grid">
            ${slide.points.map(([k, v]) => `
              <div class="point-card">
                <strong>${escapeHtml(k)}</strong>
                <p>${escapeHtml(v)}</p>
              </div>
            `).join("")}
          </div>
        ` : ""}

        ${slide.callout ? `
          <div class="callout-box">
            <small>${escapeHtml(slide.callout.label)}</small>
            <strong>${escapeHtml(slide.callout.title)}</strong>
            <p>${escapeHtml(slide.callout.body)}</p>
          </div>
        ` : ""}

        <div id="speaker-notes" class="speaker-notes" ${state.notesOpen ? "" : "hidden"}>
          <strong>🎙️ 10 分鐘口頭簡報講稿備忘：</strong>${escapeHtml(slide.notes)}
        </div>

        <div class="slide-nav-bar">
          <a class="btn sm ${idx <= 1 ? "disabled" : ""}" href="${idx > 1 ? `#deck/${deck.id}/${idx - 1}` : `#deck/${deck.id}/1`}">← 上一頁</a>
          <div class="slide-dots">
            ${deck.slides.map((s, i) => `<a class="slide-dot ${i + 1 === idx ? "active" : ""}" href="#deck/${deck.id}/${i + 1}">${i + 1}</a>`).join("")}
          </div>
          <a class="btn primary sm" href="${idx < total ? `#deck/${deck.id}/${idx + 1}` : "#home"}">${idx < total ? "下一頁 →" : "完成返回總覽 ✓"}</a>
        </div>
      </article>

      <aside class="side-panel">
        <h3>📝 本頁團隊備忘（Supabase 同步）</h3>
        <form id="note-form" class="note-form">
          <select id="note-category" class="select-input">
            <option value="decision">決策記錄</option>
            <option value="action">行動項（Next Action）</option>
            <option value="feedback">團隊回饋</option>
            <option value="question">待討論問題</option>
          </select>
          <textarea id="note-body" class="note-textarea" rows="3" placeholder="記錄對本頁策略的決策、行動或補充建議…" required></textarea>
          <button type="submit" class="btn teal sm full">儲存備忘至 Supabase</button>
        </form>

        <div class="note-list">
          ${slideNotes.length === 0 ? `<p style="font-size:12.5px;color:#64748B;margin:4px 0;">本頁尚無團隊備忘，歡迎成為第一位記錄者。</p>` : slideNotes.map((n) => `
            <div class="note-item">
              <div class="note-item-head">
                <span class="badge teal">${escapeHtml(NOTE_LABELS[n.category] || n.category)}</span>
                ${state.member?.role === "admin" || n.author_email?.toLowerCase() === state.member?.email?.toLowerCase()
                  ? `<button type="button" class="btn sm" data-del-note="${n.id}" style="padding:2px 7px;font-size:11px;">刪除</button>`
                  : ""}
              </div>
              <div>${escapeHtml(n.body)}</div>
              <div class="note-meta">${escapeHtml(n.author_label)} · ${formatDateTime(n.created_at)}</div>
            </div>
          `).join("")}
        </div>

        ${deck.sources?.length ? `
          <div style="border-top:1px solid #E2E8F0;padding-top:12px;font-size:12px;color:#475569;">
            <strong>原始來源（Notion）：</strong>
            <ul style="margin:6px 0 0;padding-left:18px;">
              ${deck.sources.map((s) => `<li><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.label)} ↗</a></li>`).join("")}
            </ul>
          </div>
        ` : ""}
      </aside>
    </div>
  `;

  document.getElementById("toggle-notes-btn").addEventListener("click", () => {
    state.notesOpen = !state.notesOpen;
    document.getElementById("speaker-notes").hidden = !state.notesOpen;
    document.getElementById("toggle-notes-btn").textContent = state.notesOpen ? "隱藏講稿 (N)" : "顯示講稿 (N)";
  });
  document.getElementById("present-btn").addEventListener("click", () => {
    state.presentMode = !state.presentMode;
    document.body.classList.toggle("present-mode", state.presentMode);
  });
  document.getElementById("print-btn").addEventListener("click", () => window.print());

  document.getElementById("note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const category = document.getElementById("note-category").value;
    const body = document.getElementById("note-body").value.trim();
    if (!body) return;
    const { note } = await api("add_note", { deck_id: deck.id, slide_index: idx, category, body });
    notes.unshift(note);
    state.noteCount += 1;
    renderDeck(deck, notes, idx);
  });

  screen.querySelectorAll("[data-del-note]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.delNote;
      await api("delete_note", { id });
      const pos = notes.findIndex((x) => x.id === id);
      if (pos >= 0) notes.splice(pos, 1);
      state.noteCount = Math.max(0, state.noteCount - 1);
      renderDeck(deck, notes, idx);
    });
  });
}

async function renderAllNotes(ticket) {
  screen.innerHTML = `<div class="empty-box">正在載入 Supabase 團隊決策備忘…</div>`;
  const { notes } = await api("notes");
  if (ticket !== navTicket) return;
  const deckMap = new Map(state.decks.map((d) => [d.id, d]));

  screen.innerHTML = `
    <div class="deck-header">
      <div>
        <div style="font-size:12px;font-weight:800;color:#0D9488;">SUPABASE COLLABORATIVE LOGS</div>
        <h1>策略層級・團隊決策與行動備忘彙整（${notes.length} 則）</h1>
      </div>
      <a class="btn sm" href="#home">← 返回知識庫</a>
    </div>
    ${notes.length === 0
      ? `<div class="empty-box">目前尚無團隊備忘。請進入任一策略簡報右側面板新增決策記錄或行動項。</div>`
      : `<div class="search-hits">
          ${notes.map((n) => {
            const d = deckMap.get(n.deck_id);
            return `
              <div class="hit-card">
                <div>
                  <div style="display:flex;gap:8px;align-items:center;margin-bottom:4px;">
                    <span class="badge teal">${escapeHtml(NOTE_LABELS[n.category] || n.category)}</span>
                    <span style="font-size:12px;font-weight:700;color:#1E3A5F;">${escapeHtml(d ? d.pillar_name : n.deck_id)} · 第 ${n.slide_index} 頁</span>
                  </div>
                  <p style="color:#0F172A;font-size:13.5px;margin-bottom:4px;">${escapeHtml(n.body)}</p>
                  <div class="note-meta">${escapeHtml(n.author_label)} · ${formatDateTime(n.created_at)}</div>
                </div>
                <a class="btn primary sm" href="#deck/${n.deck_id}/${n.slide_index}">前往該頁 →</a>
              </div>
            `;
          }).join("")}
        </div>`}
  `;
}

// ================= ROUTER =================
async function render() {
  if (!state.token) return;
  const ticket = ++navTicket;
  const hash = location.hash.slice(1) || "home";

  for (const a of nav.querySelectorAll("a[data-route]")) {
    const r = a.dataset.route;
    const isActive = (r === "home" && (hash === "home" || hash === ""))
      || (r === "notes" && hash === "notes")
      || (hash.startsWith(`deck/${r.replace(".", "-")}`));
    if (isActive) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }

  try {
    if (hash === "notes") {
      await renderAllNotes(ticket);
    } else if (hash.startsWith("deck/")) {
      const m = hash.match(/^deck\/([a-z0-9-]+)(?:\/(\d+))?$/);
      if (m) {
        screen.innerHTML = `<div class="empty-box">正在從 Supabase 載入麥肯錫 10 分鐘簡報與 SVG 圖表…</div>`;
        const { deck, notes } = await loadDeck(m[1]);
        if (ticket !== navTicket) return;
        renderDeck(deck, notes, Number(m[2]) || 1);
      } else {
        renderHome();
      }
    } else {
      renderHome();
    }
  } catch (err) {
    if (ticket !== navTicket) return;
    if (err.status === 401) {
      await logout("登入憑證已失效，請重新驗證。");
    } else {
      screen.innerHTML = `<div class="empty-box">載入發生錯誤（${escapeHtml(err.message)}），請重新整理或稍後再試。</div>`;
    }
  }
}

window.addEventListener("hashchange", render);

document.addEventListener("keydown", (e) => {
  if (!state.token || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "Escape" && state.presentMode) {
    state.presentMode = false;
    document.body.classList.remove("present-mode");
    return;
  }
  if (e.target.closest("input, select, textarea, button, a")) return;
  const m = location.hash.match(/^#deck\/([a-z0-9-]+)\/(\d+)$/);
  if (!m) return;
  const deckObj = state.deckCache.get(m[1])?.deck;
  if (!deckObj) return;
  const cur = Number(m[2]);
  if (e.key === "ArrowRight" && cur < deckObj.slides.length) location.hash = `#deck/${deckObj.id}/${cur + 1}`;
  else if (e.key === "ArrowLeft" && cur > 1) location.hash = `#deck/${deckObj.id}/${cur - 1}`;
  else if (e.key.toLowerCase() === "n") {
    state.notesOpen = !state.notesOpen;
    const el = document.getElementById("speaker-notes");
    if (el) el.hidden = !state.notesOpen;
  } else if (e.key.toLowerCase() === "f") {
    state.presentMode = !state.presentMode;
    document.body.classList.toggle("present-mode", state.presentMode);
  }
});

// Auto-restore session
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (session?.access_token) {
    try {
      await completeLogin(session.access_token, "supabase_auth");
      return;
    } catch {
      await sb.auth.signOut().catch(() => {});
    }
  }
  const savedKey = sessionStorage.getItem("skh_team_key");
  if (savedKey) {
    try {
      await completeLogin(savedKey, "key_60d");
    } catch {
      sessionStorage.removeItem("skh_team_key");
    }
  }
})();
