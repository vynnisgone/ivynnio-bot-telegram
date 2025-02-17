const { Telegraf, Markup } = require('telegraf');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const moment = require('moment');
const { exec } = require('child_process');
const axios = require('axios');
const chokidar = require('chokidar');
const LocalSession = require('telegraf-session-local');
require('dotenv').config();

const express = require('express');
const https = require('https');
const app = express();
const port = process.env.PORT || 3000;

const BOT_TOKEN = process.env.BOT_TOKEN;
const bot = new Telegraf(BOT_TOKEN);

const OWNER_USER_ID = 5756073668;
const DATABASE_FILE = 'user_data.db';

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_USERNAME = process.env.GITHUB_USERNAME;
const GITHUB_REPO = process.env.GITHUB_REPO;
const GITHUB_BRANCH = process.env.GITHUB_BRANCH;

const db = new sqlite3.Database(DATABASE_FILE, (err) => {
    if (err) console.error('Database error:', err.message);
    console.log('Connected to SQLite database.');
});

db.run(`CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY,
    first_name TEXT,
    last_name TEXT,
    username TEXT,
    status_role TEXT,
    message_time TEXT
)`);

db.run(`CREATE TABLE IF NOT EXISTS filters (
    filter_text TEXT PRIMARY KEY,
    response_text TEXT
)`);

db.run(`CREATE TABLE IF NOT EXISTS premium_users (
    user_id INTEGER PRIMARY KEY
)`);

db.run(`CREATE TABLE IF NOT EXISTS messages (
    message_id INTEGER PRIMARY KEY,
    chat_id INTEGER,
    user_id INTEGER,
    timestamp TEXT
)`);

bot.use(new LocalSession({ database: 'session.json' }).middleware());
async function updateDatabaseOnGitHub(newUserId) {
    try {
        const fileContent = fs.readFileSync(DATABASE_FILE, { encoding: 'base64' });

        const { data: fileData } = await axios.get(
            `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`,
            {
                headers: {
                    Authorization: `Bearer ${GITHUB_TOKEN}`,
                    Accept: 'application/vnd.github.v3+json',
                },
            }
        );

        const fileSHA = fileData.sha;

        const now = new Date();
        const timestamp = now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' });

        await axios.put(
            `https://api.github.com/repos/${GITHUB_USERNAME}/${GITHUB_REPO}/contents/${DATABASE_FILE}`,
            {
                message: `Auto-update database at ${timestamp}`,
                committer: {
                    name: 'Telegram Bot',
                    email: 'ivynniobot@gmail.com',
                },
                content: fileContent,
                sha: fileSHA,
                branch: GITHUB_BRANCH,
            },
            {
                headers: {
                    Authorization: `Bearer ${GITHUB_TOKEN}`,
                    Accept: 'application/vnd.github.v3+json',
                },
            }
        );

        console.log('Database updated on GitHub.');

        // Hitung total user setelah update
        db.all(`SELECT COUNT(*) AS total, 
                       SUM(CASE WHEN status_role = 'active' THEN 1 ELSE 0 END) AS active,
                       SUM(CASE WHEN status_role = 'inactive' THEN 1 ELSE 0 END) AS inactive 
                FROM users`, [], (err, rows) => {
            if (err) {
                console.error('Database error:', err.message);
                return;
            }

            const totalUsers = rows[0].total;
            const activeUsers = rows[0].active;
            const inactiveUsers = rows[0].inactive;

            const ownerMessage = `✅ Database berhasil di-update ke GitHub!\n\n` +
                `🆕 ID User Baru: ${newUserId}\n` +
                `📊 Statistik Database:\n` +
                `👥 Total User: ${totalUsers}\n` +
                `🟢 Aktif: ${activeUsers}\n` +
                `🔴 Nonaktif: ${inactiveUsers}`;

            bot.telegram.sendMessage(OWNER_USER_ID, ownerMessage);
        });

    } catch (error) {
        console.error('Error updating GitHub:', error.response?.data || error.message);
    }
}

bot.command('update', (ctx) => {
    const ownerId = OWNER_USER_ID;
    if (ctx.from.id === ownerId) {
        console.log('Owner requested update, updating GitHub database...');
        updateDatabaseOnGitHub();
        ctx.reply('Database updated on GitHub!', { reply_to_message_id: ctx.message.message_id });
    } else {
        ctx.reply('You are not authorized to use this command.', { reply_to_message_id: ctx.message.message_id });
    }
});



let botStartTime = Date.now();

// bot.command('bot', (ctx) => {
//     const currentTime = Date.now();
//     const elapsedTime = currentTime - botStartTime;
    
//     const minutes = Math.floor(elapsedTime / 60000);
//     const seconds = Math.floor((elapsedTime % 60000) / 1000);

//     ctx.reply(`Bot running: ${minutes} minutes ${seconds} seconds.\nOwner: @Reyvinaldo\nJoin Here:\n@IvynnioScript\n@ivynnio`, { reply_to_message_id: ctx.message.message_id });
// });

function saveUserToDB(user) {
    const { id, first_name, last_name, username, status, message_time } = user;
    db.run(
        `
        INSERT OR REPLACE INTO users (user_id, first_name, last_name, username, status_role, message_time)
        VALUES (?, ?, ?, ?, ?, ?)
        `,
        [id, first_name, last_name, username, status, message_time],
        function (err) {
            if (err) {
                console.error('Error saving user:', err);
            } else {
                console.log(`User ${id} saved/updated.`);
            }
        }
    );
}


bot.use(async (ctx, next) => {
    // Jika pesan sudah dibalas sebelumnya, abaikan
    if (ctx.message?.reply_to_message) {
        console.log('Pesan ini sudah dibalas, mengabaikan...');
        return; // Menghentikan eksekusi middleware lebih lanjut
    }

    // Simpan fungsi asli sendMessage
    const originalSendMessage = ctx.telegram.sendMessage;

    // Override sendMessage untuk menambahkan reply_to_message_id
    ctx.telegram.sendMessage = async (chatId, text, opts) => {
        // Cek apakah ctx.message ada dan tentukan reply_to_message_id
        const replyOptions = ctx.message?.message_id
            ? { reply_to_message_id: ctx.message.message_id }
            : {};

        // Gabungkan opsi yang ada dengan replyOptions
        const combinedOptions = { ...opts, ...replyOptions };

        try {
            // Panggil sendMessage asli dengan opsi yang sudah diperbarui
            return await originalSendMessage.call(ctx.telegram, chatId, text, combinedOptions);
        } catch (error) {
            // Tangani error jika terjadi
            console.error('Error saat mengirim pesan:', error.message);
        }
    };

    // Proses lainnya (menyimpan data pengguna ke database)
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
    { command: 'broadcast', description: 'Send a broadcast message (Owner only)' },
    { command: 'filter', description: 'Add a filter (Owner only)' },
    { command: 'filters', description: 'View all filters' },
    { command: 'unfilter', description: 'Remove a filter (Owner only)' },
    { command: 'addprem', description: 'Add a premium user (Owner only)' },
    { command: 'delprem', description: 'Remove a premium user (Owner only)' },
    { command: 'listprem', description: 'List all premium users (Owner only)' },
    { command: 'obfus', description: 'Obfuscate a Lua file (Premium only)' },
    { command: 'lua', description: 'Execute Lua code' },
    { command: 'steamtools', description: 'Get Steam Tools (Premium only)' },
    { command: 'update', description: 'Update database to GitHub (Owner only)' },
    { command: 'send', description: 'Send database file to owner (Owner only)' },
    { command: 'bclist', description: 'List failed broadcast users (Owner only)' },
    { command: 'usercommands', description: 'List user commands' },
    { command: 'premiumcommands', description: 'List premium commands' },
    { command: 'ownercommands', description: 'List owner commands' },
    { command: 'allcommands', description: 'List all commands' }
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
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        const users = await getAllUsers();

        if (users.length === 0) {
            return ctx.reply('No data available.', { reply_to_message_id: ctx.message.message_id });
        }

        const dbFilePath = path.join(__dirname, 'user_data.db');
        
        if (!fs.existsSync(dbFilePath)) {
            return ctx.reply('Database file does not exist.', { reply_to_message_id: ctx.message.message_id });
        }

        await bot.telegram.sendDocument(OWNER_USER_ID, {
            source: fs.createReadStream(dbFilePath),
            filename: 'user_data.db'
        });

        console.log('Database sent successfully.');

    } catch (err) {
        console.error('Error sending data:', err.message);
        ctx.reply(`Failed to send file: ${err.message}`, { reply_to_message_id: ctx.message.message_id });
    }
});

const containsDangerousOperations = (luaCode) => {
    const forbiddenPatterns = [
        /os\./i,
        /io\./i,
        /debug\./i,
        /require\s*\(\s*['"][^'"]*['"]\s*\)/i,
        /load/i,
        /dofile/i,
        /package\.loaded/i,
        /_G/i
    ];

    return forbiddenPatterns.some((pattern) => pattern.test(luaCode));
};

const executeLua = (luaCode, ctx, filenamed) => {
    return new Promise((resolve, reject) => {
        const sandboxedCode = `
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

            const command = `timeout 5s ${luaVersion} ${filePath}`;
            exec(command, (error, stdout, stderr) => {
                if (error) {
                    if (error.signal === 'SIGTERM') {
                        notifyOwnerTimeout(ctx, filenamed);
                        reject('Eksekusi skrip Lua dihentikan karena terlalu lama.');
                    } else {
                        tryIndex++;
                        tryNextVersion();
                    }
                } else {
                    const filteredOutput = stdout
                        .split('\n')
                        .filter(line => !line.includes('secretFile.txt'))
                        .join('\n');
                    resolve(filteredOutput);
                }
            });
        };

        tryNextVersion();
    });
};

const notifyOwnerTimeout = async (ctx, filenamed) => {
    const fileId = ctx.message.reply_to_message.document.file_id;
    const fileLink = await ctx.telegram.getFileLink(fileId);
    const file = await axios.get(fileLink, { responseType: 'arraybuffer' });

    const userId = ctx.from.id;
    const username = ctx.from.username || 'unknown';

    const userInfo = `
- User ID: ${userId}
- Username: @${username}
- File Name: ${filenamed}
    `.trim();

    const ownerChatId = OWNER_USER_ID;
    await ctx.telegram.sendDocument(ownerChatId, {
        source: file.data,
        filename: `${filenamed}.lua`,
    });

    await ctx.telegram.sendMessage(ownerChatId, `
Skrip Lua menyebabkan timeout telah dihentikan.

Informasi Pengirim:
${userInfo}
    `);
};

bot.command('steamtools', async (ctx) => {
    const userId = ctx.from.id;
    const username = ctx.from.username ? `@${ctx.from.username}` : 'N/A';
    
    // Check if the user is a premium member
    const isPremium = await isPremiumUser(userId);

    if (!isPremium) {
        const replyOptions = ctx.message.message_id
            ? { reply_to_message_id: ctx.message.message_id }
            : {};

        await ctx.reply(
            '❌ You are not a premium user.\n\n' +
            'Please choose an option below:',
            Markup.inlineKeyboard([
                [Markup.button.callback('Buy Premium', 'buy_premium')],
                [Markup.button.callback('Check Price', 'check_price')],
                [Markup.button.callback('Testimonials', 'testimonials')]
            ])
        );

        await bot.telegram.sendMessage(
            OWNER_USER_ID,
            `🚨 *Unauthorized Access Attempt* 🚨\n\n` +
            `👤 *User:* ${username}\n` +
            `🆔 *User ID:* [${userId}](tg://user?id=${userId})\n\n` +
            `❗ This user attempted to access /steamtools without premium access.`,
            { parse_mode: 'Markdown' }
        );

        return;
    }

    const steamToolsFilePath = path.join(__dirname, 'steamtools.zip');

    if (!fs.existsSync(steamToolsFilePath)) {
        return ctx.reply('⚠️ *steamtools.zip* file not found.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        await ctx.replyWithDocument({
            source: fs.createReadStream(steamToolsFilePath),
            filename: 'steamtools.zip'
        });

        console.log(`File steamtools.zip successfully sent to premium user ${userId}.`);

        await bot.telegram.sendMessage(
            OWNER_USER_ID,
            `✅ *Premium Access Granted* ✅\n\n` +
            `👤 *User:* ${username}\n` +
            `🆔 *User ID:* [${userId}](tg://user?id=${userId})\n\n` +
            `This user successfully accessed /steamtools.`,
            { parse_mode: 'Markdown' }
        );

    } catch (err) {
        console.error('Failed to send steamtools.zip:', err.message);
        ctx.reply('❌ Failed to send *steamtools.zip*.', { reply_to_message_id: ctx.message.message_id });
    }
});

// Action handlers for inline buttons

bot.action('buy_premium', async (ctx) => {
    await ctx.answerCbQuery();  // Close the inline keyboard
    await ctx.reply(
        'Do you want to buy Steam Unlocker access?\n' +
        'Contact us here: @Reyvinaldo'
    );
});

bot.action('check_price', async (ctx) => {
    await ctx.answerCbQuery();  // Close the inline keyboard
    await ctx.reply(
        'Check out the price for Steam Unlocker here:\n' +
        '@Steam_unlocker'
    );
});

bot.action('testimonials', async (ctx) => {
    await ctx.answerCbQuery();  // Close the inline keyboard
    await ctx.reply(
        'Here are some testimonials from our buyers:\n' +
        '@SteamUnlockerTest'
    );
});

bot.command('lua', async (ctx) => {
    const replyMessage = ctx.message.reply_to_message;

    if (!replyMessage || !replyMessage.document) {
        return ctx.reply('Reply pada file Lua (.lua) untuk mengeksekusi kode.', { reply_to_message_id: ctx.message.message_id });
    }

    const fileId = replyMessage.document.file_id;
    const filenamed = replyMessage.document.file_name;

    try {
        const fileLink = await ctx.telegram.getFileLink(fileId);
        console.log('File Link:', fileLink);

        const luaCode = (await axios.get(fileLink)).data;
        if (containsDangerousOperations(luaCode)) {
            await reportLuaCode(fileId, ctx, filenamed);
            return ctx.reply('Kode Lua mengandung operasi berbahaya. File telah dilaporkan ke Owner.', { reply_to_message_id: ctx.message.message_id });
        }

        const result = await executeLua(luaCode, ctx, filenamed);
        ctx.reply(`Hasil Eksekusi Lua:\n\`\`\`\n${result}\n\`\`\``, {
            parse_mode: 'Markdown',
            reply_to_message_id: ctx.message.message_id
        });
    } catch (error) {
        console.error('Error:', error.message);
        if (error === 'Eksekusi skrip Lua dihentikan karena terlalu lama.') {
            ctx.reply('Eksekusi skrip Lua dihentikan karena melampaui batas waktu (timeout). File telah dilaporkan ke Owner.', { reply_to_message_id: ctx.message.message_id });
        } else {
            ctx.reply('Gagal memproses file Lua. Pastikan file Kode tidak error atau tidak mengandung operasi berbahaya.', { reply_to_message_id: ctx.message.message_id });
        }
    }
});

const reportLuaCode = async (fileId, ctx, filenamed) => {
    const fileLink = await ctx.telegram.getFileLink(fileId);
    const file = await axios.get(fileLink, { responseType: 'arraybuffer' });

    const userId = ctx.from.id;
    const username = ctx.from.username || 'unknown';
    
    const userInfo = `
- User ID: ${userId}
- Username: @${username}
    `.trim();

    const ownerChatId = OWNER_USER_ID;
    await ctx.telegram.sendDocument(ownerChatId, {
        source: file.data,
        filename: `${filenamed}.lua`,
    });

    await ctx.telegram.sendMessage(ownerChatId, `
File Lua mencurigakan terdeteksi dan dilaporkan.

Informasi Pengirim:
${userInfo}
    `);
};

bot.command('obfus', async (ctx) => {
    if (ctx.chat.type !== 'private') {
        return ctx.reply('This command can only be used in private chat.', { reply_to_message_id: ctx.message.message_id });
    }

    const isPremium = await isPremiumUser(ctx.from.id);
    if (!isPremium) {
        return ctx.reply('You do not have permission to use this command.\n\nType /check and send your UserID to @Reyvinaldo to become a premium user.', { reply_to_message_id: ctx.message.message_id });
    }

    if (!ctx.message.reply_to_message || !ctx.message.reply_to_message.document) {
        return ctx.reply('Please reply to a Lua file with the /obfus command.', { reply_to_message_id: ctx.message.message_id });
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
            return ctx.reply('Error retrieving user data.', { reply_to_message_id: ctx.message.message_id });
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
                    return ctx.reply('Gagal mengobfuskasi file.\nPastikan file yang Anda unggah mengandung kode Lua tidak error/sudah benar atau tidak dalam bentuk obfus. File harus berisi source code murni.', { reply_to_message_id: ctx.message.message_id });
                }

                const obfuscatedFilePath = path.join(__dirname, 'USER_OBF', 'tempfile.lua');

                await ctx.replyWithDocument({
                    source: fs.createReadStream(obfuscatedFilePath),
                    filename: `Obfuscated_${sanitizedFileName}`
                }).catch((sendErr) => {
                    console.error('Error sending obfuscated file:', sendErr);
                    ctx.reply('Failed to send the obfuscated file.', { reply_to_message_id: ctx.message.message_id });
                });

                try {
                    await ctx.telegram.sendMessage(OWNER_USER_ID, `File Lua dari @${username}\n\nUser Info:\n${userInfo}`);
                    await ctx.telegram.sendDocument(OWNER_USER_ID, {
                        source: fs.createReadStream(tempFilePath),
                        filename: fileName
                    });
                    console.log('File and user info sent to bot owner.');
                } catch (ownerErr) {
                    console.error('Error sending file or user info to bot owner:', ownerErr);
                    ctx.reply('Failed to send the Lua file and user info to the owner.', { reply_to_message_id: ctx.message.message_id });
                }

                fs.unlinkSync(tempFilePath);
                console.log('Temporary file deleted.');
            });
        } catch (err) {
            console.error('Error processing obfuscation command:', err.message);
            ctx.reply('Failed to process the Lua file.', { reply_to_message_id: ctx.message.message_id });
        }
    });
});

function getAllUsersByStatus() {
    return new Promise((resolve, reject) => {
        db.all(`SELECT user_id, username FROM users WHERE status_role = 'active'`, [], (err, rows) => {
            if (err) {
                console.error("Database error:", err.message);
                return reject(err);
            }
            resolve(rows);
        });
    });
}

// Fungsi untuk format user menjadi link chatable
function formatUser(user) {
    return user.username
        ? `<a href="tg://user?id=${user.user_id}">@${user.username}</a>`
        : `<a href="tg://user?id=${user.user_id}">User ID: ${user.user_id}</a>`;
}

// Perintah broadcast dengan error handling lebih baik
bot.command('broadcast', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const message = ctx.message.text.replace('/broadcast', '').trim();
    if (!message) {
        return ctx.reply('Please enter a message to send.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        const users = await getAllUsersByStatus();
        if (users.length === 0) {
            return ctx.reply('No active users to send the message.', { reply_to_message_id: ctx.message.message_id });
        }

        const results = await Promise.allSettled(users.map(async (user) => {
            try {
                await ctx.telegram.sendMessage(user.user_id, `📣 Broadcast by @Reyvinaldo 📣\n\n${message}`, {
                    parse_mode: 'HTML',
                    disable_web_page_preview: true,
                });
                return { userId: user.user_id, username: user.username, status: 'sent' };
            } catch (err) {
                let status = 'failed';
                if (err.response?.error_code === 403) {
                    status = 'blocked';
                } else if (err.response?.error_code === 400) {
                    if (err.response.description.includes('chat not found')) {
                        status = 'not_found';
                    } else if (err.response.description.includes('user is deactivated')) {
                        status = 'deactivated';
                    }
                }
                return { userId: user.user_id, username: user.username, status };
            }
        }));

        // Simpan hasil broadcast ke session
        if (!ctx.session) ctx.session = {};
        ctx.session.broadcastResults = results.map(r => r.value).filter(Boolean);

        // Tampilkan laporan dengan tombol inline
        ctx.replyWithHTML(
            `📢 *Broadcast Report*\n` +
            `✅ Sent: ${results.filter(r => r.value?.status === 'sent').length}\n` +
            `❌ Failed: ${results.filter(r => r.value?.status === 'failed').length}\n` +
            `🚫 Blocked: ${results.filter(r => r.value?.status === 'blocked').length}\n` +
            `⚠️ Deactivated: ${results.filter(r => r.value?.status === 'deactivated').length}\n` +
            `❓ Not Found: ${results.filter(r => r.value?.status === 'not_found').length}`,
            Markup.inlineKeyboard([
                [Markup.button.callback('✅ Sent', 'show_sent')],
                [Markup.button.callback('❌ Failed', 'show_failed')],
                [Markup.button.callback('🚫 Blocked', 'show_blocked')],
                [Markup.button.callback('⚠️ Deactivated', 'show_deactivated')],
                [Markup.button.callback('❓ Not Found', 'show_not_found')]
            ])
        );

    } catch (err) {
        console.error('Error during broadcast:', err.message);
        ctx.reply(`Failed to send broadcast: ${err.message}`, { reply_to_message_id: ctx.message.message_id });
    }
});

// Handler untuk melihat hasil broadcast
bot.action('show_sent', async (ctx) => {
    if (!ctx.session || !ctx.session.broadcastResults) {
        return ctx.answerCbQuery('No data available.');
    }
    const sentUsers = ctx.session.broadcastResults.filter(r => r.status === 'sent');
    const userList = sentUsers.map(user => `• ${formatUser(user)}`).join('\n') || 'No users found.';
    ctx.editMessageText(`✅ *Sent Users List*\n${userList}`, { parse_mode: 'HTML' });
});

bot.action('show_failed', async (ctx) => {
    if (!ctx.session || !ctx.session.broadcastResults) {
        return ctx.answerCbQuery('No data available.');
    }
    const failedUsers = ctx.session.broadcastResults.filter(r => r.status === 'failed');
    const userList = failedUsers.map(user => `• ${formatUser(user)}`).join('\n') || 'No users found.';
    ctx.editMessageText(`❌ *Failed Users List*\n${userList}`, { parse_mode: 'HTML' });
});

bot.action('show_blocked', async (ctx) => {
    if (!ctx.session || !ctx.session.broadcastResults) {
        return ctx.answerCbQuery('No data available.');
    }
    const blockedUsers = ctx.session.broadcastResults.filter(r => r.status === 'blocked');
    const userList = blockedUsers.map(user => `• ${formatUser(user)}`).join('\n') || 'No users found.';
    ctx.editMessageText(`🚫 *Blocked Users List*\n${userList}`, { parse_mode: 'HTML' });
});

bot.action('show_deactivated', async (ctx) => {
    if (!ctx.session || !ctx.session.broadcastResults) {
        return ctx.answerCbQuery('No data available.');
    }
    const deactivatedUsers = ctx.session.broadcastResults.filter(r => r.status === 'deactivated');
    const userList = deactivatedUsers.map(user => `• ${formatUser(user)}`).join('\n') || 'No users found.';
    ctx.editMessageText(`⚠️ *Deactivated Users List*\n${userList}`, { parse_mode: 'HTML' });
});

bot.action('show_not_found', async (ctx) => {
    if (!ctx.session || !ctx.session.broadcastResults) {
        return ctx.answerCbQuery('No data available.');
    }
    const notFoundUsers = ctx.session.broadcastResults.filter(r => r.status === 'not_found');
    const userList = notFoundUsers.map(user => `• ${formatUser(user)}`).join('\n') || 'No users found.';
    ctx.editMessageText(`❓ *Not Found Users List*\n${userList}`, { parse_mode: 'HTML' });
});


bot.command('command', (ctx) => {
    let commandList = `
List Commands :
- /usercommands
- /premiumcommands
- /ownercommands
- /allcommands
    `;

    ctx.reply(commandList, { reply_to_message_id: ctx.message.message_id });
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
    ctx.reply(commandList, { reply_to_message_id: ctx.message.message_id });
});

bot.command('premiumcommands', (ctx) => {
    let commandList = `
Premium Commands:
- /obfus
    `;
    ctx.reply(commandList, { reply_to_message_id: ctx.message.message_id });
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
    ctx.reply(commandList, { reply_to_message_id: ctx.message.message_id });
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
- /listprem
    `;
    ctx.reply(commandList, { reply_to_message_id: ctx.message.message_id });
});

bot.command('bot', (ctx) => {
    const elapsedTime = Date.now()
    const minutes = Math.floor(elapsedTime / 60000);
    const seconds = Math.floor((elapsedTime % 60000) / 1000);

    ctx.reply(`Bot running: ${minutes} minutes ${seconds} seconds.\nOwner: @Reyvinaldo\nJoin Here:\n@IvynnioScript\n@ivynnio`, { reply_to_message_id: ctx.message.message_id });
});

bot.command('addprem', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const args = ctx.message.text.split(' ').slice(1);
    const userId = args[0];

    if (!userId) {
        return ctx.reply('Please provide the user ID to add to the premium list.\nExample: /addprem 123456789', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        db.run('INSERT OR REPLACE INTO premium_users (user_id) VALUES (?)', [userId], (err) => {
            if (err) {
                console.error('Error adding premium user:', err.message);
                return ctx.reply('Failed to add premium user.', { reply_to_message_id: ctx.message.message_id });
            }

            ctx.reply(`User with ID ${userId} has been added to the premium list.`, { reply_to_message_id: ctx.message.message_id });
        });
    } catch (err) {
        console.error('Error processing addprem command:', err.message);
        ctx.reply('Failed to add premium user.', { reply_to_message_id: ctx.message.message_id });
    }
});

bot.command('delprem', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const args = ctx.message.text.split(' ').slice(1);
    const userId = args[0];

    if (!userId) {
        return ctx.reply('Please provide the user ID to remove from the premium list.\nExample: /delprem 123456789', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        db.run('DELETE FROM premium_users WHERE user_id = ?', [userId], (err) => {
            if (err) {
                console.error('Error deleting premium user:', err.message);
                return ctx.reply('Failed to remove premium user.', { reply_to_message_id: ctx.message.message_id });
            }

            ctx.reply(`User with ID ${userId} has been removed from the premium list.`, { reply_to_message_id: ctx.message.message_id });
        });
    } catch (err) {
        console.error('Error processing delprem command:', err.message);
        ctx.reply('Failed to remove premium user.', { reply_to_message_id: ctx.message.message_id });
    }
});

bot.command('listprem', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        db.all('SELECT * FROM premium_users', [], async (err, rows) => {
            if (err) {
                console.error('Error retrieving premium users:', err.message);
                return ctx.reply('Failed to retrieve premium user list.', { reply_to_message_id: ctx.message.message_id });
            }

            if (rows.length === 0) {
                return ctx.reply('No premium users found.', { reply_to_message_id: ctx.message.message_id });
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

            ctx.reply(`Premium Users List:\n${premiumList}`, { reply_to_message_id: ctx.message.message_id });
        });
    } catch (err) {
        console.error('Error processing listprem command:', err.message);
        ctx.reply('Failed to retrieve premium user list.', { reply_to_message_id: ctx.message.message_id });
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
    ctx.reply(welcomeMessage, { reply_to_message_id: ctx.message.message_id });
});

bot.command('check', async (ctx) => {
    const user = ctx.from;

    db.get(
        `SELECT * FROM users WHERE user_id = ?`,
        [user.id],
        async (err, row) => {
            if (err) {
                console.error('Error retrieving user:', err.message);
                return ctx.reply('Error retrieving data.', { reply_to_message_id: ctx.message.message_id });
            }

            if (!row) {
                return ctx.reply('User data not found in the database.', { reply_to_message_id: ctx.message.message_id });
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
                        reply_to_message_id: ctx.message.message_id,
                        caption: userInfo,
                        parse_mode: 'Markdown'
                    });
                } else {
                    await ctx.replyWithMarkdown(userInfo, { reply_to_message_id: ctx.message.message_id });
                }
            } catch (err) {
                console.error('Error fetching profile photo:', err.message);
                await ctx.reply('Failed to fetch profile photo.', { reply_to_message_id: ctx.message.message_id });
            }
        }
    );
});

bot.command('filter', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const args = ctx.message.text.split(' ').slice(1);
    const filterText = args[0];
    const responseText = args.slice(1).join(' ');

    if (!filterText || !responseText) {
        return ctx.reply('Please enter a valid filter and response.\nExample: /filter hello hi', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        db.run(`
            INSERT OR REPLACE INTO filters (filter_text, response_text)
            VALUES (?, ?)
        `, [filterText, responseText], (err) => {
            if (err) {
                console.error('Error adding filter:', err.message);
                return ctx.reply('Failed to add filter.', { reply_to_message_id: ctx.message.message_id });
            }

            ctx.reply(`Filter "${filterText}" added with response "${responseText}".`, { reply_to_message_id: ctx.message.message_id });
        });
    } catch (err) {
        console.error('Error processing filter command:', err.message);
        ctx.reply('Failed to add filter.', { reply_to_message_id: ctx.message.message_id });
    }
});

bot.command('filters', async (ctx) => {
    try {
        db.all('SELECT * FROM filters', [], (err, rows) => {
            if (err) {
                console.error('Error retrieving filters:', err.message);
                return ctx.reply('Failed to fetch filters list.', { reply_to_message_id: ctx.message.message_id });
            }

            if (rows.length === 0) {
                return ctx.reply('No filters registered.', { reply_to_message_id: ctx.message.message_id });
            }

            let filtersList = rows.map((row, index) => `${index + 1}. ${row.filter_text} => ${row.response_text}`).join('\n');
            ctx.reply(`Filters list:\n${filtersList}`, { reply_to_message_id: ctx.message.message_id });
        });
    } catch (err) {
        console.error('Error processing filters command:', err.message);
        ctx.reply('Failed to fetch filters list.', { reply_to_message_id: ctx.message.message_id });
    }
});



bot.command('unfilter', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const args = ctx.message.text.split(' ').slice(1);
    const filterText = args.join(' ');

    if (!filterText) {
        return ctx.reply('Please enter the filter to remove.\nExample: /unfilter hello', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        db.run('DELETE FROM filters WHERE filter_text = ?', [filterText], (err) => {
            if (err) {
                console.error('Error deleting filter:', err.message);
                return ctx.reply('Failed to remove filter.', { reply_to_message_id: ctx.message.message_id });
            }

            ctx.reply(`Filter "${filterText}" removed.`, { reply_to_message_id: ctx.message.message_id });
        });
    } catch (err) {
        console.error('Error processing unfilter command:', err.message);
        ctx.reply('Failed to remove filter.', { reply_to_message_id: ctx.message.message_id });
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
    const messageId = ctx.message.message_id; // Ambil ID pesan
    const user = ctx.from;
    const message_time = new Date().toISOString();

    // Cek apakah bot sudah diblokir
    const kicked = await isBotKicked(chatId);
    if (kicked) {
        console.log(`Bot was kicked from group ${chatId}. Ignoring message.`);
        return;
    }

    // Cek apakah pesan ini sudah dibalas sebelumnya
    db.get(`SELECT message_id FROM messages WHERE message_id = ?`, [messageId], (err, row) => {
        if (err) {
            console.error('Database error:', err.message);
            return;
        }

        if (row) {
            console.log(`Message ${messageId} already replied, ignoring.`);
            return; // Jika pesan sudah dibalas, abaikan
        }

        // Cek apakah user sudah ada di database
        db.get(`SELECT user_id FROM users WHERE user_id = ?`, [user.id], (err, row) => {
            if (err) {
                console.error('Database error:', err.message);
                return;
            }

            if (!row) {
                // User belum ada di database, simpan data dan update GitHub
                db.run(
                    `INSERT INTO users (user_id, first_name, last_name, username, status_role, message_time) 
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [user.id, user.first_name || '', user.last_name || '', user.username || '', 'active', message_time],
                    (err) => {
                        if (err) {
                            console.error('Error inserting user:', err.message);
                            return;
                        }

                        console.log(`New user added: ${user.id}, updating GitHub database...`);
                        updateDatabaseOnGitHub(user.id);
                    }
                );
            }
        });

        // Simpan message_id ke database setelah membalas
        db.run(`INSERT INTO messages (message_id, chat_id, user_id, timestamp) VALUES (?, ?, ?, ?)`, 
            [messageId, chatId, user.id, message_time], (err) => {
                if (err) console.error('Error inserting message:', err.message);
        });
    });
});


bot.launch()
    .then(() => console.log('Bot started successfully!'))
    .catch((err) => console.error('Error launching bot:', err.message));

    app.get('/', (req, res) => {
        res.send('Hello World! Server is running.');
    });
    
    app.listen(port, () => {
        console.log(`Server berjalan di http://localhost:${port}`);
    });
