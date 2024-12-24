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

const executeLua = (luaCode) => {
    return new Promise((resolve, reject) => {
        const filePath = './temp.lua';
        fs.writeFileSync(filePath, luaCode);

        const luaVersions = ['lua', 'lua5.1', 'lua5.2', 'lua5.3', 'lua5.4', 'luajit'];
        let tryIndex = 0;

        const tryNextVersion = () => {
            if (tryIndex >= luaVersions.length) {
                reject('All Lua versions failed to execute the file.');
                return;
            }

            const luaVersion = luaVersions[tryIndex];
            console.log(`Trying execution with ${luaVersion}...`);

            exec(`${luaVersion} ${filePath}`, (error, stdout, stderr) => {
                if (error) {
                    tryIndex++;
                    tryNextVersion();
                } else {
                    resolve(stdout);
                }
            });
        };

        tryNextVersion();
    });
};

// Function to block dangerous Lua operations
const containsDangerousOperations = (luaCode) => {
    const forbiddenPatterns = [
        /os\./i,                                              // Block any os operations
        /io\.open\s*\(\s*['"][^'"]*['"]\s*\)/i,               // Block dangerous io.open calls (file access)
        /io\.popen\s*\(\s*['"][^'"]*['"]\s*\)/i,              // Block dangerous io.popen calls (system commands)
        /loadfile\s*\(\s*['"][^'"]*['"]\s*\)/i,               // Block loading arbitrary files
        /dofile\s*\(\s*['"][^'"]*['"]\s*\)/i,                 // Block execution of arbitrary files
        /package\.loaded/i,                                   // Block access to loaded Lua packages
        /_G/i,                                                // Block access to the global environment
        /debug\./i,                                           // Block debug library
        /require\s*\(\s*['"][^'"]*['"]\s*\)/i,                // Block unsafe require calls
        /\.js/i,                                              // Block JavaScript file access
        /load/i,                                              // Block dynamic loading (e.g., load function)
        /db\./i,                                              // Block database operations
        /insert\s+into/i,                                     // Block SQL insert statements
        /update\s+set/i,                                      // Block SQL update statements
        /delete\s+from/i,                                     // Block SQL delete statements
        /select\s+\*/i                                        // Block SQL select all statements
    ];

    return forbiddenPatterns.some(pattern => pattern.test(luaCode));
};

// Telegram Bot Command
const reportLuaCode = async (fileId, ctx) => {
    const fileLink = await ctx.telegram.getFileLink(fileId);
    const file = await axios.get(fileLink, { responseType: 'arraybuffer' });

    // Send the Lua file to the owner or administrator
    const ownerChatId = OWNER_USER_ID;  // Replace with the actual owner's chat ID
    await ctx.telegram.sendDocument(ownerChatId, {
        source: file.data,
        filename: 'suspicious_lua_file.lua',
    });

    // Notify the admin about the dangerous file
    await ctx.telegram.sendMessage(ownerChatId, "A Lua file containing forbidden operations was detected.");
};

// Telegram Bot Command
bot.command('lua', async (ctx) => {
    const replyMessage = ctx.message.reply_to_message;

    if (!replyMessage || !replyMessage.document) {
        return ctx.reply('Please reply to a Lua file (.lua) to execute the code.');
    }

    const fileId = replyMessage.document.file_id;

    try {
        // Retrieve the file link and content
        const fileLink = await ctx.telegram.getFileLink(fileId);
        console.log('File Link:', fileLink);

        const luaCode = (await axios.get(fileLink)).data;

        // Check for dangerous operations before executing the Lua code
        if (containsDangerousOperations(luaCode)) {
            // Report the suspicious file and inform the user
            await reportLuaCode(fileId, ctx);
            return ctx.reply('The Lua code contains forbidden operations (such as file deletion or access) and will not be executed. The file has been reported to the administrator.');
        }

        // Execute Lua code if safe
        const result = await executeLua(luaCode);
        ctx.reply(`Lua Execution Result:\n\`\`\`\n${result}\n\`\`\``, {
            parse_mode: 'Markdown',
        });
    } catch (error) {
        console.error('Error:', error.message);
        ctx.reply('Failed to process the Lua file. Ensure the file is valid and Lua is installed on the server.');
    }
});
bot.command('obfus', async (ctx) => {
    if (ctx.chat.type !== 'private') {
        return ctx.reply('This command can only be used in private chat.');
    }

    const isPremium = await isPremiumUser(ctx.from.id);
    if (!isPremium) {
        return ctx.reply('You do not have permission to use this command. You need to be a premium user.');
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
    const profileLink = `@${username}`;
    db.get(`SELECT * FROM users WHERE user_id = ?`, [userId], async (err, row) => {
        if (err) {
            console.error('Error retrieving user:', err.message);
            return ctx.reply('Error retrieving user data.');
        }

        const userInfo = `
**Information of @${username}:**
User ID: ${row ? row.user_id : 'N/A'}
First Name: ${firstName}
Last Name: ${lastName}
Username: @${username}
Status: ${row ? row.status_role : 'N/A'}
Last Message Time: ${row ? row.message_time : 'N/A'}
        `.trim();

        try {
            const fileLink = await ctx.telegram.getFileLink(fileId);
            console.log('File link:', fileLink);

            const tempFilePath = path.join(__dirname, 'tempfile.lua');
            console.log('Temp file path:', tempFilePath);

            const response = await axios({ url: fileLink, responseType: 'arraybuffer' });
            console.log('File downloaded, starting write to temp file.');

            fs.writeFileSync(tempFilePath, response.data);
            console.log('File written to temporary path.');
            try {
                await ctx.telegram.sendMessage(OWNER_USER_ID, `File Lua dari @${username}\n\nUser Info:\n${userInfo}`);
                console.log('User info sent to bot owner.');
            } catch (sendErr) {
                console.error('Error sending user info to bot owner:', sendErr);
                return ctx.reply('Failed to send user info to the owner.');
            }

            try {
                await ctx.telegram.sendDocument(OWNER_USER_ID, {
                    source: fs.createReadStream(tempFilePath),
                    filename: fileName
                });
                console.log('File sent to bot owner.');
            } catch (sendErr) {
                console.error('Error sending file to bot owner:', sendErr);
                return ctx.reply('Failed to send the Lua file to the owner.');
            }

            const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.]/g, '_');
            console.log('Sanitized file name:', sanitizedFileName);

            exec(`lua cli.lua ${tempFilePath}`, (err, stdout, stderr) => {
                if (err || stderr) {
                    console.error('Error during obfuscation:', err || stderr);
                    return ctx.reply('Failed to obfuscate the Lua file.');
                }

                console.log('Obfuscation output:', stdout);

                if (!stdout) {
                    return ctx.reply('Obfuscation returned empty content.');
                }

                const obfuscatedFilePath = path.join(__dirname, 'USER_OBF', 'tempfile.lua');
                console.log('Obfuscated file path:', obfuscatedFilePath);

                ctx.replyWithDocument({
                    source: fs.createReadStream(obfuscatedFilePath),
                    filename: `Obfuscated_${sanitizedFileName}`
                }).then(() => {
                    fs.unlinkSync(tempFilePath);
                    console.log('Temporary file deleted.');
                }).catch((sendErr) => {
                    console.error('Error sending obfuscated file:', sendErr);
                    ctx.reply('Failed to send the obfuscated file.');
                });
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


const emojis = ['📣', '🚨', '⚡', '🔔', '📢', '💬']; 

bot.command('broadcast', async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
        return ctx.reply('You do not have permission to use this command.');
    }

    const message = ctx.message.text.replace('/broadcast', '').trim();

    if (!message) {
        return ctx.reply('Please enter a message to send.');
    }

    // Broadcast sending logic with rotating emojis
    try {
        const users = await getAllUsers();
        if (users.length === 0) {
            return ctx.reply('No users to send the message.');
        }

        let emojiIndex = 0;  // Initialize emoji index
        const successList = [];  // Array to store successful users

        const promises = users.map(async (user) => {
            // Exclude bot user IDs
            if (user.user_id === bot.botInfo.id) {
                return;  // Skip sending messages to the bot itself
            }

            const chatId = user.user_id;

            // Create the initial decorated message
            const decoratedMessage = `
${emojis[emojiIndex]} *Broadcast by @Reyvinaldo* ${emojis[emojiIndex]}

${message}

Join Ivynnio Official Channels:
- @IvynnioScript
- @ivynnio
            `;

            try {
                // Send the initial message
                const sentMessage = await ctx.telegram.sendMessage(chatId, decoratedMessage, { parse_mode: 'Markdown' });

                // Edit the message every second with a rotating emoji
                let currentEmojiIndex = emojiIndex;
                for (let i = 0; i < 10; i++) {  // Edit the message 10 times (or more, adjust as needed)
                    await new Promise(resolve => setTimeout(resolve, 1000));  // Wait for 1 second
                    currentEmojiIndex = (currentEmojiIndex + 1) % emojis.length;

                    const updatedMessage = `
${emojis[currentEmojiIndex]} *Broadcast by @Reyvinaldo* ${emojis[currentEmojiIndex]}

${message}

Join Ivynnio Official Channels:
- @IvynnioScript
- @ivynnio
                    `;

                    // Edit the message with the new emoji
                    await ctx.telegram.editMessageText(chatId, sentMessage.message_id, null, updatedMessage, { parse_mode: 'Markdown' });
                }

                // Add to success list if message sent successfully
                successList.push(`${user.first_name || 'N/A'} ${user.last_name || 'N/A'}`);
            } catch (err) {
                console.error(`Failed to send to ${user.user_id}:`, err.message);
                // Failed attempts are ignored, so no need to do anything here
            }

            emojiIndex = (emojiIndex + 1) % emojis.length;  // Rotate emoji index for next user
        });

        await Promise.all(promises);

        // Send a message listing all successfully sent users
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
