const { Telegraf, Markup } = require("telegraf")
const sqlite3 = require("sqlite3").verbose()
const fs = require("fs")
const path = require("path")
const moment = require("moment")
const { exec } = require("child_process")
const axios = require("axios")
const pLimit = require("p-limit")
const express = require("express")

// Load environment variables
require("dotenv").config()

// Initialize Express app
const app = express()
const port = process.env.PORT || 3000

// Bot configuration
const BOT_TOKEN = process.env.BOT_TOKEN
const bot = new Telegraf(BOT_TOKEN)

// Command cooldown system
const commandCooldown = new Map();
const COOLDOWN_TIME = 2000; // 2 seconds cooldown

// Middleware to prevent command repetition
bot.use(async (ctx, next) => {
  if (ctx.message && ctx.message.text && ctx.message.text.startsWith('/')) {
    const userId = ctx.from.id;
    const command = ctx.message.text.split(' ')[0];
    const key = `${userId}_${command}`;
    
    const now = Date.now();
    const lastUsed = commandCooldown.get(key) || 0;
    
    if (now - lastUsed < COOLDOWN_TIME) {
      console.log(`Command ${command} from ${userId} ignored due to cooldown`);
      return; // Stop processing this command
    }
    
    commandCooldown.set(key, now);
  }
  await next();
});

// Constants
const OWNER_USER_ID = 5756073668
const DATABASE_FILE = "user_data.db"
const GITHUB_TOKEN = process.env.GITHUB_TOKEN
const GITHUB_USERNAME = process.env.GITHUB_USERNAME
const GITHUB_REPO = process.env.GITHUB_REPO
const GITHUB_BRANCH = process.env.GITHUB_BRANCH

// Bot start time for uptime tracking and message filtering
const botStartTime = Date.now()
console.log(`🤖 Bot started at: ${new Date(botStartTime).toLocaleString()}`)

/**
 * Database initialization
 */
let db
try {
  db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) {
      console.error("❌ Database connection error:", err.message)
      process.exit(1)
    }
    console.log("💾 Connected to SQLite database.")
  })
} catch (error) {
  console.error("❌ Fatal database error:", error)
  process.exit(1)
}

/**
 * Create database tables
 */
const createTables = async () => {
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
  ]

  for (const table of tables) {
    await new Promise((resolve, reject) => {
      db.run(table, (err) => {
        if (err) {
          console.error("❌ Table creation error:", err.message)
          reject(err)
        } else {
          resolve()
        }
      })
    })
  }
  console.log("✅ All tables created successfully")
}

// Initialize database tables
createTables().catch((err) => {
  console.error("❌ Failed to create tables:", err)
  process.exit(1)
})

/**
 * Database helper functions
 */
function saveUserToDB(user) {
  const { id, first_name, last_name, username, status, message_time } = user

  db.run(
    `INSERT OR REPLACE INTO users (user_id, first_name, last_name, username, status_role, message_time)
    VALUES (?, ?, ?, ?, ?, ?)`,
    [id, first_name, last_name, username, status, message_time],
    (err) => {
      if (err) console.error("❌ Error saving user:", err)
    }
  )
}

function updateLastNotified(userId) {
  const now = new Date().toISOString();
  db.run(
    `UPDATE users SET last_notified = ? WHERE user_id = ?`,
    [now, userId],
    (err) => {
      if (err) console.error("❌ Error updating last_notified:", err);
    }
  );
}

function getAllUsers() {
  return new Promise((resolve, reject) => {
    db.all(`SELECT * FROM users`, [], (err, rows) => {
      if (err) reject(err)
      else resolve(rows)
    })
  })
}

const isPremiumUser = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) reject(err)
      else resolve(row ? true : false)
    })
  })
}

/**
 * GitHub database backup
 */
async function updateDatabaseOnGitHub() {
  try {
    if (!fs.existsSync(DATABASE_FILE)) {
      throw new Error(`Database file ${DATABASE_FILE} not found`)
    }

    const fileContent = fs.readFileSync(DATABASE_FILE, { encoding: "base64" })
    const now = new Date()
    const timestamp = now.toLocaleString("en-US", { timeZone: "Asia/Jakarta" })

    // Prepare request data
    const requestData = {
      message: `Auto-update database at ${timestamp}`,
      committer: {
        name: "Telegram Bot",
        email: "ivynniobot@gmail.com",
      },
      content: fileContent,
      branch: GITHUB_BRANCH,
    }

    // Get current file info from GitHub
    try {
      const { data: fileData } = await axios.get(
        `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`,
        {
          headers: {
            Authorization: `Bearer ${GITHUB_TOKEN}`,
            Accept: "application/vnd.github.v3+json",
          },
        }
      )
      requestData.sha = fileData.sha
    } catch (error) {
      if (error.response?.status !== 404) {
        throw error
      }
    }

    // Update or create file on GitHub
    const response = await axios.put(
      `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`,
      requestData,
      {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
        },
      }
    )

    console.log("🌐 Database updated on GitHub")
    return true
  } catch (error) {
    console.error("❌ GitHub update error:", error.response?.data || error.message)
    return false
  }
}

/**
 * Lua code execution utilities
 */
const containsDangerousOperations = (luaCode) => {
  const forbiddenPatterns = [
    /os\./i, /io\./i, /debug\./i, /require\s*$$\s*['"][^'"]*['"]\s*$$/i,
    /load/i, /dofile/i, /package\.loaded/i, /_G/i, /file/i, /exec/i, /system/i, /popen/i
  ]
  return forbiddenPatterns.some(pattern => pattern.test(luaCode))
}

const executeLua = (luaCode, ctx, filenamed) => {
  return new Promise((resolve, reject) => {
    const sandboxedCode = `
      os = nil; io = nil; debug = nil; package = nil; _G = nil;
      load = nil; loadfile = nil; dofile = nil;
      
      local start_time = os.time()
      local function check_timeout()
        if os.time() - start_time > 4 then error("Execution timed out") end
      end
      
      local string_methods = {"find", "match", "gmatch", "gsub"}
      for _, method in ipairs(string_methods) do
        local original = string[method]
        string[method] = function(...) check_timeout(); return original(...) end
      end
      
      ${luaCode}
    `

    const filePath = "./temp_script.lua"
    fs.writeFileSync(filePath, sandboxedCode)

    const luaVersions = ["lua", "lua5.1", "lua5.2", "lua5.3", "lua5.4", "luajit"]
    let tryIndex = 0

    const tryNextVersion = () => {
      if (tryIndex >= luaVersions.length) {
        return reject("All Lua versions failed")
      }

      const luaVersion = luaVersions[tryIndex++]
      console.log(`🔧 Trying execution with ${luaVersion}...`)

      exec(`timeout 5s ${luaVersion} ${filePath}`, (error, stdout, stderr) => {
        if (error) {
          if (error.signal === "SIGTERM") {
            notifyOwnerTimeout(ctx, filenamed)
            reject("⏱️ Script timed out")
          } else {
            tryNextVersion()
          }
        } else {
          resolve(stdout.split("\n").filter(line => !line.includes("secretFile.txt")).join("\n"))
        }
      })
    }

    tryNextVersion()
  })
}

const notifyOwnerTimeout = async (ctx, filenamed) => {
  try {
    const fileId = ctx.message.reply_to_message.document.file_id
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const file = await axios.get(fileLink, { responseType: "arraybuffer" })

    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"

    await bot.telegram.sendDocument(
      OWNER_USER_ID,
      { source: file.data, filename: `${filenamed}.lua` },
      {
        caption: `⚠️ Lua Script Timeout Alert\n\nUser: @${username} (${userId})\nFile: ${filenamed}`
      }
    )
  } catch (error) {
    console.error("❌ Failed to notify owner:", error)
  }
}

const reportLuaCode = async (fileId, ctx, filenamed) => {
  try {
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const file = await axios.get(fileLink, { responseType: "arraybuffer" })

    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"

    await bot.telegram.sendDocument(
      OWNER_USER_ID,
      { source: file.data, filename: `${filenamed}.lua` },
      {
        caption: `⚠️ Suspicious Lua File\n\nUser: @${username} (${userId})`
      }
    )
  } catch (error) {
    console.error("❌ Failed to report Lua code:", error)
  }
}

/**
 * Check if bot is kicked from a group
 */
async function isBotKicked(groupId) {
  try {
    const memberStatus = await bot.telegram.getChatMember(groupId, bot.botInfo.id)
    return memberStatus.status === "kicked"
  } catch (error) {
    return false
  }
}

/**
 * Bot commands configuration
 */
const commands = [
  { command: "start", description: "Start the bot" },
  { command: "command", description: "List commands" },
  { command: "check", description: "User information" },
  { command: "bot", description: "Bot information" },
  { command: "broadcast", description: "Broadcast (Owner)" },
  { command: "steamunlocker", description: "Steam Unlocker (Premium)" },
  { command: "filter", description: "Add filter (Owner)" },
  { command: "filters", description: "View filters" },
  { command: "unfilter", description: "Remove filter (Owner)" },
  { command: "addprem", description: "Add premium (Owner)" },
  { command: "delprem", description: "Remove premium (Owner)" },
  { command: "listprem", description: "List premiums (Owner)" },
  { command: "obfus", description: "Obfuscate Lua (Premium)" },
  { command: "lua", description: "Execute Lua code" },
  { command: "buy", description: "Buy premium" },
]

bot.telegram.setMyCommands(commands)
  .then(() => console.log("✅ Bot commands set"))
  .catch(err => console.error("❌ Failed to set commands:", err))

/**
 * Middleware to track user activity and filter old messages
 */
bot.use(async (ctx, next) => {
  try {
    // Skip old messages
    const messageTime = ctx.message.date * 1000;
    if (messageTime < botStartTime) {
      console.log(`⏪ Skipping old message from ${ctx.from.id}`)
      return;
    }

    const user = ctx.from
    if (!user) return await next()

    const chatType = ctx.chat?.type || "unknown"
    const status = 
      chatType === "private" ? "Private" :
      chatType === "group" ? "Group" :
      chatType === "supergroup" ? "Supergroup" : "Unknown"

    saveUserToDB({
      id: user.id,
      first_name: user.first_name || "N/A",
      last_name: user.last_name || "N/A",
      username: user.username || "N/A",
      status,
      message_time: moment().format("YYYY-MM-DD HH:mm:ss")
    })
  } catch (error) {
    console.error("❌ Middleware error:", error)
  }

  await next()
})

/**
 * Bot command handlers
 */
bot.command("start", async (ctx) => {
  const name = ctx.from.first_name || "there"
  ctx.replyWithMarkdown(
    `👋 Hi ${name}!\n\nWelcome to *Ivynnio Bot*! 🤖\n\n` +
    `Use /command to see available commands\n` +
    `Join our channels: @IvynnioScript, @ivynnio`,
    { reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("bot", (ctx) => {
  const uptime = Date.now() - botStartTime
  const days = Math.floor(uptime / 86400000)
  const hours = Math.floor((uptime % 86400000) / 3600000)
  const minutes = Math.floor((uptime % 3600000) / 60000)
  const seconds = Math.floor((uptime % 60000) / 1000)
  
  let uptimeStr = ""
  if (days > 0) uptimeStr += `${days}d `
  if (hours > 0) uptimeStr += `${hours}h `
  if (minutes > 0) uptimeStr += `${minutes}m `
  uptimeStr += `${seconds}s`

  ctx.reply(
    `🤖 *Bot Status: Online*\n⏱️ Uptime: ${uptimeStr}\n👤 Owner: @Reyvinaldo\n\n` +
    `📢 Channels: @IvynnioScript, @ivynnio`,
    { parse_mode: "Markdown", reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("check", async (ctx) => {
  const user = ctx.from
  try {
    await ctx.reply("🔍 Fetching your info...", { reply_to_message_id: ctx.message.message_id })

    db.get(`SELECT * FROM users WHERE user_id = ?`, [user.id], async (err, row) => {
      if (err || !row) {
        return ctx.reply("❌ User data not found", { reply_to_message_id: ctx.message.message_id })
      }

      const isPremium = await isPremiumUser(user.id)
      const userInfo = `
👤 *User Information*
🆔 ID: \`${row.user_id}\`
👤 Name: ${row.first_name} ${row.last_name || ""}
📛 Username: ${row.username ? "@" + row.username : "N/A"}
💬 Chat: ${row.status_role}
⭐ Premium: ${isPremium ? "✅ Yes" : "❌ No"}
🕒 Last Active: ${row.message_time}
${!isPremium ? "\n💎 Use /buy for premium access" : ""}
      `.trim()

      try {
        const photos = await ctx.telegram.getUserProfilePhotos(user.id)
        if (photos?.total_count > 0) {
          await ctx.replyWithPhoto(photos.photos[0][0].file_id, {
            caption: userInfo,
            parse_mode: "Markdown",
            reply_to_message_id: ctx.message.message_id
          })
        } else {
          await ctx.replyWithMarkdown(userInfo, { reply_to_message_id: ctx.message.message_id })
        }
      } catch {
        await ctx.replyWithMarkdown(userInfo, { reply_to_message_id: ctx.message.message_id })
      }
    })
  } catch (error) {
    ctx.reply("❌ Error retrieving data", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("command", (ctx) => {
  ctx.replyWithMarkdown(
    "📋 *Command Categories:*\n" +
    "- /usercommands - User commands\n" +
    "- /premiumcommands - Premium commands\n" +
    "- /ownercommands - Owner commands\n" +
    "- /allcommands - All commands",
    { reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("usercommands", (ctx) => {
  ctx.replyWithMarkdown(
    "👤 *User Commands:*\n" +
    "- /start - Start bot\n" +
    "- /check - Your info\n" +
    "- /lua - Execute Lua\n" +
    "- /bot - Bot info\n" +
    "- /filters - View filters\n" +
    "- /buy - Premium info",
    { reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("premiumcommands", (ctx) => {
  ctx.replyWithMarkdown(
    "⭐ *Premium Commands:*\n" +
    "- /obfus - Obfuscate Lua\n" +
    "- /steamunlocker - Steam Unlocker",
    { reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("ownercommands", (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  ctx.replyWithMarkdown(
    "👑 *Owner Commands:*\n" +
    "- /broadcast - Message all users\n" +
    "- /send - Get database\n" +
    "- /update - Backup to GitHub\n" +
    "- /filter - Add filter\n" +
    "- /unfilter - Remove filter\n" +
    "- /addprem - Add premium\n" +
    "- /delprem - Remove premium\n" +
    "- /listprem - List premiums",
    { reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("allcommands", (ctx) => {
  ctx.replyWithMarkdown(
    "📋 *All Commands:*\n\n" +
    "👤 User:\n/start /check /lua /bot /filters /buy\n\n" +
    "⭐ Premium:\n/obfus /steamunlocker\n\n" +
    "👑 Owner:\n/broadcast /send /update /filter /unfilter /addprem /delprem /listprem",
    { reply_to_message_id: ctx.message.message_id }
  )
})

bot.command("update", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  await ctx.reply("🔄 Updating database on GitHub...", { reply_to_message_id: ctx.message.message_id })
  
  try {
    const success = await updateDatabaseOnGitHub()
    ctx.reply(success ? "✅ Database updated on GitHub!" : "❌ Update failed", 
      { reply_to_message_id: ctx.message.message_id }
    )
  } catch (error) {
    ctx.reply(`❌ Error: ${error.message}`, { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("send", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  try {
    if (!fs.existsSync(DATABASE_FILE)) {
      return ctx.reply("❌ Database file not found", { reply_to_message_id: ctx.message.message_id })
    }

    await ctx.replyWithDocument(
      { source: fs.createReadStream(DATABASE_FILE), filename: "user_data.db" },
      { reply_to_message_id: ctx.message.message_id }
    )
  } catch (err) {
    ctx.reply(`❌ Failed to send: ${err.message}`, { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("lua", async (ctx) => {
  const reply = ctx.message.reply_to_message
  if (!reply?.document) {
    return ctx.reply("❌ Reply to a .lua file", { reply_to_message_id: ctx.message.message_id })
  }

  const fileId = reply.document.file_id
  const fileName = reply.document.file_name

  if (!fileName.endsWith(".lua")) {
    return ctx.reply("❌ Only .lua files supported", { reply_to_message_id: ctx.message.message_id })
  }

  try {
    await ctx.reply("🔧 Processing Lua file...", { reply_to_message_id: ctx.message.message_id })
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const luaCode = (await axios.get(fileLink)).data

    if (containsDangerousOperations(luaCode)) {
      await reportLuaCode(fileId, ctx, fileName)
      return ctx.reply("⚠️ Dangerous code detected. Reported to owner", 
        { reply_to_message_id: ctx.message.message_id }
      )
    }

    const result = await executeLua(luaCode, ctx, fileName)
    ctx.reply(`✅ Result:\n\`\`\`\n${result}\n\`\`\``, {
      parse_mode: "Markdown",
      reply_to_message_id: ctx.message.message_id
    })
  } catch (error) {
    if (error === "⏱️ Script timed out") {
      ctx.reply("⌛ Script timed out. Reported to owner", 
        { reply_to_message_id: ctx.message.message_id }
      )
    } else {
      ctx.reply("❌ Failed to process file. Check code for errors", 
        { reply_to_message_id: ctx.message.message_id }
      )
    }
  }
})

bot.command("obfus", async (ctx) => {
  if (ctx.chat.type !== "private") {
    return ctx.reply("🔒 Use in private chat only", { reply_to_message_id: ctx.message.message_id })
  }

  try {
    const isPremium = await isPremiumUser(ctx.from.id)
    if (!isPremium) {
      return ctx.reply(
        "❌ Premium access required\nContact @Reyvinaldo",
        { reply_to_message_id: ctx.message.message_id }
      )
    }

    const reply = ctx.message.reply_to_message
    if (!reply?.document) {
      return ctx.reply("❌ Reply to a Lua file", { reply_to_message_id: ctx.message.message_id })
    }

    const fileName = reply.document.file_name
    if (!fileName.endsWith(".lua")) {
      return ctx.reply("❌ Only .lua files supported", { reply_to_message_id: ctx.message.message_id })
    }

    await ctx.reply("🔐 Processing obfuscation...", { reply_to_message_id: ctx.message.message_id })

    const fileLink = await ctx.telegram.getFileLink(reply.document.file_id)
    const response = await axios({ url: fileLink, responseType: "arraybuffer" })
    const tempPath = "./temp_obfus.lua"
    fs.writeFileSync(tempPath, response.data)

    exec(`lua cli.lua ${tempPath}`, async (err, stdout, stderr) => {
      if (err || stderr) {
        console.error("Obfuscation error:", err || stderr)
        ctx.reply("❌ Obfuscation failed. Check Lua code", 
          { reply_to_message_id: ctx.message.message_id }
        )
        return
      }

      const obfPath = "./USER_OBF/tempfile.lua"
      if (!fs.existsSync(obfPath)) {
        ctx.reply("❌ Obfuscated file not found", 
          { reply_to_message_id: ctx.message.message_id }
        )
        return
      }

      await ctx.replyWithDocument({
        source: fs.createReadStream(obfPath),
        filename: `Obfuscated_${fileName.replace(/[^a-zA-Z0-9.]/g, "_")}`
      })
      
      // Cleanup
      fs.unlinkSync(tempPath)
    })
  } catch (error) {
    ctx.reply("❌ Processing error", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("steamtools", async (ctx) => {
  await ctx.reply("Did you mean /steamunlocker?", {
    reply_to_message_id: ctx.message.message_id,
    reply_markup: Markup.inlineKeyboard([
      Markup.button.url("Contact Owner", "https://t.me/Reyvinaldo")
    ])
  })
})

bot.command("steamunlocker", async (ctx) => {
  const user = ctx.from
  const name = user.first_name || "User"
  
  try {
    const isPremium = await isPremiumUser(user.id)
    
    // Notify owner
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🔍 SteamUnlocker access attempt\n\n` +
      `👤 ${name} (@${user.username || "no_username"})\n` +
      `🆔 ${user.id}\n⭐ Premium: ${isPremium ? "Yes" : "No"}`,
      { parse_mode: "Markdown" }
    )

    if (!isPremium) {
      return ctx.reply(
        `🔒 Hi ${name}!\n\n` +
        `You need *PREMIUM ACCESS* for Steam Unlocker\n\n` +
        `💎 *VIP Access* - $40\n` +
        `✅ Library Adder • Online Fix • All DLCs\n\n` +
        `👑 *Premium Access* - $80\n` +
        `✅ VIP features + Invite 2 friends\n\n` +
        `Contact @Reyvinaldo to purchase`,
        {
          parse_mode: "Markdown",
          reply_to_message_id: ctx.message.message_id,
          reply_markup: Markup.inlineKeyboard([
            Markup.button.url("Contact Owner", "https://t.me/Reyvinaldo"),
            Markup.button.url("Join Channel", "https://t.me/STEAM_UNLOCKER")
          ])
        }
      )
    }

    // Send file to premium users
    await ctx.replyWithDocument(
      { source: "SteamU.exe" },
      {
        caption: "🔑 Here's your Steam Unlocker!",
        parse_mode: "Markdown",
        reply_to_message_id: ctx.message.message_id
      }
    )
    
    // Notify owner of successful access
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `✅ Premium access granted\n\n👤 ${name} (@${user.username})\n🆔 ${user.id}`
    )
  } catch (err) {
    ctx.reply(
      "❌ Failed to send file. Contact @Reyvinaldo",
      { reply_to_message_id: ctx.message.message_id }
    )
  }
})

bot.command("buy", async (ctx) => {
  const user = ctx.from
  const name = user.first_name || "User"
  
  try {
    const isPremium = await isPremiumUser(user.id)
    if (isPremium) {
      return ctx.reply("🎉 You already have premium access!", 
        { reply_to_message_id: ctx.message.message_id }
      )
    }

    await ctx.reply(
      `👋 Hi ${name}!\n\n` +
      `To get premium access:\n` +
      `1. Use /check to get your User ID\n` +
      `2. Contact @Reyvinaldo with your ID\n\n` +
      `Join our channels: @IvynnioScript, @ivynnio`,
      {
        reply_to_message_id: ctx.message.message_id,
        reply_markup: Markup.inlineKeyboard([
          Markup.button.url("Contact Owner", "https://t.me/Reyvinaldo")
        ])
      }
    )
    
    // Notify owner
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🛒 Premium inquiry\n\n👤 ${name} (@${user.username || "no_username"})\n🆔 ${user.id}`
    )
  } catch (err) {
    ctx.reply("❌ Error processing request", { reply_to_message_id: ctx.message.message_id })
  }
})

// Filter management commands
bot.command("filter", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  const args = ctx.message.text.split(" ").slice(1)
  if (args.length < 2) {
    return ctx.reply("❌ Format: /filter keyword response", 
      { reply_to_message_id: ctx.message.message_id }
    )
  }

  const keyword = args[0].toLowerCase()
  const response = args.slice(1).join(" ")

  db.run(
    "INSERT OR REPLACE INTO filters (filter_text, response_text) VALUES (?, ?)",
    [keyword, response],
    (err) => {
      if (err) {
        ctx.reply("❌ Failed to add filter", { reply_to_message_id: ctx.message.message_id })
      } else {
        ctx.reply(`✅ Filter added:\nKeyword: ${keyword}\nResponse: ${response}`, 
          { reply_to_message_id: ctx.message.message_id }
        )
      }
    }
  )
})

bot.command("filters", async (ctx) => {
  db.all("SELECT * FROM filters", [], (err, rows) => {
    if (err || !rows.length) {
      return ctx.reply("❌ No filters found", { reply_to_message_id: ctx.message.message_id })
    }

    let list = "📋 Filters:\n\n"
    rows.forEach((row, i) => {
      list += `${i+1}. ${row.filter_text} → ${row.response_text}\n`
    })

    ctx.reply(list, { reply_to_message_id: ctx.message.message_id })
  })
})

bot.command("unfilter", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  const keyword = ctx.message.text.split(" ")[1]?.toLowerCase()
  if (!keyword) {
    return ctx.reply("❌ Format: /unfilter keyword", 
      { reply_to_message_id: ctx.message.message_id }
    )
  }

  db.run("DELETE FROM filters WHERE filter_text = ?", [keyword], (err) => {
    if (err) {
      ctx.reply("❌ Database error", { reply_to_message_id: ctx.message.message_id })
    } else {
      ctx.reply(`✅ Filter removed: ${keyword}`, 
        { reply_to_message_id: ctx.message.message_id }
      )
    }
  })
})

// Premium user management
bot.command("addprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  const userId = parseInt(ctx.message.text.split(" ")[1])
  if (!userId) {
    return ctx.reply("❌ Format: /addprem USER_ID", 
      { reply_to_message_id: ctx.message.message_id }
    )
  }

  db.run("INSERT OR REPLACE INTO premium_users (user_id) VALUES (?)", [userId], (err) => {
    if (err) {
      ctx.reply("❌ Database error", { reply_to_message_id: ctx.message.message_id })
    } else {
      ctx.reply(`✅ Premium added for user: ${userId}`, 
        { reply_to_message_id: ctx.message.message_id }
      )
      bot.telegram.sendMessage(userId, "🎉 You've been granted PREMIUM ACCESS!")
        .catch(err => console.log("Failed to notify user:", err))
    }
  })
})

bot.command("delprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  const userId = parseInt(ctx.message.text.split(" ")[1])
  if (!userId) {
    return ctx.reply("❌ Format: /delprem USER_ID", 
      { reply_to_message_id: ctx.message.message_id }
    )
  }

  db.run("DELETE FROM premium_users WHERE user_id = ?", [userId], (err) => {
    if (err) {
      ctx.reply("❌ Database error", { reply_to_message_id: ctx.message.message_id })
    } else {
      ctx.reply(`✅ Premium removed for user: ${userId}`, 
        { reply_to_message_id: ctx.message.message_id }
      )
    }
  })
})

bot.command("listprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  db.all("SELECT * FROM premium_users", [], async (err, rows) => {
    if (err || !rows.length) {
      return ctx.reply("❌ No premium users", { reply_to_message_id: ctx.message.message_id })
    }

    let list = "⭐ Premium Users:\n\n"
    for (const [index, row] of rows.entries()) {
      try {
        const user = await bot.telegram.getChat(row.user_id)
        list += `${index+1}. ${user.first_name || ""} ${user.last_name || ""} (@${user.username || "no_username"}) [${row.user_id}]\n`
      } catch {
        list += `${index+1}. [${row.user_id}] (info unavailable)\n`
      }
    }

    ctx.reply(list, { reply_to_message_id: ctx.message.message_id })
  })
})

// Broadcast command
bot.command("broadcast", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) return
  
  const message = ctx.message.text.replace("/broadcast", "").trim()
  if (!message) {
    return ctx.reply("❌ Format: /broadcast your message", 
      { reply_to_message_id: ctx.message.message_id }
    )
  }

  try {
    const users = await getAllUsers()
    if (!users.length) {
      return ctx.reply("❌ No users found", { reply_to_message_id: ctx.message.message_id })
    }

    const statusMsg = await ctx.reply(`📣 Broadcasting to ${users.length} users...`, 
      { reply_to_message_id: ctx.message.message_id }
    )

    let success = 0, failed = 0
    const limit = pLimit(50) // 50 concurrent requests

    await Promise.all(users.map(user => 
      limit(async () => {
        try {
          await bot.telegram.sendMessage(
            user.user_id, 
            `📢 Broadcast from owner:\n\n${message}`
          )
          success++
        } catch {
          failed++
        }
      })
    ))

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      `✅ Broadcast complete!\n\n` +
      `✅ Sent: ${success}\n❌ Failed: ${failed}\n` +
      `📊 Success rate: ${Math.round((success/users.length)*100)}%`,
    )
  } catch (err) {
    ctx.reply(`❌ Broadcast failed: ${err.message}`, 
      { reply_to_message_id: ctx.message.message_id }
    )
  }
})

// Filter responses
bot.on("message", async (ctx) => {
  try {
    if (!ctx.message.text) return
    
    // Skip old messages
    if (ctx.message.date * 1000 < botStartTime) return
    
    const text = ctx.message.text.toLowerCase()
    
    db.all("SELECT * FROM filters", [], (err, rows) => {
      if (err || !rows) return
      
      const match = rows.find(row => text.includes(row.filter_text.toLowerCase()))
      if (match) {
        ctx.reply(match.response_text, {
          reply_to_message_id: ctx.message.message_id
        })
      }
    })
  } catch (err) {
    console.error("❌ Message handler error:", err)
  }
})

/**
 * Broadcast bot online status to all users
 */
async function broadcastBotOnline() {
  try {
    const users = await getAllUsers()
    if (!users.length) return

    console.log(`📢 Broadcasting online status to ${users.length} users...`)
    
    const message = `
🤖 *Bot Status Update* 🤖

The bot is now back online and fully operational!

If your previous command wasn't processed, please send it again.

Thank you for your patience!
    `.trim()

    let success = 0, failed = 0
    const limit = pLimit(20) // 20 concurrent requests

    await Promise.all(users.map(user => 
      limit(async () => {
        try {
          // Skip if notified recently (1 hour cooldown)
          if (user.last_notified) {
            const lastNotified = new Date(user.last_notified).getTime()
            if (Date.now() - lastNotified < 3600000) return
          }

          await bot.telegram.sendMessage(
            user.user_id, 
            message, 
            { parse_mode: "Markdown" }
          )
          updateLastNotified(user.user_id)
          success++
        } catch {
          failed++
        }
      })
    )
    
    console.log(`✅ Broadcast complete: ${success} success, ${failed} failed`)
    
    // Notify owner
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🤖 Bot online notification sent to users:\n\n` +
      `✅ Success: ${success}\n❌ Failed: ${failed}\n` +
      `⏰ Started: ${new Date().toLocaleString()}`
    )
  } catch (error) {
    console.error("❌ Broadcast error:", error)
    bot.telegram.sendMessage(
      OWNER_USER_ID,
      `❌ Failed to send online status: ${error.message}`
    )
  }
}

// Express routes for health checks
app.get("/", (req, res) => res.send("🤖 Bot is running"))
app.get("/status", (req, res) => {
  const uptime = Date.now() - botStartTime
  res.json({
    status: "online",
    started: new Date(botStartTime).toISOString(),
    uptime: Math.floor(uptime / 1000) + " seconds"
  })
})

// Shutdown handling
process.once("SIGINT", () => {
  bot.stop("SIGINT")
  db.close()
  process.exit()
})

process.once("SIGTERM", () => {
  bot.stop("SIGTERM")
  db.close()
  process.exit()
})

// Launch bot and broadcast online status
bot.launch().then(() => {
  console.log("🚀 Bot launched successfully")
  
  // Broadcast after 15 seconds
  setTimeout(() => {
    broadcastBotOnline()
  }, 15000)
})

app.listen(port, () => console.log(`🌐 Web server running on port ${port}`))
