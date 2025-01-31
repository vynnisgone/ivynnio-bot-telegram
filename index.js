const { Telegraf, Markup } = require('telegraf');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const moment = require('moment');
const { exec } = require('child_process');
const axios = require('axios');
const chokidar = require('chokidar');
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

async function updateDatabaseOnGitHub() {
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

        const response = await axios.put(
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

        console.log('Database updated on GitHub:', response.data.content.path);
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

bot.command('bot', (ctx) => {
    const currentTime = Date.now();
    const elapsedTime = currentTime - botStartTime;
    
    const minutes = Math.floor(elapsedTime / 60000);
    const seconds = Math.floor((elapsedTime % 60000) / 1000);

    ctx.reply(`Bot running: ${minutes} minutes ${seconds} seconds.\nOwner: @Reyvinaldo\nJoin Here:\n@IvynnioScript\n@ivynnio`, { reply_to_message_id: ctx.message.message_id });
});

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
    { command: 'obfus', description: 'Obfuscate a Lua file' },
    { command: 'lua', description: 'Execute Lua code' }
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

bot.command('steamtools', async (ctx) => {
    const userId = ctx.from.id;
    const username = ctx.from.username || 'N/A';

    // Cek apakah pengguna adalah premium user
    const isPremium = await isPremiumUser(userId);

    if (!isPremium) {
        // Kirim pesan ke pengguna bahwa mereka belum premium
        await ctx.reply(
            'You are not yet registered as a premium user.\n' +
            'Please contact @Reyvinaldo to purchase premium access.\n' +
            'For more details about the tools, visit @Steam_unlocker.',
            { reply_to_message_id: ctx.message.message_id }
        );

        // Kirim notifikasi ke owner bot bahwa ada pengguna yang mencoba menggunakan /steamtools
        await bot.telegram.sendMessage(OWNER_USER_ID, `User @${username} tried to access /steamtools.`);

        return; // Hentikan eksekusi lebih lanjut
    }

    const steamToolsFilePath = path.join(__dirname, 'steamtools.zip');

    // Cek apakah file steamtools.zip ada
    if (!fs.existsSync(steamToolsFilePath)) {
        return ctx.reply('File steamtools.zip tidak ditemukan.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        // Kirim file steamtools.zip ke pengguna
        await ctx.replyWithDocument({
            source: fs.createReadStream(steamToolsFilePath),
            filename: 'steamtools.zip'
        });

        console.log(`File steamtools.zip berhasil dikirim ke premium user ${userId}.`);

        // Kirim notifikasi ke owner bot bahwa ada pengguna yang berhasil mengakses /steamtools
        await bot.telegram.sendMessage(OWNER_USER_ID, `User @${username} accessed /steamtools.`);

    } catch (err) {
        console.error('Gagal mengirim file steamtools.zip:', err.message);
        ctx.reply('Gagal mengirim file steamtools.zip.', { reply_to_message_id: ctx.message.message_id });
    }
});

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

bot.command('tagall', async (ctx) => {
    // Cek apakah perintah digunakan di grup atau supergrup
    if (ctx.chat.type !== 'supergroup' && ctx.chat.type !== 'group') {
        return ctx.reply('Perintah ini hanya bisa digunakan di grup atau supergrup.', { reply_to_message_id: ctx.message.message_id });
    }

    // Cek apakah pengguna adalah admin
    const chatId = ctx.chat.id;
    const userId = ctx.from.id;

    try {
        const member = await ctx.telegram.getChatMember(chatId, userId);
        if (member.status !== 'administrator' && member.status !== 'creator') {
            return ctx.reply('Hanya admin yang bisa menggunakan perintah ini.', { reply_to_message_id: ctx.message.message_id });
        }
    } catch (error) {
        console.error('Error checking admin status:', error);
        return ctx.reply('Terjadi kesalahan saat memeriksa status admin.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        // Ambil semua anggota grup
        const membersCount = await ctx.telegram.getChatMembersCount(chatId);
        let mentions = '';

        // Loop melalui semua anggota grup
        for (let i = 0; i < membersCount; i += 200) { // Batasi 200 anggota per iterasi untuk menghindari timeout
            const members = await ctx.telegram.getChatMembers(chatId, { offset: i, limit: 200 });

            members.forEach((member) => {
                if (member.user.username) {
                    mentions += `@${member.user.username} `;
                } else if (member.user.first_name) {
                    mentions += `[${member.user.first_name}](tg://user?id=${member.user.id}) `;
                }
            });
        }

        // Kirim pesan tag all
        await ctx.replyWithMarkdown(`👋 **Tag All Members**\n\n${mentions}`, {
            reply_to_message_id: ctx.message.message_id,
            disable_notification: true, // Nonaktifkan notifikasi untuk menghindari spam
        });

    } catch (error) {
        console.error('Error tagging all members:', error);
        ctx.reply('Terjadi kesalahan saat men-tag semua anggota.', { reply_to_message_id: ctx.message.message_id });
    }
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

bot.command('broadcast', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const message = ctx.message.text.replace('/broadcast', '').trim();

    if (!message) {
        return ctx.reply('Please enter a message to send.', { reply_to_message_id: ctx.message.message_id });
    }

    try {
        const users = await getAllUsers();
        if (users.length === 0) {
            return ctx.reply('No users to send the message.', { reply_to_message_id: ctx.message.message_id });
        }

        let emojiIndex = 0;
        const successList = [];

        const promises = users.map(async (user) => {
            if (user.user_id === bot.botInfo.id) return;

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
            ctx.reply(successMessage, { reply_to_message_id: ctx.message.message_id });
        } else {
            ctx.reply('No users received the message.', { reply_to_message_id: ctx.message.message_id });
        }

        ctx.reply('Broadcast initiated. Messages are being sent.', { reply_to_message_id: ctx.message.message_id });
    } catch (err) {
        console.error('Error sending broadcast message:', err.message);
        ctx.reply(`Failed to send message: ${err.message}`, { reply_to_message_id: ctx.message.message_id });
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

bot.command('tagall', async (ctx) => {
    // Check if the user is the owner
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.', { reply_to_message_id: ctx.message.message_id });
    }

    const chatId = ctx.chat.id;

    try {
        // Retrieve the list of all chat members
        const memberCount = await bot.getChatMembersCount(chatId);
        const members = await bot.getChatMembers(chatId); // This will give the members list

        let mentionText = "Hello everyone!\n\n";

        // Build the mention text
        members.forEach((member) => {
            if (member.user.username) {
                mentionText += `@${member.user.username} `;
            }
        });

        // Send the mention text to the group
        await bot.sendMessage(chatId, mentionText, {
            parse_mode: 'Markdown',
            disable_notification: false
        });

        // Confirmation message to the owner
        ctx.reply('Broadcast message sent to all members!', { reply_to_message_id: ctx.message.message_id });

    } catch (err) {
        console.error('Error tagging all members:', err.message);
        ctx.reply('Failed to tag all members.', { reply_to_message_id: ctx.message.message_id });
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
    const kicked = await isBotKicked(chatId);

    if (kicked) {
        console.log(`Bot was kicked from group ${chatId}. Ignoring message.`);
        return;
    }
    const user = ctx.from;
    const message_time = new Date().toISOString();
    saveUserToDB({
        id: user.id,
        first_name: user.first_name || '',
        last_name: user.last_name || '',
        username: user.username || '',
        status: 'active',
        message_time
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
