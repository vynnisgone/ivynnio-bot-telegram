// ======================================================
//  PROTECTED ZONE - JANGAN DIEDIT MANUAL
// ======================================================

const { Telegraf } = require("telegraf");

// --- EDITABLE CONFIG ---
const CONFIG = {
  token: "6952160141:AAGfqQyGAiYxj29Mas9Gl7RI42Eh7rHEfw0",
  botName: "bot1"
};
// --- END EDITABLE CONFIG ---

const bot = new Telegraf(CONFIG.token);

bot.catch((err) => {
  console.error(`[${CONFIG.botName}] error:`, err.message);
});

bot.start((ctx) => {
  ctx.reply(`Halo! Ini ${CONFIG.botName} aktif.`);
});

bot.command("ping", (ctx) => {
  ctx.reply("pong 🏓");
});

bot.command("info", (ctx) => {
  ctx.reply(`Bot: ${CONFIG.botName}\nStatus: Online`);
});

bot.launch()
  .then(() => console.log(`[${CONFIG.botName}] started successfully`))
  .catch((err) => console.error(`[${CONFIG.botName}] failed:`, err.message));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
