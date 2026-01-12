const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

// Replace with the role ID required to use this command
const REQUIRED_ROLE_ID = '1460100652767379682';
// Replace with the role ID to announce the daily riddle (ping the role). Leave empty string to disable.
const RIDDLE_ANNOUNCE_ROLE_ID = '1460100821407764541';
// `answerValue` is an array of acceptable answers (all lowercase for comparison)
let answerValue = [];
let expiryAt = null; // timestamp in ms, or null for no expiry
let riddleText = '';

function parseExpiryTime(text) {
    if (!text) return null;
    text = text.trim();
    const tzMap = { UTC: 0, GMT: 0, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };
    const parts = text.split(/\s+/);
    let tz = null;
    if (parts.length > 1) {
        const last = parts[parts.length - 1].toUpperCase();
        if (Object.prototype.hasOwnProperty.call(tzMap, last)) {
            tz = last;
            parts.pop();
            text = parts.join(' ');
        }
    }

    // Try parsing formats that include a month/day (e.g. "Jan 8, 4pm" or "January 8 2026 16:00")
    const monthDayRegex = /^([A-Za-z]+)\s+(\d{1,2})(?:,?\s*(\d{4}))?(?:[,\s]+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/i;
    const md = text.match(monthDayRegex);
    const now = new Date();

    if (md) {
        const monthName = md[1].toLowerCase();
        const day = parseInt(md[2], 10);
        let year = md[3] ? parseInt(md[3], 10) : now.getFullYear();

        const monthMap = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,sept:8,oct:9,nov:10,dec:11 };
        const short = monthName.slice(0,3);
        const monthIndex = monthMap[short] !== undefined ? monthMap[short] : monthMap[monthName];
        if (monthIndex === undefined) return null;

        let hour = md[4] ? parseInt(md[4], 10) : 0;
        const minute = md[5] ? parseInt(md[5], 10) : 0;
        const ampm = md[6] ? md[6].toLowerCase() : null;
        if (ampm) {
            if (ampm === 'pm' && hour !== 12) hour += 12;
            if (ampm === 'am' && hour === 12) hour = 0;
        }

        // build timestamp
        let target;
        if (tz) {
            const offset = tzMap[tz];
            const utcMillis = Date.UTC(year, monthIndex, day, hour, minute, 0);
            target = utcMillis - offset * 3600000;
        } else {
            target = new Date(year, monthIndex, day, hour, minute, 0).getTime();
        }

        // if year was omitted and resulting date is in the past, assume next year
        if (!md[3] && target && Date.now() > target) {
            year += 1;
            if (tz) {
                const offset = tzMap[tz];
                const utcMillis = Date.UTC(year, monthIndex, day, hour, minute, 0);
                target = utcMillis - offset * 3600000;
            } else {
                target = new Date(year, monthIndex, day, hour, minute, 0).getTime();
            }
        }

        // if still in the past, treat as invalid
        if (Date.now() > target) return null;
        return target;
    }

    // Fallback: parse time-only formats (e.g. "4pm" or "16:00")
    const m = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
    if (!m) return null;
    let hour = parseInt(m[1], 10);
    const minute = m[2] ? parseInt(m[2], 10) : 0;
    const ampm = m[3] ? m[3].toLowerCase() : null;
    if (ampm) {
        if (ampm === 'pm' && hour !== 12) hour += 12;
        if (ampm === 'am' && hour === 12) hour = 0;
    }

    let target;
    if (tz) {
        const offset = tzMap[tz];
        const utcMillis = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0);
        target = utcMillis - offset * 3600000;
    } else {
        target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0).getTime();
    }

    if (Date.now() > target) target += 24 * 3600000; // move to next day if time already passed
    return target;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('riddlesetup')
        .setDescription('Sets the riddle and answer for the daily riddle (interactive)'),

    async execute(interaction) {
        const member = interaction.member;

        if (!member || !member.roles) {
            return interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
        }

        if (!member.roles.cache.has(REQUIRED_ROLE_ID)) {
            return interaction.reply({ content: 'You need the required role to use this command.', ephemeral: true });
        }

        // Otherwise present an interactive embed with buttons
        const embed = new EmbedBuilder()
            .setTitle('Riddle Setup (Admin)')
            .setDescription(answerValue ? `Current riddle: ${riddleText} ` : 'No riddle or answer set yet.')
            .addFields(
                { name: 'Answer status', value: answerValue ? '•••••• (hidden)' : 'Not set' }
            )
            .setColor(0x9B9DC3)
            .setFooter({ text: 'Press \'Set riddle\' to open a prompt box to enter the riddle and answer.' });

        const setButton = new ButtonBuilder()
            .setCustomId(`set_riddle_${interaction.id}`)
            .setLabel('Set Riddle')
            .setStyle(ButtonStyle.Primary);

        const clearButton = new ButtonBuilder()
            .setCustomId(`clear_riddle_${interaction.id}`)
            .setLabel('Clear Riddle')
            .setStyle(ButtonStyle.Danger);

        const row = new ActionRowBuilder().addComponents(setButton, clearButton);

        const message = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true, ephemeral: true });

        const collector = message.createMessageComponentCollector({ time: 2 * 60 * 1000 });

        collector.on('collect', async i => {
            if (!i.isButton()) return;

            // only allow the command user to operate the buttons here
            if (i.user.id !== interaction.user.id) {
                return i.reply({ content: 'Only the command invoker may use these buttons.', ephemeral: true });
            }

            if (i.customId.startsWith('clear_riddle_')) {
                answerValue = '';
                await i.reply({ content: 'Riddle cleared.', ephemeral: true });
                try { await message.edit({ embeds: [EmbedBuilder.from(embed).setDescription('No riddle or answer set.').setFields([{ name: 'Riddle status', value: 'Not set' }])], components: [] }); } catch (e) {}
                collector.stop();
                return;
            }

            if (i.customId.startsWith('set_riddle_')) {
                const modal = new ModalBuilder()
                    .setCustomId(`riddle_set_modal_${interaction.id}`)
                    .setTitle('Set Daily Riddle:');

                const riddleInput = new TextInputBuilder()
                    .setCustomId('riddle_input')
                    .setLabel('Riddle')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const answerInput = new TextInputBuilder()
                    .setCustomId('riddle_answer_input')
                    .setLabel('Answer')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const expiryInput = new TextInputBuilder()
                    .setCustomId('riddle_expiry_input')
                    .setLabel('Expires at (e.g. 4pm EST) - optional')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setPlaceholder('e.g. 4pm EST or 16:00');

                const answerRow = new ActionRowBuilder().addComponents(answerInput);
                const riddleRow = new ActionRowBuilder().addComponents(riddleInput);
                const expiryRow = new ActionRowBuilder().addComponents(expiryInput);
                modal.addComponents(riddleRow, answerRow, expiryRow);

                await i.showModal(modal);

                const client = interaction.client;

                const modalHandler = async (modalInteraction) => {
                    try {
                        if (!modalInteraction.isModalSubmit()) return;
                        if (modalInteraction.customId !== `riddle_set_modal_${interaction.id}`) return;
                        if (modalInteraction.user.id !== interaction.user.id) return;

                        await modalInteraction.deferReply({ ephemeral: true });

                        const newAnswer = modalInteraction.fields.getTextInputValue('riddle_answer_input').trim();
                        // Support multiple answers separated by `|`, `,` or newlines
                        const parsedAnswers = newAnswer.split(/\r?\n|\||,/).map(s => s.trim()).filter(Boolean).map(s => s.toLowerCase());
                        const newRiddle = modalInteraction.fields.getTextInputValue('riddle_input').trim();
                        const expiryText = modalInteraction.fields.getTextInputValue('riddle_expiry_input')?.trim();
                        let parsedExpiry = null;
                        if (expiryText) {
                            parsedExpiry = parseExpiryTime(expiryText);
                            if (!parsedExpiry) {
                                await modalInteraction.editReply({ content: 'Could not parse expiry time. Use formats like `4pm`, `16:00`, or `4pm EST`.' });
                                return;
                            }
                        }

                        answerValue = parsedAnswers;
                        riddleText = newRiddle;
                        expiryAt = parsedExpiry;
                        let replyExpiryText = '';
                        let answersText = parsedAnswers.length > 0 ? parsedAnswers.join(' / ') : newAnswer;
                        if (parsedExpiry) {
                            const ts = Math.floor(parsedExpiry / 1000);
                            replyExpiryText = `\nAnswer(s): ${answersText} (expires at <t:${ts}:f> / <t:${ts}:R>)`;
                        } else {
                            replyExpiryText = `\nAnswer(s): ${answersText}`;
                        }

                        await modalInteraction.editReply({ content: `Today's riddle set to: ${newRiddle}${replyExpiryText}` });
                        try { await message.edit({ embeds: [EmbedBuilder.from(embed).setDescription('Current riddle is set.').setFields([{ name: 'Riddle status', value: '•••••• (hidden)' }])], components: [] }); } catch (e) { console.error('riddlesetup: failed to edit setup message', e); }

                        // Announce to the configured role that the daily riddle is ready (if configured)
                        if (RIDDLE_ANNOUNCE_ROLE_ID && RIDDLE_ANNOUNCE_ROLE_ID.length > 0) {
                            try {
                                const channel = interaction.channel || modalInteraction.channel;
                                if (channel) {
                                    const announceEmbed = new EmbedBuilder()
                                        .setTitle('Daily Riddle')
                                        .setDescription(riddleText || 'A new daily riddle is ready!')
                                        .setColor(0x9B9DC3)
                                        .setTimestamp();

                                    if (expiryAt) {
                                        const ts = Math.floor(expiryAt / 1000);
                                        announceEmbed.addFields({ name: 'Expires', value: `<t:${ts}:f> (<t:${ts}:R>)`, inline: true });
                                    }

                                    try {
                                        await channel.send({
                                            content: `<@&${RIDDLE_ANNOUNCE_ROLE_ID}>`,
                                            embeds: [announceEmbed],
                                            allowedMentions: { roles: [RIDDLE_ANNOUNCE_ROLE_ID] }
                                        });
                                    } catch (sendErr) {
                                        console.error('riddlesetup: announce send failed', sendErr);
                                        try { await channel.send({ content: `A new daily riddle is set.`, embeds: [announceEmbed] }); } catch (fallbackErr) { console.error('riddlesetup: announce fallback failed', fallbackErr); }
                                    }
                                } else {
                                    console.error('riddlesetup: no channel available for announce');
                                }
                            } catch (e) {
                                console.error('riddlesetup: announce failed', e);
                            }
                        }

                        // stop collector now we've set the riddle
                        collector.stop();
                    } catch (err) {
                        console.error('riddlesetup: modal handler error', err);
                        try {
                            if (modalInteraction && !modalInteraction.replied) {
                                await modalInteraction.reply({ content: 'Internal error while setting riddle.', ephemeral: true });
                            } else if (modalInteraction) {
                                await modalInteraction.followUp({ content: 'Internal error while setting riddle.', ephemeral: true });
                            }
                        } catch (e) {}
                    }
                };

                client.once('interactionCreate', modalHandler);
            }
        });

        collector.on('end', async () => {
            try { await message.edit({ components: [] }); } catch (e) {}
        });
    },
    // Backwards-compatible single-answer getter (first answer) and multi-answer getter
    getAnswer: () => (Array.isArray(answerValue) ? (answerValue[0] || '') : answerValue),
    getAnswers: () => (Array.isArray(answerValue) ? answerValue : (answerValue ? [String(answerValue).toLowerCase()] : [])),
    getRiddle: () => riddleText,
    getExpiry: () => expiryAt,
    setAnswer: (val, minutes) => {
        // Accept string (split) or array
        if (Array.isArray(val)) {
            answerValue = val.map(s => String(s).trim().toLowerCase()).filter(Boolean);
        } else if (typeof val === 'string') {
            answerValue = val.split(/\r?\n|\||,/).map(s => s.trim()).filter(Boolean).map(s => s.toLowerCase());
        } else {
            answerValue = [];
        }
        expiryAt = (typeof minutes === 'number' && minutes > 0) ? Date.now() + minutes * 60_000 : null;
    },
    setRiddle: (text) => { riddleText = text; }
};