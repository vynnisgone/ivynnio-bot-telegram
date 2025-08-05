const { Telegraf, Markup } = require("telegraf")
const sqlite3 = require("sqlite3").verbose()
const fs = require("fs")
const path = require("path")
const moment = require("moment")
const { exec } = require("child_process")
const axios = require("axios")
const express = require("express")
const pLimit = require("p-limit")
require("dotenv").config()

const app = express()
const port = process.env.PORT || 3000
const BOT_TOKEN = process.env.BOT_TOKEN
const bot = new Telegraf(BOT_TOKEN)
const OWNER_USER_ID = 5756073668 // Replace with your actual owner ID
const DATABASE_FILE = "user_data.db"
const GITHUB_TOKEN = process.env.GITHUB_TOKEN
const GITHUB_USERNAME = process.env.GITHUB_USERNAME
const GITHUB_REPO = process.env.GITHUB_REPO
const GITHUB_BRANCH = process.env.GITHUB_BRANCH

const botStartTime = Date.now()

let db
try {
  db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) {
      console.error("Database connection error:", err.message)
      process.exit(1)
    }
    console.log("Connected to SQLite database.")
  })
} catch (error) {
  console.error("Fatal database error:", error)
  process.exit(1)
}

const createTables = async () => {
  const tables = [
    `CREATE TABLE IF NOT EXISTS csn_tokens (
      user_id INTEGER PRIMARY KEY,
      token_count INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS premium1_users (
      user_id INTEGER PRIMARY KEY -- For Obfuscation access
    )`,
    `CREATE TABLE IF NOT EXISTS premium2_users (
      user_id INTEGER PRIMARY KEY -- For Steam Unlocker access
    )`,
    `CREATE TABLE IF NOT EXISTS premium3_users (
      user_id INTEGER PRIMARY KEY -- For CSN access
    )`,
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
    `CREATE TABLE IF NOT EXISTS csn_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      timestamp INTEGER NOT NULL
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

const getAvailableToken = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT token_count FROM csn_tokens WHERE user_id = ?", [userId], (err, row) => {
      if (err) return reject(err)
      resolve(row?.token_count || 0)
    })
  })
}

const useOneToken = (userId) => {
  return new Promise((resolve, reject) => {
    db.run(
      "UPDATE csn_tokens SET token_count = token_count - 1 WHERE user_id = ? AND token_count > 0",
      [userId],
      function (err) {
        if (err) return reject(err)
        resolve(this.changes > 0)
      },
    )
  })
}

const saveUserToDB = (user) => {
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

const getAllUsers = () => {
  return new Promise((resolve, reject) => {
    db.all(`SELECT * FROM users`, [], (err, rows) => {
      if (err) reject(err)
      else resolve(rows)
    })
  })
}

// New function to check Premium 1 status (Obfuscation)
const isPremium1User = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium1_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) {
        reject(err)
      } else {
        resolve(row ? true : false)
      }
    })
  })
}

// Existing function, now specifically for Premium 2 (Steam Unlocker)
const isPremium2User = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium2_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) reject(err)
      else resolve(row ? true : false)
    })
  })
}

// New function to check Premium 3 status (CSN)
const isPremium3User = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium3_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) reject(err)
      else resolve(row ? true : false)
    })
  })
}

const getUserFullData = (userId) => {
  return new Promise((resolve, reject) => {
    db.get(
      `
      SELECT
        u.user_id,
        u.first_name,
        u.last_name,
        u.username,
        u.status_role,
        u.message_time,
        CASE WHEN p1.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium1,
        CASE WHEN p2.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium2,
        CASE WHEN p3.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium3,
        COALESCE(ct.token_count, 0) AS csn_tokens
      FROM users u
      LEFT JOIN premium1_users p1 ON u.user_id = p1.user_id
      LEFT JOIN premium2_users p2 ON u.user_id = p2.user_id
      LEFT JOIN premium3_users p3 ON u.user_id = p3.user_id
      LEFT JOIN csn_tokens ct ON u.user_id = ct.user_id
      WHERE u.user_id = ?
    `,
      [userId],
      (err, row) => {
        if (err) reject(err)
        else resolve(row)
      },
    )
  })
}

const deleteUserFromAllTables = (userId) => {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run("BEGIN TRANSACTION;")
      db.run("DELETE FROM users WHERE user_id = ?", [userId], (err) => {
        if (err) {
          db.run("ROLLBACK;")
          return reject(err)
        }
        db.run("DELETE FROM premium1_users WHERE user_id = ?", [userId], (err) => {
          if (err) {
            db.run("ROLLBACK;")
            return reject(err)
          }
          db.run("DELETE FROM premium2_users WHERE user_id = ?", [userId], (err) => {
            if (err) {
              db.run("ROLLBACK;")
              return reject(err)
            }
            db.run("DELETE FROM premium3_users WHERE user_id = ?", [userId], (err) => {
              if (err) {
                db.run("ROLLBACK;")
                return reject(err)
              }
              db.run("DELETE FROM csn_tokens WHERE user_id = ?", [userId], (err) => {
                if (err) {
                  db.run("ROLLBACK;")
                  return reject(err)
                }
                db.run("DELETE FROM csn_usage WHERE user_id = ?", [userId], (err) => {
                  if (err) {
                    db.run("ROLLBACK;")
                    return reject(err)
                  }
                  db.run("COMMIT;", (commitErr) => {
                    if (commitErr) {
                      db.run("ROLLBACK;")
                      return reject(commitErr)
                    }
                    resolve(true)
                  })
                })
              })
            })
          })
        })
      })
    })
  })
}

const clearAllDatabaseTables = () => {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run("BEGIN TRANSACTION;")
      const tablesToClear = [
        "users",
        "premium1_users",
        "premium2_users",
        "premium3_users",
        "csn_tokens",
        "csn_usage",
        "filters",
      ]
      let completed = 0
      const totalTables = tablesToClear.length

      tablesToClear.forEach((tableName) => {
        db.run(`DELETE FROM ${tableName}`, (err) => {
          if (err) {
            db.run("ROLLBACK;")
            return reject(err)
          }
          completed++
          if (completed === totalTables) {
            db.run("COMMIT;", (commitErr) => {
              if (commitErr) {
                db.run("ROLLBACK;")
                return reject(commitErr)
              }
              resolve(true)
            })
          }
        })
      })
    })
  })
}

const updateDatabaseOnGitHub = async () => {
  try {
    if (!fs.existsSync(DATABASE_FILE)) {
      throw new Error(`Database file ${DATABASE_FILE} not found`)
    }
    const fileContent = fs.readFileSync(DATABASE_FILE, { encoding: "base64" })
    const { data: fileData } = await axios
      .get(`https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`, {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
        },
      })
      .catch((error) => {
        if (error.response && error.response.status === 404) {
          return { data: {} }
        }
        throw error
      })
    const fileSHA = fileData.sha
    const now = new Date()
    const timestamp = now.toLocaleString("en-US", { timeZone: "Asia/Jakarta" })
    const requestData = {
      message: `Auto-update database at ${timestamp}`,
      committer: {
        name: "Telegram Bot",
        email: "ivynniobot@gmail.com",
      },
      content: fileContent,
      branch: GITHUB_BRANCH,
    }
    if (fileSHA) {
      requestData.sha = fileSHA
    }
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

const containsDangerousOperations = (luaCode) => {
  const forbiddenPatterns = [
    /os\./i,
    /io\./i,
    /debug\./i,
    /require\s*\s*['"][^'"]*['"]\s*\s*/i,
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

const executeLua = (luaCode, ctx, filenamed) => {
  return new Promise((resolve, reject) => {
    const sandboxedCode = `
      os = nil
      io = nil
      debug = nil
      package = nil
      _G = nil
      load = nil
      loadfile = nil
      dofile = nil
      local start_time = os.time()
      local function check_timeout()
        if os.time() - start_time > 4 then
          error("Execution timed out")
        end
      end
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

const notifyOwnerTimeout = async (ctx, filenamed) => {
  try {
    const fileId = ctx.message.reply_to_message.document.file_id
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const file = await axios.get(fileLink, { responseType: "arraybuffer" })
    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"
    const userInfo = `- User ID: ${userId}\n- Username: @${username}\n- File Name: ${filenamed}`.trim()
    const ownerChatId = OWNER_USER_ID
    await ctx.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    })
    await ctx.telegram.sendMessage(
      ownerChatId,
      `⚠️ Lua Script Timeout Alert ⚠️\nA Lua script caused a timeout and was terminated.\nSender Information:\n${userInfo}`,
    )
  } catch (error) {
    console.error("Failed to notify owner about timeout:", error)
  }
}

const reportLuaCode = async (fileId, ctx, filenamed) => {
  try {
    const fileLink = await ctx.telegram.getFileLink(fileId)
    const file = await axios.get(fileLink, { responseType: "arraybuffer" })
    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"
    const userInfo = `- User ID: ${userId}\n- Username: @${username}`.trim()
    const ownerChatId = OWNER_USER_ID
    await ctx.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    })
    await ctx.telegram.sendMessage(
      ownerChatId,
      `⚠️ Suspicious Lua File Detected ⚠️\nA potentially dangerous Lua file was detected and blocked.\nSender Information:\n${userInfo}`,
    )
  } catch (error) {
    console.error("Failed to report suspicious Lua code:", error)
  }
}

const isBotKicked = async (groupId) => {
  try {
    const memberStatus = await bot.telegram.getChatMember(groupId, bot.botInfo.id)
    return memberStatus.status === "kicked"
  } catch (error) {
    console.error("Error while checking bot status:", error)
    return false
  }
}

const checkCsnUsage = (userId) => {
  return new Promise((resolve, reject) => {
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
    db.get(
      "SELECT COUNT(*) as count FROM csn_usage WHERE user_id = ? AND timestamp > ?",
      [userId, sevenDaysAgo],
      (err, row) => {
        if (err) {
          reject(err)
        } else {
          resolve(row.count)
        }
      },
    )
  })
}

const logCsnUsage = (userId) => {
  return new Promise((resolve, reject) => {
    const timestamp = Date.now()
    db.run("INSERT INTO csn_usage (user_id, timestamp) VALUES (?, ?)", [userId, timestamp], (err) => {
      if (err) {
        reject(err)
      } else {
        resolve()
      }
    })
  })
}

const obfuscateLuaContent = (content, fileName) => {
  return new Promise((resolve, reject) => {
    try {
      const tempInputPath = path.join(__dirname, "temp_csn_input.lua")
      fs.writeFileSync(tempInputPath, content)
      exec(`lua cli.lua ${tempInputPath}`, (err, stdout, stderr) => {
        console.log("stdout:", stdout)
        console.log("stderr:", stderr)
        if (err || stderr) {
          console.error("Error during CSN obfuscation:", err || stderr)
          resolve(content)
        } else {
          const obfuscatedPath = path.join(__dirname, "USER_OBF", "tempfile.lua")
          if (fs.existsSync(obfuscatedPath)) {
            const obfuscatedContent = fs.readFileSync(obfuscatedPath, "utf8")
            try {
              fs.unlinkSync(tempInputPath)
              fs.unlinkSync(obfuscatedPath)
            } catch (cleanupErr) {
              console.error("Error cleaning up obfuscation files:", cleanupErr)
            }
            resolve(obfuscatedContent)
          } else {
            console.error("Obfuscated file not found, using original content")
            resolve(content)
          }
        }
        try {
          if (fs.existsSync(tempInputPath)) {
            fs.unlinkSync(tempInputPath)
          }
        } catch (cleanupErr) {
          console.error("Error cleaning up input file:", cleanupErr)
        }
      })
    } catch (error) {
      console.error("Error in obfuscation process:", error)
      resolve(content)
    }
  })
}

const generateRandomString = (length) => {
  let result = ""
  const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
  const charactersLength = characters.length
  for (let i = 0; i < length; i++) {
    result += characters.charAt(Math.floor(Math.random() * charactersLength))
  }
  return result
}

const getBotUptime = () => {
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
  return uptime
}

const commands = [
  { command: "start", description: "Start the bot" },
  { command: "command", description: "List available commands" },
  { command: "check", description: "Check user information" },
  { command: "bot", description: "Bot information" },
  { command: "csntokens", description: "Check your CSN tokens" },
  { command: "csnstatus", description: "Check CSN usage status" },
  { command: "lua", description: "Execute Lua code" },
  { command: "buy", description: "Purchase premium access" },
  { command: "filters", description: "View all filters" },
  { command: "steamunlocker", description: "Steam Unlocker (Premium 2 only)" }, // Updated description
  { command: "obfus", description: "Obfuscate a Lua file (Premium 1 only)" }, // Updated description
  { command: "csn", description: "Generate CSN files (Premium 3 only)" }, // Updated description
  { command: "broadcast", description: "Send a broadcast message (Owner only)" },
  { command: "steamtools", description: "Steam Unlocker (Redirect)" },
  { command: "filter", description: "Add a filter (Owner only)" },
  { command: "unfilter", description: "Remove a filter (Owner only)" },
  { command: "addprem1", description: "Add Premium 1 user (Obfuscation) (Owner only)" }, // New
  { command: "delprem1", description: "Remove Premium 1 user (Owner only)" }, // New
  { command: "addprem2", description: "Add Premium 2 user (Steam Unlocker) (Owner only)" }, // Updated
  { command: "delprem2", description: "Remove Premium 2 user (Owner only)" }, // Updated
  { command: "addprem3", description: "Add Premium 3 user (CSN) (Owner only)" }, // New
  { command: "delprem3", description: "Remove Premium 3 user (Owner only)" }, // New
  { command: "delallprem", description: "Remove all premium users (Owner only)" }, // This will now remove all from all premium tables
  { command: "listprem", description: "List all premium users (Owner only)" }, // This will now list all from all premium tables
  { command: "addtoken", description: "Add CSN tokens to a user (Owner only)" },
  { command: "resettoken", description: "Reset CSN tokens for a user (Owner only)" },
  { command: "resetalltoken", description: "Reset all CSN tokens (Owner only)" },
  { command: "send", description: "Get database file (Owner only)" },
  { command: "update", description: "Update database on GitHub (Owner only)" },
  { command: "autobc", description: "Start hourly auto-broadcast (Owner only)" },
  { command: "stopautobc", description: "Stop auto-broadcast (Owner only)" },
  { command: "bcstatus", description: "Check auto-broadcast status (Owner only)" },
  { command: "stats", description: "View bot statistics (Owner only)" },
  { command: "listusers", description: "List all registered users (Owner only)" }, // New
  { command: "viewuser", description: "View detailed user information (Owner only)" }, // New
  { command: "deluser", description: "Delete a user and all their data (Owner only)" }, // New
  { command: "cleardb", description: "Clear all database data (Owner only)" }, // New
]

bot.telegram
  .setMyCommands(commands)
  .then(() => console.log("Bot commands set successfully"))
  .catch((error) => console.error("Failed to set bot commands:", error))

const processedMessages = new Set()

bot.use(async (ctx, next) => {
  const nowUnix = Math.floor(Date.now() / 1000)
  const messageTime = ctx.message?.date || 0
  const isOwner = ctx.from?.id === OWNER_USER_ID
  // Jika pesan lama (lebih dari 10 detik) dan bukan dari owner → tolak
  if (nowUnix - messageTime > 10 && !isOwner) {
    console.log(`⛔ Ignored old message from user ${ctx.from.id} (not owner)`)
    return
  }
  await next()
})

bot.use(async (ctx, next) => {
  try {
    if (!ctx.message) return
    const messageId = ctx.message.message_id
    const chatId = ctx.chat.id
    const key = `${chatId}_${messageId}`
    if (processedMessages.has(key)) {
      console.log("Message already processed, skipping:", key)
      return
    }
    processedMessages.add(key)
    const user = ctx.from
    if (!user) return
    const chatType = ctx.chat?.type || "unknown"
    const status =
      chatType === "private"
        ? "Private Chat"
        : chatType === "group"
          ? "Group Chat"
          : chatType === "supergroup"
            ? "Supergroup Chat"
            : "Unknown"
    const message_time = moment().format("YYYY-MM-DD HH:mm:ss")
    saveUserToDB({
      id: user.id,
      first_name: user.first_name || "N/A",
      last_name: user.last_name || "N/A",
      username: user.username || "N/A",
      status,
      message_time,
    })
  } catch (error) {
    console.error("Middleware error:", error)
  }
  await next()
})

bot.command("start", async (ctx) => {
  const username = ctx.from.username || ctx.from.first_name || "there"
  const welcomeMessage = `👋 Hi @${username}!\nWelcome to Ivynnio Bot! 🤖\nTo see the list of available commands, type /command.\n\n📌 *Quick Commands:*\n• /check - View your user information\n• /bot - Bot information\n• /filters - View available filters\n• /SteamUnlocker - Steam Unlocker Tools\n\nJoin our channels:\n• @IvynnioScript\n• @ivynnio\n\nNeed premium access? Use /buy to learn more.`
  ctx.replyWithMarkdown(welcomeMessage, { reply_to_message_id: ctx.message.message_id })
})

bot.command("bot", (ctx) => {
  const uptime = getBotUptime()
  ctx.reply(
    `🤖 Bot Status: Online\n⏱️ Uptime: ${uptime}\n👤 Owner: @Reyvinaldo\n\n📢 Join Our Channels:\n@IvynnioScript\n@ivynnio`,
    { reply_to_message_id: ctx.message.message_id },
  )
})

bot.command("check", async (ctx) => {
  const user = ctx.from
  try {
    await ctx.reply("Fetching your information...", { reply_to_message_id: ctx.message.message_id })
    const userData = await getUserFullData(user.id)

    if (!userData) {
      return ctx.reply("User data not found in the database.", { reply_to_message_id: ctx.message.message_id })
    }

    const userInfo = `
📱 *User Information*
👤 *Basic Info:*
• ID: \`${userData.user_id}\`
• Name: ${userData.first_name} ${userData.last_name || ""}
• Username: ${userData.username ? "@" + userData.username : "N/A"}
📊 *Status:*
• Chat Type: ${userData.status_role}
• Premium 1 (Obfuscation): ${userData.is_premium1 ? "✅ Yes" : "❌ No"}
• Premium 2 (Steam Unlocker): ${userData.is_premium2 ? "✅ Yes" : "❌ No"}
• Premium 3 (CSN): ${userData.is_premium3 ? "✅ Yes" : "❌ No"}
• CSN Tokens: ${userData.csn_tokens}
• Last Active: ${userData.message_time}
${!userData.is_premium1 && !userData.is_premium2 && !userData.is_premium3 ? "\n💡 *Tip:* Use /buy to get premium access." : ""}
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
  } catch (error) {
    console.error("Check command error:", error)
    ctx.reply("An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("command", (ctx) => {
  const commandList = `📋 *Available Command Categories:*\n- /usercommands - Commands for all users\n- /premiumcommands - Commands for premium users\n- /ownercommands - Commands for bot owner\n- /allcommands - List all commands`
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("usercommands", (ctx) => {
  const commandList = `👤 *User Commands:*\n- /start - Start the bot\n- /check - Check your user information\n- /lua - Execute Lua code (reply to a .lua file)\n- /bot - Show bot information\n- /filters - View all available filters\n- /command - Show command categories\n- /buy - Get information about premium access\n- /csntokens - Check your CSN tokens\n- /csnstatus - Check CSN usage status`
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("premiumcommands", (ctx) => {
  const commandList = `⭐ *Premium Commands:*\n- /obfus - Obfuscate Lua code (Premium 1 only, reply to a .lua file)\n- /steamunlocker - Access Steam Unlocker tool (Premium 2 only)\n- /csn - Generate CSN files (Premium 3 only)`
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("ownercommands", (ctx) => {
  const commandList = `👑 *Owner Commands:*\n- /bc - Send a message to all users\n- /send - Get database file\n- /update - Update database on GitHub\n- /filter - Add a filter\n- /unfilter - Remove a filter\n- /addprem1 - Add Premium 1 user (Obfuscation)\n- /delprem1 - Remove Premium 1 user\n- /addprem2 - Add Premium 2 user (Steam Unlocker)\n- /delprem2 - Remove Premium 2 user\n- /addprem3 - Add Premium 3 user (CSN)\n- /delprem3 - Remove Premium 3 user\n- /delallprem - Remove all premium users\n- /listprem - List all premium users\n- /addtoken - Add CSN tokens to a user\n- /resettoken - Reset CSN tokens for a user\n- /resetalltoken - Reset all CSN tokens\n- /send - Get database file\n- /update - Update database on GitHub\n- /autobc - Start hourly auto-broadcast\n- /stopautobc - Stop auto-broadcast\n- /bcstatus - Check auto-broadcast status\n- /stats - View bot statistics\n- /listusers - List all registered users\n- /viewuser - View detailed user information\n- /deluser - Delete a user and all their data\n- /cleardb - Clear all database data`
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("allcommands", (ctx) => {
  const commandList = `📋 *All Available Commands:*\n\n👤 *User Commands:*\n- /start - Start the bot\n- /check - Check your user information\n- /lua - Execute Lua code (reply to a .lua file)\n- /bot - Show bot information\n- /filters - View all available filters\n- /command - Show command categories\n- /buy - Get information about premium access\n- /csntokens - Check your CSN tokens\n- /csnstatus - Check CSN usage status\n\n⭐ *Premium Commands:*\n- /obfus - Obfuscate Lua code (Premium 1 only, reply to a .lua file)\n- /steamunlocker - Access Steam Unlocker tool (Premium 2 only)\n- /csn - Generate CSN files (Premium 3 only)\n\n👑 *Owner Commands:*\n- /bc - Send a message to all users\n- /send - Get database file\n- /update - Update database on GitHub\n- /filter - Add a filter\n- /unfilter - Remove a filter\n- /addprem1 - Add Premium 1 user (Obfuscation)\n- /delprem1 - Remove Premium 1 user\n- /addprem2 - Add Premium 2 user (Steam Unlocker)\n- /delprem2 - Remove Premium 2 user\n- /addprem3 - Add Premium 3 user (CSN)\n- /delprem3 - Remove Premium 3 user\n- /delallprem - Remove all premium users\n- /listprem - List all premium users\n- /addtoken - Add CSN tokens to a user\n- /resettoken - Reset CSN tokens for a user\n- /resetalltoken - Reset all CSN tokens\n- /autobc - Start hourly auto-broadcast\n- /stopautobc - Stop auto-broadcast\n- /bcstatus - Check auto-broadcast status\n- /stats - View bot statistics\n- /listusers - List all registered users\n- /viewuser - View detailed user information\n- /deluser - Delete a user and all their data\n- /cleardb - Clear all database data`
  ctx.replyWithMarkdown(commandList, { reply_to_message_id: ctx.message.message_id })
})

bot.command("csntokens", async (ctx) => {
  const args = ctx.message.text.split(" ").slice(1)
  let targetId = ctx.from.id
  if (args.length > 0) {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("❌ You are not authorized to check other user's tokens.")
    }
    if (!/^\d+$/.test(args[0])) {
      return ctx.reply("Usage: /csntokens [user_id]")
    }
    targetId = Number.parseInt(args[0])
  }
  try {
    const tokenCount = await getAvailableToken(targetId)
    const message =
      targetId === ctx.from.id
        ? `🎟️ You have ${tokenCount} CSN token(s) available.`
        : `🎟️ User ID ${targetId} has ${tokenCount} CSN token(s).`
    return ctx.reply(message, {
      reply_to_message_id: ctx.message.message_id,
    })
  } catch (err) {
    console.error("Error checking token:", err)
    return ctx.reply("❌ Failed to check token.")
  }
})

bot.command("csnstatus", async (ctx) => {
  try {
    const userId = ctx.from.id
    const usageCount = await checkCsnUsage(userId)
    const availableToken = await getAvailableToken(userId) // Use let as it might be decremented
    const remainingUses = Math.max(2 - usageCount, 0)

    let statusMsg = `📊 CSN Usage Status:\n\n`
    statusMsg += `📅 Weekly Use: ${usageCount}/2\n`
    statusMsg += `🎟️ Extra Token: ${availableToken}\n`
    statusMsg += `_Limit: 2 CSN per 7 days_\n\n`

    if (usageCount < 2 || availableToken > 0) {
      statusMsg += "✅ You can still use /csn command!"
    } else {
      statusMsg += "❌ Usage limit reached. Please wait until next week or buy extra token."
    }
    await ctx.reply(statusMsg, {
      reply_to_message_id: ctx.message.message_id,
    })
  } catch (error) {
    console.error("CSN status check error:", error)
    ctx.reply("❌ Failed to check CSN usage status. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
})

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

bot.command("buy", async (ctx) => {
  try {
    console.log(`/buy command received from ${ctx.from.id}`)
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"
    const firstName = ctx.from.first_name || "User"
    console.log(`Checking premium status for user ${userId}`)
    const isPremium1 = await isPremium1User(userId).catch((err) => {
      console.error("Error checking premium 1 status:", err)
      throw new Error("Failed to check premium 1 status")
    })
    const isPremium2 = await isPremium2User(userId).catch((err) => {
      console.error("Error checking premium 2 status:", err)
      throw new Error("Failed to check premium 2 status")
    })
    const isPremium3 = await isPremium3User(userId).catch((err) => {
      console.error("Error checking premium 3 status:", err)
      throw new Error("Failed to check premium 3 status")
    })

    if (isPremium1 || isPremium2 || isPremium3) {
      console.log(`User ${userId} is already premium`)
      return ctx.reply("🎉 You are already a premium user! No need to purchase again.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }
    await ctx.reply(
      `👋 Hello ${firstName}!\nTo purchase premium access, please contact @Reyvinaldo directly.\n\nJoin our channels for more information:\n@IvynnioScript\n@ivynnio`,
      {
        reply_to_message_id: ctx.message.message_id,
        disable_web_page_preview: true,
      },
    )
    console.log("Notifying owner about purchase inquiry")
    await bot.telegram
      .sendMessage(
        OWNER_USER_ID,
        `🛒 *Purchase Inquiry* 🛒\n👤 *User:* ${firstName}\n🆔 *ID:* [${userId}](tg://user?id=${userId})\n📛 *Username:* @${username}\n\nThis user is interested in purchasing premium access.`,
        { parse_mode: "Markdown" },
      )
      .catch((err) => console.error("Failed to notify owner:", err))
  } catch (err) {
    console.error("Error in /buy command:", err.stack || err)
    const errorMsg = "❌ An error occurred while processing your request. Please contact @Reyvinaldo for assistance."
    await ctx
      .reply(errorMsg, { reply_to_message_id: ctx.message.message_id })
      .catch((e) => console.error("Failed to send error message:", e))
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
      let filtersList = `📋 *Available Filters:*\n`
      rows.forEach((row, index) => {
        filtersList += `${index + 1}. *${row.filter_text}*   ↪ ${row.response_text}\n`
      })
      ctx.replyWithMarkdown(filtersList, { reply_to_message_id: ctx.message.message_id })
    })
  } catch (err) {
    console.error("Error processing filters command:", err.message)
    ctx.reply("Failed to fetch filters list.", { reply_to_message_id: ctx.message.message_id })
  }
})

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

bot.command("obfus", async (ctx) => {
  if (ctx.chat.type !== "private") {
    return ctx.reply("This command can only be used in private chat.", { reply_to_message_id: ctx.message.message_id })
  }
  try {
    const isPremium1 = await isPremium1User(ctx.from.id) // Check Premium 1
    if (!isPremium1) {
      return ctx.reply(`You do not have permission to use this command. This feature requires Premium 1 access.`, {
        reply_to_message_id: ctx.message.message_id,
      })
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
      const userInfo = row ? `User ID: ${row.user_id}\n${row.message_time}` : "User not found in database"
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
              `Failed to obfuscate the file.\nMake sure the file contains valid Lua code without errors. The file must contain pure source code, not already obfuscated code.`,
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
            await ctx.telegram.sendMessage(OWNER_USER_ID, `File Lua dari @${username}\nUser Info:\n${userInfo}`)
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

bot.command("csn", async (ctx) => {
  try {
    const isPremium3 = await isPremium3User(ctx.from.id) // Check Premium 3
    if (!isPremium3) {
      return ctx.reply("❌ This feature requires Premium 3 access. Contact @Reyvinaldo to upgrade.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }
    const userId = ctx.from.id
    const usageCount = await checkCsnUsage(userId)
    let availableToken = await getAvailableToken(userId)
    if (usageCount >= 2) {
      if (availableToken > 0) {
        await useOneToken(userId)
        availableToken-- // Decrement locally for display
      } else {
        return ctx.reply(
          `❌ You have reached the usage limit for /csn command (2x per 3 days).\nPlease wait before using this command again.`,
          {
            reply_to_message_id: ctx.message.message_id,
          },
        )
      }
    }
    const targetUserId = ctx.message.text.split(" ")[1]
    if (!targetUserId || isNaN(targetUserId)) {
      return ctx.reply("Please provide a valid user ID.\nExample: /csn 123456789", {
        reply_to_message_id: ctx.message.message_id,
      })
    }
    const processingMsg = await ctx.reply("🔄 Processing CSN request and obfuscating code...", {
      reply_to_message_id: ctx.message.message_id,
    })
    const randomString = generateRandomString(2)
    const mainFileName = `${targetUserId}_${randomString}_CasinoWangyV9.4.lua`
    const loaderFileName = `loader_${targetUserId}_${randomString}_CasinoWangyV9.4.lua`
    const csnContent =
      "LogToConsole([==[\n\n]==])\n" +
      "local muid = " +
      targetUserId +
      "\n" +
      'LogToConsole("UserID : " .. GetLocal().userID)\n' +
      'LogToConsole("Script ID : " .. muid)\n' +
      "LogToConsole([==[\n\n]==])\n" +
      "local src = debug.getinfo(GetLocal).short_src\n" +
      "local uid = muid\n" +
      "\n" +
      "local function main()\n" +
      "    if GetLocal().userID == muid and src == '[C]' then\n" +
      "        local success, err = pcall(function()\n" +
      '            sendNotification("SCRIPT IS RUNNING!")\n' +
      "            local function toggle(bool)\n" +
      "                local tog = {\n" +
      '                    "NoClip and Ghost",\n' +
      '                    "Slow Fall",\n' +
      '                    "Anti Punch",\n' +
      '                    "Anti Lava",\n' +
      '                    "Antibounce",\n' +
      '                    "No Name",\n' +
      '                    "Moonwalk",\n' +
      '                    "No Walk"\n' +
      "                }\n" +
      "                for _, tt in ipairs(tog) do\n" +
      "                    local ok, toggleErr = pcall(function() EditToggle(tt, bool) end)\n" +
      "                    if not ok then\n" +
      '                        LogToConsole("`4Error toggling "..tt..": "..toggleErr)\n' +
      "                    end\n" +
      "            local function et() toggle(true) end\n" +
      "            local function ef() toggle(false) end\n" +
      "        end)\n" +
      "        if not success then\n" +
      '            LogToConsole("`4Script error: "..tostring(err))\n' +
      "        end\n" +
      "    else\n" +
      "        LogToConsole([[`4SCRIPT ERROR: Bypass Detected, wrong userid!]])\n" +
      "    end\n" +
      "end\n" +
      "\n" +
      "local ok, err = pcall(main)\n" +
      "if not ok then\n" +
      '    LogToConsole("`4Critical script error: "..tostring(err))\n' +
      "end"
    const loaderContent =
      "-- CASINO WANGY V9.4 LOADER WITH AUTO STOP & RESET\n" +
      "-- /vhelp for tutorial\n\n" +
      "-- [ MAIN CONFIG ] --\n" +
      'mode = "rgt"    -- "rgt" or "gtps"\n' +
      "delay = 100     -- ms delay\n" +
      "realFake = true -- enable features\n" +
      'sc = "' +
      mainFileName +
      '"  -- script filename\n\n' +
      "-- [ RGT MODE ] --\n" +
      'rmode = "punch" -- "put" or "punch"\n' +
      "rstate = 17     -- punch state\n" +
      "rhand = 18      -- item ID (3 = dirt seed)\n\n" +
      "-- [ GTPS MODE ] --\n" +
      "pstate = -13     -- punch state\n" +
      "phand = 18       -- item ID\n\n" +
      "-- Function untuk stop script yang berjalan\n" +
      "local function stopScript()\n" +
      "    if _G._CASINO_WANGY_RUNNING then\n" +
      '        LogToConsole("`6[STOP] Stopping existing script...")\n' +
      "        local hooks = {\n" +
      '            "OnSendPacket",\n' +
      '            "OnSendPacketRaw",\n' +
      '            "OnVariant",\n' +
      '            "OnTalkBubble",\n' +
      '            "OnConsoleMessage"\n' +
      "        }\n" +
      "        for _, hook in ipairs(hooks) do\n" +
      "            pcall(function() RemoveHook(hook) end)\n" +
      "        end\n" +
      "        local toggles = {\n" +
      '            "NoClip and Ghost",\n' +
      '            "Slow Fall",\n' +
      '            "Anti Punch",\n' +
      '            "Anti Lava",\n' +
      '            "Antibounce",\n' +
      '            "No Name",\n' +
      '            "Moonwalk",\n' +
      '            "No Walk"\n' +
      "        }\n" +
      "        for _, toggle in ipairs(toggles) do\n" +
      "            pcall(EditToggle, toggle, false)\n" +
      "        end\n" +
      '        pcall(function() RemoveTimer("Casino_Timer") end)\n' +
      '        pcall(function() RemoveTimer("Another_Timer") end)\n' +
      "        _G._CASINO_WANGY_RUNNING = false\n" +
      '        LogToConsole("`2[STOP] Script stopped successfully!")\n' +
      "    end\n" +
      "end\n\n" +
      "stopScript()\n" +
      "Sleep(500)\n\n" +
      "if _G._CASINO_WANGY_RUNNING then\n" +
      '    LogToConsole("`4[ERROR] Script masih berjalan! Tidak bisa dijalankan lagi.")\n' +
      "    return\n" +
      "end\n" +
      "_G._CASINO_WANGY_RUNNING = true\n\n" +
      'path = "/sdcard/Android/data/launcher.powerkuy.growlauncher/files/ScriptLua/"..sc\n' +
      'file = io.open(path, "r")\n' +
      "if file then\n" +
      '    script = file:read("*all")\n' +
      "    file:close()\n" +
      '    LogToConsole("`2[LOADER] Starting main script...")\n' +
      "    local ok, err = pcall(function() load(script)() end)\n" +
      "    if not ok then\n" +
      '        LogToConsole("`4[ERROR] Script execution failed: "..tostring(err))\n' +
      "        _G._CASINO_WANGY_RUNNING = false\n" +
      "    end\n" +
      "else\n" +
      '    LogToConsole("`4[ERROR] Script file not found: "..sc)\n' +
      "    _G._CASINO_WANGY_RUNNING = false\n" +
      "end"
    const tempDir = path.join(__dirname, "temp_csn")
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true })
    }
    const obfuscatedCsnContent = await obfuscateLuaContent(csnContent, mainFileName)
    const mainFilePath = path.join(tempDir, mainFileName)
    const loaderFilePath = path.join(tempDir, loaderFileName)
    fs.writeFileSync(mainFilePath, obfuscatedCsnContent)
    fs.writeFileSync(loaderFilePath, loaderContent)
    try {
      await ctx.deleteMessage(processingMsg.message_id)
    } catch (deleteErr) {
      console.error("Error deleting processing message:", deleteErr)
    }
    await ctx.replyWithDocument({
      source: fs.createReadStream(mainFilePath),
      filename: mainFileName,
    })
    await ctx.replyWithDocument({
      source: fs.createReadStream(loaderFilePath),
      filename: loaderFileName,
    })
    await logCsnUsage(userId)
    let displayUsage = usageCount
    let remainingUses = 2 - usageCount
    if (usageCount >= 2 && availableToken > 0) {
      displayUsage = 2
      remainingUses = 0
    } else if (usageCount < 2) {
      displayUsage += 1
      remainingUses -= 1
    }
    if (remainingUses < 0) remainingUses = 0
    await ctx.reply(
      `✅ CSN files generated successfully!\n📊 Usage: ${displayUsage}/2 (${remainingUses} uses remaining in next 3 days)`,
      {
        reply_to_message_id: ctx.message.message_id,
      },
    )
    setTimeout(() => {
      try {
        if (fs.existsSync(mainFilePath)) fs.unlinkSync(mainFilePath)
        if (fs.existsSync(loaderFilePath)) fs.unlinkSync(loaderFilePath)
      } catch (cleanupErr) {
        console.error("Error cleaning up files:", cleanupErr)
      }
    }, 5000)
    const username = ctx.from.username || "unknown"
    const firstName = ctx.from.first_name || "N/A"
    try {
      await ctx.telegram.sendMessage(
        OWNER_USER_ID,
        `🎰 CSN Request from @${username}\nUser Info:\n- User ID: ${userId}\n- Name: ${firstName}\n- Target User ID: ${targetUserId}\n- Usage: ${usageCount + 1}/2\n- Files: ${mainFileName}, ${loaderFileName}\n- Status: Obfuscated & Sent Successfully`,
      )
    } catch (ownerErr) {
      console.error("Error sending info to bot owner:", ownerErr)
    }
  } catch (error) {
    console.error("CSN command error:", error)
    ctx.reply("❌ Failed to generate CSN files. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
})

bot.command("steamunlocker", async (ctx) => {
  try {
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"
    const isPremium2 = await isPremium2User(userId) // Check Premium 2
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🔍 *Access Attempt for /steamunlocker* 🔍\n👤 *User:* ${username}\n🆔 *User ID:* [${userId}](tg://user?id=${userId})\n🔑 *Premium User:* ${isPremium2 ? "Yes" : "No"}\n\nThis user attempted to access /steamunlocker.`,
      { parse_mode: "Markdown" },
    )
    if (!isPremium2) {
      await ctx.reply(
        `❌ <b>Access Denied!</b> You are not a premium user.\nUnlock the <b>Steam Unlocker</b> now — just message <b>@Reyvinaldo</b> to get started!\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n💎 <b>VIP Access — $30</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Add games to your library instantly\n✅ Built-in Online Fix (no manual patching!)\n✅ All DLCs unlocked\n✅ Achievement support\n✅ Cloud Save support\n✅ Free automatic updates — forever\n🔥LIFETIME ACCESS🔥\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n👑 <b>Premium Access — $50</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Add games to your library instantly\n✅ Built-in Online Fix (no manual patching!)\n✅ All DLCs unlocked\n✅ Achievement support\n✅ Free automatic updates — forever\n✅ Cloud Save support\n+\n✅ Invite <b>1 friend</b> to use Steam Unlocker — <b>FREE</b>\n✅ Play online together with your invited friend\n🔥LIFETIME ACCESS🔥\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🚀 <b>Super Premium Access — $70</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Add games to your library instantly\n✅ Built-in Online Fix (no manual patching!)\n✅ All DLCs unlocked\n✅ Achievement support\n✅ Free automatic updates — forever\n✅ Cloud Save support\n+\n✅ Invite <b>2 friend</b> to use Steam Unlocker — <b>FREE</b>\n✅ Play online together with your invited friend\n🔥LIFETIME ACCESS🔥\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
        {
          parse_mode: "HTML",
          reply_to_message_id: ctx.message.message_id,
          reply_markup: {
            inline_keyboard: [
              [{ text: "💰 BUY TOOLS", url: "https://t.me/Reyvinaldo" }],
              [{ text: "📢 JOIN STEAM UNLOCKER CHANNEL", url: "https://t.me/STEAM_UNLOCKER" }],
            ],
          },
        },
      )
      return
    }
    await ctx.replyWithDocument(
      { source: "SteamU.exe" },
      { caption: "🔑 Here is your *Steam Unlocker Tools*", parse_mode: "Markdown" },
    )
    console.log(`File SteamU.exe successfully sent to premium user ${userId}.`)
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `✅ *Premium Access Granted* ✅\n👤 *User:* ${username}\n🆔 *User ID:* [${userId}](tg://user?id=${userId})\n\nThis user successfully accessed /steamunlocker.`,
      { parse_mode: "Markdown" },
    )
  } catch (err) {
    console.error("Failed to send SteamU.exe:", err.message)
    ctx.reply("❌ Failed to send *Steam Unlocker.exe*. Please try again later or contact @Reyvinaldo.", {
      parse_mode: "Markdown",
    })
  }
})

bot.command("resettoken", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("❌ You are not authorized to use this command.")
  }
  const userId = ctx.message.text.split(" ")[1]
  if (!userId || isNaN(userId)) {
    return ctx.reply("Usage: /resettoken <user_id>")
  }
  db.run("UPDATE csn_tokens SET token_count = 0 WHERE user_id = ?", [userId], (err) => {
    if (err) {
      console.error("Reset token error:", err)
      return ctx.reply("❌ Failed to reset token.")
    }
    ctx.reply(`✅ Token untuk user ID ${userId} telah direset.`)
  })
})

bot.command("resetalltoken", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("❌ You are not authorized to use this command.")
  }
  db.run("UPDATE csn_tokens SET token_count = 0", (err) => {
    if (err) {
      console.error("Reset all tokens error:", err)
      return ctx.reply("❌ Failed to reset all tokens.")
    }
    ctx.reply("✅ Semua token CSN berhasil direset.")
  })
})

bot.command("addtoken", async (ctx) => {
  const senderId = ctx.from.id
  if (senderId !== OWNER_USER_ID) {
    return ctx.reply("❌ You are not authorized to use this command.")
  }
  const args = ctx.message.text.split(" ").slice(1)
  const [targetId, jumlahToken] = args
  if (!targetId || !jumlahToken || isNaN(jumlahToken) || Number.parseInt(jumlahToken) <= 0) {
    return ctx.reply("Usage:\n/addtoken <user_id> <jumlah>\n/addtoken all <jumlah>")
  }
  const jumlah = Number.parseInt(jumlahToken)
  // Add token to all Premium 3 users
  if (targetId.toLowerCase() === "all") {
    db.all("SELECT user_id FROM premium3_users", [], (err, rows) => {
      if (err) {
        console.error("Error fetching premium3 users:", err)
        return ctx.reply("❌ Failed to fetch Premium 3 users.")
      }
      if (rows.length === 0) {
        return ctx.reply("⚠️ No Premium 3 users found.")
      }
      rows.forEach((row) => {
        db.run(
          `INSERT INTO csn_tokens (user_id, token_count)
         VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET token_count = token_count + excluded.token_count`,
          [row.user_id, jumlah],
          (err) => {
            if (err) console.error(`Failed to add token to user ${row.user_id}:`, err.message)
          },
        )
      })
      ctx.reply(`✅ Added ${jumlah} token(s) to all ${rows.length} Premium 3 users.`)
    })
    return
  }
  // Default: Add token to 1 user
  if (!/^\d+$/.test(targetId)) {
    return ctx.reply("Usage:\n/addtoken <user_id> <jumlah>\n/addtoken all <jumlah>")
  }
  const uid = Number.parseInt(targetId)
  db.run(
    `INSERT INTO csn_tokens (user_id, token_count)
   VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET token_count = token_count + excluded.token_count`,
    [uid, jumlah],
    (err) => {
      if (err) {
        console.error("Error adding token:", err)
        return ctx.reply("❌ Failed to add token.")
      }
      ctx.reply(`✅ Added ${jumlah} token(s) to user ID ${uid}.`)
    },
  )
})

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

bot.command("filter", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }
  const args = ctx.message.text.split(" ")
  if (args.length < 3) {
    return ctx.reply(`Please enter a valid filter and response.\nExample: /filter hello Hi there!`, {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const filterText = args[1].toLowerCase()
  const responseText = args.slice(2).join(" ")
  try {
    db.run(
      `INSERT OR REPLACE INTO filters (filter_text, response_text)
    VALUES (?, ?)`,
      [filterText, responseText],
      (err) => {
        if (err) {
          console.error("Error adding filter:", err.message)
          return ctx.reply("Failed to add filter.", {
            reply_to_message_id: ctx.message.message_id,
          })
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

bot.command("unfilter", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const filterText = args.join(" ").toLowerCase()
  if (!filterText) {
    return ctx.reply(`Please enter the filter to remove.\nExample: /unfilter hello`, {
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

// New command: /addprem1 (for Obfuscation)
bot.command("addprem1", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]
  if (!userId || isNaN(userId)) {
    return ctx.reply(`Please provide a valid user ID to add to Premium 1 list.\nExample: /addprem1 123456789`, {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    db.run("INSERT OR REPLACE INTO premium1_users (user_id) VALUES (?)", [userId], (err) => {
      if (err) {
        console.error("Error adding premium 1 user:", err.message)
        return ctx.reply("❌ Failed to add Premium 1 user.", { reply_to_message_id: ctx.message.message_id })
      }
      ctx.reply(`✅ User ${userId} added to Premium 1 (Obfuscation)!`, { reply_to_message_id: ctx.message.message_id })
      bot.telegram
        .sendMessage(userId, `🎉 Congratulations! You have been granted Premium 1 access (Obfuscation)!`)
        .catch((err) => console.log(`Could not notify user ${userId} about Premium 1 status: ${err.message}`))
    })
  } catch (err) {
    console.error("Error processing addprem1 command:", err.message)
    ctx.reply("Failed to add Premium 1 user.", { reply_to_message_id: ctx.message.message_id })
  }
})

// New command: /delprem1 (for Obfuscation)
bot.command("delprem1", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]
  if (!userId || isNaN(userId)) {
    return ctx.reply(`Please provide a valid user ID to remove from Premium 1 list.\nExample: /delprem1 123456789`, {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    db.run("DELETE FROM premium1_users WHERE user_id = ?", [userId], function (err) {
      if (err) {
        console.error("Error removing Premium 1 user:", err.message)
        return ctx.reply("❌ Failed to remove Premium 1 user.", { reply_to_message_id: ctx.message.message_id })
      }
      if (this.changes === 0) {
        return ctx.reply(`⚠️ User with ID ${userId} is not in the Premium 1 list.`, {
          reply_to_message_id: ctx.message.message_id,
        })
      }
      ctx.reply(`✅ User ${userId} removed from Premium 1 (Obfuscation).`, {
        reply_to_message_id: ctx.message.message_id,
      })
      bot.telegram
        .sendMessage(userId, `⚠️ Your Premium 1 access (Obfuscation) has been revoked.`)
        .catch((err) => console.log(`Could not notify user ${userId} about Premium 1 status change: ${err.message}`))
    })
  } catch (err) {
    console.error("Error processing delprem1 command:", err.message)
    ctx.reply("Failed to remove Premium 1 user.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Updated command: /addprem2 (for Steam Unlocker)
bot.command("addprem2", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]
  if (!userId || isNaN(userId)) {
    return ctx.reply("Please provide a valid user ID.\nExample: /addprem2 123456789", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    db.run("INSERT OR REPLACE INTO premium2_users (user_id) VALUES (?)", [userId], (err) => {
      if (err) {
        console.error("Error adding premium2 user:", err.message)
        return ctx.reply("Failed to add premium2 user.", { reply_to_message_id: ctx.message.message_id })
      }
      ctx.reply(`✅ User ${userId} added to Premium 2 (Steam Unlocker)!`, {
        reply_to_message_id: ctx.message.message_id,
      })
      bot.telegram
        .sendMessage(userId, `🎉 Congratulations! You have been granted Premium 2 access (Steam Unlocker)!`)
        .catch((err) => console.log(`Could not notify user ${userId} about Premium 2 status: ${err.message}`))
    })
  } catch (err) {
    console.error("Error processing addprem2 command:", err.message)
    ctx.reply("Failed to add premium2 user.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Updated command: /delprem2 (for Steam Unlocker)
bot.command("delprem2", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]
  if (!userId || isNaN(userId)) {
    return ctx.reply("❌ Please provide a valid user ID.\nExample: /delprem2 123456789", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    db.run("DELETE FROM premium2_users WHERE user_id = ?", [userId], function (err) {
      if (err) {
        console.error("Error removing Premium 2 user:", err)
        return ctx.reply("❌ Failed to remove Premium 2 user.", { reply_to_message_id: ctx.message.message_id })
      }
      if (this.changes === 0) {
        return ctx.reply("⚠️ User ID not found in Premium 2 list.", { reply_to_message_id: ctx.message.message_id })
      }
      ctx.reply(`✅ User ID ${userId} has been removed from Premium 2 (Steam Unlocker).`, {
        reply_to_message_id: ctx.message.message_id,
      })
      bot.telegram
        .sendMessage(userId, `⚠️ Your Premium 2 access (Steam Unlocker) has been revoked.`)
        .catch((err) => console.log(`Could not notify user ${userId} about Premium 2 status change: ${err.message}`))
    })
  } catch (error) {
    console.error("delprem2 error:", error)
    ctx.reply("❌ An error occurred while processing the command.", { reply_to_message_id: ctx.message.message_id })
  }
})

// New command: /addprem3 (for CSN)
bot.command("addprem3", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]
  if (!userId || isNaN(userId)) {
    return ctx.reply(`Please provide a valid user ID to add to Premium 3 list.\nExample: /addprem3 123456789`, {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    db.run("INSERT OR REPLACE INTO premium3_users (user_id) VALUES (?)", [userId], (err) => {
      if (err) {
        console.error("Error adding premium 3 user:", err.message)
        return ctx.reply("❌ Failed to add Premium 3 user.", { reply_to_message_id: ctx.message.message_id })
      }
      ctx.reply(`✅ User ${userId} added to Premium 3 (CSN)!`, { reply_to_message_id: ctx.message.message_id })
      bot.telegram
        .sendMessage(userId, `🎉 Congratulations! You have been granted Premium 3 access (CSN)!`)
        .catch((err) => console.log(`Could not notify user ${userId} about Premium 3 status: ${err.message}`))
    })
  } catch (err) {
    console.error("Error processing addprem3 command:", err.message)
    ctx.reply("Failed to add Premium 3 user.", { reply_to_message_id: ctx.message.message_id })
  }
})

// New command: /delprem3 (for CSN)
bot.command("delprem3", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ").slice(1)
  const userId = args[0]
  if (!userId || isNaN(userId)) {
    return ctx.reply(`Please provide a valid user ID to remove from Premium 3 list.\nExample: /delprem3 123456789`, {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    db.run("DELETE FROM premium3_users WHERE user_id = ?", [userId], function (err) {
      if (err) {
        console.error("Error removing Premium 3 user:", err.message)
        return ctx.reply("❌ Failed to remove Premium 3 user.", { reply_to_message_id: ctx.message.message_id })
      }
      if (this.changes === 0) {
        return ctx.reply(`⚠️ User with ID ${userId} is not in the Premium 3 list.`, {
          reply_to_message_id: ctx.message.message_id,
        })
      }
      ctx.reply(`✅ User ${userId} removed from Premium 3 (CSN).`, { reply_to_message_id: ctx.message.message_id })
      bot.telegram
        .sendMessage(userId, `⚠️ Your Premium 3 access (CSN) has been revoked.`)
        .catch((err) => console.log(`Could not notify user ${userId} about Premium 3 status change: ${err.message}`))
    })
  } catch (err) {
    console.error("Error processing delprem3 command:", err.message)
    ctx.reply("Failed to remove Premium 3 user.", { reply_to_message_id: ctx.message.message_id })
  }
})

// Updated delallprem to clear all premium tables
bot.command("delallprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const confirmationMsg = await ctx.reply(
    `⚠️ Are you sure you want to remove ALL premium users from ALL premium tiers? This action cannot be undone.\nReply "CONFIRM" to this message to proceed.`,
    {
      reply_to_message_id: ctx.message.message_id,
    },
  )
  const confirmationHandler = async (confirmCtx) => {
    if (
      confirmCtx.message.reply_to_message &&
      confirmCtx.message.reply_to_message.message_id === confirmationMsg.message_id &&
      confirmCtx.from.id === OWNER_USER_ID
    ) {
      if (confirmCtx.message.text === "CONFIRM") {
        try {
          db.serialize(() => {
            db.run("BEGIN TRANSACTION;")
            db.run("DELETE FROM premium1_users", (err) => {
              if (err) {
                console.error("Error deleting all premium1 users:", err.message)
                db.run("ROLLBACK;")
                return confirmCtx.reply("Failed to delete all Premium 1 users.", {
                  reply_to_message_id: confirmCtx.message.message_id,
                })
              }
              db.run("DELETE FROM premium2_users", (err) => {
                if (err) {
                  console.error("Error deleting all premium2 users:", err.message)
                  db.run("ROLLBACK;")
                  return confirmCtx.reply("Failed to delete all Premium 2 users.", {
                    reply_to_message_id: confirmCtx.message.message_id,
                  })
                }
                db.run("DELETE FROM premium3_users", (err) => {
                  if (err) {
                    console.error("Error deleting all premium3 users:", err.message)
                    db.run("ROLLBACK;")
                    return confirmCtx.reply("Failed to delete all Premium 3 users.", {
                      reply_to_message_id: confirmCtx.message.message_id,
                    })
                  }
                  db.run("COMMIT;", (commitErr) => {
                    if (commitErr) {
                      console.error("Error committing transaction:", commitErr.message)
                      db.run("ROLLBACK;")
                      return confirmCtx.reply("Failed to complete deletion of all premium users.", {
                        reply_to_message_id: confirmCtx.message.message_id,
                      })
                    }
                    confirmCtx.reply("✅ All premium users from all tiers have been removed successfully.", {
                      reply_to_message_id: confirmCtx.message.message_id,
                    })
                  })
                })
              })
            })
          })
        } catch (err) {
          console.error("Error processing delallprem command:", err.message)
          confirmCtx.reply("Failed to delete all premium users.", {
            reply_to_message_id: confirmCtx.message.message_id,
          })
        }
        bot.off("message", confirmationHandler) // Use bot.off to remove listener
      } else {
        confirmCtx.reply("Deletion cancelled or incorrect confirmation message.", {
          reply_to_message_id: confirmCtx.message.message_id,
        })
        bot.off("message", confirmationHandler) // Remove listener if confirmation is wrong
      }
    }
  }
  bot.on("message", confirmationHandler)
  setTimeout(() => {
    bot.off("message", confirmationHandler)
  }, 60000)
})

// Updated listprem to list all premium users from all tiers
bot.command("listprem", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id })
  }
  try {
    const premium1Users = await new Promise((resolve, reject) => {
      db.all("SELECT user_id FROM premium1_users", [], (err, rows) => (err ? reject(err) : resolve(rows)))
    })
    const premium2Users = await new Promise((resolve, reject) => {
      db.all("SELECT user_id FROM premium2_users", [], (err, rows) => (err ? reject(err) : resolve(rows)))
    })
    const premium3Users = await new Promise((resolve, reject) => {
      db.all("SELECT user_id FROM premium3_users", [], (err, rows) => (err ? reject(err) : resolve(rows)))
    })

    const allPremiumUserIds = new Set([
      ...premium1Users.map((u) => u.user_id),
      ...premium2Users.map((u) => u.user_id),
      ...premium3Users.map((u) => u.user_id),
    ])

    if (allPremiumUserIds.size === 0) {
      return ctx.reply("No premium users found across all tiers.", { reply_to_message_id: ctx.message.message_id })
    }

    await ctx.reply(`Found ${allPremiumUserIds.size} unique premium users. Fetching details...`, {
      reply_to_message_id: ctx.message.message_id,
    })

    let premiumList = `📋 *All Premium Users List:*\n\n`
    let count = 0
    const chunkSize = 20 // Send messages in chunks of 20 users

    for (const userId of allPremiumUserIds) {
      try {
        const userData = await getUserFullData(userId)
        if (userData) {
          premiumList += `*ID:* \`${userData.user_id}\`\n`
          premiumList += `  *Name:* ${userData.first_name} ${userData.last_name || ""}\n`
          premiumList += `  *Username:* ${userData.username ? "@" + userData.username : "N/A"}\n`
          premiumList += `  *Premium 1 (Obfuscation):* ${userData.is_premium1 ? "✅ Yes" : "❌ No"}\n`
          premiumList += `  *Premium 2 (Steam Unlocker):* ${userData.is_premium2 ? "✅ Yes" : "❌ No"}\n`
          premiumList += `  *Premium 3 (CSN):* ${userData.is_premium3 ? "✅ Yes" : "❌ No"}\n\n`
        } else {
          premiumList += `*ID:* \`${userId}\`\n`
          premiumList += `  *Info:* Could not fetch user data (User not in 'users' table)\n\n`
        }
        count++
        if (count % chunkSize === 0 || count === allPremiumUserIds.size) {
          await ctx.replyWithMarkdown(premiumList, { disable_web_page_preview: true })
          premiumList = `` // Reset for next chunk
        }
      } catch (err) {
        console.error(`Error fetching premium user data for ID ${userId}:`, err.message)
        premiumList += `*ID:* \`${userId}\` (error fetching data)\n\n`
      }
    }
  } catch (err) {
    console.error("Error processing listprem command:", err.message)
    ctx.reply("Failed to retrieve premium user list.", { reply_to_message_id: ctx.message.message_id })
  }
})

bot.command("bc", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const messageContent = ctx.message.text.replace("/bc", "").trim()
  if (!messageContent) {
    return ctx.reply(`⚠️ Please enter a message to send.\nExample: /bc Hello everyone!`, {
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
    const limit = pLimit(100)
    const tasks = users.map((user) =>
      limit(async () => {
        try {
          await ctx.telegram.sendMessage(user.user_id, `📣 <b>Broadcast by @Reyvinaldo</b> 📣\n${messageContent}`, {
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
      `✅ <b>Broadcast Completed!</b>\n📤 <b>Sent:</b> ${successCount}\n❌ <b>Failed:</b> ${failedCount}\n📊 <b>Success Rate:</b> ${Math.round((successCount / users.length) * 100)}%`,
      { parse_mode: "HTML" },
    )
  } catch (err) {
    console.error("Broadcast error:", err.message)
    ctx.reply(`❌ Failed to send broadcast: ${err.message}`, { reply_to_message_id: ctx.message.message_id })
  }
})

const broadcastMessages = [
  `📢 <b>AUTO BROADCAST BY @Reyvinaldo</b>\n❓ <b>Not a premium user yet?</b>\nYou're missing out on the full power of <b>Steam Unlocker</b>!\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n💎 <b>VIP Access — $30</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Library Adder\n✅ Built-in Online Fix\n✅ All DLCs\n✅ Achievements Support\n✅ Cloud Saves\n✅ Free Auto Updates\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n👑 <b>Premium Access — $50</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🎁 Invite 1 friend — FREE\n🎮 Online multiplayer with invited friend\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🚀 <b>Super Premium — $70</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🔓 Use on up to 3 PCs\n🎮 Online multiplayer with up to 2 friends\n👑 Best value for gamers who want full freedom\n🔥 One-time payment — no subscriptions ever!\n💬 Chat <b>@Reyvinaldo</b> now to upgrade your access!\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
]
let autoBroadcastRunning = false
let autoBroadcastInterval = null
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
      }),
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

bot.command("autobc", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.")
  }
  if (autoBroadcastRunning) {
    return ctx.reply("⚠️ Auto Broadcast is already running every 1 hour.")
  }
  await ctx.reply(`✅ Auto Broadcast started.\nNow broadcasting every 1 hour.`)
  autoBroadcast()
  autoBroadcastInterval = setInterval(
    () => {
      console.log("🕐 Hourly auto broadcast running...")
      autoBroadcast()
    },
    60 * 60 * 1000,
  )
  autoBroadcastRunning = true
})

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

bot.command("bcstatus", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.")
  }
  return ctx.reply(
    autoBroadcastRunning
      ? "🟢 Auto Broadcast is currently <b>running</b> every 1 hour."
      : "🔴 Auto Broadcast is <b>not active</b>.",
    { parse_mode: "HTML" },
  )
})

bot.command("stats", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.")
  }
  try {
    const totalUsers = await new Promise((resolve, reject) => {
      db.get("SELECT COUNT(*) as count FROM users", (err, row) => {
        if (err) reject(err)
        else resolve(row.count)
      })
    })
    const totalPremium1Users = await new Promise((resolve, reject) => {
      db.get("SELECT COUNT(*) as count FROM premium1_users", (err, row) => {
        if (err) reject(err)
        else resolve(row.count)
      })
    })
    const totalPremium2Users = await new Promise((resolve, reject) => {
      db.get("SELECT COUNT(*) as count FROM premium2_users", (err, row) => {
        if (err) reject(err)
        else resolve(row.count)
      })
    })
    const totalPremium3Users = await new Promise((resolve, reject) => {
      db.get("SELECT COUNT(*) as count FROM premium3_users", (err, row) => {
        if (err) reject(err)
        else resolve(row.count)
      })
    })
    const uptime = getBotUptime()
    const statsMessage = `📊 *Bot Statistics*\n• Total Users: ${totalUsers}\n• Premium 1 (Obfuscation) Users: ${totalPremium1Users}\n• Premium 2 (Steam Unlocker) Users: ${totalPremium2Users}\n• Premium 3 (CSN) Users: ${totalPremium3Users}\n• Uptime: ${uptime}`
    ctx.replyWithMarkdown(statsMessage, { reply_to_message_id: ctx.message.message_id })
  } catch (error) {
    console.error("Error fetching bot statistics:", error)
    ctx.reply("❌ Failed to retrieve bot statistics.", { reply_to_message_id: ctx.message.message_id })
  }
})

// New command: /listusers
bot.command("listusers", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  try {
    const users = await getAllUsers() // This gets basic user info
    if (users.length === 0) {
      return ctx.reply("⚠️ No users registered in the database.", { reply_to_message_id: ctx.message.message_id })
    }

    await ctx.reply(`📊 Found ${users.length} registered users. Fetching details...`, {
      reply_to_message_id: ctx.message.message_id,
    })

    let userList = `📋 *All Registered Users:*\n\n`
    let count = 0
    const chunkSize = 20 // Send messages in chunks of 20 users

    for (const [index, user] of users.entries()) {
      const isPremium1 = await isPremium1User(user.user_id)
      const isPremium2 = await isPremium2User(user.user_id)
      const isPremium3 = await isPremium3User(user.user_id)
      const csnTokens = await getAvailableToken(user.user_id)

      userList += `*ID:* \`${user.user_id}\`\n`
      userList += `  *Name:* ${user.first_name} ${user.last_name || ""}\n`
      userList += `  *Username:* ${user.username ? "@" + user.username : "N/A"}\n`
      userList += `  *Premium 1 (Obfuscation):* ${isPremium1 ? "✅ Yes" : "❌ No"}\n`
      userList += `  *Premium 2 (Steam Unlocker):* ${isPremium2 ? "✅ Yes" : "❌ No"}\n`
      userList += `  *Premium 3 (CSN):* ${isPremium3 ? "✅ Yes" : "❌ No"}\n`
      userList += `  *CSN Tokens:* ${csnTokens}\n`
      userList += `  *Last Active:* ${user.message_time}\n\n`
      count++

      if (count % chunkSize === 0 || index === users.length - 1) {
        await ctx.replyWithMarkdown(userList, { disable_web_page_preview: true })
        userList = `` // Reset for next chunk
      }
    }
    if (count === 0) {
      // In case no users were added to the list (shouldn't happen if users.length > 0)
      await ctx.reply("No detailed user information could be retrieved.", {
        reply_to_message_id: ctx.message.message_id,
      })
    }
  } catch (error) {
    console.error("Error in /listusers command:", error)
    ctx.reply("❌ Failed to retrieve user list. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
})

// New command: /viewuser
bot.command("viewuser", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ")
  const targetUserId = args[1]
  if (!targetUserId || isNaN(targetUserId)) {
    return ctx.reply("Usage: /viewuser <user_id>\nExample: /viewuser 123456789", {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "Markdown",
    })
  }

  try {
    const userData = await getUserFullData(Number.parseInt(targetUserId))
    if (!userData) {
      return ctx.reply(`⚠️ User with ID \`${targetUserId}\` not found in the database.`, {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "Markdown",
      })
    }

    const userInfo = `
👤 *User Details for ID:* \`${userData.user_id}\`
• *Name:* ${userData.first_name} ${userData.last_name || ""}
• *Username:* ${userData.username ? "@" + userData.username : "N/A"}
• *Chat Type:* ${userData.status_role}
• *Premium 1 (Obfuscation):* ${userData.is_premium1 ? "✅ Yes" : "❌ No"}
• *Premium 2 (Steam Unlocker):* ${userData.is_premium2 ? "✅ Yes" : "❌ No"}
• *Premium 3 (CSN):* ${userData.is_premium3 ? "✅ Yes" : "❌ No"}
• *CSN Tokens:* ${userData.csn_tokens}
• *Last Active:* ${userData.message_time}
  `.trim()

    await ctx.replyWithMarkdown(userInfo, {
      reply_to_message_id: ctx.message.message_id,
      disable_web_page_preview: true,
    })
  } catch (error) {
    console.error("Error in /viewuser command:", error)
    ctx.reply("❌ An error occurred while fetching user details. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
})

// New command: /deluser
bot.command("deluser", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }
  const args = ctx.message.text.split(" ")
  const targetUserId = args[1]
  if (!targetUserId || isNaN(targetUserId)) {
    return ctx.reply("Usage: /deluser <user_id>\nExample: /deluser 123456789", {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "Markdown",
    })
  }

  const userIdToDelete = Number.parseInt(targetUserId)

  // Check if user exists before asking for confirmation
  const userExists = await new Promise((resolve) => {
    db.get("SELECT user_id FROM users WHERE user_id = ?", [userIdToDelete], (err, row) => {
      resolve(!!row)
    })
  })

  if (!userExists) {
    return ctx.reply(`⚠️ User with ID \`${userIdToDelete}\` not found in the database.`, {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "Markdown",
    })
  }

  const confirmationMsg = await ctx.reply(
    `⚠️ Are you sure you want to delete ALL data for user ID \`${userIdToDelete}\`? This includes user info, premium status, CSN tokens, and usage logs. This action cannot be undone.\nReply "CONFIRM DELETE ${userIdToDelete}" to this message to proceed.`,
    {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "Markdown",
    },
  )

  const confirmationHandler = async (confirmCtx) => {
    if (
      confirmCtx.message.reply_to_message &&
      confirmCtx.message.reply_to_message.message_id === confirmationMsg.message_id &&
      confirmCtx.from.id === OWNER_USER_ID
    ) {
      if (confirmCtx.message.text === `CONFIRM DELETE ${userIdToDelete}`) {
        try {
          await deleteUserFromAllTables(userIdToDelete)
          confirmCtx.reply(`✅ All data for user ID \`${userIdToDelete}\` has been successfully deleted.`, {
            reply_to_message_id: confirmCtx.message.message_id,
            parse_mode: "Markdown",
          })
        } catch (err) {
          console.error("Error deleting user data:", err)
          confirmCtx.reply("❌ Failed to delete user data. An error occurred during the database operation.", {
            reply_to_message_id: confirmCtx.message.message_id,
          })
        }
        bot.off("message", confirmationHandler) // Remove listener after confirmation
      } else {
        confirmCtx.reply("Deletion cancelled or incorrect confirmation message.", {
          reply_to_message_id: confirmCtx.message.message_id,
        })
        bot.off("message", confirmationHandler) // Remove listener if confirmation is wrong
      }
    }
  }

  // Use bot.on to listen for the next message from the owner that replies to the confirmation message
  bot.on("message", confirmationHandler)

  // Set a timeout to remove the listener if no confirmation is received
  setTimeout(() => {
    bot.off("message", confirmationHandler)
    console.log(`Confirmation listener for /deluser ${userIdToDelete} timed out.`)
  }, 60000) // 60 seconds timeout
})

// New command: /cleardb
bot.command("cleardb", async (ctx) => {
  if (ctx.from.id !== OWNER_USER_ID) {
    return ctx.reply("🚫 You do not have permission to use this command.", {
      reply_to_message_id: ctx.message.message_id,
    })
  }

  const confirmationMsg = await ctx.reply(
    `⚠️ Are you absolutely sure you want to clear ALL data from the database? This will delete all users, premium statuses, tokens, usage logs, and filters. This action cannot be undone.\nReply "CONFIRM CLEAR DATABASE" to this message to proceed.`,
    {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "Markdown",
    },
  )

  const confirmationHandler = async (confirmCtx) => {
    if (
      confirmCtx.message.reply_to_message &&
      confirmCtx.message.reply_to_message.message_id === confirmationMsg.message_id &&
      confirmCtx.from.id === OWNER_USER_ID
    ) {
      if (confirmCtx.message.text === `CONFIRM CLEAR DATABASE`) {
        try {
          await clearAllDatabaseTables()
          confirmCtx.reply(`✅ All database data has been successfully cleared.`, {
            reply_to_message_id: confirmCtx.message.message_id,
            parse_mode: "Markdown",
          })
        } catch (err) {
          console.error("Error clearing database:", err)
          confirmCtx.reply("❌ Failed to clear database. An error occurred during the database operation.", {
            reply_to_message_id: confirmCtx.message.message_id,
          })
        }
        bot.off("message", confirmationHandler) // Remove listener after confirmation
      } else {
        confirmCtx.reply("Database clear cancelled or incorrect confirmation message.", {
          reply_to_message_id: confirmCtx.message.message_id,
        })
        bot.off("message", confirmationHandler) // Remove listener if confirmation is wrong
      }
    }
  }

  bot.on("message", confirmationHandler)

  setTimeout(() => {
    bot.off("message", confirmationHandler)
    console.log(`Confirmation listener for /cleardb timed out.`)
  }, 60000) // 60 seconds timeout
})

bot.on("message", async (ctx) => {
  try {
    if (!ctx.message.text) return
    const chatId = ctx.chat.id
    const messageText = ctx.message.text.toLowerCase()
    if (ctx.chat.type !== "private") {
      const kicked = await isBotKicked(chatId)
      if (kicked) {
        console.log(`Bot was kicked from group ${chatId}. Ignoring message.`)
        return
      }
    }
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

createTables().catch((err) => {
  console.error("Failed to create tables:", err)
  process.exit(1)
})

bot
  .launch()
  .then(() => console.log("Bot started successfully!"))
  .catch((err) => console.error("Error launching bot:", err.message))

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`)
})

module.exports = { bot }
