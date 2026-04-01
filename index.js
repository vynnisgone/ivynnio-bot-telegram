const { Telegraf, Markup } = require("telegraf")
const sqlite3 = require("sqlite3").verbose()
const fs = require("fs")
const path = require("path")
const moment = require("moment")
const { exec, spawn } = require("child_process")  // FIXED: tambahkan spawn
const axios = require("axios")
const express = require("express")
const pLimit = require("p-limit")
const chalk = require("chalk")
require("dotenv").config()

const app = express()
const port = process.env.PORT || 3000
const BOT_TOKEN = process.env.BOT_TOKEN
const bot = new Telegraf(BOT_TOKEN)
const OWNER_USER_ID = 5756073668
const OwnerName = "@Reyvinaldo"
const DATABASE_FILE = "user_data.db"
const GITHUB_TOKEN = process.env.GITHUB_TOKEN
const GITHUB_USERNAME = process.env.GITHUB_USERNAME
const GITHUB_REPO = process.env.GITHUB_REPO
const GITHUB_BRANCH = process.env.GITHUB_BRANCH
const botStartTime = Date.now()

const USER_OBF_DIR = path.join(__dirname, "USER_OBF");
const TEMP_CSN_DIR = path.join(__dirname, "temp_csn");

// MINIMUM SIZE RATIO (obfuscated harus >= 1.5x source)
const MIN_OBF_RATIO = 1.5;
const MIN_OBF_BYTES = 500; // Minimum absolute bytes

[USER_OBF_DIR, TEMP_CSN_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});


let db
try {
  db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) {
      console.error(chalk.red("Database connection error:", err.message))
      process.exit(1)
    }
    console.log(chalk.green("Connected to SQLite database."))
  })
} catch (error) {
  console.error(chalk.red("Fatal database error:", error))
  process.exit(1)
}

// Global unhandled promise rejection handler to prevent crashes
process.on('unhandledRejection', (reason, promise) => {
  console.error(chalk.red('Unhandled Rejection at:', promise, 'reason:', reason));
});

const createTables = async () => {
  const tables = [
    `CREATE TABLE IF NOT EXISTS csn_daily_generations (
      user_id INTEGER NOT NULL,
      target_id TEXT NOT NULL,
      date TEXT NOT NULL,
      count INTEGER DEFAULT 1,
      PRIMARY KEY (user_id, target_id, date)
    )`,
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
      message_time TEXT,
      chat_id INTEGER -- New column for chat ID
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
          console.error(chalk.red("Table creation error:", err.message))
          reject(err)
        } else {
          resolve()
        }
      })
    })

  }
  // Add chat_id column to users table if it doesn't exist
  await new Promise((resolve, reject) => {
    db.all("PRAGMA table_info(users)", (err, rows) => {
      if (err) return reject(err)
      const hasChatId = rows.some(row => row.name === "chat_id")
      if (!hasChatId) {
        db.run("ALTER TABLE users ADD COLUMN chat_id INTEGER", (alterErr) => {
          if (alterErr) {
            console.error(chalk.red("Error adding chat_id column to users table:", alterErr.message))
            reject(alterErr)
          } else {
            console.log(chalk.green("Added chat_id column to users table."))
            resolve()
          }
        })
      } else {
        resolve()
      }
    })
  })
  console.log(chalk.green("All tables created or verified successfully"))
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
  const { id, first_name, last_name, username, status, message_time, chat_id } = user
  db.run(
    `INSERT OR REPLACE INTO users (user_id, first_name, last_name, username, status_role, message_time, chat_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, first_name, last_name, username, status, message_time, chat_id],
    (err) => {
      if (err) {
        console.error(chalk.red("Error saving user:", err))
      } else {
        console.log(chalk.magenta(`User ${id} saved/updated.`))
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

const getUsersInGroup = (groupId) => {
  return new Promise((resolve, reject) => {
    db.all(`SELECT DISTINCT user_id FROM users WHERE chat_id = ? AND status_role IN ('Group Chat', 'Supergroup Chat')`, [groupId], (err, rows) => {
      if (err) reject(err)
      else resolve(rows.map(row => row.user_id))
    })
  })
}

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

const isPremium2User = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium2_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) reject(err)
      else resolve(row ? true : false)
    })
  })
}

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
      `SELECT
       u.user_id,
       u.first_name,
       u.last_name,
       u.username,
       u.status_role,
       u.message_time,
       u.chat_id,
       CASE WHEN p1.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium1,
       CASE WHEN p2.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium2,
       CASE WHEN p3.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium3,
       COALESCE(ct.token_count, 0) AS csn_tokens
     FROM users u
     LEFT JOIN premium1_users p1 ON u.user_id = p1.user_id
     LEFT JOIN premium2_users p2 ON u.user_id = p2.user_id
     LEFT JOIN premium3_users p3 ON u.user_id = p3.user_id
     LEFT JOIN csn_tokens ct ON u.user_id = ct.user_id
     WHERE u.user_id = ?`,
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

const clearAllDatabaseData = () => {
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

const clearDatabaseExceptCsnTokens = () => {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run("BEGIN TRANSACTION;")
      const tablesToClear = ["users", "premium1_users", "premium2_users", "premium3_users", "csn_usage", "filters"]
      let completed = 0
      const totalTables = tablesToClear.length
      if (totalTables === 0) {
        db.run("COMMIT;", (commitErr) => {
          if (commitErr) {
            db.run("ROLLBACK;")
            return reject(commitErr)
          }
          resolve(true)
        })
        return
      }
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

const clearCsnUsageTable = () => {
  return new Promise((resolve, reject) => {
    db.run("DELETE FROM csn_usage", (err) => {
      if (err) {
        console.error(chalk.red("Error clearing csn_usage table:", err.message))
        reject(err)
      } else {
        console.log(chalk.green("csn_usage table cleared successfully."))
        resolve(true)
      }
    })
  })
}

const resetAllCsnTokens = (initialValue = 2) => {
  return new Promise((resolve, reject) => {
    db.all("SELECT user_id FROM users", [], (err, users) => {
      if (err) {
        return reject(err)
      }
      if (users.length === 0) {
        console.log(chalk.yellow("No users found to reset CSN tokens for."))
        return resolve(true)
      }
      let completed = 0
      const totalUsers = users.length
      const errors = []
      db.serialize(() => {
        db.run("BEGIN TRANSACTION;")
        users.forEach((user) => {
          db.run(
            "UPDATE csn_tokens SET token_count = ? WHERE user_id = ?",
            [initialValue, user.user_id],
            function (err) {
              if (err) {
                console.error(chalk.red(`Error updating token for user ${user.user_id}:`, err.message))
                errors.push(err)
              }
              if (this.changes === 0) {
                db.run(
                  "INSERT INTO csn_tokens (user_id, token_count) VALUES (?, ?)",
                  [user.user_id, initialValue],
                  (insertErr) => {
                    if (insertErr) {
                      console.error(chalk.red(`Error inserting token for user ${user.user_id}:`, insertErr.message))
                      errors.push(insertErr)
                    }
                  },
                )
              }
              completed++
              if (completed === totalUsers) {
                db.run("COMMIT;", (commitErr) => {
                  if (commitErr) {
                    errors.push(commitErr)
                    db.run("ROLLBACK;")
                    return reject(new Error("Transaction commit failed during CSN token reset."))
                  }
                  console.log(chalk.green(`All CSN tokens reset to ${initialValue}.`))
                  if (errors.length > 0) {
                    reject(new Error(`CSN token reset completed with ${errors.length} errors.`))
                  } else {
                    resolve(true)
                  }
                })
              }
            },
          )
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
    console.log(chalk.cyan("Database updated on GitHub:", response.data.content.path))
    return true
  } catch (error) {
    console.error(chalk.red("Error updating GitHub:", error.response?.data || error.message))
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
      console.log(chalk.blue(`Trying execution with ${luaVersion}...`))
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
    await bot.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    }).catch(err => console.error(chalk.red(`Failed to send document to owner: ${err.message}`)));
    await bot.telegram.sendMessage(
      ownerChatId,
      `⚠️ Lua Script Timeout Alert ⚠️\nA Lua script caused a timeout and was terminated.\nSender Information:\n${userInfo}`,
    ).catch(err => console.error(chalk.red(`Failed to send message to owner: ${err.message}`)));
  } catch (error) {
    console.error(chalk.red("Failed to notify owner about timeout:", error))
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
    await bot.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    }).catch(err => console.error(chalk.red(`Failed to send document to owner: ${err.message}`)));
    await bot.telegram.sendMessage(
      ownerChatId,
      `⚠️ Suspicious Lua File Detected ⚠️\nA potentially dangerous Lua file was detected and blocked.\nSender Information:\n${userInfo}`,
    ).catch(err => console.error(chalk.red(`Failed to send message to owner: ${err.message}`)));
  } catch (error) {
    console.error(chalk.red("Failed to report suspicious Lua code:", error))
  }
}


const isBotKicked = async (groupId) => {
  try {
    const memberStatus = await bot.telegram.getChatMember(groupId, bot.botInfo.id)
    return memberStatus.status === "kicked" || memberStatus.status === "left" || memberStatus.status === "restricted";
  } catch (error) {
    if (error.response && (error.respons    })

  }
  // Add chat_id column to users table if it doesn't exist
  await new Promise((resolve, reject) => {
    db.all("PRAGMA table_info(users)", (err, rows) => {
      if (err) return reject(err)
      const hasChatId = rows.some(row => row.name === "chat_id")
      if (!hasChatId) {
        db.run("ALTER TABLE users ADD COLUMN chat_id INTEGER", (alterErr) => {
          if (alterErr) {
            console.error(chalk.red("Error adding chat_id column to users table:", alterErr.message))
            reject(alterErr)
          } else {
            console.log(chalk.green("Added chat_id column to users table."))
            resolve()
          }
        })
      } else {
        resolve()
      }
    })
  })
  console.log(chalk.green("All tables created or verified successfully"))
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
  const { id, first_name, last_name, username, status, message_time, chat_id } = user
  db.run(
    `INSERT OR REPLACE INTO users (user_id, first_name, last_name, username, status_role, message_time, chat_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, first_name, last_name, username, status, message_time, chat_id],
    (err) => {
      if (err) {
        console.error(chalk.red("Error saving user:", err))
      } else {
        console.log(chalk.magenta(`User ${id} saved/updated.`))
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

const getUsersInGroup = (groupId) => {
  return new Promise((resolve, reject) => {
    db.all(`SELECT DISTINCT user_id FROM users WHERE chat_id = ? AND status_role IN ('Group Chat', 'Supergroup Chat')`, [groupId], (err, rows) => {
      if (err) reject(err)
      else resolve(rows.map(row => row.user_id))
    })
  })
}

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

const isPremium2User = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium2_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) reject(err)
      else resolve(row ? true : false)
    })
  })
}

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
      `SELECT
       u.user_id,
       u.first_name,
       u.last_name,
       u.username,
       u.status_role,
       u.message_time,
       u.chat_id,
       CASE WHEN p1.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium1,
       CASE WHEN p2.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium2,
       CASE WHEN p3.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_premium3,
       COALESCE(ct.token_count, 0) AS csn_tokens
     FROM users u
     LEFT JOIN premium1_users p1 ON u.user_id = p1.user_id
     LEFT JOIN premium2_users p2 ON u.user_id = p2.user_id
     LEFT JOIN premium3_users p3 ON u.user_id = p3.user_id
     LEFT JOIN csn_tokens ct ON u.user_id = ct.user_id
     WHERE u.user_id = ?`,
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

const clearAllDatabaseData = () => {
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

const clearDatabaseExceptCsnTokens = () => {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run("BEGIN TRANSACTION;")
      const tablesToClear = ["users", "premium1_users", "premium2_users", "premium3_users", "csn_usage", "filters"]
      let completed = 0
      const totalTables = tablesToClear.length
      if (totalTables === 0) {
        db.run("COMMIT;", (commitErr) => {
          if (commitErr) {
            db.run("ROLLBACK;")
            return reject(commitErr)
          }
          resolve(true)
        })
        return
      }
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

const clearCsnUsageTable = () => {
  return new Promise((resolve, reject) => {
    db.run("DELETE FROM csn_usage", (err) => {
      if (err) {
        console.error(chalk.red("Error clearing csn_usage table:", err.message))
        reject(err)
      } else {
        console.log(chalk.green("csn_usage table cleared successfully."))
        resolve(true)
      }
    })
  })
}

const resetAllCsnTokens = (initialValue = 2) => {
  return new Promise((resolve, reject) => {
    db.all("SELECT user_id FROM users", [], (err, users) => {
      if (err) {
        return reject(err)
      }
      if (users.length === 0) {
        console.log(chalk.yellow("No users found to reset CSN tokens for."))
        return resolve(true)
      }
      let completed = 0
      const totalUsers = users.length
      const errors = []
      db.serialize(() => {
        db.run("BEGIN TRANSACTION;")
        users.forEach((user) => {
          db.run(
            "UPDATE csn_tokens SET token_count = ? WHERE user_id = ?",
            [initialValue, user.user_id],
            function (err) {
              if (err) {
                console.error(chalk.red(`Error updating token for user ${user.user_id}:`, err.message))
                errors.push(err)
              }
              if (this.changes === 0) {
                db.run(
                  "INSERT INTO csn_tokens (user_id, token_count) VALUES (?, ?)",
                  [user.user_id, initialValue],
                  (insertErr) => {
                    if (insertErr) {
                      console.error(chalk.red(`Error inserting token for user ${user.user_id}:`, insertErr.message))
                      errors.push(insertErr)
                    }
                  },
                )
              }
              completed++
              if (completed === totalUsers) {
                db.run("COMMIT;", (commitErr) => {
                  if (commitErr) {
                    errors.push(commitErr)
                    db.run("ROLLBACK;")
                    return reject(new Error("Transaction commit failed during CSN token reset."))
                  }
                  console.log(chalk.green(`All CSN tokens reset to ${initialValue}.`))
                  if (errors.length > 0) {
                    reject(new Error(`CSN token reset completed with ${errors.length} errors.`))
                  } else {
                    resolve(true)
                  }
                })
              }
            },
          )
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
    console.log(chalk.cyan("Database updated on GitHub:", response.data.content.path))
    return true
  } catch (error) {
    console.error(chalk.red("Error updating GitHub:", error.response?.data || error.message))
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
      console.log(chalk.blue(`Trying execution with ${luaVersion}...`))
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
    await bot.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    }).catch(err => console.error(chalk.red(`Failed to send document to owner: ${err.message}`)));
    await bot.telegram.sendMessage(
      ownerChatId,
      `⚠️ Lua Script Timeout Alert ⚠️\nA Lua script caused a timeout and was terminated.\nSender Information:\n${userInfo}`,
    ).catch(err => console.error(chalk.red(`Failed to send message to owner: ${err.message}`)));
  } catch (error) {
    console.error(chalk.red("Failed to notify owner about timeout:", error))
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
    await bot.telegram.sendDocument(ownerChatId, {
      source: file.data,
      filename: `${filenamed}.lua`,
    }).catch(err => console.error(chalk.red(`Failed to send document to owner: ${err.message}`)));
    await bot.telegram.sendMessage(
      ownerChatId,
      `⚠️ Suspicious Lua File Detected ⚠️\nA potentially dangerous Lua file was detected and blocked.\nSender Information:\n${userInfo}`,
    ).catch(err => console.error(chalk.red(`Failed to send message to owner: ${err.message}`)));
  } catch (error) {
    console.error(chalk.red("Failed to report suspicious Lua code:", error))
  }
}


const isBotKicked = async (groupId) => {
  try {
    const memberStatus = await bot.telegram.getChatMember(groupId, bot.botInfo.id)
    return memberStatus.status === "kicked" || memberStatus.status === "left" || memberStatus.status === "restricted";
  } catch (error) {
    if (error.response && (error.response.error_code === 400 || error.response.error_code === 403)) {
      console.log(chalk.yellow(`Bot not in chat or access denied for group ${groupId}: ${error.message}`));
      return true;
    }
    console.error(chalk.red("Error while checking bot status:", error))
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
          console.error(chalk.red("Error during CSN obfuscation:", err || stderr))
          resolve(content)
        } else {
          const obfuscatedPath = path.join(__dirname, "USER_OBF", "tempfile.lua")
          if (fs.existsSync(obfuscatedPath)) {
            const obfuscatedContent = fs.readFileSync(obfuscatedPath, "utf8")
            try {
              fs.unlinkSync(tempInputPath)
              fs.unlinkSync(obfuscatedPath)
            } catch (cleanupErr) {
              console.error(chalk.yellow("Error cleaning up obfuscation files:", cleanupErr))
            }
            resolve(obfuscatedContent)
          } else {
            console.error(chalk.yellow("Obfuscated file not found, using original content"))
            resolve(content)
          }
        }
        try {
          if (fs.existsSync(tempInputPath)) {
            fs.unlinkSync(tempInputPath)
          }
        } catch (cleanupErr) {
          console.error(chalk.yellow("Error cleaning up input file:", cleanupErr))
        }
      })
    } catch (error) {
      console.error(chalk.red("Error in obfuscation process:", error))
      resolve(content)
    }
  })
}

const generateRandomString = (l) => {
  let r = ""; const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  for (let i = 0; i < l; i++) r += c[Math.floor(Math.random() * c.length)];
  return r;
};

const getTodayString = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};

const getDailyGeneration = (userId, targetId) => new Promise(r => {
  const today = getTodayString();
  db.get("SELECT count FROM csn_daily_generations WHERE user_id=? AND target_id=? AND date=?", 
    [userId, targetId, today], (_, row) => r(row ? row.count : 0));
});

const incrementDailyGeneration = (userId, targetId) => new Promise(r => {
  const today = getTodayString();
  db.run(`INSERT INTO csn_daily_generations (user_id, target_id, date, count) VALUES (?,?,?,1)
          ON CONFLICT(user_id, target_id, date) DO UPDATE SET count=count+1`,
    [userId, targetId, today], r);
});

const pendingCSN = new Map();

const validateObfuscatedFile = (obfPath, sourcePath) => {
  try {
    if (!fs.existsSync(obfPath)) {
      return { valid: false, reason: "File tidak ditemukan", ratio: 0 };
    }

    const obfStats = fs.statSync(obfPath);
    const sourceStats = fs.statSync(sourcePath);
    
    const obfSize = obfStats.size;
    const sourceSize = sourceStats.size;
    
    if (obfSize < MIN_OBF_BYTES) {
      return { 
        valid: false, 
        reason: `File terlalu kecil (${obfSize} bytes), minimum ${MIN_OBF_BYTES} bytes`, 
        ratio: 0 
      };
    }
    
    const ratio = obfSize / sourceSize;
    
    if (ratio < MIN_OBF_RATIO) {
      return { 
        valid: false, 
        reason: `File kemungkinan mentahan (ratio ${ratio.toFixed(2)}x, minimum ${MIN_OBF_RATIO}x)`, 
        ratio: ratio 
      };
    }
    
    const content = fs.readFileSync(obfPath, 'utf8').slice(0, 1000);
    const obfMarkers = [
      'loadstring', 'decode', 'encrypt', 'obfuscate',
      'byte', 'char', 'string.reverse', 'string.gsub',
      'math.random', 'os.time', 'pcall', 'xpcall'
    ];
    
    const hasObfMarker = obfMarkers.some(marker => content.includes(marker));
    
    if (!hasObfMarker && ratio < 2.0) {
      return { 
        valid: false, 
        reason: "Tidak terdeteksi pattern obfuscation", 
        ratio: ratio 
      };
    }
    
    return { 
      valid: true, 
      reason: "File valid", 
      ratio: ratio,
      size: obfSize 
    };
    
  } catch (err) {
    return { valid: false, reason: `Error validasi: ${err.message}`, ratio: 0 };
  }
};

const runObfuscation = (inputPath) => {
  return new Promise((resolve, reject) => {
    const cliPath = path.join(__dirname, "cli.lua");
    const outputFile = path.join(USER_OBF_DIR, "tempfile.lua");
    if (fs.existsSync(outputFile)) fs.unlinkSync(outputFile);

    const child = spawn("lua", [cliPath, inputPath], { cwd: __dirname });
    
    let stdout = "";
    let stderr = "";
    
    child.stdout.on('data', (data) => stdout += data);
    child.stderr.on('data', (data) => stderr += data);
    
    child.on('close', (code) => {
      if (fs.existsSync(outputFile)) {
        resolve({ 
          outputPath: outputFile, 
          exitCode: code,
          stdout,
          stderr 
        });
      } else {
        reject(new Error(`Obfuscation failed: ${stderr || stdout || "Unknown error"}`));
      }
    });
  });
};

bot.command("csn", async (ctx) => {
  const isPrem = await isPremium3User(ctx.from.id);
  if (!isPrem) return ctx.reply("❌ Butuh Premium 3.");

  const uid = ctx.from.id;
  const token = await getAvailableToken(uid);
  const usage = await checkCsnUsage(uid);

  const args = ctx.message.text.split(" ").slice(1);
  const targetId = args[0];
  if (!targetId || isNaN(targetId)) return ctx.reply("Usage: /csn <target_user_id>");

  const dailyCount = await getDailyGeneration(uid, targetId);
  const isFreeRegenerate = dailyCount > 0;

  const sessionId = generateRandomString(6);
  pendingCSN.set(sessionId, { targetId, uid, isFreeRegenerate, dailyCount });

  let headerMsg = `🎰 <b>CSN GENERATOR – PILIH MODE</b>\n\n`;
  if (isFreeRegenerate) {
    headerMsg += `♻️ <b>FREE REGENERATE HARI INI</b>\n`;
    headerMsg += `👤 Target ID : <code>${targetId}</code> (ke-${dailyCount + 1}x)\n`;
  } else {
    headerMsg += `👤 Target ID : <code>${targetId}</code>\n`;
    headerMsg += `📊 Usage     : ${usage}/2\n`;
    headerMsg += `🎟️ Token     : ${token}\n`;
  }
  headerMsg += `\nPilih mode yang kamu mau:`;

  try {
    await ctx.reply(headerMsg, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "📦 2 File (Script + Loader)", callback_data: `m1_${sessionId}` }],
          [{ text: "⚡ 1 File (All-in-One)", callback_data: `m2_${sessionId}` }]
        ]
      }
    });
  } catch (err) {
    console.error(`[CSN] Error:`, err);
    ctx.reply(`❌ Error: ${err.message}`);
  }
});

bot.action(/^m1_(\w{6})$/, async (ctx) => {
  const sessionId = ctx.match[1];
  const data = pendingCSN.get(sessionId);
  if (!data) return ctx.answerCbQuery("❌ Session expired").catch(() => {});

  pendingCSN.delete(sessionId);
  await ctx.answerCbQuery("✅ Mode 2 File dipilih").catch(() => {});
  await generateCSN(ctx, data.targetId, data.uid, false, data.isFreeRegenerate);
});

bot.action(/^m2_(\w{6})$/, async (ctx) => {
  const sessionId = ctx.match[1];
  const data = pendingCSN.get(sessionId);
  if (!data) return ctx.answerCbQuery("❌ Session expired").catch(() => {});

  pendingCSN.delete(sessionId);
  await ctx.answerCbQuery("✅ Mode Single File dipilih").catch(() => {});
  await generateCSN(ctx, data.targetId, data.uid, true, data.isFreeRegenerate);
});

const generateCSN = async (ctx, targetId, uid, isSingle, isFreeRegenerate = false) => {
  const processing = await ctx.reply("🔄 Sedang membuat CSN...");

  const rand = generateRandomString(2);
  const mainName = `${targetId}_${rand}_CasinoWangyV9.4.lua`;
  const loaderName = `loader_${targetId}_${rand}_CasinoWangyV9.4.lua`;

  const sourcePath = path.join(__dirname, "csn_source.lua");
  let content = fs.readFileSync(sourcePath, "utf8");
  content = content.replace(/local userids = ".*?"/, `local userids = "${targetId}"`);

  const tempPath = path.join(TEMP_CSN_DIR, `temp_${mainName}`);
  fs.writeFileSync(tempPath, content);

  const finalPath = path.join(TEMP_CSN_DIR, mainName);

  let obfResult = null;
  let isObfuscated = false;
  let validationResult = null;
  
  try {
    obfResult = await runObfuscation(tempPath);
    
    validationResult = validateObfuscatedFile(obfResult.outputPath, tempPath);
    
    if (validationResult.valid) {
      fs.copyFileSync(obfResult.outputPath, finalPath);
      isObfuscated = true;
      console.log(`[OBF] ✅ Valid: ${validationResult.ratio.toFixed(2)}x, ${validationResult.size} bytes`);
    } else {
      console.error(`[OBF] ❌ Invalid: ${validationResult.reason}`);
      
      if (fs.existsSync(obfResult.outputPath)) fs.unlinkSync(obfResult.outputPath);
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      
      await ctx.deleteMessage(processing.message_id).catch(() => {});
      
      return ctx.reply(
        `❌ <b>GAGAL MEMBUAT CSN</b>\n\n` +
        `⚠️ <b>Alasan:</b> ${validationResult.reason}\n\n` +
        `🔧 <b>Solusi:</b>\n` +
        `1. Coba lagi dengan /csn ${targetId}\n` +
        `2. Atau hubungi owner @ivynnio untuk cek cli.lua\n\n` +
        `💡 File mentahan tidak dikirim untuk keamanan.`,
        { parse_mode: "HTML" }
      );
    }
    
    if (fs.existsSync(obfResult.outputPath)) fs.unlinkSync(obfResult.outputPath);
    
  } catch (e) {
    console.error(`[OBF] ❌ Crash:`, e.message);
    
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    
    await ctx.deleteMessage(processing.message_id).catch(() => {});
    
    return ctx.reply(
      `❌ <b>OBFUSCATION ERROR</b>\n\n` +
      `⚠️ cli.lua tidak berjalan dengan baik\n` +
      `🔧 Error: ${e.message}\n\n` +
      `Silakan hubungi owner untuk fix.`,
      { parse_mode: "HTML" }
    );
  }

  await ctx.deleteMessage(processing.message_id).catch(() => {});

  if (isSingle) {
    const loaderSrc = path.join(__dirname, "loader.lua");
    let loaderConfig = "";
    
    if (fs.existsSync(loaderSrc)) {
      const loaderContent = fs.readFileSync(loaderSrc, "utf8");
      const configMatch = loaderContent.match(/(--\s*\[.*?--\s*sc\s*=\s*".*?")/s);
      if (configMatch) {
        loaderConfig = configMatch[1].replace(/sc\s*=\s*".*?"/, `sc = "${mainName}"`);
      } else {
        loaderConfig = `-- /vhelp for tutorial\n\n-- [ MAIN CONFIG ] --\nmode = "rgt"\ndelay = 100\nrealFake = true\nsc = "${mainName}"\n\n-- [ RGT MODE ] --\nrmode = "punch"\nrstate = 17\nrhand = 3\n\n-- [ GTPS MODE ] --\npstate = -13\nphand = 18\n`;
      }
    }

    const scriptContent = fs.readFileSync(finalPath, "utf8");
    const mergedContent = loaderConfig + "\n\n-- [ OBFUSCATED SCRIPT ] --\n\n" + scriptContent;
    fs.writeFileSync(finalPath, mergedContent);

    await ctx.replyWithDocument(
      { source: fs.createReadStream(finalPath), filename: mainName },
      { caption: `⚡ SINGLE FILE MODE\n🎯 Target: ${targetId}\n${isFreeRegenerate ? '♻️ Free Regenerate' : '✅ Fresh Generate'}\n📦 Size: ${validationResult.size} bytes (${validationResult.ratio.toFixed(1)}x)\n\nFile ini sudah include loader config + script obfuscated. Langsung pakai!` }
    );

  } else {
    const loaderSrc = path.join(__dirname, "loader.lua");
    const loaderPath = path.join(TEMP_CSN_DIR, loaderName);
    let loaderCnt = fs.readFileSync(loaderSrc, "utf8");
    loaderCnt = loaderCnt.replace(/sc\s*=\s*".*?"/, `sc = "${mainName}"`);
    fs.writeFileSync(loaderPath, loaderCnt);

    await ctx.replyWithDocument(
      { source: fs.createReadStream(finalPath), filename: mainName }, 
      { caption: `📦 SCRIPT + LOADER\n📊 Size: ${validationResult.size} bytes (${validationResult.ratio.toFixed(1)}x)` }
    );
    await ctx.replyWithDocument(
      { source: fs.createReadStream(loaderPath), filename: loaderName }, 
      { caption: `🚀 Loader – Jalankan ini dulu` }
    );
  }

  const usage = await checkCsnUsage(uid);
  const dailyCount = await getDailyGeneration(uid, targetId);
  
  if (isFreeRegenerate) {
    await incrementDailyGeneration(uid, targetId);
    await ctx.reply(`✅ CSN BERHASIL! (FREE REGENERATE)\nTarget: ${targetId}\nGenerate ke-${dailyCount + 1} hari ini\nTidak pakai token/usage`);
  } else {
    if (usage < 2) await logCsnUsage(uid);
    else await useOneToken(uid);
    
    await incrementDailyGeneration(uid, targetId);
    const newToken = await getAvailableToken(uid);
    await ctx.reply(`✅ CSN BERHASIL!\nTarget: ${targetId}\nUsage: ${usage+1}/2\nTokens: ${newToken}\n\n💡 <b>Tips:</b> Generate lagi hari ini untuk target yang sama = GRATIS!`);
  }

  setTimeout(() => {
    [tempPath, finalPath].forEach(f => { if (f && fs.existsSync(f)) fs.unlinkSync(f); });
  }, 30000);
};

bot.command("csntokens", async (ctx) => ctx.reply(`🎟️ Tokens: ${await getAvailableToken(ctx.from.id)}`));
bot.command("csnstatus", async (ctx) => {
  const usage = await checkCsnUsage(ctx.from.id);
  const token = await getAvailableToken(ctx.from.id);
  ctx.reply(`📊 Status:\nWeekly: ${usage}/2\nTokens: ${token}\n\n💡 Generate ID yang sama dalam sehari = GRATIS!`);
});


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
  { command: "command", description: "List command categories" },
  { command: "allcommand", description: "List all commands" },
  { command: "check", description: "Check your account info" },
  { command: "bot", description: "Bot information" },
  { command: "csntokens", description: "Check your CSN tokens" },
  { command: "csnstatus", description: "Check CSN usage status" },
  { command: "lua", description: "Execute Lua code (reply to .lua file)" },
  { command: "buy", description: "Premium purchase info" },
  { command: "filters", description: "View all filters" },
  { command: "steamunlocker", description: "Access Steam Unlocker (Premium 2)" },
  { command: "obfus", description: "Obfuscate a Lua file (Premium 1)" },
  { command: "csn", description: "Generate CSN files (Premium 3)" },
  { command: "broadcast", description: "Send message to all users (Owner)" },
  { command: "steamtools", description: "Redirect to Steam Unlocker" },
  { command: "filter", description: "Add a filter (Owner)" },
  { command: "unfilter", description: "Remove a filter (Owner)" },
  { command: "addprem1", description: "Add Premium 1 user (Owner)" },
  { command: "delprem1", description: "Remove Premium 1 user (Owner)" },
  { command: "addprem2", description: "Add Premium 2 user (Owner)" },
  { command: "delprem2", description: "Remove Premium 2 user (Owner)" },
  { command: "addprem3", description: "Add Premium 3 user (Owner)" },
  { command: "delprem3", description: "Remove Premium 3 user (Owner)" },
  { command: "delallprem", description: "Remove all premium users (Owner)" },
  { command: "listprem", description: "List all premium users (Owner)" },
  { command: "addtoken", description: "Add CSN tokens to a user (Owner)" },
  { command: "resettoken", description: "Reset CSN tokens for a user (Owner)" },
  { command: "resetalltoken", description: "Reset all CSN tokens (Owner)" },
  { command: "send", description: "Get database file (Owner)" },
  { command: "update", description: "Update database on GitHub (Owner)" },
  { command: "autobc", description: "Start hourly auto-broadcast (Owner)" },
  { command: "stopautobc", description: "Stop auto-broadcast (Owner)" },
  { command: "bcstatus", description: "Check auto-broadcast status (Owner)" },
  { command: "stats", description: "View bot statistics (Owner)" },
  { command: "listusers", description: "List all registered users (Owner)" },
  { command: "viewuser", description: "View detailed user information (Owner)" },
  { command: "deluser", description: "Delete a user and all their data (Owner)" },
  { command: "resetdb", description: "Clear ALL database data (Owner)" },
  { command: "addtokenall", description: "Add CSN tokens to all Premium 3 users (Owner)" },
  { command: "fixdb", description: "Fix/recreate missing database tables (Owner)" },
  { command: "resetweeklycsn", description: "Reset weekly CSN usage for all users (Owner)" },
]

bot.telegram
  .setMyCommands(commands)
  .then(() => console.log(chalk.green("Bot commands set successfully")))
  .catch((error) => console.error(chalk.red("Failed to set bot commands:", error)))

const processedMessages = new Set()

bot.use(async (ctx, next) => {
  const nowUnix = Math.floor(Date.now() / 1000)
  const messageTime = ctx.message?.date || 0
  const isOwner = ctx.from?.id === OWNER_USER_ID
  if (nowUnix - messageTime > 10 && !isOwner) {
    console.log(chalk.yellow(`⛔ Ignored old message from user ${ctx.from.id} (not owner)`))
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
      console.log(chalk.yellow("Message already processed, skipping:", key))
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
    const chatIdForDb = ctx.chat.id
    saveUserToDB({
      id: user.id,
      first_name: user.first_name || "N/A",
      last_name: user.last_name || "N/A",
      username: user.username || "N/A",
      status,
      message_time,
      chat_id: chatIdForDb,
    })
  } catch (error) {
    console.error(chalk.red("Middleware error:", error))
  }
  await next()
})

bot.command("start", async (ctx) => {
  try {
    const username = ctx.from.username || ctx.from.first_name || "there"
    const welcomeMessage = `👋 Hi @${username}!\nWelcome to Ivynnio Bot! 🤖\nTo see the list of available commands, type /command.\n\n📌 <b>Quick Commands:</b>\n• /check - View your user information\n• /bot - Bot information\n• /command - List available commands\n• /SteamUnlocker - Steam Unlocker Tools\n\nJoin our channels:\n• @IvynnioScript\n• @ivynnio\n\nNeed premium access? Use /buy to learn more.`
    await ctx.replyWithHTML(welcomeMessage, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /start command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /start command reply: ${error.message}`));
  }
})

bot.command("bot", async (ctx) => {
  try {
    const uptime = getBotUptime()
    await ctx.reply(
      `🤖 Bot Status: Online\n⏱️ Uptime: ${uptime}\n👤 Owner: ${OwnerName}\n\n📢 Join Our Channels:\n@IvynnioScript\n@ivynnio`,
      { reply_to_message_id: ctx.message.message_id, parse_mode: "HTML" },
    ).catch(error => console.error(chalk.red(`Failed to reply in /bot command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /bot command reply: ${error.message}`));
  }
})

const resolveTargetUserId = async (ctx, args) => {
  let targetId = null;
  let targetUsername = null;
  if (ctx.message.reply_to_message && ctx.message.reply_to_message.from) {
    targetId = ctx.message.reply_to_message.from.id;
  } else if (args.length > 0) {
    const arg = args[0];
    if (/^\d+$/.test(arg)) {
      targetId = Number.parseInt(arg);
    } else if (arg.startsWith('@')) {
      targetUsername = arg.substring(1);
    } else {
      targetUsername = arg;
    }
  } else {
    targetId = ctx.from.id;
  }
  if (targetUsername) {
    return new Promise((resolve, reject) => {
      db.get("SELECT user_id FROM users WHERE username = ? ORDER BY message_time DESC LIMIT 1", [targetUsername], (err, row) => {
        if (err) {
          console.error(chalk.red(`Error finding user by username ${targetUsername}:`, err.message));
          reject(err);
        } else if (row) {
          resolve(row.user_id);
        } else {
          resolve(null);
        }
      });
    });
  }
  return targetId;
};

bot.command("qris", async (ctx) => {
  try {
    const qrisPath = path.join(__dirname, "qris.png");
    if (!fs.existsSync(qrisPath)) {
      return ctx.reply("❌ QRIS image not found. Please contact the owner.");
    }
    await ctx.replyWithPhoto({ source: qrisPath }, {
      caption: "📌 Scan this QRIS to make a payment.",
      reply_to_message_id: ctx.message.message_id
    });
  } catch (error) {
    console.error("Error in /qris command:", error);
    ctx.reply("❌ Failed to send QRIS image.");
  }
});


bot.command("check", async (ctx) => {
  try {
    const args = ctx.message.text.split(" ").slice(1);
    const targetUserId = await resolveTargetUserId(ctx, args);
    if (!targetUserId) {
      return ctx.reply("User not found. Please provide a user ID, username, or reply to a user's message.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /check: ${error.message}`)));
    }
    await ctx.reply("Fetching information...", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /check: ${error.message}`)));
    const userData = await getUserFullData(targetUserId);
    if (!userData) {
      return ctx.reply(`User data with ID <code>${targetUserId}</code> not found in the database.`, { reply_to_message_id: ctx.message.message_id, parse_mode: "HTML" }).catch(error => console.error(chalk.red(`Failed to reply in /check: ${error.message}`)));
    }
    const userInfo = `📱 <b>User Information</b>
👤 <b>Basic Info:</b>
• ID: <code>${userData.user_id}</code>
• Name: ${userData.first_name} ${userData.last_name || ""}
• Username: ${userData.username ? "@" + userData.username : "N/A"}
📊 <b>Status:</b>
• Chat Type: ${userData.status_role}
• Premium 1 (Obfuscation): ${userData.is_premium1 ? "✅ Yes" : "❌ No"}
• Premium 2 (Steam Unlocker): ${userData.is_premium2 ? "✅ Yes" : "❌ No"}
• Premium 3 (CSN): ${userData.is_premium3 ? "✅ Yes" : "❌ No"}
• CSN Tokens: ${userData.csn_tokens}
• Last Active: ${userData.message_time}
${!userData.is_premium1 && !userData.is_premium2 && !userData.is_premium3 ? "\n💡 <i>Tip:</i> Use /buy to get premium access." : ""}
    `.trim();

    try {
      const photos = await ctx.telegram.getUserProfilePhotos(targetUserId);
      if (photos && photos.total_count > 0) {
        const profilePhoto = photos.photos[0][0].file_id;
        await ctx.replyWithPhoto(profilePhoto, {
          reply_to_message_id: ctx.message.message_id,
          caption: userInfo,
          parse_mode: "HTML",
        }).catch(error => console.error(chalk.red(`Failed to send photo in /check: ${error.message}`)));
      } else {
        await ctx.replyWithHTML(userInfo, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to send HTML reply in /check fallback: ${error.message}`)));
      }
    } catch (err) {
      console.error(chalk.red("Error fetching profile photo or sending HTML reply:", err.message));
      await ctx.replyWithHTML(userInfo, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to send HTML reply in /check fallback: ${error.message}`)));
    }
  } catch (error) {
    console.error(chalk.red("Check command error:", error));
    ctx.reply("An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to send error message in /check: ${error.message}`)));
  }
});

bot.command("command", (ctx) => {
  try {
    const commandList = `📋 <b>Available Command Categories:</b>\n- /usercommands - Commands for all users\n- /premiumcommands - Commands for premium users\n- /ownercommands - Commands for bot owner\n- /allcommands - List all commands`
    ctx.replyWithHTML(commandList, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /command command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /command command reply: ${error.message}`));
  }
})

bot.command("usercommands", (ctx) => {
  try {
    const commandList = `👤 <b>User Commands:</b>
- /start - Start the bot
- /check - Check your user information
- /lua - Execute Lua code (reply to a .lua file)
- /bot - Show bot information
- /filters - View all available filters
- /command - Show command categories
- /buy - Get information about premium access
- /csntokens - Check your CSN tokens
- /csnstatus - Check CSN usage status`
    ctx.replyWithHTML(commandList, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /usercommands command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /usercommands command reply: ${error.message}`));
  }
})

bot.command("premiumcommands", (ctx) => {
  try {
    const commandList = `⭐ <b>Premium Commands:</b>
- /obfus - Obfuscate Lua code (Premium 1 only, reply to a .lua file)
- /steamunlocker - Access Steam Unlocker tool (Premium 2 only)
- /csn - Generate CSN files (Premium 3 only)`
    ctx.replyWithHTML(commandList, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /premiumcommands command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /premiumcommands command reply: ${error.message}`));
  }
})

bot.command("ownercommands", (ctx) => {
  try {
    const commandList = `👑 <b>Owner Commands:</b>
- /bc - Send a message to all users
- /send - Get database file
- /update - Update database on GitHub
- /filter - Add a filter
- /unfilter - Remove a filter
- /addprem1 - Add Premium 1
- /delprem1 - Remove Premium 1
- /addprem2 - Add Premium 2
- /delprem2 - Remove Premium 2
- /addprem3 - Add Premium 3
- /delprem3 - Remove Premium 3
- /delallprem - Remove all premium users
- /listprem - List all premium users
- /addtoken - Add CSN tokens to a user
- /resettoken - Reset CSN tokens for a user
- /resetalltoken - Reset all CSN tokens
- /autobc - Start hourly auto-broadcast
- /stopautobc - Stop auto-broadcast
- /bcstatus - Check auto-broadcast status
- /stats - View bot statistics
- /listusers - List all registered users
- /viewuser - View detailed user information
- /deluser - Delete a user and all their data
- /resetdb - Clear ALL database data (except CSN tokens)
- /addtokenall - Add CSN tokens to all Premium 3 users
- /fixdb - Fix/recreate missing database tables
- /resetweeklycsn - Reset weekly CSN usage for all users`
    ctx.replyWithHTML(commandList, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /ownercommands command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /ownercommands command reply: ${error.message}`));
  }
})

bot.command("allcommands", (ctx) => {
  try {
    const commandList = `📋 <b>All Available Commands:</b>

👤 <b>User Commands:</b>
- /start - Start the bot
- /check - Check your user information
- /lua - Execute Lua code (reply to a .lua file)
- /bot - Show bot information
- /filters - View all available filters
- /command - Show command categories
- /buy - Get information about premium access
- /csntokens - Check your CSN tokens
- /csnstatus - Check CSN usage status

⭐ <b>Premium Commands:</b>
- /obfus - Obfuscate Lua code (Premium 1 only, reply to a .lua file)
- /steamunlocker - Access Steam Unlocker tool (Premium 2 only)
- /csn - Generate CSN files (Premium 3 only)

👑 <b>Owner Commands:</b>
- /bc - Send a message to all users
- /send - Get database file
- /update - Update database on GitHub
- /filter - Add a filter
- /unfilter - Remove a filter
- /addprem1 - Add Premium 1
- /delprem1 - Remove Premium 1
- /addprem2 - Add Premium 2
- /delprem2 - Remove Premium 2
- /addprem3 - Add Premium 3
- /delprem3 - Remove Premium 3
- /delallprem - Remove all premium users
- /listprem - List all premium users
- /addtoken - Add CSN tokens to a user
- /resettoken - Reset CSN tokens for a user
- /resetalltoken - Reset all CSN tokens
- /autobc - Start hourly auto-broadcast
- /stopautobc - Stop auto-broadcast
- /bcstatus - Check auto-broadcast status
- /stats - View bot statistics
- /listusers - List all registered users
- /viewuser - View detailed user information
- /deluser - Delete a user and all their data
- /resetdb - Clear ALL database data (except CSN tokens)
- /addtokenall - Add CSN tokens to all Premium 3 users
- /fixdb - Fix/recreate missing database tables
- /resetweeklycsn - Reset weekly CSN usage for all users`
    ctx.replyWithHTML(commandList, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /allcommands command: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /allcommands command reply: ${error.message}`));
  }
})

bot.command("csntokens", async (ctx) => {
  try {
    const args = ctx.message.text.split(" ").slice(1)
    let targetId = ctx.from.id

    if (args.length > 0) {
      if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply("❌ You are not authorized to check other user's tokens.").catch(error => console.error(chalk.red(`Failed to reply in /csntokens: ${error.message}`)));
      }
      const resolvedId = await resolveTargetUserId(ctx, args);
      if (!resolvedId) {
        return ctx.reply("User not found. Please provide a user ID, username, or reply to a user's message.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /csntokens: ${error.message}`)));
      }
      targetId = resolvedId;
    }

    const tokenCount = await getAvailableToken(targetId)
    const message =
      targetId === ctx.from.id
        ? `🎟️ You have ${tokenCount} CSN token(s) available.`
        : `🎟️ User ID ${targetId} has ${tokenCount} CSN token(s).`
    return ctx.reply(message, {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /csntokens: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red("Error checking token:", error))
    return ctx.reply("❌ Failed to check token.").catch(error => console.error(chalk.red(`Failed to reply in /csntokens: ${error.message}`)));
  }
})

bot.command("csnstatus", async (ctx) => {
  try {
    const userId = ctx.from.id
    const usageCount = await checkCsnUsage(userId)
    const availableToken = await getAvailableToken(userId)
    const remainingUses = Math.max(2 - usageCount, 0)
    let statusMsg = `📊 CSN Usage Status:\n\n`
    statusMsg += `📅 Weekly Use: ${usageCount}/2\n`
    statusMsg += `🎟️ Extra Token: ${availableToken}\n`
    statusMsg += `<i>Limit: 2 CSN per 7 days</i>\n\n`
    if (usageCount < 2 || availableToken > 0) {
      statusMsg += "✅ You can still use /csn command!"
    } else {
      statusMsg += "❌ Usage limit reached. Please wait until next week or buy extra token."
    }
    await ctx.reply(statusMsg, {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "HTML",
    }).catch(error => console.error(chalk.red(`Failed to reply in /csnstatus: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red("CSN status check error:", error))
    ctx.reply("❌ Failed to check CSN usage status. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /csnstatus: ${error.message}`)));
  }
})

bot.command("lua", async (ctx) => {
  try {
    const replyMessage = ctx.message.reply_to_message
    if (!replyMessage || !replyMessage.document) {
      return ctx.reply("Please reply to a Lua (.lua) file to execute the code.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
    }
    const fileId = replyMessage.document.file_id
    const filenamed = replyMessage.document.file_name
    if (!filenamed.endsWith(".lua")) {
      return ctx.reply("Only .lua files are supported.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
    }
    await ctx.reply("Processing Lua file...", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
    const fileLink = await ctx.telegram.getFileLink(fileId)
    console.log(chalk.blue("File Link:", fileLink))
    const luaCode = (await axios.get(fileLink)).data
    if (containsDangerousOperations(luaCode)) {
      await reportLuaCode(fileId, ctx, filenamed)
      return ctx.reply("⚠️ The Lua code contains dangerous operations. The file has been reported to the Owner.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
    }
    const result = await executeLua(luaCode, ctx, filenamed)
    ctx.reply(`✅ Lua Execution Result:\n\`\`\`\n${result}\n\`\`\``, {
      parse_mode: "Markdown",
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red("Lua execution error:", error))
    if (error === "Lua script execution was terminated due to timeout.") {
      ctx.reply("⏱️ The Lua script execution was terminated due to timeout. The file has been reported to the Owner.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
    } else {
      ctx.reply(
        "❌ Failed to process Lua file. Make sure the code has no errors and doesn't contain dangerous operations.",
        { reply_to_message_id: ctx.message.message_id },
      ).catch(error => console.error(chalk.red(`Failed to reply in /lua: ${error.message}`)));
    }
  }
})

bot.command("buy", async (ctx) => {
  try {
    console.log(chalk.blue(`/buy command received from ${ctx.from.id}`))
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"
    const firstName = ctx.from.first_name || "User"
    console.log(chalk.blue(`Checking premium status for user ${userId}`))
    const userData = await getUserFullData(userId).catch((err) => {
      console.error(chalk.red("Error fetching user full data:", err))
      throw new Error("Failed to fetch user premium status")
    })
    let message = `👋 Hello ${firstName}!\n\n`
    const inactiveTiers = []
    message += "📊 <b>Your Premium Status:</b>\n"
    if (userData.is_premium1) {
      message += "• Premium 1 (Obfuscation): ✅ Active\n"
    } else {
      message += "• Premium 1 (Obfuscation): ❌ Inactive\n"
      inactiveTiers.push("Premium 1 (Obfuscation)")
    }
    if (userData.is_premium2) {
      message += "• Premium 2 (Steam Unlocker): ✅ Active\n"
    } else {
      message += "• Premium 2 (Steam Unlocker): ❌ Inactive\n"
      inactiveTiers.push("Premium 2 (Steam Unlocker)")
    }
    if (userData.is_premium3) {
      message += "• Premium 3 (CSN): ✅ Active\n"
    } else {
      message += "• Premium 3 (CSN): ❌ Inactive\n"
      inactiveTiers.push("Premium 3 (CSN)")
    }
    if (inactiveTiers.length > 0) {
      message += `\nTo get access to:\n`
      inactiveTiers.forEach((tier) => {
        message += `• <b>${tier}</b>\n`
      })
      message += `Please contact ${OwnerName} to make a purchase.`
    } else {
      message += "\n🎉 Congratulations! You already have all premium access. Enjoy your benefits!"
    }
    message += `\n\nJoin our channels:\n• @IvynnioScript\n• @ivynnio`
    await ctx.replyWithHTML(message, {
      reply_to_message_id: ctx.message.message_id,
      disable_web_page_preview: true,
    }).catch(error => console.error(chalk.red(`Failed to reply in /buy: ${error.message}`)));
    if (inactiveTiers.length > 0) {
      console.log(chalk.blue("Notifying owner about purchase inquiry"))
      await bot.telegram
        .sendMessage(
          OWNER_USER_ID,
          `🛒 <b>Purchase Inquiry</b> 🛒\n👤 <b>User:</b> ${firstName}\n🆔 <b>ID:</b> <a href="tg://user?id=${userId}">${userId}</a>\n📛 <b>Username:</b> @${username}\n\nThis user is interested in purchasing premium access for:\n${inactiveTiers.map((o) => `• ${o}`).join("\n")}`,
          { parse_mode: "HTML" },
        )
        .catch((err) => console.error(chalk.red("Failed to notify owner:", err)))
    }
  } catch (err) {
    console.error(chalk.red("Error in /buy command:", err.stack || err))
    const errorMsg = `❌ An error occurred while processing your request. Please contact ${OwnerName} for assistance.`
    await ctx
      .reply(errorMsg, { reply_to_message_id: ctx.message.message_id })
      .catch((error) => console.error(chalk.red("Failed to send error message:", error)))
  }
})

bot.command("filters", async (ctx) => {
  try {
    db.all("SELECT * FROM filters", [], (err, rows) => {
      if (err) {
        console.error(chalk.red("Error retrieving filters:", err.message))
        return ctx.reply("Failed to fetch filters list.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /filters: ${error.message}`)));
      }
      if (rows.length === 0) {
        return ctx.reply("No filters registered.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /filters: ${error.message}`)));
      }
      let filtersList = `📋 <b>Available Filters:</b>\n`
      rows.forEach((row, index) => {
        filtersList += `${index + 1}. <b>${row.filter_text}</b>   ↪ ${row.response_text}\n`
      })
      ctx.replyWithHTML(filtersList, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /filters: ${error.message}`)));
    })
  } catch (err) {
    console.error(chalk.red("Error processing filters command:", err.message))
    ctx.reply("Failed to fetch filters list.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /filters: ${error.message}`)));
  }
})

bot.command("steamtools", async (ctx) => {
  try {
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"
    await ctx.reply(
      'Did you mean /steamunlocker? Click <a href="/steamunlocker">here</a> to use the correct command.',
      {
        parse_mode: "HTML",
        disable_web_page_preview: true,
      },
    ).catch(error => console.error(chalk.red(`Failed to reply in /steamtools: ${error.message}`)));
    console.log(chalk.blue(`User ${userId} attempted to use /steamtools and was redirected to /steamunlocker.`))
  } catch (err) {
    console.error(chalk.red("Failed to redirect user to /steamunlocker:", err.message))
    ctx.reply("❌ An error occurred. Please try again later.").catch(error => console.error(chalk.red(`Failed to reply in /steamtools: ${error.message}`)));
  }
})



bot.command("obfus", async (ctx) => {
  try {
    if (ctx.chat.type !== "private") {
      return ctx.reply("This command can only be used in private chat.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
    }
    const isPremium1 = await isPremium1User(ctx.from.id) // Check Premium 1
    if (!isPremium1) {
      return ctx.reply(`You do not have permission to use this command. This feature requires Premium 1 access.`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
    }
    if (!ctx.message.reply_to_message || !ctx.message.reply_to_message.document) {
      return ctx.reply("Please reply to a Lua file with the /obfus command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
    }
    const fileId = ctx.message.reply_to_message.document.file_id
    const fileName = ctx.message.reply_to_message.document.file_name
    if (!fileName.endsWith(".lua")) {
      return ctx.reply("Only .lua files are supported for obfuscation.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
    }
    await ctx.reply("Processing obfuscation request...", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
    const userId = ctx.from.id
    const username = ctx.from.username || "unknown"
    const firstName = ctx.from.first_name || "N/A"
    const lastName = ctx.from.last_name || "N/A"
    db.get(`SELECT * FROM users WHERE user_id = ?`, [userId], async (err, row) => {
      if (err) {
        console.error(chalk.red("Error retrieving user:", err.message))
        return ctx.reply("Error retrieving user data.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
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
            console.error(chalk.red("Error during obfuscation:", err || stderr))
            return ctx.reply(
              `Failed to obfuscate the file.\nMake sure the file contains valid Lua code without errors. The file must contain pure source code, not already obfuscated code.`,
              { reply_to_message_id: ctx.message.message_id },
            ).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
          }
          const obfuscatedFilePath = path.join(__dirname, "USER_OBF", "tempfile.lua")
          if (!fs.existsSync(obfuscatedFilePath)) {
            return ctx.reply("Obfuscation failed: Output file not found.", {
              reply_to_message_id: ctx.message.message_id,
            }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
          }
          await ctx
            .replyWithDocument({
              source: fs.createReadStream(obfuscatedFilePath),
              filename: `Obfuscated_${sanitizedFileName}`,
            })
            .catch((sendErr) => {
              console.error(chalk.red("Error sending obfuscated file:", sendErr))
              ctx.reply("Failed to send the obfuscated file.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
            })
          try {
            await bot.telegram.sendMessage(OWNER_USER_ID, `Lua file from @${username}\nUser Info:\n${userInfo}`)
              .catch(error => console.error(chalk.red(`Failed to send message to owner: ${error.message}`)));
            await bot.telegram.sendDocument(OWNER_USER_ID, {
              source: fs.createReadStream(tempFilePath),
              filename: fileName,
            }).catch(error => console.error(chalk.red(`Failed to send document to owner: ${error.message}`)));
            console.log(chalk.cyan("File and user info sent to bot owner."))
          } catch (ownerErr) {
            console.error(chalk.red("Error sending file or user info to bot owner:", ownerErr))
          }
          fs.unlinkSync(tempFilePath)
          console.log(chalk.yellow("Temporary file deleted."))
        })
      } catch (err) {
        console.error(chalk.red("Error processing obfuscation command:", err.message))
        ctx.reply("Failed to process the Lua file.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
      }
    })
  } catch (error) {
    console.error(chalk.red("Obfuscation command error:", error))
    ctx.reply("An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /obfus: ${error.message}`)));
  }
})



bot.command("steamunlocker", async (ctx) => {
  try {
    const userId = ctx.from.id
    const username = ctx.from.username || "Unknown"
    const isPremium2 = await isPremium2User(userId) // Check Premium 2
    // Log to owner
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `🔍 <b>Access Attempt for /steamunlocker</b> 🔍
👤 <b>User:</b> ${username}
🆔 <b>User ID:</b> <a href="tg://user?id=${userId}">${userId}</a>
🔑 <b>Premium User:</b> ${isPremium2 ? "Yes" : "No"}
This user attempted to access /steamunlocker.`,
      { parse_mode: "HTML" }
    ).catch(error => console.error(chalk.red(`Failed to send message to owner: ${error.message}`)));
    if (!isPremium2) {
      await ctx.reply(
        `❌ <b>Access Denied!</b> You are not a premium user.

Unlock the <b>Steam Unlocker</b> now — 
just message <b>${OwnerName}</b> to get started!` +
`━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💎 <b> Premium Access — $15</b> 💎
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅Add games to your library instantly
✅Built-in Online Fix (no manual patching!)
✅All DLCs unlocked
✅Achievement support
✅Free automatic updates — forever
✅Cloud Save support
✅Play games with Denuvo protection
(100+ Deanuvo Games)

+✅Invite 2 friend to use Steam Unlocker — FREE 
(get 3 id access to steamU app)

✅ Play online together with your invited friend
🔥<b>LIFETIME ACCESS</b>🔥
━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
        {
          parse_mode: "HTML",
          reply_to_message_id: ctx.message.message_id,
          reply_markup: {
            inline_keyboard: [
              [{ text: "💰 BUY TOOLS", url: `https://t.me/${OwnerName.replace("@", "")}` }],
              [{ text: "📢 JOIN STEAM UNLOCKER CHANNEL", url: "https://t.me/STEAM_UNLOCKER" }],
            ],
          },
        }
      ).catch(error => console.error(chalk.red(`Failed to reply in /steamunlocker: ${error.message}`)));
      return;
    }
    // Send file to premium user
    await ctx.replyWithDocument(
      { source: "SteamU.exe" },
      { caption: "🔑 Here is your <b>Steam Unlocker Tools</b>", parse_mode: "HTML" }
    ).catch(error => console.error(chalk.red(`Failed to send document in /steamunlocker: ${error.message}`)));
    console.log(chalk.green(`File SteamU.exe successfully sent to premium user ${userId}.`));
    // Log to owner
    await bot.telegram.sendMessage(
      OWNER_USER_ID,
      `✅ <b>Premium Access Granted</b> ✅
👤 <b>User:</b> ${username}
🆔 <b>User ID:</b> <a href="tg://user?id=${userId}">${userId}</a>
This user successfully accessed /steamunlocker.`,
      { parse_mode: "HTML" }
    ).catch(error => console.error(chalk.red(`Failed to send message to owner: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("Failed to send SteamU.exe:", err.message));
    ctx.reply(`❌ Failed to send <b>Steam Unlocker.exe</b>. Please try again later or contact ${OwnerName}.`, {
      parse_mode: "HTML",
    }).catch(error => console.error(chalk.red(`Failed to reply in /steamunlocker: ${error.message}`)));
  }
})

bot.command("resettoken", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("❌ You are not authorized to use this command.").catch(error => console.error(chalk.red(`Failed to reply in /resettoken: ${error.message}`)));
    }
    const args = ctx.message.text.split(" ").slice(1)
    const targetUserId = await resolveTargetUserId(ctx, args); // Use resolveTargetUserId

    if (!targetUserId) {
      return ctx.reply("User not found. Please provide a user ID, username, or reply to a user's message.\nUsage: /resettoken <user_id|@username|reply>", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /resettoken: ${error.message}`)));
    }

    db.run("UPDATE csn_tokens SET token_count = 0 WHERE user_id = ?", [targetUserId], function (err) {
      if (err) {
        console.error(chalk.red("Reset token error:", err))
        return ctx.reply("❌ Failed to reset token.").catch(error => console.error(chalk.red(`Failed to reply in /resettoken: ${error.message}`)));
      }
      if (this.changes === 0) {
        return ctx.reply(`⚠️ User ID ${targetUserId} does not have CSN tokens recorded or already has 0.`, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /resettoken: ${error.message}`)));
      }
      ctx.reply(`✅ Token for user ID ${targetUserId} has been reset to 0.`).catch(error => console.error(chalk.red(`Failed to reply in /resettoken: ${error.message}`)));
    })
  } catch (error) {
    console.error(chalk.red(`Error in /resettoken command: ${error.message}`));
    ctx.reply("❌ An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /resettoken: ${error.message}`)));
  }
})

bot.command("resetalltoken", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("❌ You are not authorized to use this command.").catch(error => console.error(chalk.red(`Failed to reply in /resetalltoken: ${error.message}`)));
    }
    await resetAllCsnTokens(0) // Reset to 0 for this command
    ctx.reply("✅ All CSN tokens have been reset successfully.").catch(error => console.error(chalk.red(`Failed to reply in /resetalltoken: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("Reset all tokens error:", err))
    ctx.reply("❌ Failed to reset all tokens.").catch(error => console.error(chalk.red(`Failed to reply in /resetalltoken: ${error.message}`)));
  }
})

bot.command("addtoken", async (ctx) => {
  try {
    const senderId = ctx.from.id
    if (senderId !== OWNER_USER_ID) {
      return ctx.reply("❌ You are not authorized to use this command.").catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
    }

    const args = ctx.message.text.split(" ").slice(1)
    const target = args[0] // Can be user ID, username, or "all"
    const jumlahToken = args[1] // Amount of tokens

    if (!target || !jumlahToken || isNaN(jumlahToken) || Number.parseInt(jumlahToken) <= 0) {
      return ctx.reply("Usage:\n/addtoken <user_id|@username|reply> <amount>\n/addtoken all <amount>").catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
    }

    const jumlah = Number.parseInt(jumlahToken)

    if (target.toLowerCase() === "all") {
      db.all("SELECT user_id FROM premium3_users", [], (err, rows) => {
        if (err) {
          console.error(chalk.red("Error fetching premium3 users for addtoken all:", err))
          return ctx.reply("❌ Failed to fetch Premium 3 users for bulk token addition.").catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
        }
        if (rows.length === 0) {
          return ctx.reply("⚠️ No Premium 3 users found to add tokens to.").catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
        }
        let successCount = 0;
        let failedCount = 0;
        rows.forEach((row) => {
          db.run(
            `INSERT INTO csn_tokens (user_id, token_count) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET token_count = token_count + excluded.token_count`,
            [row.user_id, jumlah], // Corrected: row.user_id instead of row.user.id
            function (err) {
              if (err) {
                console.error(chalk.red(`Failed to add token to user ${row.user_id}:`, err.message))
                failedCount++;
              } else {
                successCount++;
              }
            },
          )
        })
        ctx.reply(`✅ Added ${jumlah} token(s) to ${successCount} Premium 3 users. Failed for ${failedCount} users.`).catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
      })
      return
    }

    // Single user case: use resolveTargetUserId
    const targetUserId = await resolveTargetUserId(ctx, [target]); // Pass target as an array for resolveTargetUserId
    if (!targetUserId) {
      return ctx.reply("User not found. Please provide a valid user ID, username, or reply to a user's message.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
    }

    db.run(
      `INSERT INTO csn_tokens (user_id, token_count) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET token_count = token_count + excluded.token_count`,
      [targetUserId, jumlah],
      (err) => {
        if (err) {
          console.error(chalk.red("Error adding token:", err))
          return ctx.reply("❌ Failed to add token.").catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
        }
        ctx.reply(`✅ Added ${jumlah} token(s) to user ID ${targetUserId}.`).catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
      },
    )
  } catch (error) {
    console.error(chalk.red(`Error in /addtoken command: ${error.message}`));
    ctx.reply("❌ An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /addtoken: ${error.message}`)));
  }
})

bot.command("update", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("You are not authorized to use this command.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /update: ${error.message}`)));
    }
    await ctx.reply("Updating database on GitHub, please wait...", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /update: ${error.message}`)));
    const success = await updateDatabaseOnGitHub()
    if (success) {
      ctx.reply("✅ Database successfully updated on GitHub!", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /update: ${error.message}`)));
    } else {
      ctx.reply("❌ Failed to update database on GitHub. Check logs for details.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /update: ${error.message}`)));
    }
  } catch (error) {
    console.error(chalk.red("Update command error:", error))
    ctx.reply(`❌ Error: ${error.message}`, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /update: ${error.message}`)));
  }
})

bot.command("send", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /send: ${error.message}`)));
    }
    const users = await getAllUsers()
    if (users.length === 0) {
      return ctx.reply("No data available.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /send: ${error.message}`)));
    }
    const dbFilePath = path.join(__dirname, DATABASE_FILE)
    if (!fs.existsSync(dbFilePath)) {
      return ctx.reply("Database file does not exist.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /send: ${error.message}`)));
    }
    await ctx.reply("Preparing database file for sending...", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /send: ${error.message}`)));
    await bot.telegram.sendDocument(OWNER_USER_ID, {
      source: fs.createReadStream(dbFilePath),
      filename: "user_data.db",
    }).catch(error => console.error(chalk.red(`Failed to send document to owner: ${error.message}`)));
    console.log(chalk.green("Database sent successfully."))
    await ctx.reply("Database file sent successfully.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /send: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("Error sending data:", err.message))
    ctx.reply(`Failed to send file: ${err.message}`, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /send: ${error.message}`)));
  }
})

bot.command("filter", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /filter: ${error.message}`)));
    }
    const args = ctx.message.text.split(" ")
    if (args.length < 3) {
      return ctx.reply(`Please enter a valid filter and response.Example: /filter hello Hi there!`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /filter: ${error.message}`)));
    }
    const filterText = args[1].toLowerCase()
    const responseText = args.slice(2).join(" ")
    db.run(
      `INSERT OR REPLACE INTO filters (filter_text, response_text)VALUES (?, ?)`,
      [filterText, responseText],
      (err) => {
        if (err) {
          console.error(chalk.red("Error adding filter:", err.message))
          return ctx.reply("Failed to add filter.", {
            reply_to_message_id: ctx.message.message_id,
          }).catch(error => console.error(chalk.red(`Failed to reply in /filter: ${error.message}`)));
        }
        ctx.reply(`✅ Filter "<b>${filterText}</b>" added with response:"<b>${responseText}</b>"`, {
          reply_to_message_id: ctx.message.message_id,
          parse_mode: "HTML",
        }).catch(error => console.error(chalk.red(`Failed to reply in /filter: ${error.message}`)));
      },
    )
  } catch (err) {
    console.error(chalk.red("Error processing filter command:", err.message))
    ctx.reply("Failed to add filter.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /filter: ${error.message}`)));
  }
})

bot.command("unfilter", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
    }
    const args = ctx.message.text.split(" ").slice(1)
    const filterText = args.join(" ").toLowerCase()
    if (!filterText) {
      return ctx.reply(`Please enter the filter to remove.Example: /unfilter hello`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
    }
    db.get("SELECT * FROM filters WHERE filter_text = ?", [filterText], (err, row) => {
      if (err) {
        console.error(chalk.red("Error checking filter:", err.message))
        return ctx.reply("Database error while checking filter.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
      }
      if (!row) {
        return ctx.reply(`Filter "<b>${filterText}</b>" not found.`, {
          reply_to_message_id: ctx.message.message_id,
          parse_mode: "HTML",
        }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
      }
      db.run("DELETE FROM filters WHERE filter_text = ?", [filterText], (err) => {
        if (err) {
          console.error(chalk.red("Error deleting filter:", err.message))
          return ctx.reply("Failed to remove filter.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
        }
        ctx.reply(`✅ Filter "<b>${filterText}</b>" removed.`, {
          reply_to_message_id: ctx.message.message_id,
          parse_mode: "HTML",
        }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
      })
    })
  } catch (err) {
    console.error(chalk.red("Error processing unfilter command:", err.message))
    ctx.reply("Failed to remove filter.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /unfilter: ${error.message}`)));
  }
})

// Helper to manage premium status (add/delete for any tier)
const managePremiumStatus = async (ctx, premiumTableName, action, premiumTierName) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in managePremiumStatus (permission): ${error.message}`)));
    }

    const args = ctx.message.text.split(" ").slice(1);
    const target = args[0]; // Can be user ID, username, or "all"

    let userIdsToProcess = [];
    let replyMessage = "";

    if (target && target.toLowerCase() === "all") {
      let parsedGroupId = null;
      if (args.length > 1) { // Group ID explicitly provided
        parsedGroupId = Number.parseInt(args[1]);
        if (isNaN(parsedGroupId) || parsedGroupId >= 0) { // Group IDs are typically negative
          return ctx.reply("Please provide a valid group ID (usually starts with -).", {
            reply_to_message_id: ctx.message.message_id,
          }).catch(error => console.error(chalk.red(`Failed to reply in managePremiumStatus (invalid group ID): ${error.message}`)));
        }
      } else { // "all" used without a group ID, use current chat ID
        if (ctx.chat.type === "private") {
          return ctx.reply("When using 'all', this command must be used in a group chat or by specifying a group ID.\nExample: /addprem1 all or /addprem1 all -123456789", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in managePremiumStatus (all in private): ${error.message}`)));
        }
        parsedGroupId = ctx.chat.id;
      }

      userIdsToProcess = await getUsersInGroup(parsedGroupId);
      if (userIdsToProcess.length === 0) {
        return ctx.reply(`⚠️ No users found who have messaged the bot in group ID <code>${parsedGroupId}</code>. Only users who have sent messages to the bot in this group can be processed.`, {
          reply_to_message_id: ctx.message.message_id,
          parse_mode: "HTML",
        }).catch(error => console.error(chalk.red(`Failed to reply in managePremiumStatus (no users in group): ${error.message}`)));
      }
      replyMessage = `${action === 'add' ? 'Adding' : 'Removing'} ${premiumTierName} access for ${userIdsToProcess.length} user(s) in group <code>${parsedGroupId}</code>...`;
    } else { // Single user (ID, username, or reply)
      const targetUserId = await resolveTargetUserId(ctx, args);
      if (!targetUserId) {
        return ctx.reply("User not found. Please provide a user ID, username, or reply to a user's message.", {
          reply_to_message_id: ctx.message.message_id,
        }).catch(error => console.error(chalk.red(`Failed to reply in managePremiumStatus (user not found): ${error.message}`)));
      }
      userIdsToProcess.push(targetUserId);
      replyMessage = `${action === 'add' ? 'Processing add' : 'Processing removal'} for user ID <code>${targetUserId}</code>...`;
    }

    await ctx.reply(replyMessage, {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "HTML",
    }).catch(error => console.error(chalk.red(`Failed to send initial reply in managePremiumStatus: ${error.message}`)));

    let successCount = 0;
    let failedCount = 0;

    for (const userId of userIdsToProcess) {
      try {
        await new Promise((resolve, reject) => {
          if (action === 'add') {
            db.run(`INSERT OR REPLACE INTO ${premiumTableName} (user_id) VALUES (?)`, [userId], (err) => {
              if (err) {
                console.error(chalk.red(`Error adding ${premiumTierName} for user ${userId}:`, err.message));
                failedCount++;
                reject(err);
              } else {
                successCount++;
                bot.telegram.sendMessage(userId, `🎉 Congratulations! You have been granted ${premiumTierName} access!`)
                  .catch((err) => {
                    let errMsg = `Could not notify user ${userId} about ${premiumTierName} status: ${err.message}`;
                    if (err.response && err.response.error_code === 403 && err.description && err.description.includes("bot was blocked by the user")) {
                      errMsg = `User ${userId} blocked the bot, could not notify about ${premiumTierName}.`;
                    }
                    console.log(chalk.yellow(errMsg));
                  });
                resolve();
              }
            });
          } else { // action === 'delete'
            db.run(`DELETE FROM ${premiumTableName} WHERE user_id = ?`, [userId], function (err) {
              if (err) {
                console.error(chalk.red(`Error removing ${premiumTierName} for user ${userId}:`, err.message));
                failedCount++;
                reject(err);
              } else if (this.changes > 0) {
                successCount++;
                bot.telegram.sendMessage(userId, `⚠️ Your ${premiumTierName} access has been revoked.`)
                  .catch((err) => {
                    let errMsg = `Could not notify user ${userId} about ${premiumTierName} status change: ${err.message}`;
                    if (err.response && err.response.error_code === 403 && err.description && err.description.includes("bot was blocked by the user")) {
                      errMsg = `User ${userId} blocked the bot, could not notify about ${premiumTierName} revocation.`;
                    }
                    console.log(chalk.yellow(errMsg));
                  });
                resolve();
              } else {
                // User not found in the premium table, still count as success for the operation
                // but log that they weren't actually removed.
                console.log(chalk.yellow(`User ${userId} was not found in ${premiumTableName} for deletion.`));
                successCount++; // Consider it a "success" that we tried and they weren't there
                resolve();
              }
            });
          }
        });
      } catch (innerErr) {
        // Error already logged inside the promise
      }
    }

    if (userIdsToProcess.length > 1) {
      await ctx.reply(`✅ Operation completed for ${premiumTierName}: ${successCount} successful, ${failedCount} failed.`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to send final summary reply in managePremiumStatus: ${error.message}`)));
    } else if (successCount > 0) {
      await ctx.reply(`✅ User ${userIdsToProcess[0]} ${action === 'add' ? 'added to' : 'removed from'} ${premiumTierName}!`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to send final single user reply in managePremiumStatus: ${error.message}`)));
    } else {
      await ctx.reply(`❌ Failed to ${action} ${premiumTierName} for user ${userIdsToProcess[0]}.`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to send final single user failure reply in managePremiumStatus: ${error.message}`)));
    }

  } catch (error) {
    console.error(chalk.red(`Error in managePremiumStatus (${premiumTableName}, ${action}):`, error.message));
    ctx.reply("An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to send error reply in managePremiumStatus: ${error.message}`)));
  }
};

// New command: /addprem1 (for Obfuscation)
bot.command("addprem1", async (ctx) => {
  await managePremiumStatus(ctx, "premium1_users", "add", "Premium 1 (Obfuscation)");
});

// New command: /delprem1 (for Obfuscation)
bot.command("delprem1", async (ctx) => {
  await managePremiumStatus(ctx, "premium1_users", "delete", "Premium 1 (Obfuscation)");
});

// Updated command: /addprem2 (for Steam Unlocker)
bot.command("addprem2", async (ctx) => {
  await managePremiumStatus(ctx, "premium2_users", "add", "Premium 2 (Steam Unlocker)");
});

// Updated command: /delprem2 (for Steam Unlocker)
bot.command("delprem2", async (ctx) => {
  await managePremiumStatus(ctx, "premium2_users", "delete", "Premium 2 (Steam Unlocker)");
});

// New command: /addprem3 (for CSN)
bot.command("addprem3", async (ctx) => {
  await managePremiumStatus(ctx, "premium3_users", "add", "Premium 3 (CSN)");
});

// New command: /delprem3 (for CSN)
bot.command("delprem3", async (ctx) => {
  await managePremiumStatus(ctx, "premium3_users", "delete", "Premium 3 (CSN)");
});

// Updated delallprem to clear all premium tables
bot.command("delallprem", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem: ${error.message}`)));
    }
    const confirmationMsg = await ctx.reply(
      `⚠️ Are you sure you want to remove ALL premium users from ALL premium tiers? This action cannot be undone.Reply "CONFIRM" to this message to proceed.`,
      {
        reply_to_message_id: ctx.message.message_id,
      },
    ).catch(error => console.error(chalk.red(`Failed to send confirmation in /delallprem: ${error.message}`)));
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
                  console.error(chalk.red("Error deleting all premium1 users:", err.message))
                  db.run("ROLLBACK;")
                  return confirmCtx.reply("Failed to delete all Premium 1 users.", {
                    reply_to_message_id: confirmCtx.message.message_id,
                  }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
                }
                db.run("DELETE FROM premium2_users", (err) => {
                  if (err) {
                    console.error(chalk.red("Error deleting all premium2 users:", err.message))
                    db.run("ROLLBACK;")
                    return confirmCtx.reply("Failed to delete all Premium 2 users.", {
                      reply_to_message_id: confirmCtx.message.message_id,
                    }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
                  }
                  db.run("DELETE FROM premium3_users", (err) => {
                    if (err) {
                      console.error(chalk.red("Error deleting all premium3 users:", err.message))
                      db.run("ROLLBACK;")
                      return confirmCtx.reply("Failed to delete all Premium 3 users.", {
                        reply_to_message_id: confirmCtx.message.message_id,
                      }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
                    }
                    db.run("COMMIT;", (commitErr) => {
                      if (commitErr) {
                        console.error(chalk.red("Error committing transaction:", commitErr.message))
                        db.run("ROLLBACK;")
                        return confirmCtx.reply("Failed to complete deletion of all premium users.", {
                          reply_to_message_id: confirmCtx.message.message_id,
                        }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
                      }
                      confirmCtx.reply("✅ All premium users from all tiers have been removed successfully.", {
                        reply_to_message_id: confirmCtx.message.message_id,
                      }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
                    })
                  });
                })
              })
            })
          } catch (err) {
            console.error(chalk.red("Error processing delallprem command:", err.message))
            confirmCtx.reply("Failed to delete all premium users.", {
              reply_to_message_id: ctx.message.message_id,
            }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
          }
          bot.off("message", confirmationHandler) // Use bot.off to remove listener
        } else {
          confirmCtx.reply("Deletion cancelled or incorrect confirmation message.", {
            reply_to_message_id: confirmCtx.message.message_id,
          }).catch(error => console.error(chalk.red(`Failed to reply in /delallprem confirmation: ${error.message}`)));
          bot.off("message", confirmationHandler) // Remove listener if confirmation is wrong
        }
      }
    }
    bot.on("message", confirmationHandler)
    setTimeout(() => {
      bot.off("message", confirmationHandler)
    }, 60000)
  } catch (error) {
    console.error(chalk.red(`Error in /delallprem command: ${error.message}`));
  }
})

// Updated listprem to list all premium users from all tiers
bot.command("listprem", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("You do not have permission to use this command.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /listprem: ${error.message}`)));
    }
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
      return ctx.reply("No premium users found across all tiers.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /listprem: ${error.message}`)));
    }
    await ctx.reply(`Found ${allPremiumUserIds.size} unique premium users. Fetching details...`, {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /listprem: ${error.message}`)));
    let premiumList = `📋 <b>All Premium Users List:</b>`
    let count = 0
    const chunkSize = 20 // Send messages in chunks of 20 users
    for (const userId of allPremiumUserIds) {
      try {
        const userData = await getUserFullData(userId)
        if (userData) {
          premiumList += `<b>ID:</b> <code>${userData.user_id}</code>`
          premiumList += `  <b>Name:</b> ${userData.first_name} ${userData.last_name || ""}\n`
          premiumList += `  <b>Username:</b> ${userData.username ? "@" + userData.username : "N/A"}\n`
          premiumList += `  <b>Premium 1 (Obfuscation):</b> ${userData.is_premium1 ? "✅ Yes" : "❌ No"}\n`
          premiumList += `  <b>Premium 2 (Steam Unlocker):</b> ${userData.is_premium2 ? "✅ Yes" : "❌ No"}\n`
          premiumList += `  <b>Premium 3 (CSN):</b> ${userData.is_premium3 ? "✅ Yes" : "❌ No"}\n\n`
        } else {
          premiumList += `<b>ID:</b> <code>${userId}</code>`
          premiumList += `  <b>Info:</b> Could not fetch user data (User not in 'users' table)\n\n`
        }
        count++
        // Check if it's time to send a chunk or if it's the last user
        if (count % chunkSize === 0 || Array.from(allPremiumUserIds).indexOf(userId) === allPremiumUserIds.size - 1) {
          await ctx.replyWithHTML(premiumList, { disable_web_page_preview: true }).catch(error => console.error(chalk.red(`Failed to send chunk in /listprem: ${error.message}`)));
          premiumList = `` // Reset for next chunk
        }
      } catch (err) {
        console.error(chalk.red(`Error fetching premium user data for ID ${userId}:`, err.message))
        premiumList += `<b>ID:</b> <code>${userId}</code> (error fetching data)\n\n`
      }
    }
  } catch (err) {
    console.error(chalk.red("Error processing listprem command:", err.message))
    ctx.reply("Failed to retrieve premium user list.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /listprem: ${error.message}`)));
  }
})

bot.command("bc", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /bc: ${error.message}`)));
    }
    const messageContent = ctx.message.text.replace("/bc", "").trim()
    if (!messageContent) {
      return ctx.reply(`⚠️ Please enter a message to send.Example: /bc Hello everyone!`, {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /bc: ${error.message}`)));
    }
    const users = await getAllUsers()
    if (users.length === 0) {
      return ctx.reply("⚠️ No users available for broadcast.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /bc: ${error.message}`)));
    }
    const statusMsg = await ctx.reply(`📣 Starting broadcast to ${users.length} users...`, {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /bc: ${error.message}`)));
    let successCount = 0
    let failedCount = 0
    const limit = pLimit(100)
    const tasks = users.map((user) =>
      limit(async () => {
        try {
          await bot.telegram.sendMessage(user.user_id, `📣 <b>Broadcast by ${OwnerName}</b> 📣
            
${messageContent}`, {
            parse_mode: "HTML",
            disable_web_page_preview: true,
          })
          successCount++
        } catch (err) {
          failedCount++
          let errorMessage = `Failed to send to ${user.user_id}: ${err.message}`;
          if (err.response && err.response.error_code) {
            if (err.response.error_code === 403) {
              if (err.description && err.description.includes("bot was blocked by the user")) {
                errorMessage = `User ${user.user_id} blocked the bot.`;
              } else if (err.description && err.description.includes("bot was kicked from the group chat")) {
                errorMessage = `Bot was kicked from group ${user.user_id}.`;
              }
            } else if (err.response.error_code === 400 && err.description && err.description.includes("chat not found")) {
              errorMessage = `Chat ${user.user_id} not found or invalid.`;
            }
          }
          console.error(chalk.red(errorMessage));
        }
      }),
    )
    const progressInterval = setInterval(async () => {
      try {
        const progress = Math.round(((successCount + failedCount) / users.length) * 100)
        await ctx.telegram.editMessageText(
          ctx.chat.id,
          statusMsg.message_id,
          undefined,
          `📣 Broadcasting: ${progress}% complete
✅ Sent: ${successCount}
❌ Failed: ${failedCount}
⏳ Remaining: ${users.length - (successCount + failedCount)}`,
        ).catch(error => console.error(chalk.red(`Failed to edit message in /bc progress: ${error.message}`)));
      } catch (error) {
        console.error(chalk.red(`Error updating broadcast progress message: ${error.message}`));
        clearInterval(progressInterval); // Stop trying to update if it fails
      }
    }, 1000)
    await Promise.all(tasks)
    clearInterval(progressInterval)
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ <b>Broadcast Completed!</b>
📤 <b>Sent:</b> ${successCount}
❌ <b>Failed:</b> ${failedCount}
📊 <b>Success Rate:</b> ${Math.round((successCount / users.length) * 100)}%`,
      { parse_mode: "HTML" },
    ).catch(error => console.error(chalk.red(`Failed to edit final message in /bc: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("Broadcast error:", err.message))
    ctx.reply(`❌ Failed to send broadcast: ${err.message}`, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /bc: ${error.message}`)));
  }
})

const broadcastMessages = [
  `📢 <b>AUTO BROADCAST BY ${OwnerName}</b>
  
❓ <b>Not a premium user yet?</b>
Unlock the <b>Steam Unlocker</b> now — just message <b>${OwnerName}</b> to get started!` +
`━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💎 <b> Premium Access — $15</b> 💎
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅Add games to your library instantly
✅Built-in Online Fix (no manual patching!)
✅All DLCs unlocked
✅Achievement support
✅Free automatic updates — forever
✅Cloud Save support
✅Play games with Denuvo protection
(100+ Deanuvo Games)

+✅Invite 2 friend to use Steam Unlocker — FREE 
(get 3 id access to steamU app)

✅ Play online together with your invited friend
🔥<b>LIFETIME ACCESS</b>🔥
━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
]

let autoBroadcastRunning = false
let autoBroadcastInterval = null

async function autoBroadcast() {
  try {
    const users = await getAllUsers()
    if (!users.length) {
      return console.log(chalk.yellow("❌ No users to broadcast."))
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
          let errorMessage = `Failed to send to ${user.user_id}: ${err.message}`;
          if (err.response && err.response.error_code) {
            if (err.response.error_code === 403) {
              if (err.description && err.description.includes("bot was blocked by the user")) {
                errorMessage = `User ${user.user_id} blocked the bot.`;
              } else if (err.description && err.description.includes("bot was kicked from the group chat")) {
                errorMessage = `Bot was kicked from group ${user.user_id}.`;
              }
            } else if (err.response.error_code === 400 && err.description && err.description.includes("chat not found")) {
              errorMessage = `Chat ${user.user_id} not found or invalid.`;
            }
          }
          console.error(chalk.red(errorMessage));
        }
      }),
    )
    console.info(chalk.magenta(`📣 Broadcasting to ${users.length} users...`))
    const progressInterval = setInterval(() => {
      const total = successCount + failedCount
      const percent = Math.round((total / users.length) * 100)
      console.info(chalk.magenta(`⏳ Progress: ${percent}% | ✅ Sent: ${successCount} | ❌ Failed: ${failedCount}`))
    }, 1000)
    await Promise.all(tasks)
    clearInterval(progressInterval)
    console.info(chalk.green(`✅ Broadcast Done! Sent: ${successCount}, Failed: ${failedCount}`))
  } catch (err) {
    console.error(chalk.red("❌ Auto Broadcast Error:", err.message))
  }
}

bot.command("autobc", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.").catch(error => console.error(chalk.red(`Failed to reply in /autobc: ${error.message}`)));
    }
    if (autoBroadcastRunning) {
      return ctx.reply("⚠️ Auto Broadcast is already running every 1 hour.").catch(error => console.error(chalk.red(`Failed to reply in /autobc: ${error.message}`)));
    }
    await ctx.reply(`✅ Auto Broadcast started. Now broadcasting every 1 hour.`).catch(error => console.error(chalk.red(`Failed to reply in /autobc: ${error.message}`)));
    autoBroadcast()
    autoBroadcastInterval = setInterval(
      () => {
        console.log(chalk.blue("🕐 Hourly auto broadcast running..."))
        autoBroadcast()
      },
      60 * 60 * 1000,
    )
    autoBroadcastRunning = true
  } catch (error) {
    console.error(chalk.red(`Error in /autobc command: ${error.message}`));
  }
})

bot.command("stopautobc", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.").catch(error => console.error(chalk.red(`Failed to reply in /stopautobc: ${error.message}`)));
    }
    if (!autoBroadcastRunning) {
      return ctx.reply("⚠️ Auto Broadcast is not running.").catch(error => console.error(chalk.red(`Failed to reply in /stopautobc: ${error.message}`)));
    }
    clearInterval(autoBroadcastInterval)
    autoBroadcastRunning = false
    await ctx.reply("🛑 Auto Broadcast has been stopped.").catch(error => console.error(chalk.red(`Failed to reply in /stopautobc: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /stopautobc command: ${error.message}`));
  }
})

bot.command("bcstatus", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.").catch(error => console.error(chalk.red(`Failed to reply in /bcstatus: ${error.message}`)));
    }
    return ctx.reply(
      autoBroadcastRunning
        ? "🟢 Auto Broadcast is currently <b>running</b> every 1 hour."
        : "🔴 Auto Broadcast is <b>not active</b>.",
      { parse_mode: "HTML" },
    ).catch(error => console.error(chalk.red(`Failed to reply in /bcstatus: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red(`Error in /bcstatus command: ${error.message}`));
  }
})

bot.command("stats", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /stats: ${error.message}`)));
    }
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
    const statsMessage = `📊 <b>Bot Statistics</b>
• Total Users: ${totalUsers}
• Premium 1 (Obfuscation) Users: ${totalPremium1Users}
• Premium 2 (Steam Unlocker) Users: ${totalPremium2Users}
• Premium 3 (CSN) Users: ${totalPremium3Users}
• Uptime: ${uptime}`
    ctx.replyWithHTML(statsMessage, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /stats: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red("Error fetching bot statistics:", error))
    ctx.reply("❌ Failed to retrieve bot statistics.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /stats: ${error.message}`)));
  }
})

// New command: /listusers
bot.command("listusers", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /listusers: ${error.message}`)));
    }
    const users = await getAllUsers() // This gets basic user info
    if (users.length === 0) {
      return ctx.reply("⚠️ No users registered in the database.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /listusers: ${error.message}`)));
    }
    await ctx.reply(`📊 Found ${users.length} registered users. Fetching details...`, {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /listusers: ${error.message}`)));
    let userList = `📋 <b>All Registered Users:</b>`
    let count = 0
    const chunkSize = 20 // Send messages in chunks of 20 users
    for (const [index, user] of users.entries()) {
      const isPremium1 = await isPremium1User(user.user_id)
      const isPremium2 = await isPremium2User(user.user_id)
      const isPremium3 = await isPremium3User(user.user_id)
      const csnTokens = await getAvailableToken(user.user_id)
      userList += `<b>ID:</b> <code>${user.user_id}</code>`
      userList += `  <b>Name:</b> ${user.first_name} ${user.last_name || ""}\n`
      userList += `  <b>Username:</b> ${user.username ? "@" + user.username : "N/A"}\n`
      userList += `  <b>Premium 1 (Obfuscation):</b> ${isPremium1 ? "✅ Yes" : "❌ No"}\n`
      userList += `  <b>Premium 2 (Steam Unlocker):</b> ${isPremium2 ? "✅ Yes" : "❌ No"}\n`
      userList += `  <b>Premium 3 (CSN):</b> ${isPremium3 ? "✅ Yes" : "❌ No"}\n`
      userList += `  <b>CSN Tokens:</b> ${csnTokens}\n`
      userList += `  <b>Last Active:</b> ${user.message_time}\n\n`
      count++
      if (count % chunkSize === 0 || index === users.length - 1) {
        await ctx.replyWithHTML(userList, { disable_web_page_preview: true }).catch(error => console.error(chalk.red(`Failed to send chunk in /listusers: ${error.message}`)));
        userList = `` // Reset for next chunk
      }
    }
    if (count === 0) {
      // In case no users were added to the list (shouldn't happen if users.length > 0)
      await ctx.reply("No detailed user information could be retrieved.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /listusers: ${error.message}`)));
    }
  } catch (error) {
    console.error(chalk.red("Error in /listusers command:", error))
    ctx.reply("❌ Failed to retrieve user list. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /listusers: ${error.message}`)));
  }
})

// New command: /viewuser
bot.command("viewuser", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /viewuser: ${error.message}`)));
    }
    const args = ctx.message.text.split(" ").slice(1);
    const targetUserId = await resolveTargetUserId(ctx, args);
    if (!targetUserId) {
      return ctx.reply("User not found. Please provide a user ID, username, or reply to a user's message.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /viewuser: ${error.message}`)));
    }
    const userData = await getUserFullData(targetUserId);
    if (!userData) {
      return ctx.reply(`⚠️ User with ID <code>${targetUserId}</code> not found in the database.`, {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "HTML",
      }).catch(error => console.error(chalk.red(`Failed to reply in /viewuser: ${error.message}`)));
    }
    const userInfo = `👤 <b>User Details for ID:</b> <code>${userData.user_id}</code>
• <b>Name:</b> ${userData.first_name} ${userData.last_name || ""}
• <b>Username:</b> ${userData.username ? "@" + userData.username : "N/A"}
• <b>Chat Type:</b> ${userData.status_role}
• <b>Chat ID:</b> <code>${userData.chat_id}</code>
• <b>Premium 1 (Obfuscation):</b> ${userData.is_premium1 ? "✅ Yes" : "❌ No"}
• <b>Premium 2 (Steam Unlocker):</b> ${userData.is_premium2 ? "✅ Yes" : "❌ No"}
• <b>Premium 3 (CSN):</b> ${userData.is_premium3 ? "✅ Yes" : "❌ No"}
• <b>CSN Tokens:</b> ${userData.csn_tokens}
• <b>Last Active:</b> ${userData.message_time}`.trim()
    await ctx.replyWithHTML(userInfo, {
      reply_to_message_id: ctx.message.message_id,
      disable_web_page_preview: true,
    }).catch(error => console.error(chalk.red(`Failed to reply in /viewuser: ${error.message}`)));
  } catch (error) {
    console.error(chalk.red("Error in /viewuser command:", error))
    ctx.reply("❌ An error occurred while fetching user details. Please try again later.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /viewuser: ${error.message}`)));
  }
})

// New command: /deluser
bot.command("deluser", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /deluser: ${error.message}`)));
    }
    const args = ctx.message.text.split(" ").slice(1);
    const targetUserId = await resolveTargetUserId(ctx, args); // Use resolveTargetUserId

    if (!targetUserId) {
      return ctx.reply("User not found. Please provide a user ID, username, or reply to a user's message.\nUsage: /deluser <user_id|@username|reply>", {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "HTML",
      }).catch(error => console.error(chalk.red(`Failed to reply in /deluser: ${error.message}`)));
    }
    const userIdToDelete = targetUserId; // Use the resolved ID

    // Check if user exists before asking for confirmation
    const userExists = await new Promise((resolve) => {
      db.get("SELECT user_id FROM users WHERE user_id = ?", [userIdToDelete], (err, row) => {
        resolve(!!row)
      })
    })
    if (!userExists) {
      return ctx.reply(`⚠️ User with ID <code>${userIdToDelete}</code> not found in the database.`, {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "HTML",
      }).catch(error => console.error(chalk.red(`Failed to reply in /deluser: ${error.message}`)));
    }
    const confirmationMsg = await ctx.reply(
      `⚠️ Are you sure you want to delete ALL data for user ID <code>${userIdToDelete}</code>? This includes user info, premium status, CSN tokens, and usage logs. This action cannot be undone.Reply "CONFIRM DELETE ${userIdToDelete}" to this message to proceed.`,
      {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "HTML",
      },
    ).catch(error => console.error(chalk.red(`Failed to send confirmation in /deluser: ${error.message}`)));
    const confirmationHandler = async (confirmCtx) => {
      if (
        confirmCtx.message.reply_to_message &&
        confirmCtx.message.reply_to_message.message_id === confirmationMsg.message_id &&
        confirmCtx.from.id === OWNER_USER_ID
      ) {
        if (confirmCtx.message.text === `CONFIRM DELETE ${userIdToDelete}`) {
          try {
            await deleteUserFromAllTables(userIdToDelete)
            confirmCtx.reply(`✅ All data for user ID <code>${userIdToDelete}</code> has been successfully deleted.`, {
              reply_to_message_id: confirmCtx.message.message_id,
              parse_mode: "HTML",
            }).catch(error => console.error(chalk.red(`Failed to reply in /deluser confirmation: ${error.message}`)));
          } catch (err) {
            console.error(chalk.red("Error deleting user data:", err))
            confirmCtx.reply("❌ Failed to delete user data. An error occurred during the database operation.", {
              reply_to_message_id: confirmCtx.message.message_id,
            }).catch(error => console.error(chalk.red(`Failed to reply in /deluser confirmation: ${error.message}`)));
          }
          bot.off("message", confirmationHandler) // Remove listener after confirmation
        } else {
          confirmCtx.reply("Deletion cancelled or incorrect confirmation message.", {
            reply_to_message_id: confirmCtx.message.message_id,
          }).catch(error => console.error(chalk.red(`Failed to reply in /deluser confirmation: ${error.message}`)));
          bot.off("message", confirmationHandler) // Remove listener if confirmation is wrong
        }
      }
    }
    // Use bot.on to listen for the next message from the owner that replies to the confirmation message
    bot.on("message", confirmationHandler)
    // Set a timeout to remove the listener if no confirmation is received
    setTimeout(() => {
      bot.off("message", confirmationHandler)
      console.log(chalk.yellow(`Confirmation listener for /deluser ${userIdToDelete} timed out.`))
    }, 60000) // 60 seconds timeout
  } catch (error) {
    console.error(chalk.red(`Error in /deluser command: ${error.message}`));
    ctx.reply("❌ An error occurred while processing your request.", { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply in /deluser: ${error.message}`)));
  }
})

// Consolidated /resetdb command (clears all data except csn_tokens directly)
bot.command("resetdb", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /resetdb: ${error.message}`)));
    }
    console.log(chalk.blue(`[RESETDB] Owner ${ctx.from.id} initiated /resetdb command.`))
    await ctx.reply("🔄 Starting database data deletion (except CSN tokens). Please wait...", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetdb: ${error.message}`)));
    console.log(chalk.yellow("[RESETDB] Clearing database tables (excluding csn_tokens)..."))
    await clearDatabaseExceptCsnTokens()
    console.log(chalk.green("[RESETDB] Database tables cleared successfully (csn_tokens preserved)."))
    await ctx.reply(`✅ All database data (except CSN tokens) has been successfully deleted.`, {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "HTML",
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetdb: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("[RESETDB] Error during database clear:", err))
    ctx.reply("❌ Failed to clear database. An error occurred during the database operation.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetdb: ${error.message}`)));
  }
})

// New command: /resetcsn
bot.command("resetcsn-", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /resetcsn-: ${error.message}`)));
    }
    console.log(chalk.blue(`[RESETCSN] Owner ${ctx.from.id} initiated /resetcsn command.`))
    await ctx.reply("🔄 Resetting all CSN tokens to initial value (2). Please wait...", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetcsn-: ${error.message}`)));
    await resetAllCsnTokens(2) // Reset all CSN tokens to 2
    console.log(chalk.green("[RESETCSN] All CSN tokens reset to initial value (2) successfully."))
    await ctx.reply(`✅ All CSN tokens have been successfully reset to 2.`, {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetcsn-: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("[RESETCSN] Error during CSN token reset:", err))
    ctx.reply("❌ Failed to reset CSN tokens. An error occurred during the database operation.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetcsn-: ${error.message}`)));
  }
})

// New command: /addtokenall
bot.command("addtokenall", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /addtokenall: ${error.message}`)));
    }
    const args = ctx.message.text.split(" ").slice(1)
    const jumlahToken = Number.parseInt(args[0])
    if (isNaN(jumlahToken) || jumlahToken <= 0) {
      return ctx.reply("Usage: /addtokenall <code>&lt;amount&gt;</code>\nExample: /addtokenall 5", {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "HTML",
      }).catch(error => console.error(chalk.red(`Failed to reply in /addtokenall: ${error.message}`)));
    }
    console.log(
      chalk.blue(`[ADDTOKENALL] Owner ${ctx.from.id} initiated /addtokenall command with amount: ${jumlahToken}.`),
    )
    await ctx.reply(`🔄 Adding ${jumlahToken} tokens to all Premium 3 users. Please wait...`, {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /addtokenall: ${error.message}`)));
    const premium3Users = await new Promise((resolve, reject) => {
      db.all("SELECT user_id FROM premium3_users", [], (err, rows) => (err ? reject(err) : resolve(rows)))
    })
    if (premium3Users.length === 0) {
      console.log(chalk.yellow("[ADDTOKENALL] No Premium 3 users found to add tokens to."))
      return ctx.reply("⚠️ No Premium 3 users found.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /addtokenall: ${error.message}`)));
    }
    let successCount = 0
    let failedCount = 0
    for (const user of premium3Users) {
      try {
        await new Promise((resolve, reject) => {
          db.run(
            "UPDATE csn_tokens SET token_count = token_count + ? WHERE user_id = ?",
            [jumlahToken, user.user_id],
            function (err) {
              if (err) {
                console.error(chalk.red(`[ADDTOKENALL] Failed to update token for user ${user.user_id}:`, err.message))
                failedCount++
                reject(err)
              } else if (this.changes === 0) {
                // If no row was updated, insert it
                db.run(
                  "INSERT INTO csn_tokens (user_id, token_count) VALUES (?, ?)",
                  [user.user_id, jumlahToken],
                  (insertErr) => {
                    if (insertErr) {
                      console.error(
                        chalk.red(`[ADDTOKENALL] Failed to insert token for user ${user.user_id}:`, insertErr.message),
                      )
                      failedCount++
                      reject(insertErr)
                    } else {
                      successCount++
                      resolve()
                    }
                  },
                )
              } else {
                successCount++
                resolve()
              }
            },
          )
        })
      } catch (innerErr) {
        // Error already logged inside the promise
      }
    }
    console.log(
      chalk.green(
        `[ADDTOKENALL] Token addition completed. Success: ${successCount}, Failed: ${failedCount} for ${premium3Users.length} Premium 3 users.`,
      ),
    )
    await ctx.reply(
      `✅ Successfully added ${jumlahToken} token(s) to ${successCount} Premium 3 users.\n❌ Failed for ${failedCount} users.`,
      {
        reply_to_message_id: ctx.message.message_id,
        parse_mode: "HTML",
      },
    ).catch(error => console.error(chalk.red(`Failed to reply in /addtokenall: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("[ADDTOKENALL] Error during addtokenall command:", err))
    ctx.reply("❌ Failed to add tokens. An error occurred during the database operation.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /addtokenall: ${error.message}`)));
  }
})

// New command: /fixdb
bot.command("fixdb", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /fixdb: ${error.message}`)));
    }
    console.log(chalk.blue(`[FIXDB] Owner ${ctx.from.id} initiated /fixdb command.`))
    await ctx.reply("🔄 Checking and fixing missing database tables. Please wait...", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /fixdb: ${error.message}`)));
    await createTables() // This function will create tables if they don't exist
    console.log(chalk.green("[FIXDB] Database tables checked and fixed successfully."))
    await ctx.reply(`✅ Database has been checked and fixed. All necessary tables are in place.`, {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "HTML",
    }).catch(error => console.error(chalk.red(`Failed to reply in /fixdb: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("[FIXDB] Error during database fix:", err))
    ctx.reply("❌ Failed to fix database. An error occurred.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /fixdb: ${error.message}`)));
  }
})

// New command: /resetweeklycsn
bot.command("resetweeklycsn", async (ctx) => {
  try {
    if (ctx.from.id !== OWNER_USER_ID) {
      return ctx.reply("🚫 You do not have permission to use this command.", {
        reply_to_message_id: ctx.message.message_id,
      }).catch(error => console.error(chalk.red(`Failed to reply in /resetweeklycsn: ${error.message}`)));
    }
    console.log(chalk.blue(`[RESETWEEKLYCSN] Owner ${ctx.from.id} initiated /resetweeklycsn command.`))
    await ctx.reply("🔄 Resetting weekly CSN usage for all users. Please wait...", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetweeklycsn: ${error.message}`)));
    // Clear weekly usage records
    await clearCsnUsageTable()
    console.log(chalk.green("[RESETWEEKLYCSN] Weekly CSN usage table cleared successfully."))
    await ctx.reply(`✅ Weekly CSN usage for all users has been successfully reset.`, {
      reply_to_message_id: ctx.message.message_id,
      parse_mode: "HTML",
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetweeklycsn: ${error.message}`)));
  } catch (err) {
    console.error(chalk.red("[RESETWEEKLYCSN] Error during weekly CSN usage reset:", err))
    ctx.reply("❌ Failed to reset weekly CSN usage. An error occurred.", {
      reply_to_message_id: ctx.message.message_id,
    }).catch(error => console.error(chalk.red(`Failed to reply in /resetweeklycsn: ${error.message}`)));
  }
})

bot.on("message", async (ctx) => {
  try {
    if (!ctx.message.text) return
    const chatId = ctx.chat.id
    const messageText = ctx.message.text.toLowerCase()
    if (ctx.chat.type !== "private") {
      const kicked = await isBotKicked(chatId)
      if (kicked) {
        console.log(chalk.yellow(`Bot was kicked from group ${chatId}. Ignoring message.`))
        return
      }
    }
    const user = ctx.from
    const message_time = new Date().toISOString()
    const chatType = ctx.chat.type
    const status =
      chatType === "private"
        ? "Private Chat"
        : chatType === "group"
          ? "Group Chat"
          : chatType === "supergroup"
            ? "Supergroup Chat"
            : "Unknown"
    const chatIdForDb = ctx.chat.id // Use ctx.chat.id for the chat_id column
    saveUserToDB({
      id: user.id,
      first_name: user.first_name || "",
      last_name: user.last_name || "",
      username: user.username || "",
      status,
      message_time,
      chat_id: chatIdForDb, // Pass the chat_id
    })
    db.all("SELECT * FROM filters", [], (err, rows) => {
      if (err) {
        console.error(chalk.red("Error retrieving filters:", err.message))
        return
      }
      for (const row of rows) {
        if (messageText.includes(row.filter_text.toLowerCase())) {
          ctx.reply(row.response_text, { reply_to_message_id: ctx.message.message_id }).catch(error => console.error(chalk.red(`Failed to reply to filter: ${error.message}`)));
          break
        }
      }
    })
  } catch (error) {
    console.error(chalk.red("Error processing message:", error))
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
  console.log(chalk.yellow("Received SIGINT. Closing bot and database..."))
  await bot.stop()
  db.close()
  process.exit(0)
})

process.on("SIGTERM", async () => {
  console.log(chalk.yellow("Received SIGTERM. Closing bot and database..."))
  await bot.stop()
  db.close()
  process.exit(0)
})

createTables().catch((err) => {
  console.error(chalk.red("Failed to create tables:", err))
  process.exit(1)
})

bot
  .launch()
  .then(() => console.log(chalk.green("Bot started successfully!")))
  .catch((err) => console.error(chalk.red("Error launching bot:", err.message)))

app.listen(port, () => {
  console.log(chalk.green(`Server running at http://localhost:${port}`))
})

module.exports = { bot }
