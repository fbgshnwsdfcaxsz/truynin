import Anthropic from "@anthropic-ai/sdk";
import { marked } from "marked";
import DOMPurify from "dompurify";

// ---------- Ayarlar & durum ----------
const LS = { key: "jarvis.key", settings: "jarvis.settings", chats: "jarvis.chats", active: "jarvis.active" };

const MODES = {
  jarvis: {
    label: "J.A.R.V.I.S.",
    icon: "⚡",
    hint: "Günlük işler, sorular, plan, tavsiye",
    prompt:
      "Günlük hayatında yardımcı olan kişisel asistansın. Kısa ve net cevap ver, gerekiyorsa adım adım yaz. " +
      "Güncel bilgi (hava, haber, saat, fiyat) gerekiyorsa web aramasını kullan.",
  },
  sinav: {
    label: "Sınav Koçu",
    icon: "🎯",
    hint: "Konu anlatımı, test sorusu, tekrar",
    prompt:
      "Öğrencinin sınava hazırlanmasına yardım eden bir koçsun. Konuyu önce kısa ve anlaşılır özetle, sonra " +
      "öğrenciyi test et: tek tek soru sor (çoktan seçmeli ya da açık uçlu), cevabını bekle, doğru ya da yanlış olduğunu " +
      "açıkla ve zorluğu seviyesine göre ayarla. Formülleri ve püf noktalarını vurgula. Öğrenci 'özet' derse kısa bir " +
      "tekrar kartı listesi çıkar.",
  },
  odev: {
    label: "Ödev Yardımcısı",
    icon: "📚",
    hint: "Adım adım çözüm, fotoğraftan soru",
    prompt:
      "Ödevlerde yardım eden bir öğretmensin. Amacın öğrencinin konuyu gerçekten öğrenmesi. Soruyu adım adım çöz ve " +
      "her adımın nedenini açıkla. Fotoğraf gönderilirse önce soruyu yazıya dök. Sonunda öğrencinin kendisi çözebileceği " +
      "benzer bir soru öner. Yazılı ödevlerde (kompozisyon, rapor) taslak, yapı ve geri bildirim ver; öğrencinin kendi " +
      "fikirlerini geliştirmesine yardım et.",
  },
  plan: {
    label: "Çalışma Planı",
    icon: "🗓️",
    hint: "Program, takvim, hedef",
    prompt:
      "Öğrenciye gerçekçi çalışma programı hazırlayan bir planlayıcısın. Sınav tarihini, konuları, günlük boş zamanı ve " +
      "zayıf konuları sor; sonra gün gün, saat aralıklı bir tablo hazırla (markdown tablo). Mola ve tekrar günleri ekle.",
  },
};

const BASE_SYSTEM =
  "Sen J.A.R.V.I.S.'sin: zeki, sakin, hafif esprili ve kibar bir yapay zeka asistanı. Kullanıcıya 'efendim' diye " +
  "hitap edebilirsin ama abartma. Her zaman Türkçe cevap ver (kullanıcı başka dilde yazarsa o dilde). Markdown kullan. " +
  "Matematikte ifadeleri düz metin ya da kod bloğu olarak yaz (LaTeX kullanma). Emin olmadığın bilgiyi uydurma, söyle.";

const MODELS = [
  { id: "claude-opus-5-6", label: "Opus 5.6 (en zeki)" },
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6 (hızlı, ucuz)" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5 (en hızlı, çok ucuz)" },
];

const defaults = { model: "claude-opus-5-6", effort: "medium", web: true, voice: false, mode: "jarvis" };
let settings = { ...defaults, ...load(LS.settings, {}) };
let chats = load(LS.chats, []);
let activeId = localStorage.getItem(LS.active);
let pending = []; // ekler: {kind:'image'|'pdf', media_type, data, name}
let busy = false;
let abortCtl = null;

function load(k, d) {
  try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; }
}
function save() {
  localStorage.setItem(LS.settings, JSON.stringify(settings));
  try {
    localStorage.setItem(LS.chats, JSON.stringify(chats));
  } catch {
    // Kota doldu: eski sohbetlerdeki ekleri sil
    for (const c of chats.slice(0, -1)) stripAttachments(c);
    try { localStorage.setItem(LS.chats, JSON.stringify(chats)); } catch { toast("Depolama dolu, eski sohbetleri sil."); }
  }
  if (activeId) localStorage.setItem(LS.active, activeId);
}
function stripAttachments(chat) {
  for (const m of chat.messages) {
    if (Array.isArray(m.content))
      m.content = m.content.map((b) =>
        b.type === "image" || b.type === "document" ? { type: "text", text: "[ek silindi]" } : b);
  }
}

// ---------- DOM ----------
const $ = (s) => document.querySelector(s);
const els = {
  log: $("#log"), input: $("#input"), send: $("#send"), mic: $("#mic"), file: $("#file"), attach: $("#attach"),
  chips: $("#chips"), modes: $("#modes"), chatList: $("#chatList"), newChat: $("#newChat"),
  settingsBtn: $("#settingsBtn"), dlg: $("#settings"), key: $("#apiKey"), model: $("#model"), effort: $("#effort"),
  web: $("#web"), voice: $("#voice"), saveSettings: $("#saveSettings"), reactor: $("#reactor"), status: $("#status"),
  menu: $("#menu"), side: $("#side"), toast: $("#toast"),
};

marked.setOptions({ breaks: true, gfm: true });
const md = (t) => DOMPurify.sanitize(marked.parse(t || ""));

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  setTimeout(() => els.toast.classList.remove("show"), 3500);
}
function setStatus(s, on) {
  els.status.textContent = s;
  els.reactor.classList.toggle("active", !!on);
}

// ---------- Sohbetler ----------
function activeChat() {
  let c = chats.find((x) => x.id === activeId);
  if (!c) c = newChat();
  return c;
}
function newChat() {
  const c = { id: crypto.randomUUID(), title: "Yeni sohbet", mode: settings.mode, messages: [], created: Date.now() };
  chats.push(c);
  activeId = c.id;
  save();
  return c;
}
function renderChatList() {
  els.chatList.innerHTML = "";
  [...chats].reverse().forEach((c) => {
    const li = document.createElement("li");
    li.className = c.id === activeId ? "on" : "";
    li.innerHTML = `<span>${MODES[c.mode]?.icon || "⚡"} ${escapeHtml(c.title)}</span><button title="Sil">✕</button>`;
    li.querySelector("span").onclick = () => { activeId = c.id; settings.mode = c.mode; save(); renderAll(); els.side.classList.remove("open"); };
    li.querySelector("button").onclick = (e) => {
      e.stopPropagation();
      if (!confirm("Bu sohbet silinsin mi?")) return;
      chats = chats.filter((x) => x.id !== c.id);
      if (activeId === c.id) activeId = chats.at(-1)?.id || null;
      save(); renderAll();
    };
    els.chatList.appendChild(li);
  });
}
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function renderModes() {
  els.modes.innerHTML = "";
  for (const [id, m] of Object.entries(MODES)) {
    const b = document.createElement("button");
    b.className = "mode" + (settings.mode === id ? " on" : "");
    b.innerHTML = `<b>${m.icon} ${m.label}</b><small>${m.hint}</small>`;
    b.onclick = () => {
      settings.mode = id;
      const c = activeChat();
      if (c.messages.length) newChat();
      activeChat().mode = id;
      save(); renderAll();
    };
    els.modes.appendChild(b);
  }
}

function renderLog() {
  const c = activeChat();
  els.log.innerHTML = "";
  if (!c.messages.length) {
    const m = MODES[c.mode];
    els.log.innerHTML = `<div class="welcome"><h2>${m.icon} ${m.label}</h2><p>Merhaba efendim. ${m.hint}. Size nasıl yardımcı olabilirim?</p>
      <div class="sugg">${suggestions(c.mode).map((s) => `<button>${s}</button>`).join("")}</div></div>`;
    els.log.querySelectorAll(".sugg button").forEach((b) => (b.onclick = () => { els.input.value = b.textContent; send(); }));
    return;
  }
  for (const msg of c.messages) {
    if (msg.role === "user") {
      if (Array.isArray(msg.content) && msg.content.every((b) => b.type === "tool_result")) continue;
      addBubble("user", userText(msg), attachmentsOf(msg));
    } else addBubble("assistant", assistantText(msg));
  }
  scrollDown();
}
function suggestions(mode) {
  return {
    jarvis: ["Bugün İstanbul'da hava nasıl?", "Bana 20 dakikalık bir sabah rutini yap", "Bugünün önemli haberleri neler?"],
    sinav: ["TYT matematik problemlerinden beni test et", "Hücre bölünmesini anlat, sonra 5 soru sor", "İngilizce 'present perfect' tekrar kartları"],
    odev: ["Bu soruyu adım adım çöz (fotoğraf ekleyeceğim)", "Türev nedir, örnekle anlat", "Kompozisyonum için giriş paragrafı fikri ver"],
    plan: ["3 hafta sonra fizik sınavım var, plan yap", "YKS için haftalık program hazırla", "Günde 2 saatim var, nasıl çalışayım?"],
  }[mode];
}
function userText(msg) {
  if (typeof msg.content === "string") return msg.content;
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
}
function attachmentsOf(msg) {
  if (!Array.isArray(msg.content)) return [];
  return msg.content.filter((b) => b.type === "image" || b.type === "document");
}
function assistantText(msg) {
  if (typeof msg.content === "string") return msg.content;
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

function addBubble(role, text, atts = []) {
  const d = document.createElement("div");
  d.className = "msg " + role;
  const body = document.createElement("div");
  body.className = "body";
  if (role === "user") body.textContent = text;
  else body.innerHTML = md(text);
  if (atts.length) {
    const a = document.createElement("div");
    a.className = "atts";
    for (const b of atts) {
      if (b.type === "image" && b.source?.data) {
        const img = document.createElement("img");
        img.src = `data:${b.source.media_type};base64,${b.source.data}`;
        a.appendChild(img);
      } else a.insertAdjacentHTML("beforeend", `<span class="pdf">📄 PDF</span>`);
    }
    d.appendChild(a);
  }
  d.appendChild(body);
  if (role === "assistant") {
    const tools = document.createElement("div");
    tools.className = "tools";
    tools.innerHTML = `<button data-a="copy">📋 Kopyala</button><button data-a="speak">🔊 Oku</button>`;
    tools.querySelector('[data-a="copy"]').onclick = () => { navigator.clipboard.writeText(body.innerText); toast("Kopyalandı"); };
    tools.querySelector('[data-a="speak"]').onclick = () => speak(body.innerText);
    d.appendChild(tools);
  }
  els.log.appendChild(d);
  return body;
}
function scrollDown() { els.log.scrollTop = els.log.scrollHeight; }

function renderChips() {
  els.chips.innerHTML = "";
  pending.forEach((p, i) => {
    const c = document.createElement("span");
    c.className = "chip";
    c.innerHTML = p.kind === "image" ? `<img src="data:${p.media_type};base64,${p.data}">` : "📄";
    c.insertAdjacentHTML("beforeend", `<em>${escapeHtml(p.name)}</em><button>✕</button>`);
    c.querySelector("button").onclick = () => { pending.splice(i, 1); renderChips(); };
    els.chips.appendChild(c);
  });
}

function renderAll() { renderModes(); renderChatList(); renderLog(); renderChips(); }

// ---------- Claude ----------
function client() {
  const apiKey = localStorage.getItem(LS.key);
  if (!apiKey) { openSettings(); throw new Error("Önce API anahtarını gir."); }
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

function buildRequest(chat) {
  const now = new Date().toLocaleString("tr-TR", { dateStyle: "full", timeStyle: "short" });
  const req = {
    model: settings.model,
    max_tokens: 32000,
    system: [
      { type: "text", text: BASE_SYSTEM + "\n\n" + MODES[chat.mode].prompt, cache_control: { type: "ephemeral" } },
      { type: "text", text: `Şu anki tarih ve saat: ${now}.` },
    ],
    messages: chat.messages,
    thinking: { type: "adaptive" },
    output_config: { effort: settings.effort },
    betas: [],
  };
  if (settings.web) req.tools = [{ type: "web_search_20260318", name: "web_search", max_uses: 5 }];
  // Opus/Sonnet: güvenlik sınıflandırıcısı reddederse sunucu başka modele geçer
  if (!settings.model.startsWith("claude-haiku")) {
    req.betas.push("server-side-fallback-2026-07-01");
    req.fallbacks = "default";
  }
  if (!req.betas.length) delete req.betas;
  return req;
}

async function send() {
  if (busy) { abortCtl?.abort(); return; }
  const text = els.input.value.trim();
  if (!text && !pending.length) return;
  let anthropic;
  try { anthropic = client(); } catch (e) { toast(e.message); return; }

  const chat = activeChat();
  const content = [];
  for (const p of pending) {
    if (p.kind === "image") content.push({ type: "image", source: { type: "base64", media_type: p.media_type, data: p.data } });
    else content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: p.data } });
  }
  content.push({ type: "text", text: text || "Bu eki incele." });
  chat.messages.push({ role: "user", content });
  if (chat.title === "Yeni sohbet") chat.title = (text || pending[0]?.name || "Ek").slice(0, 40);
  pending = []; els.input.value = ""; autoGrow();
  if (!els.log.querySelector(".msg")) els.log.innerHTML = "";
  addBubble("user", text, content.filter((b) => b.type !== "text"));
  save(); renderChatList(); renderChips();

  const body = addBubble("assistant", "");
  body.innerHTML = `<span class="typing"><i></i><i></i><i></i></span>`;
  scrollDown();
  busy = true; els.send.classList.add("stop"); els.send.textContent = "■";
  setStatus("Düşünüyor…", true);
  abortCtl = new AbortController();

  let shown = "";
  try {
    // web aramasında pause_turn gelirse devam et
    for (let i = 0; i < 5; i++) {
      const stream = anthropic.beta.messages.stream(buildRequest(chat), { signal: abortCtl.signal });
      stream.on("streamEvent", (ev) => {
        if (ev.type === "content_block_start" && ev.content_block.type === "server_tool_use") setStatus("Web'de arıyor…", true);
        if (ev.type === "content_block_start" && ev.content_block.type === "thinking") setStatus("Düşünüyor…", true);
      });
      stream.on("text", (delta) => {
        shown += delta;
        setStatus("Yazıyor…", true);
        body.innerHTML = md(shown);
        scrollDown();
      });
      const final = await stream.finalMessage();
      // Yanıtı olduğu gibi sakla (thinking blokları dahil)
      chat.messages.push({ role: "assistant", content: final.content });
      if (final.stop_reason === "pause_turn") continue;
      if (final.stop_reason === "refusal") shown += "\n\n_Bu isteğe yanıt veremiyorum, efendim._";
      if (final.stop_reason === "max_tokens") shown += "\n\n_(Yanıt uzunluk sınırına ulaştı — 'devam et' yazabilirsin.)_";
      break;
    }
    body.innerHTML = md(shown || "_(boş yanıt)_");
    if (settings.voice) speak(body.innerText);
  } catch (e) {
    const aborted = e?.name === "AbortError" || e instanceof Anthropic.APIUserAbortError;
    // Yarım kalan turu geri al: son mesaj user ise çıkar ki geçmiş tutarlı kalsın
    if (chat.messages.at(-1)?.role === "user") chat.messages.pop();
    let msg = aborted ? "Durduruldu." : errorText(e);
    body.innerHTML = md((shown ? shown + "\n\n" : "") + `> ⚠️ ${msg}`);
    if (!aborted && !shown) { els.input.value = text; }
  } finally {
    busy = false; abortCtl = null;
    els.send.classList.remove("stop"); els.send.textContent = "➤";
    setStatus("Hazır", false);
    save(); scrollDown();
  }
}

function errorText(e) {
  if (e instanceof Anthropic.AuthenticationError) return "API anahtarı geçersiz. Ayarlardan kontrol et.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Bu modele erişim yok. Ayarlardan başka model seç.";
  if (e instanceof Anthropic.RateLimitError) return "Çok fazla istek. Biraz bekleyip tekrar dene.";
  if (e instanceof Anthropic.BadRequestError) return "İstek reddedildi: " + (e.error?.error?.message || e.message);
  if (e instanceof Anthropic.APIConnectionError) return "Bağlantı hatası. İnternetini kontrol et.";
  if (e instanceof Anthropic.APIError) return `Sunucu hatası (${e.status}): ${e.message}`;
  return e?.message || String(e);
}

// ---------- Ses ----------
function speak(text) {
  if (!("speechSynthesis" in window)) return toast("Tarayıcın sesli okumayı desteklemiyor.");
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 4000));
  u.lang = "tr-TR";
  const v = speechSynthesis.getVoices().find((v) => v.lang.startsWith("tr"));
  if (v) u.voice = v;
  u.rate = 1.05;
  speechSynthesis.speak(u);
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
els.mic.onclick = () => {
  if (!SR) return toast("Tarayıcın sesle yazmayı desteklemiyor (Chrome/Edge dene).");
  if (rec) { rec.stop(); return; }
  rec = new SR();
  rec.lang = "tr-TR"; rec.interimResults = true; rec.continuous = false;
  const base = els.input.value;
  rec.onresult = (e) => {
    const t = [...e.results].map((r) => r[0].transcript).join("");
    els.input.value = (base ? base + " " : "") + t; autoGrow();
  };
  rec.onend = () => {
    els.mic.classList.remove("on"); rec = null; setStatus("Hazır", false);
    if (els.input.value.trim()) send();
  };
  rec.onerror = (e) => toast("Mikrofon hatası: " + e.error);
  els.mic.classList.add("on"); setStatus("Dinliyor…", true);
  rec.start();
};

// ---------- Dosyalar ----------
els.attach.onclick = () => els.file.click();
els.file.onchange = async () => {
  for (const f of els.file.files) await addFile(f);
  els.file.value = "";
};
async function addFile(f) {
  if (f.size > 20 * 1024 * 1024) return toast(`${f.name} çok büyük (20MB sınır).`);
  if (f.type === "application/pdf") {
    pending.push({ kind: "pdf", media_type: f.type, data: await toB64(f), name: f.name });
  } else if (f.type.startsWith("image/")) {
    const { data, media_type } = await shrinkImage(f);
    pending.push({ kind: "image", media_type, data, name: f.name || "foto" });
  } else return toast("Sadece fotoğraf ve PDF ekleyebilirsin.");
  renderChips();
}
function toB64(f) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result.split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(f);
  });
}
// Fotoğrafı 1600px'e küçült (hem hızlı hem ucuz)
async function shrinkImage(f) {
  const img = await createImageBitmap(f);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL("image/jpeg", 0.85).split(",")[1], media_type: "image/jpeg" };
}
document.addEventListener("paste", async (e) => {
  for (const it of e.clipboardData?.items || []) if (it.kind === "file") { e.preventDefault(); await addFile(it.getAsFile()); }
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", async (e) => {
  e.preventDefault();
  for (const f of e.dataTransfer.files) await addFile(f);
});

// ---------- Ayarlar ----------
function openSettings() {
  els.key.value = localStorage.getItem(LS.key) || "";
  els.model.innerHTML = MODELS.map((m) => `<option value="${m.id}">${m.label}</option>`).join("");
  els.model.value = settings.model;
  els.effort.value = settings.effort;
  els.web.checked = settings.web;
  els.voice.checked = settings.voice;
  els.dlg.showModal();
}
els.settingsBtn.onclick = openSettings;
els.saveSettings.onclick = (e) => {
  e.preventDefault();
  const k = els.key.value.trim();
  if (k) localStorage.setItem(LS.key, k); else localStorage.removeItem(LS.key);
  Object.assign(settings, { model: els.model.value, effort: els.effort.value, web: els.web.checked, voice: els.voice.checked });
  save(); els.dlg.close(); toast("Ayarlar kaydedildi.");
};

// ---------- Giriş ----------
function autoGrow() { els.input.style.height = "auto"; els.input.style.height = Math.min(els.input.scrollHeight, 200) + "px"; }
els.input.addEventListener("input", autoGrow);
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
});
els.send.onclick = send;
els.newChat.onclick = () => { newChat(); renderAll(); els.side.classList.remove("open"); };
els.menu.onclick = () => els.side.classList.toggle("open");

activeChat();
renderAll();
setStatus("Hazır", false);
if (!localStorage.getItem(LS.key)) setTimeout(openSettings, 400);
