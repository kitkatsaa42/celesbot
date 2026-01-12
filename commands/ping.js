const { SlashCommandBuilder } = require('discord.js'); 

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Replies with Pong and latency information'),
    async execute(interaction) {
        const reply = await interaction.reply({ content: 'Pinging...'}); 
        const pingTime = reply.createdTimestamp - interaction.createdTimestamp; 

        await interaction.editReply(`Pong! \nBot Latency: ${pingTime}ms\nAPI Latency: ${Math.round(interaction.client.ws.ping)}ms`)
    },
}