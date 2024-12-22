const { Telegraf, Markup } = require('telegraf');
const sqlite3 = require('sqlite3').verbose();
const xlsx = require('xlsx');
const fs = require('fs');
const path = require('path');
const moment = require('moment');
const { exec } = require('child_process');
const axios = require('axios');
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
    if (ctx.from.id !== ALLOWED_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    try {
        const users = await getAllUsers();
        if (users.length === 0) {
            return ctx.reply('No data available.');
        }

        const workbook = xlsx.utils.book_new();
        const worksheet = xlsx.utils.json_to_sheet(users, {
            header: ['user_id', 'first_name', 'last_name', 'username', 'status_role', 'message_time']
        });
        xlsx.utils.book_append_sheet(workbook, worksheet, 'Users');
        const filePath = path.join(__dirname, 'user_data.xlsx');
        xlsx.writeFile(workbook, filePath);

        await ctx.replyWithDocument({ source: filePath, filename: 'user_data.xlsx' });
        fs.unlinkSync(filePath);
    } catch (err) {
        console.error('Error sending data:', err.message);
        ctx.reply(`Failed to send file: ${err.message}`);
    }
});



// Bot command for obfuscation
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

        // Get the base path dynamically using __dirname and look for the king folder
        const basePath = path.join(__dirname);

        // Define user-specific paths
        const userSrcPath = path.join(basePath, 'USER_SRC');
        const userObfPath = path.join(basePath, 'USER_OBF');

        // Ensure user-specific directories exist
        if (!fs.existsSync(userSrcPath)) {
            fs.mkdirSync(userSrcPath, { recursive: true });
        }
        if (!fs.existsSync(userObfPath)) {
            fs.mkdirSync(userObfPath, { recursive: true });
        }

        const filePath = path.join(userSrcPath, fileName);

        // Download the file to the USER_SRC folder
        const response = await axios({ url: fileLink, responseType: 'stream' });
        const writer = fs.createWriteStream(filePath);
        response.data.pipe(writer);

        writer.on('finish', () => {
            // Remove special characters from the file name (only keep alphanumeric and dot)
            const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.]/g, '_');
            const sanitizedFilePath = path.join(userSrcPath, sanitizedFileName);

            // Rename the file to the sanitized name
            fs.renameSync(filePath, sanitizedFilePath);

            const obfuscatedFileName = `Obfuscated_${sanitizedFileName}`;
            const obfuscatedFilePath = path.join(userObfPath, obfuscatedFileName);

            // Run the obfuscation process with dynamic paths
            exec(`lua cli.lua ${path.join(userSrcPath, sanitizedFileName)}`, (err, stdout, stderr) => {
                if (err || stderr) {
                    console.error('Error during obfuscation:', err || stderr);
                    return ctx.reply('Failed to obfuscate the Lua file.');
                }

                // Send the obfuscated file to the user
                ctx.replyWithDocument({
                    source: obfuscatedFilePath,
                    filename: obfuscatedFileName,
                }).then(() => {
                    // Clean up the files after sending the result
                    fs.unlinkSync(sanitizedFilePath);
                    fs.unlinkSync(obfuscatedFilePath);
                }).catch((sendErr) => {
                    console.error('Error sending obfuscated file:', sendErr);
                    ctx.reply('Failed to send the obfuscated file.');
                });
            });
        });

        writer.on('error', (err) => {
            console.error('Error downloading file:', err.message);
            ctx.reply('Failed to download the Lua file.');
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

    try {
        const users = await getAllUsers();
        if (users.length === 0) {
            return ctx.reply('No users to send the message.');
        }
        let successList = [];
        for (const user of users) {
            const chatId = user.user_id;
            try {
                await ctx.telegram.sendMessage(chatId, message);
                successList.push(`${user.first_name || 'N/A'} ${user.last_name || 'N/A'}`);
            } catch (err) {
                console.error(`Failed to send message to ${chatId}: ${err.message}`);
            }
        }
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
