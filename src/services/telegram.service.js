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
                    reply_markup: {
                        keyboard: [
                            [
                                { text: '▶️ Старт' },
                                { text: '⏹ Стоп' },
                            ],
                        ],
                        resize_keyboard: true,
                        is_persistent: true,
                        one_time_keyboard: false,
                    },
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
        return this.notifyAvailableConnectors([
            { connectorId, evseId },
        ]);
    }

    async notifyAvailableConnectors(connectors) {
        if (!Array.isArray(connectors) || connectors.length === 0) {
            throw new Error('Available connectors list is empty');
        }

        const connectorList = connectors
            .map(
                connector =>
                    `• Разъём <b>${connector.connectorId}</b> — AVAILABLE\n  EVSE: <code>${connector.evseId}</code>`,
            )
            .join('\n');

        const message = [
            '🔋 <b>Lidl Charging Monitor</b>',
            '',
            connectors.length === 1
                ? '🟢 <b>Обнаружен свободный разъём!</b>'
                : '🟢 <b>Обнаружены свободные разъёмы!</b>',
            '',
            connectorList,
            '',
            '📍 Lidl, Limbacher Straße 31, Chemnitz',
            '',
            'Мониторинг автоматически остановлен.',
        ].join('\n');

        return this.sendMessage(message);
    }
}