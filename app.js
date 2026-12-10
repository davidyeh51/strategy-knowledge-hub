// 進能服策略層級知識庫前端邏輯
// 資安架構：Google OAuth (Supabase Auth) + Edge Function JWT 驗證 + 管理者/使用者權限分級

const SUPABASE_URL = "https://cowljafosekwvxithwjd.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNvd2xqYWZvc2Vrd3Z4aXRod2pkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NTYzODcsImV4cCI6MjA5NDIzMjM4N30.c8YXP7EXDeTOw-mJEmnYZ_DJeZv6Qt6HVDzEf8J2K_I";
const GOOGLE_CLIENT_ID = "383996846126-nnif0oek12u5iat0j61tst9hfsulv2t4.apps.googleusercontent.com";
const API_URL = `${SUPABASE_URL}/functions/v1/strategy-knowledge-hub`;
let currentRawNonce = "";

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
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const gate = document.getElementById("gate");
const appEl = document.getElementById("app");
const screen = document.getElementById("screen");
const nav = document.getElementById("nav");
const googleBtn = document.getElementById("google-login-btn");
const googleContainer = document.getElementById("google-signin-container");
const loginMessage = document.getElementById("login-message");
const validityEl = document.getElementById("validity");
const adminLink = document.getElementById("admin-link");
const membersNav = document.getElementById("members-nav");
const logoutBtn = document.getElementById("logout-btn");

const state = {
  token: "",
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

async function getBearer() {
  const { data: { session } } = await sb.auth.getSession();
  if (session?.access_token) {
    state.token = session.access_token;
    return session.access_token;
  }
  return state.token;
}

async function api(action, payload = {}, explicitToken = null) {
  const token = explicitToken ?? (await getBearer());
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
    let errCode = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j?.error) errCode = j.error; } catch {}
    const err = new Error(errCode);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function completeLogin(token) {
  const data = await api("bootstrap", {}, token);
  state.token = token;
  state.member = data.member;
  state.decks = data.decks || [];
  state.noteCount = data.note_count || 0;
  state.deckCache.clear();

  const isAdmin = state.member?.role === "admin";
  adminLink.hidden = !isAdmin;
  membersNav.hidden = !isAdmin;
  validityEl.textContent = `Google 帳號：${state.member.label}（${state.member.email} · ${isAdmin ? "🔑 管理者" : "👤 使用者"}）`;

  gate.hidden = true;
  appEl.hidden = false;
  clearLoginError();

  // Clean OAuth hash tokens from URL if present
  if (location.hash.includes("access_token=")) {
    history.replaceState(null, "", location.pathname + "#home");
  }
  await render();
}

async function logout(message = "") {
  await sb.auth.signOut().catch(() => {});
  state.token = "";
  state.member = null;
  state.decks = [];
  state.deckCache.clear();
  document.body.classList.remove("present-mode");
  appEl.hidden = true;
  gate.hidden = false;
  if (message) showLoginError(message);
  initGoogleIdentityButton();
}

async function generateNoncePair() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const rawNonce = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const encoded = new TextEncoder().encode(rawNonce);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  const hashedNonce = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { rawNonce, hashedNonce };
}

async function handleGoogleCredentialResponse(response) {
  clearLoginError();
  if (!response?.credential) {
    showLoginError("未取得 Google 登入憑證，請再試一次。");
    return;
  }
  try {
    const { data, error } = await sb.auth.signInWithIdToken({
      provider: "google",
      token: response.credential,
      nonce: currentRawNonce,
    });
    if (error) {
      showLoginError(`Google 登入驗證失敗：${error.message}`);
      initGoogleIdentityButton();
      return;
    }
    if (data?.session?.access_token) {
      await completeLogin(data.session.access_token);
    }
  } catch (err) {
    showLoginError(err.status === 403 ? "您的帳號已被管理者停用存取權限。" : `登入失敗：${err.message}`);
    initGoogleIdentityButton();
  }
}

async function initGoogleIdentityButton(attempt = 0) {
  if (!googleContainer) return;
  if (!window.google?.accounts?.id) {
    if (attempt < 30) {
      setTimeout(() => initGoogleIdentityButton(attempt + 1), 200);
    } else if (googleBtn) {
      googleBtn.hidden = false;
    }
    return;
  }
  if (googleBtn) googleBtn.hidden = true;
  const { rawNonce, hashedNonce } = await generateNoncePair();
  currentRawNonce = rawNonce;

  window.google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: handleGoogleCredentialResponse,
    nonce: hashedNonce,
    use_fedcm_for_prompt: true,
  });

  googleContainer.innerHTML = "";
  window.google.accounts.id.renderButton(googleContainer, {
    theme: "outline",
    size: "large",
    type: "standard",
    shape: "rectangular",
    text: "signin_with",
    width: 340,
    locale: "zh_TW",
  });
}

googleBtn.addEventListener("click", () => {
  clearLoginError();
  initGoogleIdentityButton(0);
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
  const isAdmin = state.member?.role === "admin";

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

        ${slide.indicators?.length ? `
          <section class="indicators-section">
            <div class="indicators-toolbar">
              <div>
                <strong>📊 data.gov.tw 官方公開數據儀表板（四項指標：圖＋表）</strong><br />
                <span style="font-size:11.5px;color:#3B82F6;">${escapeHtml(slide.indicators_meta?.summary || "已同步政府資料開放平臺")}</span>
              </div>
              ${isAdmin ? `<button id="refresh-indicators-btn" type="button" class="btn teal sm">🔄 重新抓取 data.gov.tw 最新數據</button>` : `<span class="badge">由管理者定期同步</span>`}
            </div>
            ${slide.indicators.map((ind) => `
              <div class="indicator-card">
                <div class="indicator-head">
                  <div>
                    <h3>${escapeHtml(ind.title)}</h3>
                    <div style="font-size:11.5px;color:#64748B;margin-top:2px;">${escapeHtml(ind.dataset_name)}</div>
                  </div>
                  <a class="badge" href="${escapeHtml(ind.source_url)}" target="_blank" rel="noopener">${escapeHtml(ind.dataset_nid)} ↗</a>
                </div>
                <div class="svg-wrap">${ind.svg}</div>
                <div class="data-table-wrap">
                  <table class="data-table">
                    <thead><tr>${ind.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
                    <tbody>
                      ${ind.table.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}
                    </tbody>
                  </table>
                </div>
                <p class="indicator-takeaway"><strong>策略判讀：</strong>${escapeHtml(ind.takeaway)}</p>
                ${ind.gap_note ? `<p class="indicator-gap">${escapeHtml(ind.gap_note)}</p>` : ""}
              </div>
            `).join("")}
          </section>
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
          <div style="font-size:12px;color:#475569;">以 <strong>${escapeHtml(state.member.label)}</strong> 身分留言</div>
          <select id="note-category" class="select-input" style="padding:8px 11px;font-size:13px;">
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
                ${isAdmin || n.author_email?.toLowerCase() === state.member?.email?.toLowerCase()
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

  const refreshBtn = document.getElementById("refresh-indicators-btn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "⏳ 正在即時抓取 data.gov.tw…";
      try {
        const res = await api("refresh_indicators");
        if (res.deck) {
          state.deckCache.set("1-1-business-env", { deck: res.deck, notes });
          renderDeck(res.deck, notes, idx);
        }
      } catch (err) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "⚠ 抓取失敗，點擊重試";
        console.error(err);
      }
    });
  }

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

async function renderMembers(ticket) {
  if (state.member?.role !== "admin") {
    screen.innerHTML = `<div class="empty-box">此頁面僅限管理者檢視。</div>`;
    return;
  }
  screen.innerHTML = `<div class="empty-box">正在載入已登入 Google 成員清單…</div>`;
  const { members } = await api("list_members");
  if (ticket !== navTicket) return;

  screen.innerHTML = `
    <div class="deck-header">
      <div>
        <div style="font-size:12px;font-weight:800;color:#0D9488;">ADMIN ACCESS CONTROL · SUPABASE PORTAL_MEMBERS</div>
        <h1>成員權限管理（共 ${members.length} 位）</h1>
      </div>
      <div class="deck-controls">
        <a class="btn sm" href="#home">← 返回知識庫</a>
        <a class="btn teal sm" href="https://davidyeh51.github.io/account-admin/" target="_blank" rel="noopener">開啟帳號管理總平台 ↗</a>
      </div>
    </div>
    <div class="indicator-card">
      <p style="margin:0;font-size:13px;color:#475569;">所有透過 Google 帳號登入本知識庫的成員皆會自動記錄於此（預設身分為「使用者」）。您可隨時點擊「停用」立即撤銷任何非管理者帳號的存取權限。</p>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>顯示名稱</th>
              <th>Google Email</th>
              <th>角色</th>
              <th>狀態</th>
              <th>最近使用時間</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${members.map((m) => `
              <tr>
                <td><strong>${escapeHtml(m.display_name || "—")}</strong></td>
                <td>${escapeHtml(m.email)}</td>
                <td><span class="badge ${m.role === "admin" ? "amber" : "teal"}">${m.role === "admin" ? "🔑 管理者" : "👤 使用者"}</span></td>
                <td>${m.active ? `<span style="color:#0F766E;font-weight:700;">● 啟用中</span>` : `<span style="color:#DC2626;font-weight:700;">✕ 已停用</span>`}</td>
                <td>${formatDateTime(m.last_used_at)}</td>
                <td>
                  ${m.role === "admin"
                    ? `<span style="font-size:12px;color:#94A3B8;">管理者不可停用</span>`
                    : `<button type="button" class="btn sm" data-toggle-member="${m.id}" data-next-active="${m.active ? "false" : "true"}">${m.active ? "停用權限" : "恢復啟用"}</button>`}
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  screen.querySelectorAll("[data-toggle-member]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.toggleMember;
      const active = btn.dataset.nextActive === "true";
      btn.disabled = true;
      await api("toggle_member", { id, active });
      await renderMembers(ticket);
    });
  });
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
      || (r === "members" && hash === "members")
      || (hash.startsWith(`deck/${r.replace(".", "-")}`));
    if (isActive) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }

  try {
    if (hash === "notes") {
      await renderAllNotes(ticket);
    } else if (hash === "members") {
      await renderMembers(ticket);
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
      await logout("Google 登入憑證已過期，請重新登入。");
    } else if (err.status === 403) {
      await logout("您的帳號已被管理者停用存取權限，請聯繫系統管理者。");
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

// Listen for Supabase Auth state changes (including OAuth callback)
sb.auth.onAuthStateChange(async (event, session) => {
  if (session?.access_token && !state.token) {
    try {
      await completeLogin(session.access_token);
    } catch (err) {
      await logout(err.status === 403 ? "您的帳號已被管理者停用存取權限。" : "驗證失敗，請重新以 Google 帳號登入。");
    }
  }
});

// Initial session check
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (session?.access_token && !state.token) {
    try {
      await completeLogin(session.access_token);
      return;
    } catch (err) {
      await logout(err.status === 403 ? "您的帳號已被管理者停用存取權限。" : "登入狀態已失效，請重新以 Google 帳號登入。");
      return;
    }
  }
  initGoogleIdentityButton();
})();
