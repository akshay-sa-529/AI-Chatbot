"use strict";

const appShell = document.getElementById("appShell");
const sidebar = document.getElementById("sidebar");
const sidebarScroller = sidebar.querySelector(".sidebar-scroller");
const sidebarSheet = sidebar.querySelector(".sidebar-sheet");
const sidebarToggleBtn = document.getElementById("sidebarToggleBtn");
const sidebarCloseBtn = document.getElementById("sidebarCloseBtn");
const mainContent = document.getElementById("mainContent");

const newChatBtn = document.getElementById("newChatBtn");
const searchInput = document.getElementById("searchInput");
const historyList = document.getElementById("historyList");
const dbStatusText = document.getElementById("dbStatusText");
const logoutBtn = document.getElementById("logoutBtn");

const chatTitleEl = document.getElementById("chatTitle");
const modelSelect = document.getElementById("modelSelect");
const messagesRegion = document.getElementById("messagesRegion");
const welcomeState = document.getElementById("welcomeState");
const welcomeGreeting = document.getElementById("welcomeGreeting");
const recentChats = document.getElementById("recentChats");
const messagesList = document.getElementById("messagesList");

const chatForm = document.getElementById("chatForm");
const growableWrap = document.getElementById("growableWrap");
const composerInput = document.getElementById("composerInput");
const sendBtn = document.getElementById("sendBtn");
const stopBtn = document.getElementById("stopBtn");

const renameDialog = document.getElementById("renameDialog");
const renameForm = document.getElementById("renameForm");
const renameInput = document.getElementById("renameInput");
const deleteDialog = document.getElementById("deleteDialog");
const deleteForm = document.getElementById("deleteForm");
const deleteDialogBody = document.getElementById("deleteDialogBody");
const srAnnouncer = document.getElementById("srAnnouncer");

const themeButtons = Array.from(document.querySelectorAll(".theme-option"));
const colorMeta = document.querySelector('meta[name="color-scheme"]');
const mobileQuery = window.matchMedia("(max-width: 859px)");

const state = {
  conversations: [],
  activeConversationId: sessionStorage.getItem("richi:activeConvId") || null,
  isGenerating: false,
  abortController: null,
  pendingRenameId: null,
  pendingDeleteId: null,
  searchTimer: null,
};

function announce(text) {
  srAnnouncer.textContent = "";
  requestAnimationFrame(() => {
    srAnnouncer.textContent = text;
  });
}

/* ---------- Time-aware greeting ---------- */
function updateWelcomeGreeting() {
  const hour = new Date().getHours();
  let prefix = "Good evening";
  if (hour >= 5 && hour < 12) prefix = "Good morning";
  else if (hour >= 12 && hour < 17) prefix = "Good afternoon";
  welcomeGreeting.textContent = `${prefix}. How can I help today?`;
}

/* ---------- Theme management (dark-mode-toggle pattern) ---------- */
function applyColorScheme(preference) {
  const normalized = preference === "light" || preference === "dark" ? preference : "system";
  if (colorMeta) {
    colorMeta.content = normalized === "system" ? "light dark" : normalized;
  }
  themeButtons.forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.themeValue === normalized));
  });
}

function initTheme() {
  let stored = null;
  try {
    stored = localStorage.getItem("color-scheme");
  } catch {}
  applyColorScheme(stored || "system");

  themeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const choice = btn.dataset.themeValue;
      try {
        if (choice === "system") {
          localStorage.removeItem("color-scheme");
        } else {
          localStorage.setItem("color-scheme", choice);
        }
      } catch {}
      applyColorScheme(choice);
      announce(`Theme set to ${choice}`);
    });
  });

  window.addEventListener("storage", (event) => {
    if (event.key === "color-scheme") {
      applyColorScheme(event.newValue || "system");
    }
  });
}

/* ---------- Responsive sidebar + mobile swipe drawer ---------- */
let drawerObserver = null;

function isMobileViewport() {
  return mobileQuery.matches;
}

async function openMobileDrawer() {
  if (!isMobileViewport() || sidebar.hasAttribute("aria-modal")) return;
  sidebar.showPopover();
  mainContent.inert = true;
  sidebar.setAttribute("aria-modal", "true");

  if (!CSS.supports("scroll-initial-target", "nearest")) {
    sidebarScroller.scrollTo({ left: sidebarScroller.offsetWidth, behavior: "instant" });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  sidebarScroller.scrollTo({ left: 0, behavior: "auto" });
  sidebarToggleBtn.setAttribute("aria-expanded", "true");
  sidebarCloseBtn.focus({ preventScroll: true });
}

function closeMobileDrawer() {
  if (!isMobileViewport() || !sidebar.hasAttribute("aria-modal")) return;
  sidebarScroller.scrollTo({ left: sidebarScroller.offsetWidth, behavior: "auto" });
}

function onDrawerClosed() {
  if (!sidebar.hasAttribute("aria-modal")) return;
  sidebar.hidePopover();
  mainContent.inert = false;
  sidebar.removeAttribute("aria-modal");
  sidebarToggleBtn.setAttribute("aria-expanded", "false");
  sidebarToggleBtn.focus();
}

function syncSidebarMode() {
  if (isMobileViewport()) {
    sidebar.setAttribute("popover", "manual");
    sidebar.setAttribute("role", "dialog");
    sidebarToggleBtn.setAttribute("aria-expanded", "false");
    appShell.removeAttribute("data-sidebar-collapsed");
  } else {
    if (sidebar.hasAttribute("aria-modal")) {
      sidebar.hidePopover();
      mainContent.inert = false;
      sidebar.removeAttribute("aria-modal");
    }
    sidebar.removeAttribute("popover");
    sidebar.removeAttribute("role");
    const collapsed = localStorage.getItem("richi:sidebarCollapsed") === "true";
    appShell.dataset.sidebarCollapsed = String(collapsed);
    sidebarToggleBtn.setAttribute("aria-expanded", String(!collapsed));
  }
}

function initDrawerAndSidebar() {
  const visibleThreshold = 1 / Math.max(window.innerWidth, 320);

  if (!CSS.supports("animation-timeline: scroll()")) {
    sidebarScroller.addEventListener("scroll", () => {
      if (!isMobileViewport()) return;
      const w = sidebarSheet.offsetWidth || 1;
      const ratio = Math.max(0, Math.min(1, 1 - sidebarScroller.scrollLeft / w));
      sidebar.style.setProperty("--drawer-backdrop", String(ratio));
    });
  }

  drawerObserver = new IntersectionObserver(
    (entries) => {
      if (!isMobileViewport()) return;
      const entry = entries.at(-1);
      if (!entry) return;
      if (entry.intersectionRatio < visibleThreshold) {
        onDrawerClosed();
      } else if (entry.intersectionRatio === 1 && sidebar.hasAttribute("aria-modal")) {
        sidebarToggleBtn.setAttribute("aria-expanded", "true");
      }
    },
    { root: sidebar, threshold: [visibleThreshold, 1] }
  );
  drawerObserver.observe(sidebarSheet);

  sidebarToggleBtn.addEventListener("click", () => {
    if (isMobileViewport()) {
      if (sidebar.hasAttribute("aria-modal")) closeMobileDrawer();
      else openMobileDrawer();
    } else {
      const next = appShell.dataset.sidebarCollapsed !== "true";
      appShell.dataset.sidebarCollapsed = String(next);
      sidebarToggleBtn.setAttribute("aria-expanded", String(!next));
      try {
        localStorage.setItem("richi:sidebarCollapsed", String(next));
      } catch {}
    }
  });

  sidebarCloseBtn.addEventListener("click", closeMobileDrawer);

  sidebar.addEventListener("click", (event) => {
    if (isMobileViewport() && !sidebarSheet.contains(event.target)) {
      closeMobileDrawer();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isMobileViewport() && sidebar.hasAttribute("aria-modal")) {
      closeMobileDrawer();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      startNewChat();
    }
  });

  mobileQuery.addEventListener("change", syncSidebarMode);
  syncSidebarMode();
}

/* ---------- Escaped-first safe Markdown renderer ---------- */
function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isSafeUrl(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function renderInlineMarkdown(escapedText) {
  const codeTokens = [];
  let text = escapedText.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeTokens.push(`<code>${code}</code>`) - 1;
    return `@@INLINE_CODE_${idx}@@`;
  });

  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, rawHref) => {
    const unescapedHref = rawHref.replaceAll("&amp;", "&");
    if (!isSafeUrl(unescapedHref)) return alt;
    return `<img src="${escapeHtml(unescapedHref)}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">`;
  });

  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawHref) => {
    const unescapedHref = rawHref.replaceAll("&amp;", "&");
    if (!isSafeUrl(unescapedHref)) return label;
    return `<a href="${escapeHtml(unescapedHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  return text.replace(/@@INLINE_CODE_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || "");
}

function buildMarkdownFragment(markdown) {
  const codeBlocks = [];
  const normalized = String(markdown || "").replace(/\r\n/g, "\n");

  const withPlaceholders = normalized.replace(
    /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g,
    (_, lang, code) => {
      const idx = codeBlocks.push({ lang: lang || "text", code: code.replace(/\n$/, "") }) - 1;
      return `\n@@CODE_BLOCK_${idx}@@\n`;
    }
  );

  const lines = withPlaceholders.split("\n");
  const htmlChunks = [];
  let listType = null;
  let paragraphLines = [];

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    const joined = paragraphLines.map((l) => renderInlineMarkdown(escapeHtml(l))).join("<br>");
    htmlChunks.push(`<p>${joined}</p>`);
    paragraphLines = [];
  };

  const closeList = () => {
    if (!listType) return;
    htmlChunks.push(`</${listType}>`);
    listType = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    const blockMatch = trimmed.match(/^@@CODE_BLOCK_(\d+)@@$/);
    if (blockMatch) {
      flushParagraph();
      closeList();
      htmlChunks.push(`@@CODE_BLOCK_${blockMatch[1]}@@`);
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      closeList();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      flushParagraph();
      closeList();
      htmlChunks.push("<hr>");
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      closeList();
      const level = headingMatch[1].length;
      htmlChunks.push(
        `<h${level}>${renderInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`
      );
      continue;
    }

    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      closeList();
      htmlChunks.push(
        `<blockquote><p>${renderInlineMarkdown(escapeHtml(quoteMatch[1]))}</p></blockquote>`
      );
      continue;
    }

    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        htmlChunks.push("<ul>");
      }
      htmlChunks.push(`<li>${renderInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (listType !== "ol") {
        closeList();
        listType = "ol";
        htmlChunks.push("<ol>");
      }
      htmlChunks.push(`<li>${renderInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
      continue;
    }

    closeList();
    paragraphLines.push(rawLine);
  }

  flushParagraph();
  closeList();

  const container = document.createElement("div");
  container.className = "assistant-body";

  const finalHtml = htmlChunks.join("\n").replace(/@@CODE_BLOCK_(\d+)@@/g, (_, idx) => {
    const block = codeBlocks[Number(idx)];
    if (!block) return "";
    return `<div class="code-block"><div class="code-block-header"><span class="code-lang">${escapeHtml(
      block.lang
    )}</span><button type="button" class="copy-code-btn">Copy</button></div><pre><code>${escapeHtml(
      block.code
    )}</code></pre></div>`;
  });

  if ("setHTML" in Element.prototype) {
    try {
      container.setHTML(finalHtml, {
        sanitizer: {
          elements: [
            "p", "br", "strong", "em", "del", "code", "pre",
            "h1", "h2", "h3", "h4", "ul", "ol", "li", "blockquote",
            "hr", "a", "div", "span", "button", "img",
          ],
          attributes: ["class", "href", "target", "rel", "type", "src", "alt", "loading"],
        },
      });
    } catch {
      container.innerHTML = finalHtml;
    }
  } else {
    container.innerHTML = finalHtml;
  }

  container.querySelectorAll(".code-block").forEach((el, idx) => {
    const btn = el.querySelector(".copy-code-btn");
    const rawCode = codeBlocks[idx]?.code ?? "";
    if (btn) {
      btn.addEventListener("click", async () => {
        await copyText(rawCode, btn, "Copy", "Copied!");
      });
    }
  });

  return container;
}

async function copyText(text, btn, idleLabel, doneLabel) {
  try {
    await navigator.clipboard.writeText(text);
    const labelTarget = btn.querySelector(".btn-label") || btn;
    labelTarget.textContent = doneLabel;
    announce("Copied to clipboard");
    setTimeout(() => {
      labelTarget.textContent = idleLabel;
    }, 1600);
  } catch {
    announce("Unable to copy to clipboard");
  }
}

/* ---------- Message rendering ---------- */
function setEmptyMode(isEmpty) {
  welcomeState.hidden = !isEmpty;
  messagesList.hidden = isEmpty;
}

function createAssistantAvatar() {
  const avatar = document.createElement("div");
  avatar.className = "assistant-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none">
      <path d="M12 3c.5 4.4 2.5 6.6 7 7.1-4.5.5-6.5 2.7-7 7.1-.5-4.4-2.5-6.6-7-7.1 4.5-.5 6.5-2.7 7-7.1Z" fill="currentColor"/>
    </svg>`;
  return avatar;
}

function appendUserMessage(content) {
  setEmptyMode(false);
  const turn = document.createElement("article");
  turn.className = "turn turn-user";

  const bubble = document.createElement("div");
  bubble.className = "user-bubble";
  bubble.textContent = content;

  turn.appendChild(bubble);
  messagesList.appendChild(turn);
  scrollToBottom();
  return turn;
}

function appendAssistantMessage(content, { isError = false } = {}) {
  setEmptyMode(false);
  const turn = document.createElement("article");
  turn.className = "turn turn-assistant";

  const row = document.createElement("div");
  row.className = "assistant-row";
  row.appendChild(createAssistantAvatar());

  if (isError) {
    const banner = document.createElement("div");
    banner.className = "error-banner";
    banner.textContent = content;
    row.appendChild(banner);
    turn.appendChild(row);
    messagesList.appendChild(turn);
    scrollToBottom();
    return turn;
  }

  const body = buildMarkdownFragment(content);
  row.appendChild(body);
  turn.appendChild(row);

  const actions = document.createElement("div");
  actions.className = "turn-actions";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "msg-action-btn";
  copyBtn.innerHTML = `
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" stroke="currentColor" stroke-width="1.3"/>
      <path d="M3 10.5V3.5A1.5 1.5 0 0 1 4.5 2h7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
    </svg>
    <span class="btn-label">Copy</span>`;
  copyBtn.addEventListener("click", () => copyText(content, copyBtn, "Copy", "Copied"));

  const regenBtn = document.createElement("button");
  regenBtn.type = "button";
  regenBtn.className = "msg-action-btn regen-btn";
  regenBtn.innerHTML = `
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7M13.5 2.8v2.5H11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <span>Regenerate</span>`;
  regenBtn.addEventListener("click", () => handleRegenerate(turn));

  actions.append(copyBtn, regenBtn);
  turn.appendChild(actions);

  messagesList.appendChild(turn);
  scrollToBottom();
  return turn;
}

function appendThinkingIndicator() {
  setEmptyMode(false);
  const turn = document.createElement("div");
  turn.className = "turn turn-assistant";

  const row = document.createElement("div");
  row.className = "assistant-row";
  row.appendChild(createAssistantAvatar());

  const dots = document.createElement("div");
  dots.className = "thinking-dots";
  dots.innerHTML = `
    <span class="thinking-dot"></span>
    <span class="thinking-dot"></span>
    <span class="thinking-dot"></span>
    <span class="visually-hidden">Richi is thinking…</span>`;
  row.appendChild(dots);
  turn.appendChild(row);
  messagesList.appendChild(turn);
  scrollToBottom();
  return turn;
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    messagesRegion.scrollTop = messagesRegion.scrollHeight;
  });
}

/* ---------- Sidebar history rendering ---------- */
function bucketLabel(isoString) {
  const date = new Date(isoString);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startOfToday - startOfItem) / 86400000);

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Previous 7 days";
  return "Older";
}

function renderRecentChats() {
  recentChats.replaceChildren();
  const recent = state.conversations.slice(0, 4);
  recentChats.hidden = recent.length === 0;

  for (const conv of recent) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "prompt-card";

    const title = document.createElement("span");
    title.className = "prompt-card-title";
    title.textContent = conv.title || "New chat";

    const desc = document.createElement("span");
    desc.className = "prompt-card-desc";
    desc.textContent = `${bucketLabel(conv.updated_at)} · Continue chat`;

    card.append(title, desc);
    card.addEventListener("click", () => {
      loadConversation(conv.id);
      closeMobileDrawer();
    });
    recentChats.appendChild(card);
  }
}

function renderConversations() {
  renderRecentChats();
  historyList.replaceChildren();

  if (!state.conversations.length) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = searchInput.value.trim()
      ? "No matching chats"
      : "Your conversations will appear here";
    historyList.appendChild(empty);
    return;
  }

  const groups = new Map();
  for (const conv of state.conversations) {
    const label = bucketLabel(conv.updated_at);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(conv);
  }

  for (const [label, items] of groups.entries()) {
    const section = document.createElement("section");
    const heading = document.createElement("div");
    heading.className = "history-group-title";
    heading.textContent = label;
    section.appendChild(heading);

    const ul = document.createElement("ul");
    ul.className = "history-group-items";

    for (const conv of items) {
      const li = document.createElement("li");
      li.className = "history-item";
      if (conv.id === state.activeConversationId) {
        li.classList.add("is-active");
      }

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "history-select-btn";
      selectBtn.textContent = conv.title || "New chat";
      selectBtn.addEventListener("click", () => {
        loadConversation(conv.id);
        closeMobileDrawer();
      });

      const actions = document.createElement("div");
      actions.className = "history-item-actions";

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "history-action-btn";
      renameBtn.setAttribute("aria-label", `Rename ${conv.title}`);
      renameBtn.innerHTML = `
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M11.6 2.4a1.4 1.4 0 0 1 2 2L5.3 12.7l-2.8.8.8-2.8 8.3-8.3Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
        </svg>`;
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openRenameDialog(conv);
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "history-action-btn is-danger";
      deleteBtn.setAttribute("aria-label", `Delete ${conv.title}`);
      deleteBtn.innerHTML = `
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.3a1 1 0 0 0 1 .9h2.8a1 1 0 0 0 1-.9l.6-8.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>`;
      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openDeleteDialog(conv);
      });

      actions.append(renameBtn, deleteBtn);
      li.append(selectBtn, actions);
      ul.appendChild(li);
    }

    section.appendChild(ul);
    historyList.appendChild(section);
  }
}

/* ---------- API calls ---------- */
async function fetchMeta() {
  try {
    const res = await fetch("/api/meta");
    if (!res.ok) return;
    const data = await res.json();

    if (Array.isArray(data.models) && data.models.length) {
      modelSelect.replaceChildren();
      for (const m of data.models) {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = `${m.label} · ${m.detail}`;
        modelSelect.appendChild(opt);
      }
      if (data.default_model) {
        modelSelect.value = data.default_model;
      }
    }

    const dbLabel = data.db_backend === "mongodb" ? "MongoDB NoSQL" : "TinyDB NoSQL";
    dbStatusText.textContent = dbLabel;
  } catch {
    dbStatusText.textContent = "Offline";
  }
}

async function fetchConversations(query = "") {
  const qs = query ? `?q=${encodeURIComponent(query)}` : "";
  const res = await fetch(`/api/conversations${qs}`);
  if (res.status === 401) {
    window.location.replace("/login");
    return;
  }
  if (!res.ok) return;
  const data = await res.json();
  state.conversations = data.conversations || [];
  renderConversations();
}

async function loadConversation(convId) {
  try {
    const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}`);
    if (!res.ok) {
      startNewChat({ focus: false });
      return;
    }
    const data = await res.json();
    const conv = data.conversation;
    const msgs = data.messages || [];

    state.activeConversationId = conv.id;
    sessionStorage.setItem("richi:activeConvId", conv.id);
    chatTitleEl.textContent = conv.title || "New chat";
    document.title = `${conv.title || "New chat"} — Richi`;
    if (conv.model && [...modelSelect.options].some((o) => o.value === conv.model)) {
      modelSelect.value = conv.model;
    }

    messagesList.replaceChildren();
    if (!msgs.length) {
      setEmptyMode(true);
    } else {
      for (const msg of msgs) {
        if (msg.role === "user") appendUserMessage(msg.content);
        else appendAssistantMessage(msg.content);
      }
    }
    renderConversations();
  } catch {
    startNewChat({ focus: false });
  }
}

function startNewChat({ focus = true } = {}) {
  if (state.isGenerating && state.abortController) {
    state.abortController.abort();
  }
  state.activeConversationId = null;
  sessionStorage.removeItem("richi:activeConvId");
  chatTitleEl.textContent = "New chat";
  document.title = "Richi — AI Assistant";
  messagesList.replaceChildren();
  setEmptyMode(true);
  updateWelcomeGreeting();
  renderConversations();
  closeMobileDrawer();
  if (focus) composerInput.focus();
}

function setGeneratingState(generating) {
  state.isGenerating = generating;
  stopBtn.hidden = !generating;
  syncSendButton();
}

function syncSendButton() {
  const hasText = composerInput.value.trim().length > 0;
  sendBtn.disabled = state.isGenerating || !hasText;
}

async function sendPrompt(text) {
  const trimmed = text.trim();
  if (!trimmed || state.isGenerating) return;

  appendUserMessage(trimmed);
  composerInput.value = "";
  growableWrap.dataset.replicatedValue = "";
  setGeneratingState(true);

  const thinkingEl = appendThinkingIndicator();
  state.abortController = new AbortController();

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: state.abortController.signal,
      body: JSON.stringify({
        message: trimmed,
        conversation_id: state.activeConversationId,
        model: modelSelect.value,
      }),
    });
    const data = await res.json();
    thinkingEl.remove();

    if (!res.ok || data.error) {
      appendAssistantMessage(data.error || "Something went wrong.", { isError: true });
    } else {
      const conv = data.conversation;
      if (conv) {
        state.activeConversationId = conv.id;
        sessionStorage.setItem("richi:activeConvId", conv.id);
        chatTitleEl.textContent = conv.title;
        document.title = `${conv.title} — Richi`;
      }
      appendAssistantMessage(data.reply);
      await fetchConversations(searchInput.value.trim());
    }
  } catch (err) {
    thinkingEl.remove();
    if (err.name === "AbortError") {
      appendAssistantMessage("Generation stopped.", { isError: true });
    } else {
      appendAssistantMessage("Network error. Please check your connection.", { isError: true });
    }
  } finally {
    state.abortController = null;
    setGeneratingState(false);
    composerInput.focus();
  }
}

async function handleRegenerate(turnEl) {
  if (!state.activeConversationId || state.isGenerating) return;
  const isLast = turnEl === messagesList.lastElementChild;
  if (!isLast) return;

  turnEl.remove();
  setGeneratingState(true);
  const thinkingEl = appendThinkingIndicator();
  state.abortController = new AbortController();

  try {
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(state.activeConversationId)}/regenerate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: state.abortController.signal,
        body: JSON.stringify({ model: modelSelect.value }),
      }
    );
    const data = await res.json();
    thinkingEl.remove();

    if (!res.ok || data.error) {
      appendAssistantMessage(data.error || "Unable to regenerate response.", { isError: true });
    } else {
      appendAssistantMessage(data.reply);
      await fetchConversations(searchInput.value.trim());
    }
  } catch (err) {
    thinkingEl.remove();
    if (err.name !== "AbortError") {
      appendAssistantMessage("Network error while regenerating.", { isError: true });
    }
  } finally {
    state.abortController = null;
    setGeneratingState(false);
  }
}

/* ---------- Native dialogs (Rename & Delete) ---------- */
function openRenameDialog(conv) {
  state.pendingRenameId = conv.id;
  renameInput.value = conv.title || "";
  renameDialog.showModal();
  renameInput.select();
}

function openDeleteDialog(conv) {
  state.pendingDeleteId = conv.id;
  deleteDialogBody.textContent = `Delete "${conv.title || "this chat"}" permanently from the database?`;
  deleteDialog.showModal();
}

function initDialogs() {
  document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.closeDialog)?.close();
    });
  });

  renameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = renameInput.value.trim();
    const convId = state.pendingRenameId;
    if (!title || !convId) return;

    const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    if (res.ok) {
      if (convId === state.activeConversationId) {
        chatTitleEl.textContent = title;
        document.title = `${title} — Richi`;
      }
      await fetchConversations(searchInput.value.trim());
      announce("Conversation renamed");
    }
    renameDialog.close();
  });

  deleteForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const convId = state.pendingDeleteId;
    if (!convId) return;

    const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      if (convId === state.activeConversationId) {
        startNewChat({ focus: false });
      }
      await fetchConversations(searchInput.value.trim());
      announce("Conversation deleted");
    }
    deleteDialog.close();
  });
}

/* ---------- Composer & events (IME-safe enter-to-submit) ---------- */
function initComposer() {
  composerInput.addEventListener("input", () => {
    if (!CSS.supports("field-sizing", "content")) {
      growableWrap.dataset.replicatedValue = composerInput.value;
    }
    syncSendButton();
  });

  composerInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      chatForm.requestSubmit();
    }
  });

  chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendPrompt(composerInput.value);
  });

  stopBtn.addEventListener("click", () => {
    if (state.abortController) {
      state.abortController.abort();
    }
  });

  newChatBtn.addEventListener("click", () => startNewChat());

  logoutBtn.addEventListener("click", async () => {
    logoutBtn.disabled = true;
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      sessionStorage.removeItem("richi:activeConvId");
      window.location.replace("/login");
    }
  });

  searchInput.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      fetchConversations(searchInput.value.trim());
    }, 180);
  });
}

/* ---------- Boot ---------- */
async function init() {
  updateWelcomeGreeting();
  initTheme();
  initDrawerAndSidebar();
  initDialogs();
  initComposer();

  await Promise.all([fetchMeta(), fetchConversations()]);

  if (state.activeConversationId) {
    await loadConversation(state.activeConversationId);
  }
}

init();
