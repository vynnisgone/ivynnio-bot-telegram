const { Telegraf, Markup } = require("telegraf");
const sqlite3 = require("sqlite3").verbose();
const fs = require("fs");
const path = require("path");
const moment = require("moment");
const { exec } = require("child_process");
const axios = require("axios");
const pLimit = require("p-limit");
const express = require("express");

// Load environment variables
require("dotenv").config();

// Initialize Express app
const app = express();
const port = process.env.PORT || 3000;

// Bot configuration
const BOT_TOKEN = process.env.BOT_TOKEN;
const bot = new Telegraf(BOT_TOKEN);

// Command cooldown system
const commandCooldown = new Map();
const COOLDOWN_TIME = 2000;

// Middleware to prevent command repetition
bot.use(async (ctx, next) => {
  if (ctx.message && ctx.message.text && ctx.message.text.startsWith('/')) {
    const userId = ctx.from.id;
    const command = ctx.message.text.split(' ')[0];
    const key = `${userId}_${command}`;
    
    const now = Date.now();
    const lastUsed = commandCooldown.get(key) || 0;
    
    if (now - lastUsed < COOLDOWN_TIME) {
      console.log(`⏳ Cooldown: ${command} from ${userId}`);
      return;
    }
    
    commandCooldown.set(key, now);
  }
  await next();
});

// Constants
const OWNER_USER_ID = 5756073668;
const DATABASE_FILE = "user_data.db";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_USERNAME = process.env.GITHUB_USERNAME;
const GITHUB_REPO = process.env.GITHUB_REPO;
const GITHUB_BRANCH = process.env.GITHUB_BRANCH;

// Bot start time
const botStartTime = Date.now();
console.log(`🚀 Bot launched at ${new Date(botStartTime).toLocaleString()}`);

let db;
try {
  db = new sqlite3.Database(DATABASE_FILE);
  console.log("💾 Database connected");
} catch (error) {
  console.error("❌ Database error:", error);
  process.exit(1);
}

// Ensure 'last_notified' column exists
db.all("PRAGMA table_info(users)", (err, columns) => {
  if (err) return console.error("❌ PRAGMA error:", err.message);
  const hasLastNotified = columns.some(col => col.name === "last_notified");
  if (!hasLastNotified) {
    db.run(`ALTER TABLE users ADD COLUMN last_notified TEXT`, (err) => {
      if (err) console.error("❌ Failed to add last_notified column:", err.message);
      else console.log("🛠️ Column 'last_notified' added");
    });
  }
});



// Create tables
const createTables = () => {
  const tables = [
    `CREATE TABLE IF NOT EXISTS users (
      user_id INTEGER PRIMARY KEY,
      first_name TEXT,
      last_name TEXT,
      username TEXT,
      status_role TEXT,
      message_time TEXT,
      last_notified TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS filters (
      filter_text TEXT PRIMARY KEY,
      response_text TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS premium_users (
      user_id INTEGER PRIMARY KEY
    )`,
  ];

  tables.forEach(table => {
    db.run(table, (err) => {
      if (err) console.error("❌ Table error:", err.message);
    });
  });
};
createTables();

// Database helper functions
const saveUserToDB = (user) => {
  const { id, first_name, last_name, username, status, message_time } = user;
  db.run(
  `INSERT OR REPLACE INTO users 
   (user_id, first_name, last_name, username, status_role, message_time, last_notified) 
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
  [id, first_name, last_name, username, status, message_time, null]
);
};

const updateLastNotified = (userId) => {
  const now = new Date().toISOString();
  db.run(`UPDATE users SET last_notified = ? WHERE user_id = ?`, [now, userId]);
};

const getAllUsers = () => {
  return new Promise((resolve) => {
    db.all("SELECT * FROM users", [], (err, rows) => resolve(rows || []));
  });
};

const isPremiumUser = (userId) => {
  return new Promise((resolve) => {
    db.get("SELECT user_id FROM premium_users WHERE user_id = ?", [userId], 
      (err, row) => resolve(!!row)
    );
  });
};

// GitHub backup
const updateDatabaseOnGitHub = async () => {
  try {
    if (!fs.existsSync(DATABASE_FILE)) return false;
    
    const content = fs.readFileSync(DATABASE_FILE, { encoding: "base64" });
    const now = new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta" });
    
    const requestData = {
      message: `Auto-update at ${now}`,
      committer: { name: "Telegram Bot", email: "ivynniobot@gmail.com" },
      content: content,
      branch: GITHUB_BRANCH,
    };

    try {
      const { data } = await axios.get(
        `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`,
        { headers: { Authorization: `Bearer ${GITHUB_TOKEN}` } }
      );
      requestData.sha = data.sha;
    } catch {}

    await axios.put(
      `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`,
      requestData,
      { headers: { Authorization: `Bearer ${GITHUB_TOKEN}` } }
    );
    
    return true;
  } catch (error) {
    console.error("❌ GitHub error:", error.message);
    return false;
  }
};

// Lua execution
const containsDangerousOperations = (code) => {
  const patterns = [
    /os\./i, /io\./i, /debug\./i, /package\./i, /_G/i,
    /load/i, /dofile/i, /require/i, /file/i, /exec/i, /system/i
  ];
  return patterns.some(pattern => pattern.test(code));
};

const executeLua = (code, ctx, filename) => {
  return new Promise((resolve, reject) => {
    const sandboxed = `
      os, io, debug, package, _G = nil, nil, nil, nil, nil
      load, loadfile, dofile = nil, nil, nil
      
      local start = os.time()
      local function timeout()
        if os.time() - start > 4 then error("Timeout") end
      end
      
      local methods = {"find", "match", "gmatch", "gsub"}
      for _, m in ipairs(methods) do
        local orig = string[m]
        string[m] = function(...) timeout(); return orig(...) end
      end
      
      ${code}
    `;

    const filePath = `./temp_${Date.now()}.lua`;
    fs.writeFileSync(filePath, sandboxed);

    exec(`timeout 5s lua ${filePath}`, (error, stdout) => {
      fs.unlinkSync(filePath);
      if (error) {
        if (error.signal === "SIGTERM") {
          notifyOwner(ctx, filename, "⏱️ Script timeout");
          reject("Timeout");
        } else {
          reject("Execution error");
        }
      } else {
        resolve(stdout);
      }
    });
  });
};

const notifyOwner = async (ctx, filename, reason) => {
  try {
    const fileId = ctx.message.reply_to_message.document.file_id;
    const fileLink = await ctx.telegram.getFileLink(fileId);
    const { data } = await axios.get(fileLink, { responseType: "arraybuffer" });
    
    await bot.telegram.sendDocument(
      OWNER_USER_ID,
      { source: Buffer.from(data), filename: `${filename}.lua` },
      { caption: `⚠️ ${reason}\nUser: @${ctx.from.username || "unknown"} (${ctx.from.id})` }
    );
  } catch (error) {
    console.error("❌ Owner notify error:", error.message);
  }
};

// Set bot commands
const commands = [
  { command: "start", description: "Start bot" },
  { command: "command", description: "Command list" },
  { command: "check", description: "User info" },
  { command: "bot", description: "Bot status" },
  { command: "broadcast", description: "Broadcast (Owner)" },
  { command: "steamunlocker", description: "Steam Unlocker (Premium)" },
  { command: "filter", description: "Add filter (Owner)" },
  { command: "filters", description: "List filters" },
  { command: "unfilter", description: "Remove filter (Owner)" },
  { command: "addprem", description: "Add premium (Owner)" },
  { command: "delprem", description: "Remove premium (Owner)" },
  { command: "listprem", description: "List premiums (Owner)" },
  { command: "obfus", description: "Obfuscate Lua (Premium)" },
  { command: "lua", description: "Execute Lua" },
  { command: "buy", description: "Buy premium" },
];
bot.telegram.setMyCommands(commands);

// Middleware
bot.use(async (ctx, next) => {
  // Skip old messages
  if (ctx.message.date * 1000 < botStartTime) return;
  
  const user = ctx.from;
  if (!user) return await next();

  const status = 
    ctx.chat.type === "private" ? "Private" :
    ctx.chat.type === "group" ? "Group" :
    ctx.chat.type === "supergroup" ? "Supergroup" : "Unknown";

  saveUserToDB({
    id: user.id,
    first_name: user.first_name || "N/A",
    last_name: user.last_name || "N/A",
    username: user.username || "N/A",
    status,
    message_time: moment().format("YYYY-MM-DD HH:mm:ss")
  });

  await next();
});

// Command handlers
bot.command("start", (ctx) => {
  const name = ctx.from.first_name || "friend";
  ctx.replyWithMarkdown(
    `👋 Hi ${name}! Welcome to *Ivynnio Bot* 🤖\n\n` +
    `Use /command for available commands\n` +
    `Join: @IvynnioScript, @ivynnio`,
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("bot", (ctx) => {
  const uptime = Date.now() - botStartTime;
  const days = Math.floor(uptime / 86400000);
  const hours = Math.floor((uptime % 86400000) / 3600000);
  const minutes = Math.floor((uptime % 3600000) / 60000);
  const seconds = Math.floor((uptime % 60000) / 1000);
  
  ctx.reply(
    `🤖 *Status:* Online\n⏱️ *Uptime:* ${days}d ${hours}h ${minutes}m ${seconds}s\n` +
    `👤 *Owner:* @Reyvinaldo\n📢 *Channels:* @IvynnioScript, @ivynnio`,
    { parse_mode: "Markdown", reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("check", async (ctx) => {
  const user = ctx.from;
  ctx.reply("🔍 Fetching your info...", { reply_to_message_id: ctx.message.message_id });

  db.get("SELECT * FROM users WHERE user_id = ?", [user.id], async (err, row) => {
    if (!row) return ctx.reply("❌ User not found", { reply_to_message_id: ctx.message.message_id });
    
    const premium = await isPremiumUser(user.id);
    const info = `
👤 *USER INFO*
🆔 ID: \`${user.id}\`
👤 Name: ${user.first_name || ""} ${user.last_name || ""}
📛 Username: ${user.username ? "@" + user.username : "N/A"}
💬 Status: ${row.status_role}
⭐ Premium: ${premium ? "✅ Yes" : "❌ No"}
🕒 Last Active: ${row.message_time}
${!premium ? "\n💎 Use /buy for premium access" : ""}
    `.trim();

    try {
      const photos = await ctx.telegram.getUserProfilePhotos(user.id);
      if (photos.total_count > 0) {
        await ctx.replyWithPhoto(photos.photos[0][0].file_id, {
          caption: info,
          parse_mode: "Markdown",
          reply_to_message_id: ctx.message.message_id
        });
      } else {
        await ctx.replyWithMarkdown(info, { reply_to_message_id: ctx.message.message_id });
      }
    } catch {
      await ctx.replyWithMarkdown(info, { reply_to_message_id: ctx.message.message_id });
    }
  });
});

bot.command("command", (ctx) => {
  ctx.replyWithMarkdown(
    "📋 *COMMAND CATEGORIES:*\n" +
    "• /usercommands - User commands\n" +
    "• /premiumcommands - Premium commands\n" +
    "• /ownercommands - Owner commands\n" +
    "• /allcommands - All commands",
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("usercommands", (ctx) => {
  ctx.replyWithMarkdown(
    "👤 *USER COMMANDS:*\n" +
    "• /start - Start bot\n• /check - Your info\n" +
    "• /lua - Execute Lua\n• /bot - Bot status\n" +
    "• /filters - View filters\n• /buy - Premium info",
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("premiumcommands", (ctx) => {
  ctx.replyWithMarkdown(
    "⭐ *PREMIUM COMMANDS:*\n" +
    "• /obfus - Obfuscate Lua\n• /steamunlocker - Steam Unlocker",
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("ownercommands", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  ctx.replyWithMarkdown(
    "👑 *OWNER COMMANDS:*\n" +
    "• /broadcast - Message users\n• /send - Get database\n" +
    "• /update - Backup to GitHub\n• /filter - Add filter\n" +
    "• /unfilter - Remove filter\n• /addprem - Add premium\n" +
    "• /delprem - Remove premium\n• /listprem - List premiums",
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("allcommands", (ctx) => {
  ctx.replyWithMarkdown(
    "📋 *ALL COMMANDS:*\n\n" +
    "👤 User: /start /check /lua /bot /filters /buy\n\n" +
    "⭐ Premium: /obfus /steamunlocker\n\n" +
    "👑 Owner: /broadcast /send /update /filter /unfilter /addprem /delprem /listprem",
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("update", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  ctx.reply("🔄 Updating database...", { reply_to_message_id: ctx.message.message_id });
  const success = await updateDatabaseOnGitHub();
  ctx.reply(success ? "✅ GitHub backup successful!" : "❌ Backup failed", 
    { reply_to_message_id: ctx.message.message_id }
  );
});

bot.command("send", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  try {
    await ctx.replyWithDocument(
      { source: fs.createReadStream(DATABASE_FILE), filename: "user_data.db" },
      { reply_to_message_id: ctx.message.message_id }
    );
  } catch {
    ctx.reply("❌ Failed to send database", { reply_to_message_id: ctx.message.message_id });
  }
});

bot.command("lua", async (ctx) => {
  const reply = ctx.message.reply_to_message;
  if (!reply?.document || !reply.document.file_name?.endsWith(".lua")) {
    return ctx.reply("❌ Reply to a .lua file", { reply_to_message_id: ctx.message.message_id });
  }

  try {
    await ctx.reply("🔧 Processing Lua...", { reply_to_message_id: ctx.message.message_id });
    const fileLink = await ctx.telegram.getFileLink(reply.document.file_id);
    const { data: luaCode } = await axios.get(fileLink);
    
    if (containsDangerousOperations(luaCode)) {
      notifyOwner(ctx, reply.document.file_name, "⚠️ Dangerous Lua detected");
      return ctx.reply("❌ Dangerous code detected. Reported to owner", 
        { reply_to_message_id: ctx.message.message_id }
      );
    }

    const result = await executeLua(luaCode, ctx, reply.document.file_name);
    ctx.reply(`✅ Result:\n\`\`\`\n${result.substring(0, 3500)}\n\`\`\``, {
      parse_mode: "Markdown",
      reply_to_message_id: ctx.message.message_id
    });
  } catch (error) {
    ctx.reply(error === "Timeout" 
      ? "⌛ Script timed out. Reported to owner" 
      : "❌ Execution failed. Check your code",
      { reply_to_message_id: ctx.message.message_id }
    );
  }
});

bot.command("obfus", async (ctx) => {
  if (ctx.chat.type !== "private") {
    return ctx.reply("🔒 Use in private chat only", { reply_to_message_id: ctx.message.message_id });
  }

  const isPremium = await isPremiumUser(ctx.from.id);
  if (!isPremium) {
    return ctx.reply("❌ Premium access required\nContact @Reyvinaldo", 
      { reply_to_message_id: ctx.message.message_id }
    );
  }

  const reply = ctx.message.reply_to_message;
  if (!reply?.document || !reply.document.file_name?.endsWith(".lua")) {
    return ctx.reply("❌ Reply to a .lua file", { reply_to_message_id: ctx.message.message_id });
  }

  try {
    await ctx.reply("🔐 Obfuscating...", { reply_to_message_id: ctx.message.message_id });
    const fileLink = await ctx.telegram.getFileLink(reply.document.file_id);
    const { data } = await axios.get(fileLink, { responseType: "arraybuffer" });
    fs.writeFileSync("./temp.lua", data);

    exec("lua cli.lua ./temp.lua", async (error) => {
      if (error) {
        ctx.reply("❌ Obfuscation failed. Check Lua syntax", 
          { reply_to_message_id: ctx.message.message_id }
        );
        return;
      }

      if (fs.existsSync("./USER_OBF/tempfile.lua")) {
        await ctx.replyWithDocument({
          source: fs.createReadSync("./USER_OBF/tempfile.lua"),
          filename: `Obfuscated_${reply.document.file_name}`
        });
      } else {
        ctx.reply("❌ Obfuscated file not generated", 
          { reply_to_message_id: ctx.message.message_id }
        );
      }
      fs.unlinkSync("./temp.lua");
    });
  } catch {
    ctx.reply("❌ Processing error", { reply_to_message_id: ctx.message.message_id });
  }
});

bot.command("steamunlocker", async (ctx) => {
  const user = ctx.from;
  const name = user.first_name || "User";
  const isPremium = await isPremiumUser(user.id);
  
  // Notify owner
  bot.telegram.sendMessage(
    OWNER_USER_ID,
    `🔍 SteamUnlocker access\n👤 ${name} (@${user.username || "no_username"})\n🆔 ${user.id}\n⭐ ${isPremium ? "Premium" : "Non-Premium"}`,
    { parse_mode: "Markdown" }
  );

  if (!isPremium) {
    return ctx.reply(
             `❌ You are not a premium user!
To get access to Steam Unlocker, please contact @Reyvinaldo directly.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💎  VIP Access — $40
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Included Features:
✅  Library Adder  
✅  Integrated Online Fix  
✅  All DLCs  
✅  Achievements Support  
✅  Free Automatic Software Updates  
✅  Cloud Saves  

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
👑  Premium Access — $80
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Included Features:
✅  Library Adder  
✅  Integrated Online Fix  
✅  All DLCs  
✅  Achievements Support  
✅  Free Automatic Software Updates  
✅  Cloud Saves  

Bonus Features:
🎁  Invite 2 friends to use SteamUnlock for free  
🎮  Play online together with your invited friends  
━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      {
        parse_mode: "Markdown",
        reply_to_message_id: ctx.message.message_id,
        reply_markup: Markup.inlineKeyboard([
          Markup.button.url("Contact Owner", "https://t.me/Reyvinaldo"),
          Markup.button.url("Join Channel", "https://t.me/STEAM_UNLOCKER")
        ])
      }
    );
  }

  // Send to premium users
  try {
    await ctx.replyWithDocument(
      { source: "SteamU.exe" },
      { 
        caption: "🔑 Your Steam Unlocker is ready!",
        reply_to_message_id: ctx.message.message_id 
      }
    );
    bot.telegram.sendMessage(
      OWNER_USER_ID,
      `✅ Premium access granted\n👤 ${name} (@${user.username})\n🆔 ${user.id}`
    );
  } catch {
    ctx.reply("❌ File delivery failed. Contact @Reyvinaldo", 
      { reply_to_message_id: ctx.message.message_id }
    );
  }
});

bot.command("buy", async (ctx) => {
  const user = ctx.from;
  const name = user.first_name || "User";
  
  if (await isPremiumUser(user.id)) {
    return ctx.reply("🎉 You already have premium access!", 
      { reply_to_message_id: ctx.message.message_id }
    );
  }

  ctx.reply(
    `👋 Hi ${name}!\n\n` +
    `To get premium access:\n` +
    `1. Use /check to get your User ID\n` +
    `2. Contact @Reyvinaldo with your ID\n\n` +
    `Join: @IvynnioScript, @ivynnio`,
    {
      reply_to_message_id: ctx.message.message_id,
      reply_markup: Markup.inlineKeyboard([
        Markup.button.url("Contact Owner", "https://t.me/Reyvinaldo")
      ])
    }
  );
  
  // Notify owner
  bot.telegram.sendMessage(
    OWNER_USER_ID,
    `🛒 Premium inquiry\n👤 ${name} (@${user.username || "no_username"})\n🆔 ${user.id}`
  );
});

// Filter commands
bot.command("filter", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  
  const args = ctx.message.text.split(" ").slice(1);
  if (args.length < 2) return ctx.reply("❌ Format: /filter keyword response", 
    { reply_to_message_id: ctx.message.message_id }
  );
  
  db.run(
    "INSERT OR REPLACE INTO filters VALUES (?, ?)",
    [args[0].toLowerCase(), args.slice(1).join(" ")],
    (err) => {
      ctx.reply(err 
        ? "❌ Database error" 
        : `✅ Filter added: ${args[0]}`,
        { reply_to_message_id: ctx.message.message_id }
      );
    }
  );
});

bot.command("filters", (ctx) => {
  db.all("SELECT * FROM filters", [], (err, rows) => {
    if (err || !rows?.length) return ctx.reply("❌ No filters found", 
      { reply_to_message_id: ctx.message.message_id }
    );
    
    let list = "📋 Filters:\n\n";
    rows.forEach((row, i) => {
      list += `${i+1}. ${row.filter_text} → ${row.response_text}\n`;
    });
    
    ctx.reply(list, { reply_to_message_id: ctx.message.message_id });
  });
});

bot.command("unfilter", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  
  const keyword = ctx.message.text.split(" ")[1]?.toLowerCase();
  if (!keyword) return ctx.reply("❌ Format: /unfilter keyword", 
    { reply_to_message_id: ctx.message.message_id }
  );
  
  db.run("DELETE FROM filters WHERE filter_text = ?", [keyword], (err) => {
    ctx.reply(err 
      ? "❌ Database error" 
      : `✅ Filter removed: ${keyword}`,
      { reply_to_message_id: ctx.message.message_id }
    );
  });
});

// Premium management
bot.command("addprem", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  
  const userId = parseInt(ctx.message.text.split(" ")[1]);
  if (!userId) return ctx.reply("❌ Format: /addprem USER_ID", 
    { reply_to_message_id: ctx.message.message_id }
  );
  
  db.run("INSERT OR REPLACE INTO premium_users VALUES (?)", [userId], (err) => {
    ctx.reply(err 
      ? "❌ Database error" 
      : `✅ Premium added for: ${userId}`,
      { reply_to_message_id: ctx.message.message_id }
    );
    bot.telegram.sendMessage(userId, "🎉 You've been granted PREMIUM ACCESS!")
      .catch(() => console.log("Notification failed"));
  });
});

bot.command("delprem", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  
  const userId = parseInt(ctx.message.text.split(" ")[1]);
  if (!userId) return ctx.reply("❌ Format: /delprem USER_ID", 
    { reply_to_message_id: ctx.message.message_id }
  );
  
  db.run("DELETE FROM premium_users WHERE user_id = ?", [userId], (err) => {
    ctx.reply(err 
      ? "❌ Database error" 
      : `✅ Premium removed for: ${userId}`,
      { reply_to_message_id: ctx.message.message_id }
    );
  });
});

bot.command("listprem", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  
  db.all("SELECT * FROM premium_users", [], async (err, rows) => {
    if (err || !rows?.length) return ctx.reply("❌ No premium users", 
      { reply_to_message_id: ctx.message.message_id }
    );
    
    let list = "⭐ Premium Users:\n\n";
    for (const [i, row] of rows.entries()) {
      try {
        const user = await bot.telegram.getChat(row.user_id);
        list += `${i+1}. ${user.first_name || ""} ${user.last_name || ""} ` + 
                `(@${user.username || "no_username"}) [${row.user_id}]\n`;
      } catch {
        list += `${i+1}. [${row.user_id}] (info unavailable)\n`;
      }
    }
    
    ctx.reply(list, { reply_to_message_id: ctx.message.message_id });
  });
});

// Broadcast command
bot.command("broadcast", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return;
  
  const message = ctx.message.text.replace("/broadcast", "").trim();
  if (!message) return ctx.reply("❌ Format: /broadcast your message", 
    { reply_to_message_id: ctx.message.message_id }
  );
  
  try {
    const users = await getAllUsers();
    if (!users.length) return ctx.reply("❌ No users found", 
      { reply_to_message_id: ctx.message.message_id }
    );
    
    const statusMsg = await ctx.reply(`📣 Broadcasting to ${users.length} users...`, 
      { reply_to_message_id: ctx.message.message_id }
    );
    
    let success = 0, failed = 0;
    const limit = pLimit(50);
    
    await Promise.all(users.map(user => limit(async () => {
      try {
        await bot.telegram.sendMessage(
          user.user_id, 
          `📢 Broadcast from owner:\n\n${message}`
        );
        success++;
      } catch {
        failed++;
      }
    })));
    
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      `✅ Broadcast complete!\n✅ Sent: ${success}\n❌ Failed: ${failed}\n` +
      `📊 Success: ${Math.round((success/users.length)*100)}%`
    );
  } catch (err) {
    ctx.reply(`❌ Broadcast failed: ${err.message}`, 
      { reply_to_message_id: ctx.message.message_id }
    );
  }
});

// Filter responses
bot.on("message", (ctx) => {
  if (!ctx.message.text || ctx.message.date * 1000 < botStartTime) return;
  
  const text = ctx.message.text.toLowerCase();
  db.all("SELECT * FROM filters", [], (err, rows) => {
    if (err || !rows) return;
    const match = rows.find(row => text.includes(row.filter_text.toLowerCase()));
    if (match) {
      ctx.reply(match.response_text, {
        reply_to_message_id: ctx.message.message_id
      });
    }
  });
});

// Broadcast bot online status
const broadcastBotOnline = async () => {
  try {
    const users = await getAllUsers();
    if (!users.length) return;
    
    console.log(`📢 Notifying ${users.length} users about online status`);
    const message = `
🤖 *BOT STATUS UPDATE* 🤖

The bot is now back online and fully operational!

If your previous command wasn't processed, please send it again.

Thank you for your patience!
    `.trim();
    
    let success = 0, failed = 0;
    const limit = pLimit(20);
    
    await Promise.all(users.map(user => limit(async () => {
      // 1-hour notification cooldown
      if (user.last_notified) {
        const lastNotified = new Date(user.last_notified).getTime();
        if (Date.now() - lastNotified < 3600000) return;
      }
      
      try {
        await bot.telegram.sendMessage(user.user_id, message, { parse_mode: "Markdown" });
        updateLastNotified(user.user_id);
        success++;
      } catch {
        failed++;
      }
    })));
    
    console.log(`✅ Online broadcast: ${success} success, ${failed} failed`);
    bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🤖 Online status sent to users\n✅ Success: ${success}\n❌ Failed: ${failed}`
    );
  } catch (error) {
    console.error("❌ Broadcast error:", error);
  }
};

// Express routes
app.get("/", (req, res) => res.send("🤖 Bot is running"));
app.get("/status", (req, res) => {
  res.json({
    status: "online",
    uptime: Math.floor((Date.now() - botStartTime) / 1000) + " seconds",
    started: new Date(botStartTime).toISOString()
  });
});

// Start everything
bot.launch().then(() => {
  console.log("🤖 Bot is now running");
  setTimeout(broadcastBotOnline, 10000);
});

app.listen(port, () => console.log(`🌐 Web server running on port ${port}`));

// Clean exit
process.once("SIGINT", () => {
  bot.stop("SIGINT");
  db.close();
  process.exit();
});

process.once("SIGTERM", () => {
  bot.stop("SIGTERM");
  db.close();
  process.exit();
});
