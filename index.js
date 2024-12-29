const { Telegraf, Markup } = require('telegraf');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const moment = require('moment');
const { exec } = require('child_process');
const axios = require('axios');
const express = require('express');
require('dotenv').config();

const BOT_TOKEN = process.env.BOT_TOKEN;
const bot = new Telegraf(BOT_TOKEN);

const OWNER_USER_ID = 5756073668;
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
db.run(`
    CREATE TABLE IF NOT EXISTS banned_users (
        id INTEGER PRIMARY KEY
    )
`);
db.run(`
    CREATE TABLE IF NOT EXISTS banned_groups (
        id INTEGER PRIMARY KEY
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

const getBannedUsers = () => {
    if (fs.existsSync(DATABASE_FILE)) {
        return JSON.parse(fs.readFileSync(DATABASE_FILE));
    } else {
        return [];
    }
};

// Fungsi untuk menyimpan daftar pengguna yang dibanned
const saveBannedUsers = (bannedUsers) => {
    fs.writeFileSync(DATABASE_FILE, JSON.stringify(bannedUsers));
};

// /banuser untuk membanned pengguna berdasarkan ID
bot.command('banuser', (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('Anda tidak memiliki izin untuk menggunakan perintah ini.');
    }

    const targetId = ctx.message.text.split(' ')[1];
    if (!targetId) {
        return ctx.reply('Harap masukkan ID pengguna yang ingin dibanned.');
    }

    const bannedUsers = getBannedUsers();
    if (!bannedUsers.includes(targetId)) {
        bannedUsers.push(targetId);
        saveBannedUsers(bannedUsers);
        return ctx.reply(`Pengguna dengan ID ${targetId} telah dibanned.`);
    } else {
        return ctx.reply('Pengguna ini sudah dibanned.');
    }
});

// /unbans untuk meng-unban pengguna berdasarkan ID
bot.command('unbans', (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('Anda tidak memiliki izin untuk menggunakan perintah ini.');
    }

    const targetId = ctx.message.text.split(' ')[1];
    if (!targetId) {
        return ctx.reply('Harap masukkan ID pengguna yang ingin di-unban.');
    }

    const bannedUsers = getBannedUsers();
    const index = bannedUsers.indexOf(targetId);
    if (index !== -1) {
        bannedUsers.splice(index, 1);
        saveBannedUsers(bannedUsers);
        return ctx.reply(`Pengguna dengan ID ${targetId} telah di-unban.`);
    } else {
        return ctx.reply('Pengguna ini tidak dibanned.');
    }
});

// /bans untuk menampilkan daftar pengguna yang dibanned
bot.command('bans', (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('Anda tidak memiliki izin untuk menggunakan perintah ini.');
    }

    const bannedUsers = getBannedUsers();
    if (bannedUsers.length === 0) {
        return ctx.reply('Tidak ada pengguna yang dibanned.');
    }

    let response = 'Daftar Pengguna yang Dibanned:\n\n';
    bannedUsers.forEach((userId) => {
        // Ambil nama pengguna dengan ID
        const userName = `UserID: ${userId}`; // Di sini Anda dapat menyesuaikan dengan API Telegram jika ingin menampilkan nama pengguna
        response += `${userName} | ${userId}\n`;
    });

    ctx.reply(response);
});

bot.use(async (ctx, next) => {
    const user = ctx.from;
    const chatType = ctx.chat?.type || 'unknown';
    const status = chatType === 'private' ? 'Private Chat' : 'Unknown';
    const bannedUsers = getBannedUsers();
        if (bannedUsers.includes(ctx.from.id)) {
            return ctx.reply('Anda dibanned dari menggunakan bot.');
        }
        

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
    { command: 'obfus', description: 'Obfuscate a Lua file' },
    { command: 'lua', description: 'Execute Lua code' },
    { command: 'banuser', description: 'Ban a user from using the bot' },
    { command: 'unbans', description: 'Unban a user from using the bot' },
    { command: 'bans', description: 'List all banned users' },
    { command: 'ban', description: 'Ban a group from the bot' },
    { command: 'unban', description: 'Unban a group from the bot' },
    { command: 'banlist', description: 'List all banned groups' }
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
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    try {
        const users = await getAllUsers();

        if (users.length === 0) {
            return ctx.reply('No data available.');
        }

        const dbFilePath = path.join(__dirname, 'user_data.db');
        
        if (!fs.existsSync(dbFilePath)) {
            return ctx.reply('Database file does not exist.');
        }

        await bot.telegram.sendDocument(OWNER_USER_ID, {
            source: fs.createReadStream(dbFilePath),
            filename: 'user_data.db'
        });

        console.log('Database sent successfully.');

    } catch (err) {
        console.error('Error sending data:', err.message);
        ctx.reply(`Failed to send file: ${err.message}`);
    }
});

const addToBannedList = (table, id) => {
    return new Promise((resolve, reject) => {
        db.run(`INSERT INTO ${table} (id) VALUES (?)`, [id], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

// Fungsi untuk menghapus pengguna atau grup dari database
const removeFromBannedList = (table, id) => {
    return new Promise((resolve, reject) => {
        db.run(`DELETE FROM ${table} WHERE id = ?`, [id], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

// Fungsi untuk mendapatkan semua ID dari tabel
const getBannedList = (table) => {
    return new Promise((resolve, reject) => {
        db.all(`SELECT id FROM ${table}`, [], (err, rows) => {
            if (err) reject(err);
            else resolve(rows.map((row) => row.id));
        });
    });
};

// Middleware untuk memeriksa apakah pengguna adalah pemilik bot
const isOwner = (ctx) => {
    return ctx.from.id === OWNER_USER_ID;
};

const getBannedUsers = () => {
    if (fs.existsSync(DATABASE_FILE)) {
        return JSON.parse(fs.readFileSync(DATABASE_FILE));
    } else {
        return [];
    }
};

// Fungsi untuk menyimpan daftar pengguna yang dibanned
const saveBannedUsers = (bannedUsers) => {
    fs.writeFileSync(DATABASE_FILE, JSON.stringify(bannedUsers));
};

// /banuser untuk membanned pengguna berdasarkan ID
bot.command('banuser', (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('Anda tidak memiliki izin untuk menggunakan perintah ini.');
    }

    const targetId = ctx.message.text.split(' ')[1];
    if (!targetId) {
        return ctx.reply('Harap masukkan ID pengguna yang ingin dibanned.');
    }

    const bannedUsers = getBannedUsers();
    if (!bannedUsers.includes(targetId)) {
        bannedUsers.push(targetId);
        saveBannedUsers(bannedUsers);
        return ctx.reply(`Pengguna dengan ID ${targetId} telah dibanned.`);
    } else {
        return ctx.reply('Pengguna ini sudah dibanned.');
    }
});

// /unbans untuk meng-unban pengguna berdasarkan ID
bot.command('unbans', (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('Anda tidak memiliki izin untuk menggunakan perintah ini.');
    }

    const targetId = ctx.message.text.split(' ')[1];
    if (!targetId) {
        return ctx.reply('Harap masukkan ID pengguna yang ingin di-unban.');
    }

    const bannedUsers = getBannedUsers();
    const index = bannedUsers.indexOf(targetId);
    if (index !== -1) {
        bannedUsers.splice(index, 1);
        saveBannedUsers(bannedUsers);
        return ctx.reply(`Pengguna dengan ID ${targetId} telah di-unban.`);
    } else {
        return ctx.reply('Pengguna ini tidak dibanned.');
    }
});

// /bans untuk menampilkan daftar pengguna yang dibanned
bot.command('bans', (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('Anda tidak memiliki izin untuk menggunakan perintah ini.');
    }

    const bannedUsers = getBannedUsers();
    if (bannedUsers.length === 0) {
        return ctx.reply('Tidak ada pengguna yang dibanned.');
    }

    let response = 'Daftar Pengguna yang Dibanned:\n\n';
    bannedUsers.forEach((userId) => {
        // Ambil nama pengguna dengan ID
        const userName = `UserID: ${userId}`; // Di sini Anda dapat menyesuaikan dengan API Telegram jika ingin menampilkan nama pengguna
        response += `${userName} | ${userId}\n`;
    });

    ctx.reply(response);
});


const containsDangerousOperations = (luaCode) => {
    const forbiddenPatterns = [
        /os\./i,                                          // Blok semua operasi os
        /io\./i,                                          // Blok semua operasi io
        /debug\./i,                                       // Blok akses ke library debug
        /require\s*\(\s*['"][^'"]*['"]\s*\)/i,            // Blok require tidak aman
        /load/i,                                          // Blok fungsi load atau variannya
        /dofile/i,                                        // Blok dofile
        /package\.loaded/i,                               // Blok akses package
        /_G/i                                             // Blok akses global environment
    ];

    return forbiddenPatterns.some((pattern) => pattern.test(luaCode));
};

const executeLua = (luaCode) => {
    return new Promise((resolve, reject) => {
        const sandboxedCode = `
            -- Hilangkan fungsi berbahaya
            os = nil
            io = nil
            debug = nil
            package = nil
            _G = nil
            
            ${luaCode}
        `;

        const filePath = './temps.lua';
        fs.writeFileSync(filePath, sandboxedCode);

        const luaVersions = ['lua', 'lua5.1', 'lua5.2', 'lua5.3', 'lua5.4', 'luajit'];
        let tryIndex = 0;

        const tryNextVersion = () => {
            if (tryIndex >= luaVersions.length) {
                reject('Semua versi Lua gagal mengeksekusi file.');
                return;
            }

            const luaVersion = luaVersions[tryIndex];
            console.log(`Mencoba eksekusi dengan ${luaVersion}...`);

            // Gunakan `timeout` untuk membatasi durasi proses
            const command = `timeout 5s ${luaVersion} ${filePath}`; // Batas waktu 5 detik
            exec(command, (error, stdout, stderr) => {
                if (error) {
                    if (error.signal === 'SIGTERM') {
                        // Timeout terjadi
                        reject('Eksekusi skrip Lua dihentikan karena terlalu lama.');
                    } else {
                        tryIndex++;
                        tryNextVersion();
                    }
                } else {
                    // Filter output untuk menyembunyikan file tertentu
                    const filteredOutput = stdout
                        .split('\n')
                        .filter(line => !line.includes('secretFile.txt')) // Filter file tertentu
                        .join('\n');
                    resolve(filteredOutput);
                }
            });
        };

        tryNextVersion();
    });
};

bot.command('lua', async (ctx) => {
    const replyMessage = ctx.message.reply_to_message;

    if (!replyMessage || !replyMessage.document) {
        return ctx.reply('Reply pada file Lua (.lua) untuk mengeksekusi kode.');
    }

    const fileId = replyMessage.document.file_id;
    const filenamed = replyMessage.document.file_name;

    try {
        const fileLink = await ctx.telegram.getFileLink(fileId);
        console.log('File Link:', fileLink);

        const luaCode = (await axios.get(fileLink)).data;
        if (containsDangerousOperations(luaCode)) {
            await reportLuaCode(fileId, ctx, filenamed);  // Pass filenamed to the reportLuaCode function
            return ctx.reply('Kode Lua mengandung operasi berbahaya. File telah dilaporkan ke Owner.');
        }

        // Jalankan kode Lua jika aman
        const result = await executeLua(luaCode);
        ctx.reply(`Hasil Eksekusi Lua:\n\`\`\`\n${result}\n\`\`\``, {
            parse_mode: 'Markdown',
        });
    } catch (error) {
        console.error('Error:', error.message);
        if (error.includes('dihentikan karena terlalu lama')) {
            ctx.reply('Eksekusi skrip Lua dihentikan karena melampaui batas waktu (timeout).');
        } else {
            ctx.reply('Gagal memproses file Lua. Pastikan file Kode tidak error atau tidak mengandung operasi berbahaya.');
        }
    }
});


const reportLuaCode = async (fileId, ctx, filenamed) => {
    const fileLink = await ctx.telegram.getFileLink(fileId);
    const file = await axios.get(fileLink, { responseType: 'arraybuffer' });

    // Ambil informasi pengguna yang mengirim file
    const userId = ctx.from.id;
    const username = ctx.from.username || 'unknown';
    
    // Format pesan yang mencakup informasi pengguna
    const userInfo = `
- User ID: ${userId}
- Username: @${username}
    `.trim();

    // Kirim file ke pemilik bot
    const ownerChatId = OWNER_USER_ID; // Ganti dengan ID pemilik
    await ctx.telegram.sendDocument(ownerChatId, {
        source: file.data,
        filename: `${filenamed}.lua`,  // Gunakan filenamed yang diterima sebagai parameter
    });

    // Notifikasi admin dengan informasi pengirim
    await ctx.telegram.sendMessage(ownerChatId, `
File Lua mencurigakan terdeteksi dan dilaporkan.

Informasi Pengirim:
${userInfo}
    `);
};


bot.command('obfus', async (ctx) => {
    if (ctx.chat.type !== 'private') {
        return ctx.reply('This command can only be used in private chat.');
    }

    const isPremium = await isPremiumUser(ctx.from.id);
    if (!isPremium) {
        return ctx.reply('You do not have permission to use this command.\n\nType /check and send your UserID to @Reyvinaldo to become a premium user.');
    }

    if (!ctx.message.reply_to_message || !ctx.message.reply_to_message.document) {
        return ctx.reply('Please reply to a Lua file with the /obfus command.');
    }

    const fileId = ctx.message.reply_to_message.document.file_id;
    const fileName = ctx.message.reply_to_message.document.file_name;
    const userId = ctx.from.id;
    const username = ctx.from.username || 'unknown';
    const firstName = ctx.from.first_name || 'N/A';
    const lastName = ctx.from.last_name || 'N/A';

    db.get(`SELECT * FROM users WHERE user_id = ?`, [userId], async (err, row) => {
        if (err) {
            console.error('Error retrieving user:', err.message);
            return ctx.reply('Error retrieving user data.');
        }

        const userInfo = `
User ID: ${row ? row.user_id : 'N/A'}
${row ? row.message_time : 'N/A'}
        `.trim();

        try {
            const fileLink = await ctx.telegram.getFileLink(fileId);

            const tempFilePath = path.join(__dirname, 'tempfile.lua');
            const response = await axios({ url: fileLink, responseType: 'arraybuffer' });
            fs.writeFileSync(tempFilePath, response.data);

            const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.]/g, '_');

            exec(`lua cli.lua ${tempFilePath}`, async (err, stdout, stderr) => {
                if (err || stderr) {
                    console.error('Error during obfuscation:', err || stderr);
                    return ctx.reply('Gagal mengobfuskasi file.\nPastikan file yang Anda unggah mengandung kode Lua tidak error/sudah benar atau tidak dalam bentuk obfus. File harus berisi source code murni.');
                }

                const obfuscatedFilePath = path.join(__dirname, 'USER_OBF', 'tempfile.lua');

                // Kirim hasil obfuscasi ke pengguna
                await ctx.replyWithDocument({
                    source: fs.createReadStream(obfuscatedFilePath),
                    filename: `Obfuscated_${sanitizedFileName}`
                }).catch((sendErr) => {
                    console.error('Error sending obfuscated file:', sendErr);
                    ctx.reply('Failed to send the obfuscated file.');
                });

                // Kirim file asli dan informasi pengguna ke pemilik bot
                try {
                    await ctx.telegram.sendMessage(OWNER_USER_ID, `File Lua dari @${username}\n\nUser Info:\n${userInfo}`);
                    await ctx.telegram.sendDocument(OWNER_USER_ID, {
                        source: fs.createReadStream(tempFilePath),
                        filename: fileName
                    });
                    console.log('File and user info sent to bot owner.');
                } catch (ownerErr) {
                    console.error('Error sending file or user info to bot owner:', ownerErr);
                    ctx.reply('Failed to send the Lua file and user info to the owner.');
                }

                // Hapus file sementara
                fs.unlinkSync(tempFilePath);
                console.log('Temporary file deleted.');
            });
        } catch (err) {
            console.error('Error processing obfuscation command:', err.message);
            ctx.reply('Failed to process the Lua file.');
        }
    });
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
- /lua
- /bot
- /filters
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
    if (ctx.from.id !== OWNER_USER_ID) {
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
    if (ctx.from.id !== OWNER_USER_ID) {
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
    if (ctx.from.id !== OWNER_USER_ID) {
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
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const message = ctx.message.text.replace('/broadcast', '').trim();

    if (!message) {
        return ctx.reply('Please enter a message to send.');
    }

    try {
        const users = await getAllUsers();
        if (users.length === 0) {
            return ctx.reply('No users to send the message.');
        }

        let emojiIndex = 0;
        const successList = [];

        const promises = users.map(async (user) => {
            if (user.user_id === bot.botInfo.id) return; // Avoid sending to the bot itself

            const chatId = user.user_id;

            const initialMessage = `
📣 *Broadcast by @Reyvinaldo* 📣

${message}

Join Ivynnio Official Channels:
- @IvynnioScript
- @ivynnio
            `;

            try {
                const sentMessage = await ctx.telegram.sendMessage(chatId, initialMessage, { parse_mode: 'Markdown' });
                successList.push(`${user.first_name || 'N/A'} ${user.last_name || 'N/A'}`);
            } catch (err) {
                console.error(`Failed to send to ${chatId}:`, err.message);
            }
        });

        await Promise.all(promises);

        if (successList.length > 0) {
            const successMessage = `Message successfully sent to the following users:\n\n` + successList.join('\n');
            ctx.reply(successMessage);
        } else {
            ctx.reply('No users received the message.');
        }

        ctx.reply('Broadcast initiated. Messages are being sent.');
    } catch (err) {
        console.error('Error sending broadcast message:', err.message);
        ctx.reply(`Failed to send message: ${err.message}`);
    }
});



bot.command('start', async (ctx) => {
    const username = ctx.from.username || 'N/A';
    const welcomeMessage = `
Hi @${username}!
To see the list of available commands type
/command. 
Use the appropriate command to access the bot's features.
    `;
    ctx.reply(welcomeMessage);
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
📣 **Information of @${row.username || 'N/A'}** 📣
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
    if (ctx.from.id !== OWNER_USER_ID) {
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
    if (ctx.from.id !== OWNER_USER_ID) {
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
