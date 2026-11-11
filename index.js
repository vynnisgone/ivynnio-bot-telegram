const { Telegraf } = require("telegraf");
const sqlite3 = require("sqlite3").verbose();
const fs = require("fs");
const path = require("path");
const moment = require("moment");
const axios = require("axios");
const express = require("express");
const chalk = require("chalk");
require("dotenv").config();

const app = express();
const port = process.env.PORT || 3000;

const BOT_TOKEN = process.env.BOT_TOKEN;
const bot = new Telegraf(BOT_TOKEN);
const OWNER_USER_ID = 5756073668;
const OwnerName = "@Reyvinaldo";

const DATABASE_FILE = "user_data.db";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_USERNAME = process.env.GITHUB_USERNAME;
const GITHUB_REPO = process.env.GITHUB_REPO;
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";

const botStartTime = Date.now();
const BOTS_DIR = path.join(__dirname, "bots");

if (!fs.existsSync(BOTS_DIR)) {
  fs.mkdirSync(BOTS_DIR, { recursive: true });
}

// ==================== DATABASE ====================
let db;
try {
  db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) {
      console.error(chalk.red("Database connection error:", err.message));
      process.exit(1);
    }
    console.log(chalk.green("Connected to SQLite database."));
  });
} catch (error) {
  console.error(chalk.red("Fatal database error:", error));
  process.exit(1);
}

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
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

process.on("unhandledRejection", (reason) => {
  console.error(chalk.red("Unhandled Rejection:", reason));
});

const createTables = async () => {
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
  console.log(chalk.green("All tables created/verified."));
};

// ==================== GITHUB HELPERS ====================
const ghHeaders = () => ({
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  Accept: "application/vnd.github.v3+json",
  "User-Agent": "IvynnioBot",
});

const ghContentsUrl = (filePath) =>
  `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${filePath}`;

async function getGithubFile(filePath) {
  try {
    const { data } = await axios.get(ghContentsUrl(filePath), {
      headers: ghHeaders(),
      params: { ref: GITHUB_BRANCH },
      timeout: 15000,
    });
    return {
      content: Buffer.from(data.content, "base64").toString("utf8"),
      sha: data.sha,
    };
  } catch (err) {
    if (err.response?.status === 404) return null;
    throw err;
  }
}

async function putGithubFile(filePath, content, message, sha = null) {
  const body = {
    message,
    content: Buffer.from(content, "utf8").toString("base64"),
    branch: GITHUB_BRANCH,
    committer: { name: "Ivynnio Bot", email: "bot@ivynnio.com" },
  };
  if (sha) body.sha = sha;
  const { data } = await axios.put(ghContentsUrl(filePath), body, {
    headers: ghHeaders(),
    timeout: 20000,
  });
  return data;
}

// Selalu ambil sha dulu kalau file sudah ada, supaya tidak kena error 422
async function upsertGithubFile(filePath, content, message) {
  const existing = await getGithubFile(filePath);
  return putGithubFile(filePath, content, message, existing?.sha || null);
}

async function deleteGithubFile(filePath, sha, message) {
  await axios.delete(ghContentsUrl(filePath), {
    headers: ghHeaders(),
    data: {
      message,
      sha,
      branch: GITHUB_BRANCH,
      committer: { name: "Ivynnio Bot", email: "bot@ivynnio.com" },
    },
    timeout: 15000,
  });
}

// Daftar file bot1.js, bot2.js, ... langsung dari folder bots/ di GitHub
async function listGithubBotFiles() {
  try {
    const { data } = await axios.get(ghContentsUrl("bots"), {
      headers: ghHeaders(),
      params: { ref: GITHUB_BRANCH },
      timeout: 15000,
    });
    return (Array.isArray(data) ? data : [])
      .filter((f) => /^bot\d+\.js$/.test(f.name))
      .map((f) => ({
        botName: f.name.replace(".js", ""),
        path: `bots/${f.name}`,
      }));
  } catch (err) {
    if (err.response?.status === 404) return [];
    throw err;
  }
}

// ==================== BOT TEMPLATE ====================
function getBotTemplate(token, botName) {
  return `// ======================================================
//  PROTECTED ZONE - JANGAN DIEDIT MANUAL
// ======================================================

const { Telegraf } = require("telegraf");

// --- EDITABLE CONFIG ---
const CONFIG = {
  token: "${token}",
  botName: "${botName}"
};
// --- END EDITABLE CONFIG ---

const bot = new Telegraf(CONFIG.token);

bot.catch((err) => {
  console.error(\`[\${CONFIG.botName}] error:\`, err.message);
});

bot.start((ctx) => {
  ctx.reply(\`Halo! Ini \${CONFIG.botName} aktif.\`);
});

bot.command("ping", (ctx) => {
  ctx.reply("pong 🏓");
});

bot.command("info", (ctx) => {
  ctx.reply(\`Bot: \${CONFIG.botName}\\nStatus: Online\`);
});

bot.launch()
  .then(() => console.log(\`[\${CONFIG.botName}] started successfully\`))
  .catch((err) => console.error(\`[\${CONFIG.botName}] failed:\`, err.message));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
`;
}

// ==================== DEPLOYED BOTS REGISTRY ====================
function parseBotConfig(content) {
  const tokenMatch = content.match(/token:\s*"([^"]+)"/);
  const nameMatch = content.match(/botName:\s*"([^"]+)"/);
  if (!tokenMatch || !nameMatch) return null;
  return { token: tokenMatch[1], botName: nameMatch[1] };
}

// Isi ulang tabel deployed_bots dari GitHub (dipanggil saat start dan /listbot)
async function syncBotsFromGithub() {
  const files = await listGithubBotFiles();
  const now = moment().format("YYYY-MM-DD HH:mm:ss");
  for (const f of files) {
    const file = await getGithubFile(f.path);
    if (!file) continue;
    const cfg = parseBotConfig(file.content);
    if (!cfg) continue;
    await dbRun(
      `INSERT INTO deployed_bots (bot_name, token, file_name, created_at, last_updated)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(bot_name) DO UPDATE SET token = excluded.token, file_name = excluded.file_name`,
      [f.botName, cfg.token, f.path, now, now]
    );
  }
  return files.length;
}

async function getNextBotName() {
  const dbBots = await dbAll("SELECT bot_name FROM deployed_bots");
  const ghBots = await listGithubBotFiles();
  const names = [...dbBots.map((b) => b.bot_name), ...ghBots.map((b) => b.botName)];
  const nums = names
    .map((n) => parseInt(n.replace("bot", ""), 10))
    .filter((n) => !isNaN(n));
  return `bot${(nums.length ? Math.max(...nums) : 0) + 1}`;
}

const getBotByName = (botName) => dbGet("SELECT * FROM deployed_bots WHERE bot_name = ?", [botName]);

// Kalau tidak ada di DB, coba sync dulu dari GitHub
async function resolveBot(botName) {
  let row = await getBotByName(botName);
  if (!row) {
    await syncBotsFromGithub().catch((e) => console.error("[SYNC]", e.message));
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

const updateBotTimestamp = (botName) => {
  const now = moment().format("YYYY-MM-DD HH:mm:ss");
  return dbRun("UPDATE deployed_bots SET last_updated = ? WHERE bot_name = ?", [now, botName]);
};

// ==================== LOAD CHILD BOTS ====================
function loadChildBots() {
  try {
    const files = fs
      .readdirSync(BOTS_DIR)
      .filter((f) => f.endsWith(".js") && !f.includes(".prev"));

    console.log(chalk.cyan(`[MULTI-BOT] Found ${files.length} bot file(s)`));

    for (const file of files) {
      const botName = file.replace(".js", "");
      const fullPath = path.join(BOTS_DIR, file);
      try {
        delete require.cache[require.resolve(fullPath)];
        require(fullPath);
        console.log(chalk.green(`[MULTI-BOT] Loaded ${botName}`));
      } catch (err) {
        console.error(chalk.red(`[MULTI-BOT] Failed to load ${botName}:`, err.message));
      }
    }
  } catch (err) {
    console.error(chalk.red("[MULTI-BOT] Error loading bots:", err.message));
  }
}

// ==================== COMMANDS ====================
bot.command("start", async (ctx) => {
  const username = ctx.from.username || ctx.from.first_name || "there";
  await ctx.reply(
    `👋 Hi @${username}!\nWelcome to Ivynnio Multi-Bot Manager.\n\nGunakan /listbot untuk melihat bot yang aktif.`
  );
});

bot.command("bot", async (ctx) => {
  const uptime = Math.floor((Date.now() - botStartTime) / 1000);
  await ctx.reply(`🤖 Bot Manager Online\n⏱️ Uptime: ${uptime}s\n👤 Owner: ${OwnerName}`);
});

bot.command("addbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  // hapus pesan yang berisi token supaya tidak terbaca di chat
  ctx.deleteMessage().catch(() => {});

  const token = ctx.message.text.split(/\s+/)[1];
  if (!token || !/^\d+:[\w-]{30,}$/.test(token)) {
    return ctx.reply("Usage: /addbot <BOT_TOKEN>");
  }

  try {
    const existing = await dbGet("SELECT bot_name FROM deployed_bots WHERE token = ?", [token]);
    if (existing) return ctx.reply(`⚠️ Token ini sudah dipakai ${existing.bot_name}.`);

    const testBot = new Telegraf(token);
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
    ctx.reply(`❌ Gagal: ${err.response?.data?.message || err.message}`);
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
  ctx.reply(msg, { parse_mode: "HTML" });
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
    ctx.reply(`✅ ${botName} berhasil dihapus.`);
  } catch (err) {
    console.error("[DELBOT]", err.response?.data || err.message);
    ctx.reply(`❌ Gagal: ${err.message}`);
  }
});

bot.command("edit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage:\n/edit bot1 → ambil source\n/edit bot1 + reply file.js → update");
  }

  const botData = await resolveBot(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  // Mode update: reply ke file .js dengan /edit botN
  if (ctx.message.reply_to_message?.document) {
    const doc = ctx.message.reply_to_message.document;
    if (!doc.file_name?.endsWith(".js")) {
      return ctx.reply("❌ Harus file .js");
    }

    try {
      const processing = await ctx.reply(`🔄 Updating ${botName}...`);
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const { data: newContent } = await axios.get(fileLink, {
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
      await ctx.reply(`✅ ${botName} berhasil di-update!\nGunakan /undoedit ${botName} untuk mundur.`);
    } catch (err) {
      console.error("[EDIT]", err.response?.data || err.message);
      ctx.reply(`❌ Gagal update: ${err.response?.data?.message || err.message}`);
    }
    return;
  }

  // Mode ambil source
  try {
    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply("❌ File tidak ditemukan di GitHub.");

    await ctx.replyWithDocument(
      { source: Buffer.from(file.content, "utf8"), filename: `${botName}.js` },
      { caption: `📄 Source ${botName}\nLast update: ${botData.last_updated}` }
    );
  } catch (err) {
    ctx.reply(`❌ Gagal ambil file: ${err.message}`);
  }
});

bot.command("undoedit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(/\s+/)[1]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /undoedit bot1");
  }

  const botData = await resolveBot(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  try {
    const prev = await getGithubFile(`bots/${botName}.prev.js`);
    if (!prev) return ctx.reply(`❌ Tidak ada backup untuk ${botName}.`);

    const current = await getGithubFile(botData.file_name);
    await putGithubFile(botData.file_name, prev.content, `Undo ${botName}`, current?.sha || null);
    await deleteGithubFile(`bots/${botName}.prev.js`, prev.sha, `Remove backup ${botName}`);
    await updateBotTimestamp(botName);

    ctx.reply(`✅ ${botName} berhasil di-undo.`);
  } catch (err) {
    ctx.reply(`❌ Gagal undo: ${err.response?.data?.message || err.message}`);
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

  const botData = await resolveBot(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  try {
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

    ctx.reply(`✅ Token ${botName} berhasil diganti!\nBot: @${me.username}`);
  } catch (err) {
    console.error("[CHANGETOKEN]", err.response?.data || err.message);
    ctx.reply(`❌ Gagal: ${err.response?.data?.message || err.message}`);
  }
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
      console.error(chalk.yellow("[SYNC] Gagal sync dari GitHub:", err.message));
    }

    loadChildBots();

    await bot.launch();
    console.log(chalk.green("Main bot started successfully!"));

    app.listen(port, () => {
      console.log(chalk.green(`Server running at http://localhost:${port}`));
    });
  } catch (err) {
    console.error(chalk.red("Failed to start:", err));
    process.exit(1);
  }
}

bot.catch((err, ctx) => {
  console.error(chalk.red(`[MAIN] error on update ${ctx?.update?.update_id}:`, err.message));
});

start();

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));length})\n\n`;
  bots.forEach((b, i) => {
    msg += `\( {i + 1}. <b> \){b.bot_name}</b>\n`;
    msg += `   📁 <code>${b.file_name}</code>\n`;
    msg += `   🕒 ${b.last_updated}\n\n`;
  });
  ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("delbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(" ").slice(1)[0]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /delbot bot1");
  }

  try {
    const botData = await getBotByName(botName);
    if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

    const mainFile = await getGithubFile(botData.file_name);
    if (mainFile) {
      await deleteGithubFile(botData.file_name, mainFile.sha, `Delete ${botName}`);
    }

    const prevFile = await getGithubFile(`bots/${botName}.prev.js`);
    if (prevFile) {
      await deleteGithubFile(`bots/${botName}.prev.js`, prevFile.sha, `Delete backup`);
    }

    await deleteDeployedBotDB(botName);
    ctx.reply(`✅ ${botName} berhasil dihapus.`);
  } catch (err) {
    console.error("[DELBOT]", err);
    ctx.reply(`❌ Gagal: ${err.message}`);
  }
});

bot.command("edit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(" ").slice(1)[0]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage:\n/edit bot1 → ambil source\n/edit bot1 + reply file.js → update");
  }

  const botData = await getBotByName(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  if (ctx.message.reply_to_message?.document) {
    const doc = ctx.message.reply_to_message.document;
    if (!doc.file_name.endsWith(".js")) {
      return ctx.reply("❌ Harus file .js");
    }

    try {
      const processing = await ctx.reply(`🔄 Updating ${botName}...`);
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const newContent = (await axios.get(fileLink)).data;

      const current = await getGithubFile(botData.file_name);
      if (current) {
        await putGithubFile(`bots/${botName}.prev.js`, current.content, `Backup ${botName}`);
      }

      await putGithubFile(botData.file_name, newContent, `Update ${botName}`, current?.sha);
      await updateBotTimestamp(botName);

      await ctx.deleteMessage(processing.message_id).catch(() => {});
      await ctx.reply(`✅ ${botName} berhasil di-update!\nGunakan /undoedit ${botName} untuk mundur.`);
    } catch (err) {
      console.error("[EDIT]", err);
      ctx.reply(`❌ Gagal update: ${err.message}`);
    }
    return;
  }

  try {
    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply(`❌ File tidak ditemukan di GitHub.`);

    await ctx.replyWithDocument(
      { source: Buffer.from(file.content, "utf8"), filename: `${botName}.js` },
      { caption: `📄 Source ${botName}\nLast update: ${botData.last_updated}` }
    );
  } catch (err) {
    ctx.reply(`❌ Gagal ambil file: ${err.message}`);
  }
});

bot.command("checkgithub", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;

  try {
    const res = await axios.get(
      `https://api.github.com/repos/\( {GITHUB_USERNAME}/ \){GITHUB_REPO}`,
      {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "IvynnioBot",
        },
      }
    );

    await ctx.reply(
      `✅ Repo ditemukan\n` +
      `Nama: ${res.data.full_name}\n` +
      `Private: ${res.data.private}\n` +
      `Default branch: ${res.data.default_branch}`
    );
  } catch (err) {
    await ctx.reply(
      `❌ Gagal akses repo\n` +
      `Status: ${err.response?.status}\n` +
      `Message: ${err.response?.data?.message || err.message}`
    );
  }
});

bot.command("undoedit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(" ").slice(1)[0]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /undoedit bot1");
  }

  const botData = await getBotByName(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  try {
    const prev = await getGithubFile(`bots/${botName}.prev.js`);
    if (!prev) return ctx.reply(`❌ Tidak ada backup untuk ${botName}.`);

    const current = await getGithubFile(botData.file_name);

    await putGithubFile(botData.file_name, prev.content, `Undo ${botName}`, current?.sha);
    await deleteGithubFile(`bots/${botName}.prev.js`, prev.sha, `Remove backup`);
    await updateBotTimestamp(botName);

    ctx.reply(`✅ ${botName} berhasil di-undo.`);
  } catch (err) {
    ctx.reply(`❌ Gagal undo: ${err.message}`);
  }
});

bot.command("changetoken", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const args = ctx.message.text.split(" ").slice(1);
  const botName = args[0]?.toLowerCase();
  const newToken = args[1];

  if (!botName || !newToken || !botName.startsWith("bot")) {
    return ctx.reply("Usage: /changetoken bot1 <TOKEN_BARU>");
  }

  const botData = await getBotByName(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  try {
    const testBot = new Telegraf(newToken);
    const me = await testBot.telegram.getMe();

    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply("❌ File tidak ditemukan di GitHub.");

    let content = file.content;
    const tokenRegex = /(token:\s*")([^"]+)(")/;
    if (!tokenRegex.test(content)) {
      return ctx.reply("❌ Format CONFIG.token tidak ditemukan.");
    }

    content = content.replace(tokenRegex, `$1${newToken}$3`);

    await putGithubFile(`bots/${botName}.prev.js`, file.content, `Backup changetoken`);
    await putGithubFile(botData.file_name, content, `Change token ${botName}`, file.sha);
    await updateBotTimestamp(botName);

    db.run("UPDATE deployed_bots SET token = ? WHERE bot_name = ?", [newToken, botName]);

    ctx.reply(`✅ Token \( {botName} berhasil diganti!\nBot: @ \){me.username}`);
  } catch (err) {
    console.error("[CHANGETOKEN]", err);
    ctx.reply(`❌ Gagal: ${err.message}`);
  }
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
    loadChildBots();

    await bot.launch();
    console.log(chalk.green("Main bot started successfully!"));

    app.listen(port, () => {
      console.log(chalk.green(`Server running at http://localhost:${port}`));
    });
  } catch (err) {
    console.error(chalk.red("Failed to start:", err));
    process.exit(1);
  }
}

start();

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
