export class TelegramService {
    constructor(botToken, chatId) {
        if (!botToken || !chatId) {
            throw new Error('Telegram configuration is missing');
        }

        this.botToken = botToken;
        this.chatId = chatId;
        this.apiUrl = `https://api.telegram.org/bot${botToken}`;
    }

    async sendMessage(text) {
        const response = await fetch(
            `${this.apiUrl}/sendMessage`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    chat_id: this.chatId,
                    text,
                    parse_mode: 'HTML',
                    disable_web_page_preview: true,
                }),
            },
        );

        const result = await response.json();

        if (!response.ok || !result.ok) {
            throw new Error(
                `Telegram API error: ${result.description || response.status}`,
            );
        }

        return result;
    }

    async notifyAvailable({ connectorId, evseId }) {
        const message = [
            '🔋 <b>Lidl Charging Monitor</b>',
            '',
            '🟢 <b>Зарядный разъём освободился!</b>',
            '',
            `Разъём: <b>${connectorId}</b>`,
            `EVSE: <code>${evseId}</code>`,
            '',
            '📍 Lidl, Limbacher Straße 31, Chemnitz',
        ].join('\n');

        return this.sendMessage(message);
    }
}
