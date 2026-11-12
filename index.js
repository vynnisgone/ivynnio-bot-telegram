const { Telegraf } = require("telegraf");
const sqlite3 = require("sqlite3").verbose();
const fs = require("fs");
const path = require("path");
const moment = require("moment");
const axios = require("axios");
const express = require("express");
const chalk = require("chalk");
require("dotenv").config();

// ==================== CONFIG ====================
const BOT_TOKEN = process.env.BOT_TOKEN;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_USERNAME = process.env.GITHUB_USERNAME;
const GITHUB_REPO = process.env.GITHUB_REPO;
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";

const missing = [];
if (!BOT_TOKEN) missing.push("BOT_TOKEN");
if (!GITHUB_TOKEN) missing.push("GITHUB_TOKEN");
if (!GITHUB_USERNAME) missing.push("GITHUB_USERNAME");
if (!GITHUB_REPO) missing.push("GITHUB_REPO");
if (missing.length) {
  console.error(chalk.red(`Missing env: ${missing.join(", ")}`));
  process.exit(1);
}

const OWNER_USER_ID = 5756073668;
const OwnerName = "@Reyvinaldo";
const DATABASE_FILE = "user_data.db";
const BOTS_DIR = path.join(__dirname, "bots");
const MAX_FILE_SIZE = 500 * 1024;
const PORT = process.env.PORT || 3000;

if (!fs.existsSync(BOTS_DIR)) fs.mkdirSync(BOTS_DIR, { recursive: true });

// ==================== LOGGER ====================
const log = {
  info: (tag, m) => console.log(chalk.cyan(`[${tag}] ${m}`)),
  ok: (tag, m) => console.log(chalk.green(`[${tag}] ${m}`)),
  warn: (tag, m) => console.log(chalk.yellow(`[${tag}] ${m}`)),
  err: (tag, m) => console.error(chalk.red(`[${tag}] ${m}`)),
};

// ==================== APP ====================
const app = express();
const bot = new Telegraf(BOT_TOKEN);
const botStartTime = Date.now();
const activeChildBots = new Map();
let addingBot = false;
const lastCmdAt = new Map();

process.on("unhandledRejection", (r) => log.err("UNHANDLED", r?.message || String(r)));
process.on("uncaughtException", (e) => log.err("UNCAUGHT", e.message));

// ==================== DB ====================
const db = new sqlite3.Database(DATABASE_FILE, (err) => {
  if (err) {
    log.err("DB", err.message);
    process.exit(1);
  }
  log.ok("DB", "Connected to SQLite");
});

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    })
  );
const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)))
  );
const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])))
  );

async function createTables() {
  await dbRun(`CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY,
    first_name TEXT,
    last_name TEXT,
    username TEXT,
    status_role TEXT,
    message_time TEXT,
    chat_id INTEGER
  )`);
  await dbRun(`CREATE TABLE IF NOT EXISTS deployed_bots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_name TEXT UNIQUE NOT NULL,
    token TEXT NOT NULL,
    file_name TEXT NOT NULL,
    created_at TEXT,
    last_updated TEXT
  )`);
  log.ok("DB", "Tables ready");
}

// ==================== HELPERS ====================
function ownerOnly(ctx) {
  if (ctx.from.id !== OWNER_USER_ID) {
    ctx.reply("❌ Owner only.").catch(() => {});
    return false;
  }
  return true;
}

function rateLimit(ctx, ms = 1500) {
  const id = ctx.from.id;
  const now = Date.now();
  const last = lastCmdAt.get(id) || 0;
  if (now - last < ms) return false;
  lastCmdAt.set(id, now);
  return true;
}

function maskToken(t) {
  if (!t || t.length < 12) return "***";
  return `${t.slice(0, 6)}***${t.slice(-4)}`;
}

function fmtUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = [];
  if (d) p.push(`${d}d`);
  if (h) p.push(`${h}h`);
  if (m) p.push(`${m}m`);
  p.push(`${sec}s`);
  return p.join(" ");
}

// ==================== GITHUB ====================
const ghHeaders = () => ({
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  Accept: "application/vnd.github.v3+json",
  "User-Agent": "IvynnioBot",
});
const ghContentsUrl = (p) =>
  `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${p}`;
const committer = { name: "Ivynnio Bot", email: "bot@ivynnio.com" };

async function ghRetry(fn, attempts = 3, delay = 1000) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const code = e.response?.status;
      if (code && code < 500 && code !== 429) throw e;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delay * (i + 1)));
    }
  }
  throw lastErr;
}

async function getGithubFile(filePath) {
  try {
    const { data } = await ghRetry(() =>
      axios.get(ghContentsUrl(filePath), {
        headers: ghHeaders(),
        params: { ref: GITHUB_BRANCH },
        timeout: 15000,
      })
    );
    return {
      content: Buffer.from(data.content, "base64").toString("utf8"),
      sha: data.sha,
    };
  } catch (e) {
    if (e.response?.status === 404) return null;
    throw e;
  }
}

async function putGithubFile(filePath, content, message, sha = null) {
  const body = {
    message,
    content: Buffer.from(content, "utf8").toString("base64"),
    branch: GITHUB_BRANCH,
    committer,
  };
  if (sha) body.sha = sha;
  const { data } = await ghRetry(() =>
    axios.put(ghContentsUrl(filePath), body, {
      headers: ghHeaders(),
      timeout: 20000,
    })
  );
  return data;
}

async function upsertGithubFile(filePath, content, message) {
  const existing = await getGithubFile(filePath);
  return putGithubFile(filePath, content, message, existing?.sha || null);
}

async function deleteGithubFile(filePath, sha, message) {
  await ghRetry(() =>
    axios.delete(ghContentsUrl(filePath), {
      headers: ghHeaders(),
      data: { message, sha, branch: GITHUB_BRANCH, committer },
      timeout: 15000,
    })
  );
}

async function listGithubBotFiles() {
  try {
    const { data } = await ghRetry(() =>
      axios.get(ghContentsUrl("bots"), {
        headers: ghHeaders(),
        params: { ref: GITHUB_BRANCH },
        timeout: 15000,
      })
    );
    return (Array.isArray(data) ? data : [])
      .filter((f) => /^bot\d+\.js$/.test(f.name))
      .map((f) => ({ botName: f.name.replace(".js", ""), path: `bots/${f.name}` }));
  } catch (e) {
    if (e.response?.status === 404) return [];
    throw e;
  }
}

// ==================== TEMPLATE ====================
function getBotTemplate(token, botName) {
  return `// ======================================================
//  PROTECTED ZONE - JANGAN DIEDIT MANUAL
// ======================================================

const { Telegraf } = require("telegraf");

const CONFIG = {
  token: "${token}",
  botName: "${botName}"
};

const bot = new Telegraf(CONFIG.token);

bot.catch((err) => {
  console.error(\`[\${CONFIG.botName}] error:\`, err.message);
});

bot.start((ctx) => ctx.reply(\`Halo! Ini \${CONFIG.botName} aktif.\`));
bot.command("ping", (ctx) => ctx.reply("pong 🏓"));
bot.command("info", (ctx) => ctx.reply(\`Bot: \${CONFIG.botName}\\nStatus: Online\`));

bot.launch()
  .then(() => console.log(\`[\${CONFIG.botName}] started successfully\`))
  .catch((err) => console.error(\`[\${CONFIG.botName}] failed:\`, err.message));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));

module.exports = bot;
`;
}

function parseBotConfig(content) {
  const tokenMatch = content.match(/token:\s*"([^"]+)"/);
  const nameMatch = content.match(/botName:\s*"([^"]+)"/);
  if (!tokenMatch || !nameMatch) return null;
  return { token: tokenMatch[1], botName: nameMatch[1] };
}

// ==================== SYNC / LOAD ====================
async function syncBotsFromGithub() {
  const files = await listGithubBotFiles();
  const now = moment().format("YYYY-MM-DD HH:mm:ss");
  const remote = new Set();

  for (const f of files) {
    const file = await getGithubFile(f.path);
    if (!file) continue;
    const cfg = parseBotConfig(file.content);
    if (!cfg) continue;
    remote.add(f.botName);

    const existing = await dbGet(
      "SELECT created_at FROM deployed_bots WHERE bot_name = ?",
      [f.botName]
    );
    if (existing) {
      await dbRun(
        "UPDATE deployed_bots SET token = ?, file_name = ?, last_updated = ? WHERE bot_name = ?",
        [cfg.token, f.path, now, f.botName]
      );
    } else {
      await dbRun(
        `INSERT INTO deployed_bots (bot_name, token, file_name, created_at, last_updated)
         VALUES (?, ?, ?, ?, ?)`,
        [f.botName, cfg.token, f.path, now, now]
      );
    }
  }

  const dbBots = await dbAll("SELECT bot_name FROM deployed_bots");
  for (const b of dbBots) {
    if (!remote.has(b.bot_name)) {
      await dbRun("DELETE FROM deployed_bots WHERE bot_name = ?", [b.bot_name]);
    }
  }
  return files.length;
}

async function pullBotsToDisk() {
  const files = await listGithubBotFiles();
  const remoteNames = new Set(files.map((f) => `${f.botName}.js`));

  for (const f of files) {
    const file = await getGithubFile(f.path);
    if (!file) continue;
    const local = path.join(BOTS_DIR, `${f.botName}.js`);
    if (fs.existsSync(local)) {
      const cur = fs.readFileSync(local, "utf8");
      if (cur === file.content) continue;
    }
    fs.writeFileSync(local, file.content, "utf8");
  }

  for (const f of fs.readdirSync(BOTS_DIR)) {
    if (f.endsWith(".js") && !f.includes(".prev") && !remoteNames.has(f)) {
      try { fs.unlinkSync(path.join(BOTS_DIR, f)); } catch {}
    }
  }
  return files.length;
}

async function stopChild(name) {
  const b = activeChildBots.get(name);
  if (!b) return;
  try { await b.stop("reload"); } catch {}
  activeChildBots.delete(name);
}

async function stopAllChildren() {
  for (const [name, b] of activeChildBots) {
    try { await b.stop("reload"); } catch {}
  }
  activeChildBots.clear();
}

function loadChildBots() {
  const files = fs
    .readdirSync(BOTS_DIR)
    .filter((f) => f.endsWith(".js") && !f.includes(".prev"));
  log.info("MULTI-BOT", `Found ${files.length} file(s)`);

  for (const file of files) {
    const botName = file.replace(".js", "");
    const full = path.join(BOTS_DIR, file);
    try {
      delete require.cache[require.resolve(full)];
      const mod = require(full);
      if (mod && typeof mod.stop === "function") activeChildBots.set(botName, mod);
      log.ok("MULTI-BOT", `Loaded ${botName}`);
    } catch (e) {
      log.err("MULTI-BOT", `Failed ${botName}: ${e.message}`);
    }
  }
}

async function getNextBotName() {
  const dbBots = await dbAll("SELECT bot_name FROM deployed_bots");
  const ghBots = await listGithubBotFiles();
  const names = [...dbBots.map((b) => b.bot_name), ...ghBots.map((b) => b.botName)];
  const nums = names.map((n) => parseInt(n.replace("bot", ""), 10)).filter((n) => !isNaN(n));
  return `bot${(nums.length ? Math.max(...nums) : 0) + 1}`;
}

const getBotByName = (botName) =>
  dbGet("SELECT * FROM deployed_bots WHERE bot_name = ?", [botName]);

async function resolveBot(botName) {
  let row = await getBotByName(botName);
  if (!row) {
    await syncBotsFromGithub().catch((e) => log.err("SYNC", e.message));
    row = await getBotByName(botName);
  }
  return row;
}

const addDeployedBot = (botName, token, fileName) => {
  const now = moment().format("YYYY-MM-DD HH:mm:ss");
  return dbRun(
    `INSERT INTO deployed_bots (bot_name, token, file_name, created_at, last_updated)
     VALUES (?, ?, ?, ?, ?)`,
    [botName, token, fileName, now, now]
  );
};

const updateBotTimestamp = (botName) =>
  dbRun("UPDATE deployed_bots SET last_updated = ? WHERE bot_name = ?", [
    moment().format("YYYY-MM-DD HH:mm:ss"),
    botName,
  ]);

// ==================== MAIN COMMANDS ====================
bot.command("start", async (ctx) => {
  const name = ctx.from.username || ctx.from.first_name || "there";
  await ctx.reply(
    `👋 Hi @${name}!\nSelamat datang di Ivynnio Multi-Bot Manager.\n\nKetik /help untuk daftar command.`
  );
});

bot.command("help", async (ctx) => {
  const isOwner = ctx.from.id === OWNER_USER_ID;
  let msg = `📖 <b>Command List</b>\n\n<b>Umum:</b>\n`;
  msg += `/start — sambutan\n`;
  msg += `/help — daftar command\n`;
  msg += `/ping — tes latency\n`;
  msg += `/myid — ID Telegram kamu\n`;
  msg += `/bot — info singkat manager\n`;

  if (isOwner) {
    msg += `\n<b>Owner:</b>\n`;
    msg += `/status — status lengkap\n`;
    msg += `/addbot &lt;token&gt; — deploy bot baru\n`;
    msg += `/listbot — daftar bot\n`;
    msg += `/botinfo botN — detail bot\n`;
    msg += `/delbot botN — hapus bot\n`;
    msg += `/edit botN — ambil source / reply file .js\n`;
    msg += `/undoedit botN — rollback edit\n`;
    msg += `/changetoken botN &lt;token&gt; — ganti token\n`;
    msg += `/reload — reload child bots\n`;
    msg += `/backup — download database\n`;
  }
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("ping", async (ctx) => {
  const t = Date.now();
  const m = await ctx.reply("🏓 ...");
  await ctx.telegram
    .editMessageText(ctx.chat.id, m.message_id, undefined, `🏓 Pong! ${Date.now() - t}ms`)
    .catch(() => {});
});

bot.command("myid", (ctx) => {
  const u = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || "-";
  ctx.reply(`🆔 <code>${ctx.from.id}</code>\n👤 ${u}`, { parse_mode: "HTML" });
});

bot.command("bot", async (ctx) => {
  const uptime = fmtUptime(Date.now() - botStartTime);
  await ctx.reply(`🤖 Bot Manager Online\n⏱️ ${uptime}\n👤 ${OwnerName}`);
});

// ==================== OWNER COMMANDS ====================
bot.command("status", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  const mem = process.memoryUsage();
  const bots = await dbAll("SELECT bot_name FROM deployed_bots");
  const msg =
    `📊 <b>Status</b>\n\n` +
    `⏱️ Uptime: ${fmtUptime(Date.now() - botStartTime)}\n` +
    `🧠 RSS: ${(mem.rss / 1024 / 1024).toFixed(2)} MB\n` +
    `📦 Heap: ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB\n` +
    `🤖 Registered: ${bots.length}\n` +
    `🟢 Running child: ${activeChildBots.size}\n` +
    `🟦 Node: ${process.version}\n` +
    `🌐 Port: ${PORT}`;
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("addbot", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  if (!rateLimit(ctx, 3000)) return ctx.reply("⏳ Terlalu cepat.");
  if (addingBot) return ctx.reply("⏳ Sedang ada proses /addbot lain.");

  ctx.deleteMessage().catch(() => {});

  const token = ctx.message.text.split(/\s+/)[1];
  if (!token || !/^\d+:[\w-]{30,}$/.test(token)) {
    return ctx.reply("Usage: /addbot <BOT_TOKEN>");
  }

  addingBot = true;
  try {
    const existing = await dbGet("SELECT bot_name FROM deployed_bots WHERE token = ?", [token]);
    if (existing) return ctx.reply(`⚠️ Token sudah dipakai ${existing.bot_name}.`);

    const testBot = new Telegraf(token);
    const me = await testBot.telegram.getMe();

    const botName = await getNextBotName();
    const fileName = `bots/${botName}.js`;
    const proc = await ctx.reply(`🔄 Membuat ${botName}...`);

    await upsertGithubFile(fileName, getBotTemplate(token, botName), `Add ${botName} via /addbot`);
    await addDeployedBot(botName, token, fileName);

    await ctx.deleteMessage(proc.message_id).catch(() => {});
    await ctx.reply(
      `✅ <b>${botName}</b> berhasil dibuat!\n\n` +
        `🤖 @${me.username}\n` +
        `📁 <code>${fileName}</code>\n` +
        `🆔 <code>${me.id}</code>\n\n` +
        `Railway akan redeploy otomatis.`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    log.err("ADDBOT", e.response?.data?.message || e.message);
    await ctx.reply(`❌ Gagal: ${e.response?.data?.message || e.message}`);
  } finally {
    addingBot = false;
  }
});

bot.command("listbot", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  try {
    await syncBotsFromGithub();
  } catch (e) {
    log.err("SYNC", e.message);
  }
  const bots = await dbAll("SELECT * FROM deployed_bots ORDER BY id ASC");
  if (!bots.length) return ctx.reply("Belum ada bot.");

  let msg = `📋 <b>Deployed Bots</b> (${bots.length})\n\n`;
  bots.forEach((b, i) => {
    const dot = activeChildBots.has(b.bot_name) ? "🟢" : "🔴";
    msg += `${i + 1}. ${dot} <b>${b.bot_name}</b>\n`;
    msg += `   📁 <code>${b.file_name}</code>\n`;
    msg += `   🕒 ${b.last_updated}\n\n`;
  });
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("botinfo", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  const name = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!name) return ctx.reply("Usage: /botinfo bot1");
  const data = await resolveBot(name);
  if (!data) return ctx.reply(`❌ ${name} tidak ditemukan.`);

  const running = activeChildBots.has(name) ? "🟢 Running" : "🔴 Not running";
  const msg =
    `🤖 <b>${data.bot_name}</b>\n\n` +
    `📁 File: <code>${data.file_name}</code>\n` +
    `🔑 Token: <code>${maskToken(data.token)}</code>\n` +
    `📅 Dibuat: ${data.created_at}\n` +
    `🕒 Update: ${data.last_updated}\n` +
    `${running}`;
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("delbot", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) return ctx.reply("Usage: /delbot bot1");

  try {
    const data = await resolveBot(botName);
    if (!data) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    await stopChild(botName);

    const mainFile = await getGithubFile(data.file_name);
    if (mainFile) await deleteGithubFile(data.file_name, mainFile.sha, `Delete ${botName}`);

    const prevFile = await getGithubFile(`bots/${botName}.prev.js`);
    if (prevFile) await deleteGithubFile(`bots/${botName}.prev.js`, prevFile.sha, `Delete backup ${botName}`);

    await dbRun("DELETE FROM deployed_bots WHERE bot_name = ?", [botName]);
    const local = path.join(BOTS_DIR, `${botName}.js`);
    if (fs.existsSync(local)) fs.unlinkSync(local);

    await ctx.reply(`✅ ${botName} dihapus.`);
  } catch (e) {
    log.err("DELBOT", e.response?.data?.message || e.message);
    await ctx.reply(`❌ Gagal: ${e.message}`);
  }
});

bot.command("edit", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage:\n/edit bot1 → ambil source\n/edit bot1 (reply file .js) → update");
  }

  try {
    const data = await resolveBot(botName);
    if (!data) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    if (ctx.message.reply_to_message?.document) {
      const doc = ctx.message.reply_to_message.document;
      if (!doc.file_name?.endsWith(".js")) return ctx.reply("❌ Harus file .js");
      if (doc.file_size && doc.file_size > MAX_FILE_SIZE)
        return ctx.reply(`❌ File terlalu besar (max ${MAX_FILE_SIZE / 1024} KB).`);

      const proc = await ctx.reply(`🔄 Update ${botName}...`);
      const link = await ctx.telegram.getFileLinkTelegraf(token);
    const me = await testBot.telegram.getMe();

    const botName = await getNextBotName();
    const fileName = `bots/${botName}.js`;

    const processing = await ctx.reply(`🔄 Membuat ${botName}...`);

    await upsertGithubFile(fileName, getBotTemplate(token, botName), `Add ${botName} via /addbot`);
    await addDeployedBot(botName, token, fileName);

    await ctx.deleteMessage(processing.message_id).catch(() => {});
    await ctx.reply(
      `✅ <b>${botName}</b> berhasil dibuat!\n\n` +
        `🤖 Username: @${me.username}\n` +
        `📁 File: <code>${fileName}</code>\n` +
        `🆔 ID: <code>${me.id}</code>\n\n` +
        `Railway akan redeploy otomatis.`,
      { parse_mode: "HTML" }
    );
  } catch (err) {
    console.error("[ADDBOT]", err.response?.data || err.message);
    await ctx.reply(`❌ Gagal: ${err.response?.data?.message || err.message}`);
  }
});

bot.command("listbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  try {
    await syncBotsFromGithub();
  } catch (err) {
    console.error("[SYNC]", err.message);
  }

  const bots = await dbAll("SELECT * FROM deployed_bots ORDER BY id ASC");
  if (bots.length === 0) return ctx.reply("Belum ada bot yang di-deploy.");

  let msg = `📋 <b>Deployed Bots</b> (${bots.length})\n\n`;
  bots.forEach((b, i) => {
    msg += `${i + 1}. <b>${b.bot_name}</b>\n`;
    msg += `   📁 <code>${b.file_name}</code>\n`;
    msg += `   🕒 ${b.last_updated}\n\n`;
  });
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("delbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /delbot bot1");
  }

  try {
    const botData = await resolveBot(botName);
    if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    const mainFile = await getGithubFile(botData.file_name);
    if (mainFile) {
      await deleteGithubFile(botData.file_name, mainFile.sha, `Delete ${botName}`);
    }

    const prevFile = await getGithubFile(`bots/${botName}.prev.js`);
    if (prevFile) {
      await deleteGithubFile(`bots/${botName}.prev.js`, prevFile.sha, `Delete backup ${botName}`);
    }

    await dbRun("DELETE FROM deployed_bots WHERE bot_name = ?", [botName]);
    await ctx.reply(`✅ ${botName} berhasil dihapus.`);
  } catch (err) {
    console.error("[DELBOT]", err.response?.data || err.message);
    await ctx.reply(`❌ Gagal: ${err.message}`);
  }
});

bot.command("edit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage:\n/edit bot1 → ambil source\n/edit bot1 + reply file.js → update");
  }

  try {
    const botData = await resolveBot(botName);
    if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    // Mode update: reply ke file .js dengan /edit botN
    if (ctx.message.reply_to_message?.document) {
      const doc = ctx.message.reply_to_message.document;
      if (!doc.file_name?.endsWith(".js")) {
        return ctx.reply("❌ Harus file .js");
      }

      const processing = await ctx.reply(`🔄 Updating ${botName}...`);
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const { data: newContent } = await axios.get(fileLink.href, {
        responseType: "text",
        timeout: 30000,
      });

      const current = await getGithubFile(botData.file_name);
      if (current) {
        await upsertGithubFile(`bots/${botName}.prev.js`, current.content, `Backup ${botName}`);
      }

      await putGithubFile(botData.file_name, newContent, `Update ${botName}`, current?.sha || null);
      await updateBotTimestamp(botName);

      await ctx.deleteMessage(processing.message_id).catch(() => {});
      return ctx.reply(`✅ ${botName} berhasil di-update!\nGunakan /undoedit ${botName} untuk mundur.`);
    }

    // Mode ambil source
    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply("❌ File tidak ditemukan di GitHub.");

    await ctx.replyWithDocument(
      { source: Buffer.from(file.content, "utf8"), filename: `${botName}.js` },
      { caption: `📄 Source ${botName}\nLast update: ${botData.last_updated}` }
    );
  } catch (err) {
    console.error("[EDIT]", err.response?.data || err.message);
    await ctx.reply(`❌ Gagal: ${err.response?.data?.message || err.message}`);
  }
});

bot.command("undoedit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /undoedit bot1");
  }

  try {
    const botData = await resolveBot(botName);
    if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    const prev = await getGithubFile(`bots/${botName}.prev.js`);
    if (!prev) return ctx.reply(`❌ Tidak ada backup untuk ${botName}.`);

    const current = await getGithubFile(botData.file_name);
    await putGithubFile(botData.file_name, prev.content, `Undo ${botName}`, current?.sha || null);
    await deleteGithubFile(`bots/${botName}.prev.js`, prev.sha, `Remove backup ${botName}`);
    await updateBotTimestamp(botName);

    await ctx.reply(`✅ ${botName} berhasil di-undo.`);
  } catch (err) {
    await ctx.reply(`❌ Gagal undo: ${err.response?.data?.message || err.message}`);
  }
});

bot.command("changetoken", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  ctx.deleteMessage().catch(() => {});

  const args = ctx.message.text.split(/\s+/).slice(1);
  const botName = args[0]?.toLowerCase();
  const newToken = args[1];

  if (!botName || !newToken || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /changetoken bot1 <TOKEN_BARU>");
  }
  if (!/^\d+:[\w-]{30,}$/.test(newToken)) {
    return ctx.reply("❌ Format token tidak valid.");
  }

  try {
    const botData = await resolveBot(botName);
    if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    const testBot = new Telegraf(newToken);
    const me = await testBot.telegram.getMe();

    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply("❌ File tidak ditemukan di GitHub.");

    const tokenRegex = /(token:\s*")([^"]+)(")/;
    if (!tokenRegex.test(file.content)) {
      return ctx.reply("❌ Format CONFIG.token tidak ditemukan.");
    }
    const content = file.content.replace(tokenRegex, (m, a, b, c) => a + newToken + c);

    await upsertGithubFile(`bots/${botName}.prev.js`, file.content, `Backup changetoken ${botName}`);
    await putGithubFile(botData.file_name, content, `Change token ${botName}`, file.sha);
    await updateBotTimestamp(botName);
    await dbRun("UPDATE deployed_bots SET token = ? WHERE bot_name = ?", [newToken, botName]);

    await ctx.reply(`✅ Token ${botName} berhasil diganti!\nBot: @${me.username}`);
  } catch (err) {
    console.error("[CHANGETOKEN]", err.response?.data || err.message);
    await ctx.reply(`❌ Gagal: ${err.response?.data?.message || err.message}`);
  }
});

bot.catch((err, ctx) => {
  console.error(chalk.red(`[MAIN] error on update ${ctx?.update?.update_id}: ${err.message}`));
});

// ==================== EXPRESS ====================
app.get("/", (req, res) => {
  res.send("Ivynnio Multi-Bot Manager is running.");
});

app.get("/status", (req, res) => {
  res.json({
    status: "online",
    uptime: Math.floor((Date.now() - botStartTime) / 1000),
  });
});

// ==================== START ====================
async function start() {
  try {
    await createTables();

    try {
      const count = await syncBotsFromGithub();
      console.log(chalk.green(`[SYNC] ${count} bot dari GitHub dimuat ke database.`));
    } catch (err) {
      console.error(chalk.yellow(`[SYNC] Gagal sync dari GitHub: ${err.message}`));
    }

    loadChildBots();

    await bot.launch();
    console.log(chalk.green("Main bot started successfully!"));

    app.listen(port, () => {
      console.log(chalk.green(`Server running at http://localhost:${port}`));
    });
  } catch (err) {
    console.error(chalk.red(`Failed to start: ${err.message}`));
    process.exit(1);
  }
}

start();

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
