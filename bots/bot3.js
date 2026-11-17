// ======================================================
//  PROTECTED ZONE - JANGAN DIEDIT MANUAL
// ======================================================

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { Telegraf, Input } = require("telegraf");

const CONFIG = {
  token: "9052141036:AAFJU6T6W4GkQSyqlA5W3GB8eUCjz1jefQo",
  botName: "bot3",
  groqKey: process.env.GROQ_KEY,
  geminiKey: process.env.GEMINI_KEY,
  groqModel: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  maxPromptLength: 1000,
  requestTimeoutMs: 60_000
};

const ADMIN_ID = 5756073668;

if (!CONFIG.token) throw new Error("BOT_TOKEN belum di-set");
if (!CONFIG.groqKey && !CONFIG.geminiKey) {
  throw new Error("Isi minimal salah satu: GROQ_KEY atau GEMINI_KEY");
}

// Kata yang disebut user -> ekstensi file
const FILE_TYPES = {
  js: "js", javascript: "js", node: "js", nodejs: "js",
  ts: "ts", typescript: "ts",
  xml: "xml",
  html: "html", htm: "html",
  css: "css",
  json: "json",
  py: "py", python: "py",
  lua: "lua",
  php: "php",
  sql: "sql",
  txt: "txt",
  java: "java",
  cpp: "cpp", "c++": "cpp",
  md: "md", markdown: "md",
  yml: "yml", yaml: "yml"
};

const REQUEST_VERBS =
  /\b(buat|buatin|buatkan|bikin|bikinin|tulis|tulisin|kirim|generate|kasih|berikan|minta)\b/i;

const HINT =
  'Ketik permintaan kode, contoh: "buatin kode js untuk hitung luas lingkaran"';

// Pecah teks jadi token, lalu cari format pertama yang dikenal
function detectFileType(text) {
  const tokens = text.toLowerCase().split(/[^a-z0-9+#]+/).filter(Boolean);
  for (const token of tokens) {
    if (FILE_TYPES[token]) return FILE_TYPES[token];
  }
  return null;
}

const systemPrompt = (ext) =>
  `Kamu generator kode. Balas HANYA dengan satu blok kode markdown berformat ${ext}. ` +
  `Tanpa penjelasan di luar blok kode. Kode harus lengkap dan siap dijalankan.`;

async function askGroq(prompt, ext) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${CONFIG.groqKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: CONFIG.groqModel,
      temperature: 0.2,
      messages: [
        { role: "system", content: systemPrompt(ext) },
        { role: "user", content: prompt }
      ]
    }),
    signal: AbortSignal.timeout(CONFIG.requestTimeoutMs)
  });

  if (!res.ok) throw new Error(`Groq ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

async function askGemini(prompt, ext) {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${CONFIG.geminiModel}:generateContent`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "x-goog-api-key": CONFIG.geminiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt(ext) }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 }
    }),
    signal: AbortSignal.timeout(CONFIG.requestTimeoutMs)
  });

  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return (data.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("");
}

// Coba Groq dulu, kalau gagal lanjut ke Gemini
async function generateCode(prompt, ext) {
  if (CONFIG.groqKey) {
    try {
      return await askGroq(prompt, ext);
    } catch (err) {
      await logToAdmin(`[${CONFIG.botName}] Groq gagal, pakai Gemini:\n${err.message}`);
    }
  }
  if (CONFIG.geminiKey) return askGemini(prompt, ext);
  throw new Error("Tidak ada provider AI yang tersedia");
}

// Ambil isi blok ```...```; kalau tidak ada, pakai teks mentah
function extractCode(text) {
  const match = text.match(/```[^\n]*\n([\s\S]*?)```/);
  return (match ? match[1] : text).trim();
}

const bot = new Telegraf(CONFIG.token);

// Kirim log error ke admin di Telegram
async function logToAdmin(text) {
  console.error(text);
  try {
    await bot.telegram.sendMessage(ADMIN_ID, text.slice(0, 3500));
  } catch (e) {
    console.error("Gagal kirim log ke admin:", e.message);
  }
}

bot.catch((err) => {
  logToAdmin(`[${CONFIG.botName}] error:\n${err.message}`);
});

bot.start((ctx) => ctx.reply(`Halo! Ini ${CONFIG.botName} aktif.`));
bot.command("ping", (ctx) => ctx.reply("pong 🏓"));
bot.command("info", (ctx) =>
  ctx.reply(`Bot: ${CONFIG.botName}\nStatus: Online`)
);

bot.on("text", async (ctx) => {
  const text = ctx.message.text.trim();

  if (text.startsWith("/")) {
    return ctx.reply("Perintah tidak dikenal. Coba /ping atau /info.");
  }

  if (text.length > CONFIG.maxPromptLength) {
    return ctx.reply(`Permintaan terlalu panjang (maks ${CONFIG.maxPromptLength} karakter).`);
  }

  const ext = detectFileType(text);
  if (!ext || !REQUEST_VERBS.test(text)) {
    return ctx.reply(HINT);
  }

  try {
    await ctx.sendChatAction("upload_document");

    const raw = await generateCode(text, ext);
    const code = extractCode(raw);

    if (!code) {
      return ctx.reply("AI tidak menghasilkan kode. Coba ulangi dengan permintaan yang lebih jelas.");
    }

    const filename = `kode.${ext}`;
    await ctx.replyWithDocument(
      Input.fromBuffer(Buffer.from(code, "utf-8"), filename),
      { caption: `Kode ${ext.toUpperCase()} siap ✅` }
    );
  } catch (err) {
    await logToAdmin(`[${CONFIG.botName}] gagal buat file:\n${err.stack || err.message}`);
    await ctx.reply("Gagal membuat file, coba lagi nanti.");
  }
});

bot
  .launch({ dropPendingUpdates: true })
  .then(() => console.log(`[${CONFIG.botName}] started successfully`))
  .catch((err) => console.error(`[${CONFIG.botName}] failed:`, err.message));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));

module.exports = bot;