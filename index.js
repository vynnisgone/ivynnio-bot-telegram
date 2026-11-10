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

process.on("unhandledRejection", (reason) => {
  console.error(chalk.red("Unhandled Rejection:", reason));
});

const createTables = () => {
  return new Promise((resolve, reject) => {
    const tables = [
      `CREATE TABLE IF NOT EXISTS users (
        user_id INTEGER PRIMARY KEY,
        first_name TEXT,
        last_name TEXT,
        username TEXT,
        status_role TEXT,
        message_time TEXT,
        chat_id INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS deployed_bots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_name TEXT UNIQUE NOT NULL,
        token TEXT NOT NULL,
        file_name TEXT NOT NULL,
        created_at TEXT,
        last_updated TEXT
      )`,
    ];

    let completed = 0;
    tables.forEach((table) => {
      db.run(table, (err) => {
        if (err) return reject(err);
        completed++;
        if (completed === tables.length) {
          console.log(chalk.green("All tables created/verified."));
          resolve();
        }
      });
    });
  });
};

// ==================== GITHUB HELPERS ====================
async function getGithubFile(filePath) {
  try {
    const { data } = await axios.get(
      `https://api.github.com/repos/\( {GITHUB_USERNAME}/ \){GITHUB_REPO}/contents/${filePath}`,
      {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "IvynnioBot",
        },
        params: { ref: GITHUB_BRANCH },
      }
    );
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

  const { data } = await axios.put(
    `https://api.github.com/repos/\( {GITHUB_USERNAME}/ \){GITHUB_REPO}/contents/${filePath}`,
    body,
    {
      headers: {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "IvynnioBot",
      },
    }
  );
  return data;
}

async function deleteGithubFile(filePath, sha, message) {
  await axios.delete(
    `https://api.github.com/repos/\( {GITHUB_USERNAME}/ \){GITHUB_REPO}/contents/${filePath}`,
    {
      headers: {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "IvynnioBot",
      },
      data: {
        message,
        sha,
        branch: GITHUB_BRANCH,
        committer: { name: "Ivynnio Bot", email: "bot@ivynnio.com" },
      },
    }
  );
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

// ==================== DATABASE HELPERS ====================
const getNextBotName = () => {
  return new Promise((resolve, reject) => {
    db.get("SELECT bot_name FROM deployed_bots ORDER BY id DESC LIMIT 1", (err, row) => {
      if (err) return reject(err);
      if (!row) return resolve("bot1");
      const num = parseInt(row.bot_name.replace("bot", "")) + 1;
      resolve(`bot${num}`);
    });
  });
};

const getBotByName = (botName) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT * FROM deployed_bots WHERE bot_name = ?", [botName], (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const listDeployedBots = () => {
  return new Promise((resolve, reject) => {
    db.all("SELECT * FROM deployed_bots ORDER BY id ASC", [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
};

const addDeployedBot = (botName, token, fileName) => {
  const now = moment().format("YYYY-MM-DD HH:mm:ss");
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO deployed_bots (bot_name, token, file_name, created_at, last_updated)
       VALUES (?, ?, ?, ?, ?)`,
      [botName, token, fileName, now, now],
      function (err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

const deleteDeployedBotDB = (botName) => {
  return new Promise((resolve, reject) => {
    db.run("DELETE FROM deployed_bots WHERE bot_name = ?", [botName], function (err) {
      if (err) reject(err);
      else resolve(this.changes > 0);
    });
  });
};

const updateBotTimestamp = (botName) => {
  const now = moment().format("YYYY-MM-DD HH:mm:ss");
  return new Promise((resolve, reject) => {
    db.run(
      "UPDATE deployed_bots SET last_updated = ? WHERE bot_name = ?",
      [now, botName],
      (err) => (err ? reject(err) : resolve())
    );
  });
};

// ==================== LOAD CHILD BOTS ====================
function loadChildBots() {
  try {
    if (!fs.existsSync(BOTS_DIR)) {
      console.log(chalk.yellow("[MULTI-BOT] Folder bots/ belum ada"));
      return;
    }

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
  await ctx.reply(
    `🤖 Bot Manager Online\n⏱️ Uptime: ${uptime}s\n👤 Owner: ${OwnerName}`
  );
});

bot.command("addbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const token = ctx.message.text.split(" ").slice(1)[0];
  if (!token || token.length < 40) {
    return ctx.reply("Usage: /addbot <BOT_TOKEN>");
  }

  try {
    const testBot = new Telegraf(token);
    const me = await testBot.telegram.getMe();

    const botName = await getNextBotName();
    const fileName = `bots/${botName}.js`;

    const processing = await ctx.reply(`🔄 Membuat ${botName}...`);

    const content = getBotTemplate(token, botName);
    await putGithubFile(fileName, content, `Add ${botName} via /addbot`);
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

  const bots = await listDeployedBots();
  if (bots.length === 0) return ctx.reply("Belum ada bot yang di-deploy.");

  let msg = `📋 <b>Deployed Bots</b> (${bots.length})\n\n`;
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

// ==================== START (HANYA SEKALI) ====================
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
process.once("SIGTERM", () => bot.stop("SIGTERM"));ot.command("listbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const bots = await listDeployedBots();
  if (bots.length === 0) return ctx.reply("Belum ada bot yang di-deploy.");

  let msg = `📋 <b>Deployed Bots</b> (${bots.length})\n\n`;
  bots.forEach((b, i) => {
    msg += `\( {i + 1}. <b> \){b.bot_name}</b>\n`;
    msg += `   📁 <code>${b.file_name}</code>\n`;
    msg += `   🕒 ${b.last_updated}\n\n`;
  });
  ctx.reply(msg, { parse_mode: "HTML" });
});

// ---------- DELETE BOT ----------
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
      await deleteGithubFile(`bots/${botName}.prev.js`, prevFile.sha, `Delete ${botName} backup`);
    }

    await deleteDeployedBotDB(botName);
    ctx.reply(`✅ ${botName} berhasil dihapus dari GitHub & database.`);
  } catch (err) {
    console.error("[DELBOT]", err);
    ctx.reply(`❌ Gagal: ${err.message}`);
  }
});

// ---------- EDIT BOT ----------
bot.command("edit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(" ").slice(1)[0]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply(
      "Usage:\n/edit bot1 → ambil source\n/edit bot1 + reply file.js → update"
    );
  }

  const botData = await getBotByName(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  // Mode update (ada reply file)
  if (ctx.message.reply_to_message?.document) {
    const doc = ctx.message.reply_to_message.document;
    if (!doc.file_name.endsWith(".js")) {
      return ctx.reply("❌ Harus file .js");
    }

    try {
      const processing = await ctx.reply(`🔄 Updating ${botName}...`);

      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const newContent = (await axios.get(fileLink)).data;

      // Backup dulu
      const current = await getGithubFile(botData.file_name);
      if (current) {
        await putGithubFile(
          `bots/${botName}.prev.js`,
          current.content,
          `Backup before edit ${botName}`
        );
      }

      await putGithubFile(
        botData.file_name,
        newContent,
        `Update ${botName} via /edit`,
        current?.sha
      );
      await updateBotTimestamp(botName);

      await ctx.deleteMessage(processing.message_id).catch(() => {});
      await ctx.reply(
        `✅ ${botName} berhasil di-update!\nGunakan /undoedit ${botName} untuk mundur.`
      );
    } catch (err) {
      console.error("[EDIT]", err);
      ctx.reply(`❌ Gagal update: ${err.message}`);
    }
    return;
  }

  // Mode ambil source
  try {
    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply(`❌ File ${botData.file_name} tidak ditemukan di GitHub.`);

    await ctx.replyWithDocument(
      {
        source: Buffer.from(file.content, "utf8"),
        filename: `${botName}.js`,
      },
      { caption: `📄 Source ${botName}\nLast update: ${botData.last_updated}` }
    );
  } catch (err) {
    ctx.reply(`❌ Gagal ambil file: ${err.message}`);
  }
});

// ---------- UNDO EDIT ----------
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

    await putGithubFile(
      botData.file_name,
      prev.content,
      `Undo edit ${botName}`,
      current?.sha
    );
    await deleteGithubFile(
      `bots/${botName}.prev.js`,
      prev.sha,
      `Remove used backup ${botName}`
    );
    await updateBotTimestamp(botName);

    ctx.reply(`✅ ${botName} berhasil di-undo.`);
  } catch (err) {
    ctx.reply(`❌ Gagal undo: ${err.message}`);
  }
});

// ---------- CHANGE TOKEN ----------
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
    // Validasi token baru (tanpa .stop())
    const testBot = new Telegraf(newToken);
    const me = await testBot.telegram.getMe();

    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply("❌ File tidak ditemukan di GitHub.");

    let content = file.content;
    const tokenRegex = /(token:\s*")([^"]+)(")/;
    if (!tokenRegex.test(content)) {
      return ctx.reply("❌ Format CONFIG.token tidak ditemukan di file.");
    }

    content = content.replace(tokenRegex, `$1${newToken}$3`);

    // Backup
    await putGithubFile(
      `bots/${botName}.prev.js`,
      file.content,
      `Backup before changetoken ${botName}`
    );

    await putGithubFile(
      botData.file_name,
      content,
      `Change token ${botName}`,
      file.sha
    );
    await updateBotTimestamp(botName);

    db.run("UPDATE deployed_bots SET token = ? WHERE bot_name = ?", [
      newToken,
      botName,
    ]);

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
createTables()
  .then(() => {
    loadChildBots();

    bot
      .launch()
      .then(() => console.log(chalk.green("Main bot started successfully!")))
      .catch((err) => console.error(chalk.red("Error launching main bot:", err.message)));

    app.listen(port, () => {
      console.log(chalk.green(`Server running at http://localhost:${port}`));
    });
  })
  .catch((err) => {
    console.error(chalk.red("Failed to initialize:", err));
    process.exit(1);
  });

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));;

// ---------- LIST BOT ----------
bot.command("listbot", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const bots = await listDeployedBots();
  if (bots.length === 0) return ctx.reply("Belum ada bot yang di-deploy.");

  let msg = `📋 <b>Deployed Bots</b> (${bots.length})\n\n`;
  bots.forEach((b, i) => {
    msg += `\( {i + 1}. <b> \){b.bot_name}</b>\n`;
    msg += `   📁 <code>${b.file_name}</code>\n`;
    msg += `   🕒 ${b.last_updated}\n\n`;
  });
  ctx.reply(msg, { parse_mode: "HTML" });
});

// ---------- DELETE BOT ----------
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
      await deleteGithubFile(`bots/${botName}.prev.js`, prevFile.sha, `Delete ${botName} backup`);
    }

    await deleteDeployedBotDB(botName);
    ctx.reply(`✅ ${botName} berhasil dihapus dari GitHub & database.`);
  } catch (err) {
    console.error("[DELBOT]", err);
    ctx.reply(`❌ Gagal: ${err.message}`);
  }
});

// ---------- EDIT BOT ----------
bot.command("edit", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return ctx.reply("❌ Owner only.");

  const botName = ctx.message.text.split(" ").slice(1)[0]?.toLowerCase();
  if (!botName || !botName.startsWith("bot")) {
    return ctx.reply(
      "Usage:\n/edit bot1 → ambil source\n/edit bot1 + reply file.js → update"
    );
  }

  const botData = await getBotByName(botName);
  if (!botData) return ctx.reply(`❌ ${botName} tidak ditemukan.`);

  // Mode update (ada reply file)
  if (ctx.message.reply_to_message?.document) {
    const doc = ctx.message.reply_to_message.document;
    if (!doc.file_name.endsWith(".js")) {
      return ctx.reply("❌ Harus file .js");
    }

    try {
      const processing = await ctx.reply(`🔄 Updating ${botName}...`);

      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const newContent = (await axios.get(fileLink)).data;

      // Backup dulu
      const current = await getGithubFile(botData.file_name);
      if (current) {
        await putGithubFile(
          `bots/${botName}.prev.js`,
          current.content,
          `Backup before edit ${botName}`
        );
      }

      await putGithubFile(
        botData.file_name,
        newContent,
        `Update ${botName} via /edit`,
        current?.sha
      );
      await updateBotTimestamp(botName);

      await ctx.deleteMessage(processing.message_id).catch(() => {});
      await ctx.reply(
        `✅ ${botName} berhasil di-update!\nGunakan /undoedit ${botName} untuk mundur.`
      );
    } catch (err) {
      console.error("[EDIT]", err);
      ctx.reply(`❌ Gagal update: ${err.message}`);
    }
    return;
  }

  // Mode ambil source
  try {
    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply(`❌ File ${botData.file_name} tidak ditemukan di GitHub.`);

    await ctx.replyWithDocument(
      {
        source: Buffer.from(file.content, "utf8"),
        filename: `${botName}.js`,
      },
      { caption: `📄 Source ${botName}\nLast update: ${botData.last_updated}` }
    );
  } catch (err) {
    ctx.reply(`❌ Gagal ambil file: ${err.message}`);
  }
});

// ---------- UNDO EDIT ----------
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

    await putGithubFile(
      botData.file_name,
      prev.content,
      `Undo edit ${botName}`,
      current?.sha
    );
    await deleteGithubFile(
      `bots/${botName}.prev.js`,
      prev.sha,
      `Remove used backup ${botName}`
    );
    await updateBotTimestamp(botName);

    ctx.reply(`✅ ${botName} berhasil di-undo.`);
  } catch (err) {
    ctx.reply(`❌ Gagal undo: ${err.message}`);
  }
});

// ---------- CHANGE TOKEN ----------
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
    await testBot.stop();

    const file = await getGithubFile(botData.file_name);
    if (!file) return ctx.reply("❌ File tidak ditemukan di GitHub.");

    let content = file.content;
    const tokenRegex = /(token:\s*")([^"]+)(")/;
    if (!tokenRegex.test(content)) {
      return ctx.reply("❌ Format CONFIG.token tidak ditemukan di file.");
    }

    content = content.replace(tokenRegex, `$1${newToken}$3`);

    // Backup
    await putGithubFile(
      `bots/${botName}.prev.js`,
      file.content,
      `Backup before changetoken ${botName}`
    );

    await putGithubFile(
      botData.file_name,
      content,
      `Change token ${botName}`,
      file.sha
    );
    await updateBotTimestamp(botName);

    db.run("UPDATE deployed_bots SET token = ? WHERE bot_name = ?", [
      newToken,
      botName,
    ]);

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
createTables()
  .then(() => {
    loadChildBots();

    bot
      .launch()
      .then(() => console.log(chalk.green("Main bot started successfully!")))
      .catch((err) => console.error(chalk.red("Error launching main bot:", err.message)));

    app.listen(port, () => {
      console.log(chalk.green(`Server running at http://localhost:${port}`));
    });
  })
  .catch((err) => {
    console.error(chalk.red("Failed to initialize:", err));
    process.exit(1);
  });

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
