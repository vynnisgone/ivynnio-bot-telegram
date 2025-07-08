const { Telegraf, Markup } = require("telegraf")
const sqlite3 = require("sqlite3").verbose()
const fs = require("fs")
const path = require("path")
const moment = require("moment")
const { exec } = require("child_process")
const axios = require("axios")
const chokidar = require("chokidar")
const { spawn } = require("child_process")
const express = require("express")
const https = require("https")
const pLimit = require("p-limit") 

// Load environment variables
require("dotenv").config()

// Initialize Express app
const app = express()
const port = process.env.PORT || 3000

// Bot configuration
const BOT_TOKEN = process.env.BOT_TOKEN
const bot = new Telegraf(BOT_TOKEN)

// Constants
const OWNER_USER_ID = 5756073668
const DATABASE_FILE = "user_data.db"
const GITHUB_TOKEN = process.env.GITHUB_TOKEN
const GITHUB_USERNAME = process.env.GITHUB_USERNAME
const GITHUB_REPO = process.env.GITHUB_REPO
const GITHUB_BRANCH = process.env.GITHUB_BRANCH

// Bot start time for uptime tracking
const botStartTime = Date.now()

/**
 * Database initialization with better error handling
 */
let db
try {
  db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) {
      console.error("Database connection error:", err.message)
      process.exit(1) // Exit if database connection fails
    }
    console.log("Connected to SQLite database.")
  })
} catch (error) {
  console.error("Fatal database error:", error)
  process.exit(1)
}

/**
 * Create database tables with proper error handling
 */
const createTables = async () => {
  const tables = [
    `CREATE TABLE IF NOT EXISTS users (
      user_id INTEGER PRIMARY KEY,
      first_name TEXT,
      last_name TEXT,
      username TEXT,
      status_role TEXT,
      message_time TEXT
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
          console.error("Table creation error:", err.message)
          reject(err)
        } else {
          resolve()
        }
      })
    })
  }
  console.log("All tables created or verified successfully")
}

// Initialize database tables
createTables().catch((err) => {
  console.error("Failed to create tables:", err)
  process.exit(1)
})

/**
 * Database helper functions
 */
// Save user to database
function saveUserToDB(user) {
  const { id, first_name, last_name, username, status, message_time } = user

  db.run(
    `INSERT OR REPLACE INTO users (user_id, first_name, last_name, username, status_role, message_time)
    VALUES (?, ?, ?, ?, ?, ?)`,
    [id, first_name, last_name, username, status, message_time],
    (err) => {
      if (err) {
        console.error("Error saving user:", err)
      } else {
        console.log(`User ${id} saved/updated.`)
      }
    },
  )
}

// Get all users from database
function getAllUsers() {
  return new Promise((resolve, reject) => {
    db.all(`SELECT * FROM users`, [], (err, rows) => {
      if (err) reject(err)
      else resolve(rows)
    })
  })
}

// Check if user is premium
const isPremiumUser = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) {
        reject(err)
      } else {
        resolve(row ? true : false)
      }
    })
  })
}

/**
 * GitHub integration for database backup
 */
async function updateDatabaseOnGitHub() {
  try {
    if (!fs.existsSync(DATABASE_FILE)) {
      throw new Error(`Database file ${DATABASE_FILE} not found`)
    }

    const fileContent = fs.readFileSync(DATABASE_FILE, { encoding: "base64" })

    // Get current file info from GitHub
    const { data: fileData } = await axios
      .get(`https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`, {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
        },
      })
      .catch((error) => {
        if (error.response && error.response.status === 404) {
          // File doesn't exist yet, return empty object
          return { data: {} }
        }
        throw error
      })

    const fileSHA = fileData.sha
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

    // Add SHA if file exists
    if (fileSHA) {
      requestData.sha = fileSHA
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
      },
    )

    console.log("Database updated on GitHub:", response.data.content.path)
    return true
  } catch (error) {
    console.error("Error updating GitHub:", error.response?.data || error.message)
    return false
  }
}

/**
 * Lua code execution utilities
 */
// Check for dangerous operations in Lua code
const containsDangerousOperations = (luaCode) => {
  const forbiddenPatterns = [
    /os\./i,
    /io\./i,
    /debug\./i,
    /require\s*$$\s*['"][^'"]*['"]\s*$$/i,
    /load/i,
    /dofile/i,
    /package\.loaded/i,
    /_G/i,
    /file/i,
    /exec/i,
    /system/i,
    /popen/i,
  ]

  return forbiddenPatterns.some((pattern) => pattern.test(luaCode))
}

// Execute Lua code with improved sandboxing
const executeLua = (luaCode, ctx, filenamed) => {
  return new Promise((resolve, reject) => {
    const sandboxedCode = `
      -- Disable dangerous libraries and functions
      os = nil
      io = nil
      debug = nil
      package = nil
      _G = nil
      load = nil
      loadfile = nil
      dofile = nil
      
      -- Set execution timeout
      local start_time = os.time()
      local function check_timeout()
        if os.time() - start_time > 4 then
          error("Execution timed out")
        end
      end
      
      -- Add timeout checks to string methods to prevent infinite loops
      local string_methods = {"find", "match", "gmatch", "gsub"}
      for _, method in ipairs(string_methods) do
        local original = string[method]
        string[method] = function(...)
          check_timeout()
          return original(...)
        end
      end
      
      ${luaCode}
    `

    const filePath = "./temps.lua"
    fs.writeFileSync(filePath, sandboxedCode)

    const luaVersions = ["lua", "lua5.1", "lua5.2", "lua5.3", "lua5.4", "luajit"]
    let tryIndex = 0

    const tryNextVersion = () => {
      if (tryIndex >= luaVersions.length) {
        reject("All Lua versions failed to execute the file.")
        return
      }

      const luaVersion = luaVersions[tryIndex]
      console.log(`Trying execution with ${luaVersion}...`)

      const command = `timeout 5s ${luaVersion} ${filePath}`
      exec(command, (error, stdout, stderr) => {
        if (error) {
          if (error.signal === "SIGTERM") {
            notifyOwnerTimeout(ctx, filenamed)
            reject("Lua script execution was terminated due to timeout.")
          } else {
            tryIndex++
            tryNextVersion()
          }
        } else {
          const filteredOutput = stdout
            .split("\n")
            .filter((line) => !line.includes("secretFile.txt"))
            .join("\n")
          resolve(filteredOutput)
        }
      })
    }

    tryNextVersion()
  })
}

// Notify owner about timeout
const notifyOwnerTimeout = async (ctx, filenamed) => {
  try {
    const fileId = ctx.message.reply_to_message.document.file_id
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const file = await axios.get(fileLink, { responseType: "arraybuffer" })

    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"

    const userInfo = `
- User ID: ${userId}
- Username: @${username}
- File Name: ${filenamed}
    `.trim()

    const ownerChatId = OWNER_USER_ID
    await ctx.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    })

    await ctx.telegram.sendMessage(
      ownerChatId,
      `
⚠️ Lua Script Timeout Alert ⚠️

A Lua script caused a timeout and was terminated.

Sender Information:
${userInfo}
    `,
    )
  } catch (error) {
    console.error("Failed to notify owner about timeout:", error)
  }
}

// Report suspicious Lua code to owner
const reportLuaCode = async (fileId, ctx, filenamed) => {
  try {
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const file = await axios.get(fileLink, { responseType: "arraybuffer" })

    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"

    const userInfo = `
- User ID: ${userId}
- Username: @${username}
    `.trim()

    const ownerChatId = OWNER_USER_ID
    await ctx.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    })

    await ctx.telegram.sendMessage(
      ownerChatId,
      `
⚠️ Suspicious Lua File Detected ⚠️

A potentially dangerous Lua file was detected and blocked.

Sender Information:
${userInfo}
    `,
    )
  } catch (error) {
    console.error("Failed to report suspicious Lua code:", error)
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
    console.error("Error while checking bot status:", error)
    // If we can't check, assume we're not kicked
    return false
  }
}

/**
 * Bot commands configuration
 */
// Define available commands
const commands = [
  { command: "start", description: "Start the bot" },
  { command: "command", description: "List available commands" },
  { command: "check", description: "Check user information" },
  { command: "bot", description: "Bot information" },
  { command: "broadcast", description: "Send a broadcast message (Owner only)" },
  { command: "steamunlocker", description: "Steam Unlocker (Premium only)" },
  { command: "filter", description: "Add a filter (Owner only)" },
  { command: "filters", description: "View all filters" },
  { command: "unfilter", description: "Remove a filter (Owner only)" },
  { command: "addprem", description: "Add a premium user (Owner only)" },
  { command: "delprem", description: "Remove a premium user (Owner only)" },
  { command: "listprem", description: "List all premium users (Owner only)" },
  { command: "obfus", description: "Obfuscate a Lua file (Premium only)" },
  { command: "lua", description: "Execute Lua code" },
  { command: "buy", description: "Purchase premium access" },
]

// Set bot commands
bot.telegram
  .setMyCommands(commands)
  .then(() => console.log("Bot commands set successfully"))
  .catch((error) => console.error("Failed to set bot commands:", error))

/**
 * Middleware to track user activity
 */
// bot.use(async (ctx, next) => {
//   try {
//     const user = ctx.from
//     if (!user) return await next()

//     const chatType = ctx.chat?.type || "unknown"
//     const status =
//       chatType === "private"
//         ? "Private Chat"
//         : chatType === "group"
//           ? "Group Chat"
//           : chatType === "supergroup"
//             ? "Supergroup Chat"
//             : "Unknown"

//     const message_time = moment().format("YYYY-MM-DD HH:mm:ss")
//     saveUserToDB({
//       id: user.id,
//       first_name: user.first_name || "N/A",
//       last_name: user.last_name || "N/A",
//       username: user.username || "N/A",
//       status,
//       message_time,
//     })
//   } catch (error) {
//     console.error("Middleware error:", error)
//   }

//   await next()
// })

const processedMessages = new Set(); // Simpan pesan yang sudah diproses

bot.use(async (ctx, next) => {
  try {
    if (!ctx.message) return;

    const now = Math.floor(Date.now() / 1000); // waktu saat ini (detik)
    const messageTime = ctx.message.date;      // waktu pesan dikirim (detik)

    // Jika pesan lebih dari 1 jam yang lalu, skip
    if (now - messageTime > 3600) {
      console.log("🕒 Pesan terlalu lama, dilewati");
      return;
    }

    // Cek duplikat message_id
    const messageId = ctx.message.message_id;
    const chatId = ctx.chat.id;
    const key = `${chatId}_${messageId}`;
    if (processedMessages.has(key)) {
      console.log("⛔ Sudah diproses, dilewati:", key);
      return;
    }
    processedMessages.add(key);

    // Simpan user ke DB
    const user = ctx.from;
    if (!user) return;

    const chatType = ctx.chat?.type || "unknown";
    const status =
      chatType === "private"
        ? "Private Chat"
        : chatType === "group"
        ? "Group Chat"
        : chatType === "supergroup"
        ? "Supergroup Chat"
        : "Unknown";

    const message_time = moment().format("YYYY-MM-DD HH:mm:ss");
    saveUserToDB({
      id: user.id,
      first_name: user.first_name || "N/A",
      last_name: user.last_name || "N/A",
      username: user.username || "N/A",
      status,
      message_time,
    });
  } catch (error) {
    console.error("🛑 Middleware error:", error);
  }

  await next();
});

/**
 * Bot command handlers
 */

// Start command
bot.command("start", async (ctx) => {
  const username = ctx.from.username || ctx.from.first_name || "there"
  const welcomeMessage = `
👋 Hi @${username}!

Welcome to Ivynnio Bot! 🤖

To see the list of available commands, type /command.

📌 *Quick Commands:*
• /check - View your user information
• /bot - Bot information
• /filters - View available filters
• /SteamUnlocker - Steam Unlocker Tools

Join our channels:
• @IvynnioScript
• @ivynnio

Need premium access? Use /buy to learn more.
  `
  ctx.replyWithMarkdown(welcomeMessage, { reply_to_message_id: ctx.message.message_id })
})

// Bot info command
bot.command("bot", (ctx) => {
  const currentTime = Date.now()
  const elapsedTime = currentTime - botStartTime

  const days = Math.floor(elapsedTime / (24 * 60 * 60 * 1000))
  const hours = Math.floor((elapsedTime % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000))
  const minutes = Math.floor((elapsedTime % (60 * 60 * 1000)) / (60 * 1000))
  const seconds = Math.floor((elapsedTime % (60 * 1000)) / 1000)

  let uptime = ""
  if (days > 0) uptime += `${days} days `
  if (hours > 0) uptime += `${hours} hours `
  if (minutes > 0) uptime += `${minutes} minutes `
  uptime += `${seconds} seconds`

  ctx.reply(
    `🤖 Bot Status: Online\n⏱️ Uptime: ${uptime}\n👤 Owner: @Reyvinaldo\n\n📢 Join Our Channels:\n@IvynnioScript\n@ivynnio`,
    { reply_to_message_id: ctx.message.message_id },
  )
})

// Check command
bot.command("check", async (ctx) => {
  const user = ctx.from

  try {
    await ctx.reply("Fetching your information...", { reply_to_message_id: ctx.message.message_id })

    db.get(`SELECT * FROM users WHERE user_id = ?`, [user.id], async (err, row) => {
      if (err) {
        console.error("Error retrieving user:", err.message)
        return ctx.reply("Error retrieving data.", { reply_to_message_id: ctx.message.message_id })
      }

      if (!row) {
        return ctx.reply("User data not found in the database.", { reply_to_message_id: ctx.message.message_id })
      }

      // Check premium status
      const isPremium = await isPremiumUser(user.id)

      const userInfo = `
📱 *User Information*

👤 *Basic Info:*
• ID: \`${row.user_id}\`
• Name: ${row.first_name} ${row.last_name || ""}
• Username: ${row.username ? "@" + row.username : "N/A"}

📊 *Status:*
• Chat Type: ${row.status_role}
• Premium: ${isPremium ? "✅ Yes" : "❌ No"}
• Last Active: ${row.message_time}

${!isPremium ? "💡 *Tip:* Use /buy to get premium access." : ""}
        `.trim()

      try {
        const photos = await ctx.telegram.getUserProfilePhotos(user.id)

        if (photos && photos.total_count > 0) {
          const profilePhoto = photos.photos[0][0].file_id
          await ctx.replyWithPhoto(profilePhoto, {
            reply_to_message_id: ctx.message.message_id,
            caption: userInfo,
            parse_mode: "Markdown",
          })
        } else {
          await ctx.replyWithMarkdown(userInfo, { reply_to_message_id: ctx.message.message_id })
        }
      } catch (err) {
        console.error("Error fetching profile photo:", err.message)
        await ctx.replyWithMarkdown(userInfo, { reply_to_message_id: ctx.message.message_id })
      }
    })
  } catch (error) {
    console.error("Check command error:", error)
    ctx.reply("An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Command listings
bot.command("command", (ctx) => {
  const commandList = `
📋 *Available Command Categories:*
- /usercommands - Commands for all users
- /premiumcommands - Commands for premium users
- /ownercommands - Commands for bot owner
- /allcommands - List all commands
  `

  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("usercommands", (ctx) => {
  const commandList = `
👤 *User Commands:*
- /start - Start the bot
- /check - Check your user information
- /lua - Execute Lua code (reply to a .lua file)
- /bot - Show bot information
- /filters - View all available filters
- /command - Show command categories
- /buy - Get information about premium access
  `
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("premiumcommands", (ctx) => {
  const commandList = `
⭐ *Premium Commands:*
- /obfus - Obfuscate Lua code (reply to a .lua file)
- /steamunlocker - Access Steam Unlocker tool
  `
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("ownercommands", (ctx) => {
  const commandList = `
👑 *Owner Commands:*
- /bc - Send a message to all users
- /send - Get database file
- /update - Update database on GitHub
- /filter - Add a filter
- /unfilter - Remove a filter
- /addprem - Add a premium user
- /delprem - Remove a premium user
- /delallprem - Remove all premium users
- /listprem - List all premium users
  `
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("allcommands", (ctx) => {
  const commandList = `
📋 *All Available Commands:*

👤 *User Commands:*
- /start - Start the bot
- /check - Check your user information
- /lua - Execute Lua code (reply to a .lua file)
- /bot - Show bot information
- /filters - View all available filters
- /command - Show command categories
- /buy - Get information about premium access

⭐ *Premium Commands:*
- /obfus - Obfuscate Lua code (reply to a .lua file)
- /steamunlocker - Access Steam Unlocker tool

👑 *Owner Commands:*
- /bc - Send a message to all users
- /send - Get database file
- /update - Update database on GitHub
- /filter - Add a filter
- /unfilter - Remove a filter
- /addprem - Add a premium user
- /delprem - Remove a premium user
- /delallprem - Remove all premium users
- /listprem - List all premium users
  `
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

// Update command
bot.command("update", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You are not authorized to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  ctx.reply("Updating database on GitHub, please wait...", { reply_to_message_id: ctx.message.message_id })

  try {
    const success = await updateDatabaseOnGitHub()
    if (success) {
      ctx.reply("✅ Database successfully updated on GitHub!", { reply_to_message_id: ctx.message.message_id })
    } else {
      ctx.reply("❌ Failed to update database on GitHub. Check logs for details.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }
  } catch (error) {
    console.error("Update command error:", error)
    ctx.reply(`❌ Error: ${error.message}`, { reply_to_message_id: ctx.message.message_id })
  }
})

// Send database command
bot.command("send", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  try {
    const users = await getAllUsers()

    if (users.length === 0) {
      return ctx.reply("No data available.", { reply_to_message_id: ctx.message.message_id })
    }

    const dbFilePath = path.join(__dirname, DATABASE_FILE)

    if (!fs.existsSync(dbFilePath)) {
      return ctx.reply("Database file does not exist.", { reply_to_message_id: ctx.message.message_id })
    }

    await ctx.reply("Preparing database file for sending...", { reply_to_message_id: ctx.message.message_id })

    await bot.telegram.sendDocument(OWNER_USER_ID, {
      source: fs.createReadStream(dbFilePath),
      filename: "user_data.db",
    })

    console.log("Database sent successfully.")
    await ctx.reply("Database file sent successfully.", { reply_to_message_id: ctx.message.message_id })
  } catch (err) {
    console.error("Error sending data:", err.message)
    ctx.reply(`Failed to send file: ${err.message}`, { reply_to_message_id: ctx.message.message_id })
  }
})

// Lua execution command
bot.command("lua", async (ctx) => {
  const replyMessage = ctx.message.reply_to_message

  if (!replyMessage || !replyMessage.document) {
    return ctx.reply("Please reply to a Lua (.lua) file to execute the code.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  const fileId = replyMessage.document.file_id
  const filenamed = replyMessage.document.file_name

  if (!filenamed.endsWith(".lua")) {
    return ctx.reply("Only .lua files are supported.", { reply_to_message_id: ctx.message.message_id })
  }

  try {
    await ctx.reply("Processing Lua file...", { reply_to_message_id: ctx.message.message_id })

    const fileLink = await ctx.telegram.getFileLink(fileId)
    console.log("File Link:", fileLink)

    const luaCode = (await axios.get(fileLink)).data
    if (containsDangerousOperations(luaCode)) {
      await reportLuaCode(fileId, ctx, filenamed)
      return ctx.reply("⚠️ The Lua code contains dangerous operations. The file has been reported to the Owner.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }

    const result = await executeLua(luaCode, ctx, filenamed)
    ctx.reply(`✅ Lua Execution Result:\n\`\`\`\n${result}\n\`\`\``, {
      parse_mode: "Markdown",
      reply_to_message_id: ctx.message.message_id,
    })
  } catch (error) {
    console.error("Lua execution error:", error)
    if (error === "Lua script execution was terminated due to timeout.") {
      ctx.reply("⏱️ The Lua script execution was terminated due to timeout. The file has been reported to the Owner.", {
        reply_to_message_id: ctx.message.message_id,
      })
    } else {
      ctx.reply(
        "❌ Failed to process Lua file. Make sure the code has no errors and doesn't contain dangerous operations.",
        { reply_to_message_id: ctx.message.message_id },
      )
    }
  }
})

// Obfuscation command
bot.command("obfus", async (ctx) => {
  if (ctx.chat.type !== "private") {
    return ctx.reply("This command can only be used in private chat.", { reply_to_message_id: ctx.message.message_id })
  }

  try {
    const isPremium = await isPremiumUser(ctx.from.id)
    if (!isPremium) {
      return ctx.reply(
        "You do not have permission to use this command.\n\nType /check and send your UserID to @Reyvinaldo to become a premium user.",
        { reply_to_message_id: ctx.message.message_id },
      )
    }

    if (!ctx.message.reply_to_message || !ctx.message.reply_to_message.document) {
      return ctx.reply("Please reply to a Lua file with the /obfus command.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }

    const fileId = ctx.message.reply_to_message.document.file_id
    const fileName = ctx.message.reply_to_message.document.file_name

    if (!fileName.endsWith(".lua")) {
      return ctx.reply("Only .lua files are supported for obfuscation.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }

    await ctx.reply("Processing obfuscation request...", { reply_to_message_id: ctx.message.message_id })

    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"
    const firstName = ctx.from.first_name || "N/A"
    const lastName = ctx.from.last_name || "N/A"

    db.get(`SELECT * FROM users WHERE user_id = ?`, [userId], async (err, row) => {
      if (err) {
        console.error("Error retrieving user:", err.message)
        return ctx.reply("Error retrieving user data.", { reply_to_message_id: ctx.message.message_id })
      }

      const userInfo = `
User ID: ${row ? row.user_id : "N/A"}
${row ? row.message_time : "N/A"}
      `.trim()

      try {
        const fileLink = await ctx.telegram.getFileLink(fileId)

        const tempFilePath = path.join(__dirname, "tempfile.lua")
        const response = await axios({ url: fileLink, responseType: "arraybuffer" })
        fs.writeFileSync(tempFilePath, response.data)

        const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.]/g, "_")

        exec(`lua cli.lua ${tempFilePath}`, async (err, stdout, stderr) => {
          if (err || stderr) {
            console.error("Error during obfuscation:", err || stderr)
            return ctx.reply(
              "Failed to obfuscate the file.\nMake sure the file contains valid Lua code without errors. The file must contain pure source code, not already obfuscated code.",
              { reply_to_message_id: ctx.message.message_id },
            )
          }

          const obfuscatedFilePath = path.join(__dirname, "USER_OBF", "tempfile.lua")

          if (!fs.existsSync(obfuscatedFilePath)) {
            return ctx.reply("Obfuscation failed: Output file not found.", {
              reply_to_message_id: ctx.message.message_id,
            })
          }

          await ctx
            .replyWithDocument({
              source: fs.createReadStream(obfuscatedFilePath),
              filename: `Obfuscated_${sanitizedFileName}`,
            })
            .catch((sendErr) => {
              console.error("Error sending obfuscated file:", sendErr)
              ctx.reply("Failed to send the obfuscated file.", { reply_to_message_id: ctx.message.message_id })
            })

          try {
            await ctx.telegram.sendMessage(OWNER_USER_ID, `File Lua dari @${username}\n\nUser Info:\n${userInfo}`)
            await ctx.telegram.sendDocument(OWNER_USER_ID, {
              source: fs.createReadStream(tempFilePath),
              filename: fileName,
            })
            console.log("File and user info sent to bot owner.")
          } catch (ownerErr) {
            console.error("Error sending file or user info to bot owner:", ownerErr)
          }

          fs.unlinkSync(tempFilePath)
          console.log("Temporary file deleted.")
        })
      } catch (err) {
        console.error("Error processing obfuscation command:", err.message)
        ctx.reply("Failed to process the Lua file.", { reply_to_message_id: ctx.message.message_id })
      }
    })
  } catch (error) {
    console.error("Obfuscation command error:", error)
    ctx.reply("An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Redirect steamtools to steamunlocker
bot.command("steamtools", async (ctx) => {
  try {
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"

    await ctx.reply("Did you mean /steamunlocker? Click [here](/steamunlocker) to use the correct command.", {
      parse_mode: "Markdown",
      disable_web_page_preview: true,
    })

    console.log(`User ${userId} attempted to use /steamtools and was redirected to /steamunlocker.`)
  } catch (err) {
    console.error("Failed to redirect user to /steamunlocker:", err.message)
    ctx.reply("❌ An error occurred. Please try again later.")
  }
})

// Steam unlocker command
bot.command("steamunlocker", async (ctx) => {
  try {
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"

    const isPremium = await isPremiumUser(userId)

    // Notify the owner about the access attempt
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🔍 *Access Attempt for /steamunlocker* 🔍\n\n` +
        `👤 *User:* ${username}\n` +
        `🆔 *User ID:* [${userId}](tg://user?id=${userId})\n` +
        `🔑 *Premium User:* ${isPremium ? "Yes" : "No"}\n\n` +
        `This user attempted to access /steamunlocker.`,
      { parse_mode: "Markdown" },
    )

    // If user is NOT premium, stop here
if (!isPremium) {
  await ctx.reply(
    `❌ <b>Access Denied!</b> You are not a premium user.

Unlock the full power of <b>Steam Unlocker</b> now — just message <b>@Reyvinaldo</b> to get started!

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💎 <b>VIP Access — $30</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
<b>What's inside?</b>
✅ Add games to your library instantly  
✅ Built-in Online Fix (no manual patching!)  
✅ All DLCs unlocked  
✅ Achievement support  
✅ Free automatic updates — forever  
✅ Cloud Save support  

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
👑 <b>Premium Access — $50</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
<b>Everything in VIP, PLUS:</b>
🎁 Invite <b>1 friend</b> to use Steam Unlocker — <b>FREE</b>  
🎮 Play online together with your invited friend  

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🚀 <b>Super Premium Access — $70</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
<b>Everything in Premium, PLUS:</b>
🔓 Use Steam Unlocker on <b>up to 3 PCs</b>  
🎮 Online multiplayer with <b>up to 3 friends</b>  
👑 Best value for gamers who want full freedom  
🔥 One-time payment — no subscriptions ever!
━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    {
      parse_mode: "HTML",
      reply_to_message_id: ctx.message.message_id,
      reply_markup: {
        inline_keyboard: [
          [{ text: "💰 BUY TOOLS", url: "https://t.me/Reyvinaldo" }],
          [{ text: "📢 JOIN STEAM UNLOCKER CHANNEL", url: "https://t.me/STEAM_UNLOCKER" }],
        ],
      },
    }
  )
  return // ⛔ stop execution if not premium
}


    // If user is premium, send the file
    await ctx.replyWithDocument(
      { source: "SteamU.exe" },
      { caption: "🔑 Here is your *Steam Unlocker Tools*", parse_mode: "Markdown" },
    )

    console.log(`File SteamU.exe successfully sent to premium user ${userId}.`)

    // Notify owner about successful access
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `✅ *Premium Access Granted* ✅\n\n` +
        `👤 *User:* ${username}\n` +
        `🆔 *User ID:* [${userId}](tg://user?id=${userId})\n\n` +
        `This user successfully accessed /steamunlocker.`,
      { parse_mode: "Markdown" },
    )
  } catch (err) {
    console.error("Failed to send SteamU.exe:", err.message)
    ctx.reply("❌ Failed to send *Steam Unlocker.exe*. Please try again later or contact @Reyvinaldo.", {
      parse_mode: "Markdown",
    })
  }
})

// Buy command
bot.command("buy", async (ctx) => {
  try {
    console.log(`/buy command received from ${ctx.from.id}`)

    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"
    const firstName = ctx.from.first_name || "User"

    // Check premium status
    console.log(`Checking premium status for user ${userId}`)
    const isPremium = await isPremiumUser(userId).catch((err) => {
      console.error("Error checking premium status:", err)
      throw new Error("Failed to check premium status")
    })

    if (isPremium) {
      console.log(`User ${userId} is already premium`)
      return ctx.reply("🎉 You are already a premium user! No need to purchase again.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }

    // Direct users to contact owner instead of showing payment options
    await ctx.reply(
      `👋 Hello ${firstName}!\n\n` +
        `To purchase premium access, please contact @Reyvinaldo directly.\n\n` +
        `Join our channels for more information:\n` +
        `@IvynnioScript\n` +
        `@ivynnio`,
      {
        reply_to_message_id: ctx.message.message_id,
        disable_web_page_preview: true,
      },
    )

    // Notify owner about purchase inquiry
    console.log("Notifying owner about purchase inquiry")
    await bot.telegram
      .sendMessage(
        OWNER_USER_ID,
        `🛒 *Purchase Inquiry* 🛒\n\n` +
          `👤 *User:* ${firstName}\n` +
          `🆔 *ID:* [${userId}](tg://user?id=${userId})\n` +
          `📛 *Username:* @${username}\n\n` +
          `This user is interested in purchasing premium access.`,
        { parse_mode: "Markdown" },
      )
      .catch((err) => console.error("Failed to notify owner:", err))
  } catch (err) {
    console.error("Error in /buy command:", err.stack || err)

    const errorMsg = "❌ An error occurred while processing your request. Please contact @Reyvinaldo for assistance."

    await ctx
      .reply(errorMsg, {
        reply_to_message_id: ctx.message.message_id,
      })
      .catch((e) => console.error("Failed to send error message:", e))
  }
})

// Help callback
bot.action("help_premium", async (ctx) => {
  await ctx.answerCbQuery()
  await ctx.reply(
    `For help with premium access, please contact @Reyvinaldo directly.\n\n` +
      `Make sure to include your User ID when contacting. You can get your ID by using the /check command.`,
  )
})

// Filter commands
bot.command("filter", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  const args = ctx.message.text.split(" ")
  if (args.length < 3) {
    return ctx.reply("Please enter a valid filter and response.\nExample: /filter hello Hi there!", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  const filterText = args[1].toLowerCase()
  const responseText = args.slice(2).join(" ")

  try {
    db.run(
      `
      INSERT OR REPLACE INTO filters (filter_text, response_text)
      VALUES (?, ?)
    `,
      [filterText, responseText],
      (err) => {
        if (err) {
          console.error("Error adding filter:", err.message)
          return ctx.reply("Failed to add filter.", { reply_to_message_id: ctx.message.message_id })
        }

        ctx.reply(`✅ Filter "${filterText}" added with response:\n"${responseText}"`, {
          reply_to_message_id: ctx.message.message_id,
        })
      },
    )
  } catch (err) {
    console.error("Error processing filter command:", err.message)
    ctx.reply("Failed to add filter.", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("filters", async (ctx) => {
  try {
    db.all("SELECT * FROM filters", [], (err, rows) => {
      if (err) {
        console.error("Error retrieving filters:", err.message)
        return ctx.reply("Failed to fetch filters list.", { reply_to_message_id: ctx.message.message_id })
      }

      if (rows.length === 0) {
        return ctx.reply("No filters registered.", { reply_to_message_id: ctx.message.message_id })
      }

      let filtersList = "📋 *Available Filters:*\n\n"
      rows.forEach((row, index) => {
        filtersList += `${index + 1}. *${row.filter_text}*\n   ↪ ${row.response_text}\n\n`
      })

      ctx.replyWithMarkdown(filtersList, { reply_to_message_id: ctx.message.message_id })
    })
  } catch (err) {
    console.error("Error processing filters command:", err.message)
    ctx.reply("Failed to fetch filters list.", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("unfilter", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  const args = ctx.message.text.split(" ").slice(1)
  const filterText = args.join(" ").toLowerCase()

  if (!filterText) {
    return ctx.reply("Please enter the filter to remove.\nExample: /unfilter hello", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  try {
    db.get("SELECT * FROM filters WHERE filter_text = ?", [filterText], (err, row) => {
      if (err) {
        console.error("Error checking filter:", err.message)
        return ctx.reply("Database error while checking filter.", { reply_to_message_id: ctx.message.message_id })
      }

      if (!row) {
        return ctx.reply(`Filter "${filterText}" not found.`, { reply_to_message_id: ctx.message.message_id })
      }

      db.run("DELETE FROM filters WHERE filter_text = ?", [filterText], (err) => {
        if (err) {
          console.error("Error deleting filter:", err.message)
          return ctx.reply("Failed to remove filter.", { reply_to_message_id: ctx.message.message_id })
        }

        ctx.reply(`✅ Filter "${filterText}" removed.`, { reply_to_message_id: ctx.message.message_id })
      })
    })
  } catch (err) {
    console.error("Error processing unfilter command:", err.message)
    ctx.reply("Failed to remove filter.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Premium user management commands
bot.command("addprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]

  if (!userId || isNaN(userId)) {
    return ctx.reply("Please provide a valid user ID to add to the premium list.\nExample: /addprem 123456789", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  try {
    // Check if user exists in the database
    db.get("SELECT * FROM users WHERE user_id = ?", [userId], (err, row) => {
      if (err) {
        console.error("Error checking user:", err.message)
        return ctx.reply("Database error while checking user.", { reply_to_message_id: ctx.message.message_id })
      }

      // Add to premium users
      db.run("INSERT OR REPLACE INTO premium_users (user_id) VALUES (?)", [userId], (err) => {
        if (err) {
          console.error("Error adding premium user:", err.message)
          return ctx.reply("Failed to add premium user.", { reply_to_message_id: ctx.message.message_id })
        }

        const userInfo = row
          ? `User: ${row.first_name} ${row.last_name || ""} (@${row.username || "no username"})`
          : "User not found in database, but added to premium list anyway"

        ctx.reply(`✅ User with ID ${userId} has been added to the premium list.\n${userInfo}`, {
          reply_to_message_id: ctx.message.message_id,
        })

        // Try to notify the user
        if (row) {
          bot.telegram
            .sendMessage(
              userId,
              "🎉 Congratulations! You have been granted premium access!\n\nYou can now use premium commands like /obfus and /steamunlocker.",
            )
            .catch((err) => console.log(`Could not notify user ${userId} about premium status: ${err.message}`))
        }
      })
    })
  } catch (err) {
    console.error("Error processing addprem command:", err.message)
    ctx.reply("Failed to add premium user.", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("delallprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  // Add confirmation to prevent accidental deletion
  const confirmationMsg = await ctx.reply(
    '⚠️ Are you sure you want to remove ALL premium users? This action cannot be undone.\n\nReply "CONFIRM" to this message to proceed.',
    {
      reply_to_message_id: ctx.message.message_id,
    },
  )

  // Set up a one-time listener for the confirmation
  const confirmationHandler = async (confirmCtx) => {
    // Check if this is a reply to our confirmation message
    if (
      confirmCtx.message.reply_to_message &&
      confirmCtx.message.reply_to_message.message_id === confirmationMsg.message_id &&
      confirmCtx.from.id === OWNER_USER_ID
    ) {
      // Check if the message is the confirmation text
      if (confirmCtx.message.text === "CONFIRM") {
        try {
          db.run("DELETE FROM premium_users", (err) => {
            if (err) {
              console.error("Error deleting all premium users:", err.message)
              return confirmCtx.reply("Failed to delete all premium users.", {
                reply_to_message_id: confirmCtx.message.message_id,
              })
            }

            confirmCtx.reply("✅ All premium users have been removed successfully.", {
              reply_to_message_id: confirmCtx.message.message_id,
            })
          })
        } catch (err) {
          console.error("Error processing delallprem command:", err.message)
          confirmCtx.reply("Failed to delete all premium users.", {
            reply_to_message_id: confirmCtx.message.message_id,
          })
        }

        // Remove the listener after processing
        bot.context.removeListener("message", confirmationHandler)
      }
    }
  }

  // Add the listener
  bot.on("message", confirmationHandler)

  // Set a timeout to remove the listener after 60 seconds
  setTimeout(() => {
    bot.context.removeListener("message", confirmationHandler)
  }, 60000)
})

bot.command("delprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]

  if (!userId || isNaN(userId)) {
    return ctx.reply("Please provide a valid user ID to remove from the premium list.\nExample: /delprem 123456789", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  try {
    // Check if user is premium first
    db.get("SELECT * FROM premium_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) {
        console.error("Error checking premium user:", err.message)
        return ctx.reply("Database error while checking user.", { reply_to_message_id: ctx.message.message_id })
      }

      if (!row) {
        return ctx.reply(`User with ID ${userId} is not in the premium list.`, {
          reply_to_message_id: ctx.message.message_id,
        })
      }

      // Remove from premium users
      db.run("DELETE FROM premium_users WHERE user_id = ?", [userId], (err) => {
        if (err) {
          console.error("Error deleting premium user:", err.message)
          return ctx.reply("Failed to remove premium user.", { reply_to_message_id: ctx.message.message_id })
        }

        ctx.reply(`✅ User with ID ${userId} has been removed from the premium list.`, {
          reply_to_message_id: ctx.message.message_id,
        })

        // Try to notify the user
        bot.telegram
          .sendMessage(
            userId,
            "⚠️ Your premium access has been revoked. Please contact @Reyvinaldo if you believe this is an error.",
          )
          .catch((err) => console.log(`Could not notify user ${userId} about premium status change: ${err.message}`))
      })
    })
  } catch (err) {
    console.error("Error processing delprem command:", err.message)
    ctx.reply("Failed to remove premium user.", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("listprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }

  try {
    db.all("SELECT * FROM premium_users", [], async (err, rows) => {
      if (err) {
        console.error("Error retrieving premium users:", err.message)
        return ctx.reply("Failed to retrieve premium user list.", { reply_to_message_id: ctx.message.message_id })
      }

      if (rows.length === 0) {
        return ctx.reply("No premium users found.", { reply_to_message_id: ctx.message.message_id })
      }

      await ctx.reply(`Found ${rows.length} premium users. Fetching details...`, {
        reply_to_message_id: ctx.message.message_id,
      })

      let premiumList = "📋 *Premium Users List:*\n\n"
      let count = 0

      for (const [index, row] of rows.entries()) {
        try {
          const user = await ctx.telegram.getChat(row.user_id).catch(() => null)

          if (user) {
            premiumList += `${index + 1}. *ID:* ${user.id}\n`
            premiumList += `   *Username:* ${user.username ? "@" + user.username : "N/A"}\n`
            premiumList += `   *Name:* ${user.first_name || ""} ${user.last_name || ""}\n\n`
          } else {
            premiumList += `${index + 1}. *ID:* ${row.user_id}\n`
            premiumList += `   *Info:* Could not fetch user data\n\n`
          }

          // Send in batches of 20 to avoid message length limits
          count++
          if (count % 20 === 0 || index === rows.length - 1) {
            await ctx.replyWithMarkdown(premiumList)
            premiumList = ""
          }
        } catch (err) {
          console.error("Error fetching premium user data:", err.message)
          premiumList += `${index + 1}. *ID:* ${row.user_id} (error fetching data)\n\n`
        }
      }
    })
  } catch (err) {
    console.error("Error processing listprem command:", err.message)
    ctx.reply("Failed to retrieve premium user list.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Broadcast command
bot.command("bc", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  const messageContent = ctx.message.text.replace("/bc", "").trim()
  if (!messageContent) {
    return ctx.reply("⚠️ Please enter a message to send.\n\nExample: /bc Hello everyone!", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  try {
    const users = await getAllUsers()
    if (users.length === 0) {
      return ctx.reply("⚠️ No users available for broadcast.", { reply_to_message_id: ctx.message.message_id })
    }

    const statusMsg = await ctx.reply(`📣 Starting broadcast to ${users.length} users...`, {
      reply_to_message_id: ctx.message.message_id,
    })

    let successCount = 0
    let failedCount = 0

    const limit = pLimit(100) // Maximum 100 requests at once
    const tasks = users.map((user) =>
      limit(async () => {
        try {
          await ctx.telegram.sendMessage(user.user_id, `📣 <b>Broadcast by @Reyvinaldo</b> 📣\n\n${messageContent}`, {
            parse_mode: "HTML",
            disable_web_page_preview: true,
          })
          successCount++
        } catch (err) {
          failedCount++
          console.error(`Failed to send to ${user.user_id}:`, err.message)
        }
      }),
    )

    // Progress updater every second
    const progressInterval = setInterval(async () => {
      const progress = Math.round(((successCount + failedCount) / users.length) * 100)
      await ctx.telegram.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        undefined,
        `📣 Broadcasting: ${progress}% complete\n✅ Sent: ${successCount}\n❌ Failed: ${failedCount}\n⏳ Remaining: ${users.length - (successCount + failedCount)}`,
      )
    }, 1000)

    await Promise.all(tasks)
    clearInterval(progressInterval)

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ <b>Broadcast Completed!</b>\n\n📤 <b>Sent:</b> ${successCount}\n❌ <b>Failed:</b> ${failedCount}\n📊 <b>Success Rate:</b> ${Math.round((successCount / users.length) * 100)}%`,
      { parse_mode: "HTML" },
    )
  } catch (err) {
    console.error("Broadcast error:", err.message)
    ctx.reply(`❌ Failed to send broadcast: ${err.message}`, { reply_to_message_id: ctx.message.message_id })
  }
})

const broadcastMessages = [
  `📢 <b>AUTO BROADCAST BY @Reyvinaldo</b>

❓ <b>Not a premium user yet?</b>
You're missing out on the full power of <b>Steam Unlocker</b>!

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💎 <b>VIP Access — $30</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅ Library Adder  
✅ Built-in Online Fix  
✅ All DLCs  
✅ Achievements Support  
✅ Cloud Saves  
✅ Free Auto Updates  

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
👑 <b>Premium Access — $50</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🎁 Invite 1 friend — FREE  
🎮 Online multiplayer with invited friend  

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🚀 <b>Super Premium — $70</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🔓 Use on up to 3 PCs  
🎮 Online multiplayer with up to 3 friends  
🔥 One-time payment — no subscriptions ever!

💬 Chat <b>@Reyvinaldo</b> now to upgrade your access!
━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,

  `🎮 <b>Looking for full Steam Unlocker access?</b>

Skip the limits. Unlock lifetime access today!

💎 <b>VIP — $30</b>: Full features for 1 PC (offline)  
👑 <b>Premium — $50</b>: Includes multiplayer + invite 1 friend  
🚀 <b>Super Premium — $70</b>: 3 PCs + multiplayer with 3 friends

🔥 No monthly fees — yours forever.  
💬 DM <b>@Reyvinaldo</b> to get started!`,

  `💬 <b>Hey gamer, still not upgraded?</b>

Unlock everything with <b>Steam Unlocker</b>:
✅ Add games instantly  
✅ All DLCs  
✅ Multiplayer fix  
✅ Achievements + Cloud Saves

💰 Plans:
• <b>$30</b> — 1 PC (offline)  
• <b>$50</b> — 2 PCs + multiplayer  
• <b>$70</b> — 3 PCs + max multiplayer

DM <b>@Reyvinaldo</b> now. Pay once, enjoy forever! 🚀`
]

// Flag dan interval global
let autoBroadcastRunning = false
let autoBroadcastInterval = null

// Fungsi utama auto broadcast
async function autoBroadcast() {
  try {
    const users = await getAllUsers()
    if (!users.length) {
      return console.log("❌ No users to broadcast.")
    }

    const messageToSend = broadcastMessages[Math.floor(Math.random() * broadcastMessages.length)]

    let successCount = 0
    let failedCount = 0

    const limit = pLimit(100)
    const tasks = users.map((user) =>
      limit(async () => {
        try {
          await bot.telegram.sendMessage(user.user_id, messageToSend, {
            parse_mode: "HTML",
            disable_web_page_preview: true,
          })
          successCount++
        } catch (err) {
          failedCount++
          console.error(`❌ Failed to send to ${user.user_id}: ${err.message}`)
        }
      })
    )

    console.info(`📣 Broadcasting to ${users.length} users...`)
    const progressInterval = setInterval(() => {
      const total = successCount + failedCount
      const percent = Math.round((total / users.length) * 100)
      console.info(`⏳ Progress: ${percent}% | ✅ Sent: ${successCount} | ❌ Failed: ${failedCount}`)
    }, 1000)

    await Promise.all(tasks)
    clearInterval(progressInterval)

    console.info(`✅ Broadcast Done! Sent: ${successCount}, Failed: ${failedCount}`)

  } catch (err) {
    console.error("❌ Auto Broadcast Error:", err.message)
  }
}

// /autobc untuk mulai auto broadcast
bot.command("autobc", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.")
  }

  if (autoBroadcastRunning) {
    return ctx.reply("⚠️ Auto Broadcast is already running every 1 hour.")
  }

  await ctx.reply("✅ Auto Broadcast started.\nNow broadcasting every 1 hour.")
  autoBroadcast()
  autoBroadcastInterval = setInterval(() => {
    console.log("🕐 Hourly auto broadcast running...")
    autoBroadcast()
  }, 60 * 60 * 1000)

  autoBroadcastRunning = true
})

// /stopautobc untuk menghentikan auto broadcast
bot.command("stopautobc", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.")
  }

  if (!autoBroadcastRunning) {
    return ctx.reply("⚠️ Auto Broadcast is not running.")
  }

  clearInterval(autoBroadcastInterval)
  autoBroadcastRunning = false
  await ctx.reply("🛑 Auto Broadcast has been stopped.")
})

// /bcstatus untuk cek status
bot.command("bcstatus", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.")
  }

  return ctx.reply(
    autoBroadcastRunning
      ? "🟢 Auto Broadcast is currently <b>running</b> every 1 hour."
      : "🔴 Auto Broadcast is <b>not active</b>.",
    { parse_mode: "HTML" }
  )
})

// Fungsi utama auto broadcast


/**
 * Handle all messages for filter responses
 */
bot.on("message", async (ctx) => {
  try {
    // Skip processing if not text message
    if (!ctx.message.text) return

    const chatId = ctx.chat.id
    const messageText = ctx.message.text.toLowerCase()

    // Check if bot is kicked from group
    if (ctx.chat.type !== "private") {
      const kicked = await isBotKicked(chatId)
      if (kicked) {
        console.log(`Bot was kicked from group ${chatId}. Ignoring message.`)
        return
      }
    }

    // Save user to DB
    const user = ctx.from
    const message_time = new Date().toISOString()
    saveUserToDB({
      id: user.id,
      first_name: user.first_name || "",
      last_name: user.last_name || "",
      username: user.username || "",
      status:
        ctx.chat.type === "private"
          ? "Private Chat"
          : ctx.chat.type === "group"
            ? "Group Chat"
            : ctx.chat.type === "supergroup"
              ? "Supergroup Chat"
              : "Unknown",
      message_time,
    })

    // Check for filters
    db.all("SELECT * FROM filters", [], (err, rows) => {
      if (err) {
        console.error("Error retrieving filters:", err.message)
        return
      }

      for (const row of rows) {
        if (messageText.includes(row.filter_text.toLowerCase())) {
          ctx.reply(row.response_text, { reply_to_message_id: ctx.message.message_id })
          break
        }
      }
    })
  } catch (error) {
    console.error("Error processing message:", error)
  }
})

/**
 * Express server routes
 */
app.get("/", (req, res) => {
  res.send("Bot server is running. Status: Online")
})

app.get("/status", (req, res) => {
  const uptime = Date.now() - botStartTime
  const days = Math.floor(uptime / (24 * 60 * 60 * 1000))
  const hours = Math.floor((uptime % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000))
  const minutes = Math.floor((uptime % (60 * 60 * 1000)) / (60 * 1000))
  const seconds = Math.floor((uptime % (60 * 1000)) / 1000)

  res.json({
    status: "online",
    uptime: {
      days,
      hours,
      minutes,
      seconds,
      total_seconds: Math.floor(uptime / 1000),
    },
    version: "1.0.0",
  })
})

/**
 * Graceful shutdown
 */
process.on("SIGINT", async () => {
  console.log("Received SIGINT. Closing bot and database...")
  await bot.stop()
  db.close()
  process.exit(0)
})

process.on("SIGTERM", async () => {
  console.log("Received SIGTERM. Closing bot and database...")
  await bot.stop()
  db.close()
  process.exit(0)
})

/**
 * Start bot and server
 */
bot
  .launch()
  .then(() => console.log("Bot started successfully!"))
  .catch((err) => console.error("Error launching bot:", err.message))

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`)
})

// Export bot for testing purposes
module.exports = { bot }
