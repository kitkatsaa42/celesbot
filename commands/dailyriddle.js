const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

// simple Levenshtein distance implementation for fuzzy matching
function levenshtein(a, b) {
    if (a === b) return 0;
    const la = a.length;
    const lb = b.length;
    if (la === 0) return lb;
    if (lb === 0) return la;
    const prev = new Array(lb + 1);
    const cur = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
        cur[0] = i;
        const ai = a.charAt(i - 1);
        for (let j = 1; j <= lb; j++) {
            const cost = ai === b.charAt(j - 1) ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        }
        for (let j = 0; j <= lb; j++) prev[j] = cur[j];
    }
    return prev[lb];
}
const riddleAnswer = require('./riddlesetup');
const sheets = require('../utils/sheets');

// In-memory submissions collected during the day. These are exported to Google Sheets
// once per day (see `scheduleDailyExport`) and then cleared. If the bot restarts
// before export, pending submissions will be lost unless you persist them.
let submissions = [];

function scheduleDailyExport() {
    const hour = parseInt(process.env.RIDDLE_EXPORT_HOUR || '0', 10);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const msUntilNext = next.getTime() - now.getTime();

    setTimeout(async () => {
        await exportAndClearSubmissions();
        // then run every 24h
        setInterval(exportAndClearSubmissions, 24 * 60 * 60 * 1000);
    }, msUntilNext);
}

async function exportAndClearSubmissions() {
    if (!submissions || submissions.length === 0) return;
    if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_JSON) return;
    try {
        // build rows: Timestamp, User ID, User Tag, Answer, Correct, Riddle
        const rows = submissions.map(s => [new Date(s.ts).toISOString(), s.userId, s.userTag, s.answer, s.correct ? 'TRUE' : 'FALSE', s.riddle || '']);
        await sheets.appendRows(rows, 'Sheet1!A:F');
        submissions = [];
    } catch (e) {
        console.error('Failed to export riddle submissions to Sheets:', e);
    }
}

// start schedule
scheduleDailyExport();

// Riddle will be loaded at runtime from `riddlesetup.js`

function disableComponents(components) {
    return components.map(row => {
        const newRow = ActionRowBuilder.from(row);
        newRow.components = newRow.components.map(c => c.setDisabled(true));
        return newRow;
    });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('dailyriddle')
        .setDescription('Show the daily riddle and interact to answer'),

    async execute(interaction) {
        const currentRiddle = riddleAnswer.getRiddle && riddleAnswer.getRiddle();
        const expiry = riddleAnswer.getExpiry && riddleAnswer.getExpiry();
        const expired = expiry && Date.now() > expiry;

        const embed = new EmbedBuilder()
            .setTitle('Daily Riddle')
            .setDescription(currentRiddle && !expired ? currentRiddle : 'No daily riddle is set or it has expired.')
            .setColor(0x00AE86)
            .setFooter({ text: 'Use the buttons below to answer.' });

        const answerButton = new ButtonBuilder()
            .setCustomId('answer_button')
            .setLabel('Answer')
            .setStyle(ButtonStyle.Primary);

        const giveUpButton = new ButtonBuilder()
            .setCustomId('giveup_button')
            .setLabel('Give Up')
            .setStyle(ButtonStyle.Danger);

        const row = new ActionRowBuilder().addComponents(answerButton, giveUpButton);

        const message = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true, ephemeral: true });

        const collector = message.createMessageComponentCollector({ time: 2 * 60 * 1000 });

        collector.on('collect', async i => {
            if (!i.isButton()) return;

            // allow only the user who invoked the command to play here
            if (i.user.id !== interaction.user.id) {
                return i.reply({ content: 'Use the `/dailyriddle` command to play your own game.', ephemeral: true });
            }

                if (i.customId === 'giveup_button') {
                    const answers = (riddleAnswer.getAnswers ? riddleAnswer.getAnswers() : (riddleAnswer.getAnswer ? [riddleAnswer.getAnswer()] : []) ) || [];
                    const expiry = riddleAnswer.getExpiry && riddleAnswer.getExpiry();
                    const expired = expiry && Date.now() > expiry;
                    if (!answers || answers.length === 0 || expired) {
                        await i.reply({ content: `No answer is set or it has expired.`, ephemeral: true });
                    } else {
                        // Do NOT reveal the answers when the user gives up — acknowledge the action instead
                        await i.reply({ content: `You can always try again later!`, ephemeral: true });
                    }
                    try { await message.edit({ components: disableComponents(message.components) }); } catch (e) {}
                    collector.stop();
                    return;
                }

            if (i.customId === 'answer_button') {
                const modal = new ModalBuilder()
                    .setCustomId('answer_modal')
                    .setTitle('Submit your answer');

                const input = new TextInputBuilder()
                    .setCustomId('answer_input')
                    .setLabel('Your answer')
                    .setRequired(true)
                    .setStyle(TextInputStyle.Short);

                const modalRow = new ActionRowBuilder().addComponents(input);
                modal.addComponents(modalRow);

                await i.showModal(modal);

                const client = interaction.client;

                const modalHandler = async (modalInteraction) => {
                    if (!modalInteraction.isModalSubmit()) return;
                    if (modalInteraction.customId !== 'answer_modal') return;
                    if (modalInteraction.user.id !== i.user.id) return;

                    const userAnswer = modalInteraction.fields.getTextInputValue('answer_input').trim();
                    const answers = (riddleAnswer.getAnswers ? riddleAnswer.getAnswers() : (riddleAnswer.getAnswer ? [riddleAnswer.getAnswer()] : []) ) || [];
                    const expiry = riddleAnswer.getExpiry && riddleAnswer.getExpiry();
                    const expired = expiry && Date.now() > expiry;

                    if (!answers || answers.length === 0 || expired) {
                        await modalInteraction.reply({ content: `No answer is set or it has expired.`, ephemeral: true });
                        client.off('interactionCreate', modalHandler);
                        return;
                    }

                    const lower = userAnswer.toLowerCase();
                    // fuzzy match: allow small typos (up to ~20% of answer length, min 1)
                    let isCorrect = false;
                    let matchedAnswer = null;
                    for (const a of answers) {
                        const ans = (a || '').toLowerCase();
                        const dist = levenshtein(ans, lower);
                        const maxAllowed = Math.max(1, Math.floor(ans.length * 0.2));
                        if (dist <= maxAllowed) {
                            isCorrect = true;
                            matchedAnswer = a;
                            break;
                        }
                    }

                    // record submission: try to export immediately to Sheets, otherwise queue in memory
                    const submissionRow = [new Date().toISOString(), modalInteraction.user.id, modalInteraction.user.tag || `${modalInteraction.user.username}`, userAnswer, isCorrect ? 'TRUE' : 'FALSE', currentRiddle || ''];
                    (async () => {
                        try {
                            if (process.env.GOOGLE_SHEET_ID && (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON_PATH)) {
                                await sheets.appendRows([submissionRow], 'Sheet1!A:F');
                            } else {
                                // no credentials configured — queue for later
                                submissions.push({ ts: Date.now(), userId: modalInteraction.user.id, userTag: modalInteraction.user.tag || `${modalInteraction.user.username}`, answer: userAnswer, correct: !!isCorrect, riddle: currentRiddle || '' });
                            }
                        } catch (e) {
                            console.error('Immediate Sheets append failed, queuing submission', e);
                            submissions.push({ ts: Date.now(), userId: modalInteraction.user.id, userTag: modalInteraction.user.tag || `${modalInteraction.user.username}`, answer: userAnswer, correct: !!isCorrect, riddle: currentRiddle || '' });
                        }
                    })();

                    if (isCorrect) {
                        await modalInteraction.reply({ content: `🎉 Correct — ${userAnswer} is one of the accepted answers!`, ephemeral: true });
                        try { await message.edit({ components: disableComponents(message.components) }); } catch (e) {}
                        collector.stop();
                    } else {
                        await modalInteraction.reply({ content: `❌ ${userAnswer} is not correct. Try again!`, ephemeral: true });
                    }

                    client.off('interactionCreate', modalHandler);
                };

                client.on('interactionCreate', modalHandler);
            }
        });

        collector.on('end', async () => {
            try { await message.edit({ components: disableComponents(message.components) }); } catch (e) {}
        });
    },
};

