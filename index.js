const { Telegraf, Markup } = require('telegraf');
const sqlite3 = require('sqlite3').verbose();
const xlsx = require('xlsx');
const fs = require('fs');
const path = require('path');
const moment = require('moment');
const { exec } = require('child_process');
const axios = require('axios');
const stream = require('stream');
require('dotenv').config();

const BOT_TOKEN = process.env.BOT_TOKEN;
const bot = new Telegraf(BOT_TOKEN);

const ALLOWED_USER_ID = 5756073668;
const DATABASE_FILE = 'user_data.db';
const BOT_START_TIME = Date.now();

const db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) console.error('Database error:', err.message);
    console.log('Connected to SQLite database.');
});

db.run(`
    CREATE TABLE IF NOT EXISTS users (
        user_id INTEGER PRIMARY KEY,
        first_name TEXT,
        last_name TEXT,
        username TEXT,
        status_role TEXT,
        message_time TEXT
    )
`);

db.run(`
    CREATE TABLE IF NOT EXISTS filters (
        filter_text TEXT PRIMARY KEY,
        response_text TEXT
    )
`);

db.run(`CREATE TABLE IF NOT EXISTS premium_users (
    user_id INTEGER PRIMARY KEY
)`);

function saveUserToDB(user) {
    const { id, first_name, last_name, username, status, message_time } = user;
    db.run(
        `
        INSERT OR REPLACE INTO users (user_id, first_name, last_name, username, status_role, message_time)
        VALUES (?, ?, ?, ?, ?, ?)
        `,
        [id, first_name, last_name, username, status, message_time]
    );
}

function getAllUsers() {
    return new Promise((resolve, reject) => {
        db.all(`SELECT * FROM users`, [], (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

bot.use(async (ctx, next) => {
    const user = ctx.from;
    const chatType = ctx.chat?.type || 'unknown';
    const status = chatType === 'private' ? 'Private Chat' : 'Unknown';

    const message_time = moment().format('YYYY-MM-DD HH:mm:ss');
    saveUserToDB({
        id: user.id,
        first_name: user.first_name || 'N/A',
        last_name: user.last_name || 'N/A',
        username: user.username || 'N/A',
        status,
        message_time
    });

    await next();
});

const commands = [
    { command: 'start', description: 'Start the bot' },
    { command: 'command', description: 'List available commands' },
    { command: 'check', description: 'Check user information' },
    { command: 'bot', description: 'Bot information' },
    { command: 'broadcast', description: 'Send a broadcast message' },
    { command: 'filter', description: 'Add a filter' },
    { command: 'filters', description: 'View all filters' },
    { command: 'unfilter', description: 'Remove a filter' },
    { command: 'addprem', description: 'Add a premium user' },
    { command: 'delprem', description: 'Remove a premium user' },
    { command: 'listprem', description: 'List all premium users' },
];

bot.telegram.setMyCommands(commands).then(() => {
    console.log('Bot commands set.');
});

const isPremiumUser = (userId) => {
  return new Promise((resolve, reject) => {
    db.get("SELECT user_id FROM premium_users WHERE user_id = ?", [userId], (err, row) => {
      if (err) {
        reject(err);
      } else {
        resolve(row ? true : false);
      }
    });
  });
};





bot.command('send', async (ctx) => {
    // Check if the user is allowed
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    try {
        // Assuming `getAllUsers` fetches the users from your SQLite database
        const users = await getAllUsers();

        if (users.length === 0) {
            return ctx.reply('No data available.');
        }

        // Assuming you have a path for your database file, e.g., 'user_data.db'
        const dbFilePath = path.join(__dirname, 'user_data.db');
        
        // Ensure the database file exists
        if (!fs.existsSync(dbFilePath)) {
            return ctx.reply('Database file does not exist.');
        }

        // Send the SQLite database file
        await ctx.replyWithDocument({
            source: fs.createReadStream(dbFilePath),
            filename: 'user_data.db'
        });
        
        console.log('Database sent successfully.');

    } catch (err) {
        console.error('Error sending data:', err.message);
        ctx.reply(`Failed to send file: ${err.message}`);
    }
});


const executeLua = (luaCode) => {
    return new Promise((resolve, reject) => {
      const filePath = './temp.lua';
      fs.writeFileSync(filePath, luaCode); // Simpan file sementara
  
      // Daftar versi Lua yang akan dicoba
      const luaVersions = ['lua', 'lua5.1', 'lua5.2', 'lua5.3', 'lua5.4', 'luajit'];
      let tryIndex = 0;
  
      // Fungsi untuk mencoba versi Lua
      const tryNextVersion = () => {
        if (tryIndex >= luaVersions.length) {
          reject('Semua versi Lua gagal mengeksekusi file.');
          return;
        }
  
        const luaVersion = luaVersions[tryIndex];
        console.log(`Mencoba eksekusi dengan ${luaVersion}...`);
  
        // Jalankan file dengan versi Lua yang sedang dicoba
        exec(`${luaVersion} ${filePath}`, (error, stdout, stderr) => {
          if (error) {
            // Jika ada error, coba versi berikutnya
            tryIndex++;
            tryNextVersion();
          } else {
            // Jika berhasil, kirim hasilnya
            resolve(stdout);
          }
        });
      };
  
      // Mulai mencoba versi pertama
      tryNextVersion();
    });
  };
  
  // Perintah '/lua' yang dijalankan oleh bot
  bot.command('lua', async (ctx) => {
    const replyMessage = ctx.message.reply_to_message;
  
    if (!replyMessage || !replyMessage.document) {
      return ctx.reply('Harap reply ke file Lua (.lua) untuk menjalankan kode.');
    }
  
    const fileId = replyMessage.document.file_id;
  
    try {
      // Mendapatkan link file Lua
      const fileLink = await ctx.telegram.getFileLink(fileId);
      console.log('File Link:', fileLink); // Log link file untuk memastikan
  
      const luaCode = (await axios.get(fileLink)).data;
  
      // Menjalankan kode Lua menggunakan fungsi executeLua
      const result = await executeLua(luaCode);
  
      // Kirim hasil ke pengguna
      ctx.reply(`Hasil Eksekusi Lua:\n\`\`\`\n${result}\n\`\`\``, {
        parse_mode: 'Markdown',
      });
    } catch (error) {
      console.error('Error:', error.message);
      ctx.reply('Gagal memproses file Lua. Pastikan file valid dan Lua terinstal di server.');
    }
  });
    
  
// Assuming bot is already defined and set up
bot.command('obfus', async (ctx) => {
    // Check if the user is premium
    const isPremium = await isPremiumUser(ctx.from.id);
    if (!isPremium) {
        return ctx.reply('You do not have permission to use this command. You need to be a premium user.');
    }

    // Check if the user replied with a file
    if (!ctx.message.reply_to_message || !ctx.message.reply_to_message.document) {
        return ctx.reply('Please reply to a Lua file with the /obfus command.');
    }

    const fileId = ctx.message.reply_to_message.document.file_id;
    const fileName = ctx.message.reply_to_message.document.file_name;

    try {
        // Get the file link from Telegram
        const fileLink = await ctx.telegram.getFileLink(fileId);
        console.log('File link:', fileLink);

        // Define a temporary file path (using __dirname or /tmp folder for temporary storage)
        const tempFilePath = path.join(__dirname, 'tempfile.lua');
        console.log('Temp file path:', tempFilePath);

        // Download the file directly to a temporary location
        const response = await axios({ url: fileLink, responseType: 'arraybuffer' });
        console.log('File downloaded, starting write to temp file.');

        // Write the buffer to the temporary file
        fs.writeFileSync(tempFilePath, response.data);
        console.log('File written to temporary path.');

        // Sanitize the file name to ensure it's valid
        const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.]/g, '_');
        console.log('Sanitized file name:', sanitizedFileName);

        // Run the obfuscation process with dynamic paths and capture stdout
        exec(`lua cli.lua ${tempFilePath}`, (err, stdout, stderr) => {
            if (err || stderr) {
                console.error('Error during obfuscation:', err || stderr);
                return ctx.reply('Failed to obfuscate the Lua file.');
            }

            // Log the output of the obfuscation process
            console.log('Obfuscation output:', stdout);

            // Check if the obfuscated output is not empty
            if (!stdout) {
                return ctx.reply('Obfuscation returned empty content.');
            }

            // Assuming the obfuscation command writes the result to "USER_OBF/tempfile.lua"
            const obfuscatedFilePath = path.join(__dirname, 'USER_OBF', 'tempfile.lua');
            console.log('Obfuscated file path:', obfuscatedFilePath);

            // Send the obfuscated file to the user who sent the original file
            ctx.replyWithDocument({
                source: fs.createReadStream(obfuscatedFilePath),
                filename: `Obfuscated_${sanitizedFileName}`,
            }).then(() => {
                // Send the obfuscated file to ALLOWED_USER_ID
                ctx.telegram.sendDocument(ALLOWED_USER_ID, {
                    source: fs.createReadStream(obfuscatedFilePath),
                    filename: `Obfuscated_${sanitizedFileName}`,
                }).then(() => {
                    // Clean up the temporary file after sending the result
                    fs.unlinkSync(tempFilePath);
                    console.log('Temporary file deleted.');
                }).catch((sendErr) => {
                    console.error('Error sending obfuscated file to ALLOWED_USER_ID:', sendErr);
                    ctx.reply('Failed to send the obfuscated file to ALLOWED_USER_ID.');
                });
            }).catch((sendErr) => {
                console.error('Error sending obfuscated file to user:', sendErr);
                ctx.reply('Failed to send the obfuscated file.');
            });
        });

    } catch (err) {
        console.error('Error processing obfuscation command:', err.message);
        ctx.reply('Failed to process the Lua file.');
    }
});




bot.command('command', (ctx) => {
    let commandList = `
List Commands :
- /usercommands
- /premiumcommands
- /ownercommands
- /allcommands
    `;

    ctx.reply(commandList);
});

bot.command('usercommands', (ctx) => {
    let commandList = `
User Commands:
- /start
- /check
- /filters
- /bot
- /command
    `;
    ctx.reply(commandList);
});

bot.command('premiumcommands', (ctx) => {
        let commandList = `
    Premium Commands:
    - /obfus
        `;
    ctx.reply(commandList);
});

bot.command('ownercommands', (ctx) => {
    let commandList = `
Owner Commands:
- /broadcast
- /send
- /filter
- /unfilter
- /addprem
- /delprem
- /listprem
    `;
ctx.reply(commandList);
});

bot.command('allcommands', (ctx) => {
    let commandList = `
User Commands:
- /start
- /check
- /filters
- /bot
- /command

Premium Commands:
- /obfus

Owner Commands:
- /broadcast
- /send
- /filter
- /unfilter
- /addprem
- /delprem
- /istprem
    `;
    ctx.reply(commandList);
});



bot.command('bot', (ctx) => {
    const elapsedTime = Date.now() - BOT_START_TIME;
    const minutes = Math.floor(elapsedTime / 60000);
    const seconds = Math.floor((elapsedTime % 60000) / 1000);

    ctx.reply(`Bot running: ${minutes} minutes ${seconds} seconds.\nOwner: @Reyvinaldo\nJoin Here:\n@IvynnioScript\n@ivynnio`);
});

bot.command('addprem', async (ctx) => {
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const args = ctx.message.text.split(' ').slice(1);
    const userId = args[0];

    if (!userId) {
        return ctx.reply('Please provide the user ID to add to the premium list.\nExample: /addprem 123456789');
    }

    try {
        db.run('INSERT OR REPLACE INTO premium_users (user_id) VALUES (?)', [userId], (err) => {
            if (err) {
                console.error('Error adding premium user:', err.message);
                return ctx.reply('Failed to add premium user.');
            }

            ctx.reply(`User with ID ${userId} has been added to the premium list.`);
        });
    } catch (err) {
        console.error('Error processing addprem command:', err.message);
        ctx.reply('Failed to add premium user.');
    }
});

bot.command('delprem', async (ctx) => {
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const args = ctx.message.text.split(' ').slice(1);
    const userId = args[0];

    if (!userId) {
        return ctx.reply('Please provide the user ID to remove from the premium list.\nExample: /delprem 123456789');
    }

    try {
        db.run('DELETE FROM premium_users WHERE user_id = ?', [userId], (err) => {
            if (err) {
                console.error('Error deleting premium user:', err.message);
                return ctx.reply('Failed to remove premium user.');
            }

            ctx.reply(`User with ID ${userId} has been removed from the premium list.`);
        });
    } catch (err) {
        console.error('Error processing delprem command:', err.message);
        ctx.reply('Failed to remove premium user.');
    }
});

bot.command('listprem', async (ctx) => {
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    try {
        db.all('SELECT * FROM premium_users', [], async (err, rows) => {
            if (err) {
                console.error('Error retrieving premium users:', err.message);
                return ctx.reply('Failed to retrieve premium user list.');
            }

            if (rows.length === 0) {
                return ctx.reply('No premium users found.');
            }

            let premiumList = '';
            for (const [index, row] of rows.entries()) {
                try {
                    const user = await ctx.telegram.getChat(row.user_id);
                    premiumList += `
${index + 1}. Username: ${user.username || 'N/A'} | ID: ${user.id}
                    `;
                } catch (err) {
                    console.error('Error fetching premium user data:', err.message);
                    premiumList += `
${index + 1}. User with ID ${row.user_id} (could not fetch data)
                    `;
                }
            }

            ctx.reply(`Premium Users List:\n${premiumList}`);
        });
    } catch (err) {
        console.error('Error processing listprem command:', err.message);
        ctx.reply('Failed to retrieve premium user list.');
    }
});


bot.command('broadcast', async (ctx) => {
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const message = ctx.message.text.replace('/broadcast', '').trim();

    if (!message) {
        return ctx.reply('Please enter a message to send.');
    }

    const decoratedMessage =`
📣 *Broadcast by @Reyvinaldo* 📣

    
${message}
    
    
Join Ivynnio Official Channels:
- @IvynnioScript
- @ivynnio
    `;
    
    try {
        const users = await getAllUsers();
        if (users.length === 0) {
            return ctx.reply('No users to send the message.');
        }

        const promises = users.map(user => {
            const chatId = user.user_id;
            return ctx.telegram.sendMessage(chatId, decoratedMessage, { parse_mode: 'Markdown' })
                .then(() => `${user.first_name || 'N/A'} ${user.last_name || 'N/A'}`)
                .catch(() => null);
        });

        const results = await Promise.all(promises);
        const successList = results.filter(result => result !== null);

        if (successList.length > 0) {
            const successMessage = `Message successfully sent to:\n\n` + successList.join('\n');
            ctx.reply(successMessage);
        } else {
            ctx.reply('No users received the message.');
        }

    } catch (err) {
        console.error('Error sending broadcast message:', err.message);
        ctx.reply(`Failed to send message: ${err.message}`);
    }
});



bot.command('check', async (ctx) => {
    const user = ctx.from;

    db.get(
        `SELECT * FROM users WHERE user_id = ?`,
        [user.id],
        async (err, row) => {
            if (err) {
                console.error('Error retrieving user:', err.message);
                return ctx.reply('Error retrieving data.');
            }

            if (!row) {
                return ctx.reply('User data not found in the database.');
            }

            const userInfo = `
**Information of @${row.username || 'N/A'}:**
User ID: ${row.user_id}
First Name: ${row.first_name}
Last Name: ${row.last_name}
Username: @${row.username || 'N/A'}
Status: ${row.status_role}
Last Message Time: ${row.message_time}
            `.trim();

            try {
                const photos = await ctx.telegram.getUserProfilePhotos(user.id);
                if (photos.total_count > 0) {
                    const profilePhoto = photos.photos[0][0].file_id;
                    await ctx.replyWithPhoto(profilePhoto, {
                        caption: userInfo,
                        parse_mode: 'Markdown'
                    });
                } else {
                    await ctx.replyWithMarkdown(userInfo);
                }
            } catch (err) {
                console.error('Error fetching profile photo:', err.message);
                await ctx.reply('Failed to fetch profile photo.');
            }
        }
    );
});

bot.command('filter', async (ctx) => {
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const args = ctx.message.text.split(' ').slice(1);
    const filterText = args[0];
    const responseText = args.slice(1).join(' ');

    if (!filterText || !responseText) {
        return ctx.reply('Please enter a valid filter and response.\nExample: /filter hello hi');
    }

    try {
        db.run(`
            INSERT OR REPLACE INTO filters (filter_text, response_text)
            VALUES (?, ?)
        `, [filterText, responseText], (err) => {
            if (err) {
                console.error('Error adding filter:', err.message);
                return ctx.reply('Failed to add filter.');
            }

            ctx.reply(`Filter "${filterText}" added with response "${responseText}".`);
        });
    } catch (err) {
        console.error('Error processing filter command:', err.message);
        ctx.reply('Failed to add filter.');
    }
});

bot.command('filters', async (ctx) => {
    try {
        db.all('SELECT * FROM filters', [], (err, rows) => {
            if (err) {
                console.error('Error retrieving filters:', err.message);
                return ctx.reply('Failed to fetch filters list.');
            }

            if (rows.length === 0) {
                return ctx.reply('No filters registered.');
            }

            let filtersList = rows.map((row, index) => `${index + 1}. ${row.filter_text} => ${row.response_text}`).join('\n');
            ctx.reply(`Filters list:\n${filtersList}`);
        });
    } catch (err) {
        console.error('Error processing filters command:', err.message);
        ctx.reply('Failed to fetch filters list.');
    }
});

bot.command('unfilter', async (ctx) => {
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const args = ctx.message.text.split(' ').slice(1);
    const filterText = args.join(' ');

    if (!filterText) {
        return ctx.reply('Please enter the filter to remove.\nExample: /unfilter hello');
    }

    try {
        db.run('DELETE FROM filters WHERE filter_text = ?', [filterText], (err) => {
            if (err) {
                console.error('Error deleting filter:', err.message);
                return ctx.reply('Failed to remove filter.');
            }

            ctx.reply(`Filter "${filterText}" removed.`);
        });
    } catch (err) {
        console.error('Error processing unfilter command:', err.message);
        ctx.reply('Failed to remove filter.');
    }
});

async function isBotKicked(groupId) {
    try {
        const memberStatus = await bot.telegram.getChatMember(groupId, bot.botInfo.id);
        if (memberStatus.status === 'kicked') {
            return true;
        }
        return false;
    } catch (error) {
        console.error('Error while checking bot status:', error);
        return false;
    }
}

bot.on('message', async (ctx) => {
    const chatId = ctx.chat.id;

    const kicked = await isBotKicked(chatId);

    if (kicked) {
        console.log(`Bot was kicked from group ${chatId}. Ignoring message.`);
        return;
    }
});

bot.launch()
    .then(() => console.log('Bot started successfully!'))
    .catch((err) => console.error('Error launching bot:', err.message));
