import { TelegramService } from '../services/telegram.service.js';
import { KVStateStore } from '../services/kv-state-store.js';
import { MONITOR_CONFIG } from '../config/constants.js';

export async function handleTelegramUpdate(request, env) {
    const webhookSecret = request.headers.get(
        'X-Telegram-Bot-Api-Secret-Token',
    );

    if (
        !env.TELEGRAM_WEBHOOK_SECRET ||
        webhookSecret !== env.TELEGRAM_WEBHOOK_SECRET
    ) {
        return new Response('Unauthorized', { status: 401 });
    }

    let update;

    try {
        update = await request.json();
    } catch {
        return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const message = update.message;

    if (!message?.text || !message.chat?.id) {
        return Response.json({ ok: true });
    }

    if (String(message.chat.id) !== String(env.TELEGRAM_CHAT_ID)) {
        return Response.json({ ok: true });
    }

    const command = message.text
        .trim()
        .split(/\s+/)[0]
        .split('@')[0]
        .toLowerCase();

    const stateStore = new KVStateStore(env.CONNECTOR_STATES);

    const telegramService = new TelegramService(
        env.TELEGRAM_BOT_TOKEN,
        env.TELEGRAM_CHAT_ID,
    );

    switch (command) {
        case '/start': {
            const currentState = await stateStore.get(
                MONITOR_CONFIG.enabledKey,
            );

            if (currentState === 'false') {
                await stateStore.put(MONITOR_CONFIG.baselineKey, 'true');
            }

            await stateStore.put(MONITOR_CONFIG.enabledKey, 'true');

            const messageText =
                currentState === 'false'
                    ? '🟢 <b>Lidl Charging Monitor включён.</b>\n\nСейчас будет выполнена начальная синхронизация состояний. Уведомления начнут поступать при последующих освобождениях разъёмов.'
                    : '🟢 <b>Lidl Charging Monitor включён.</b>\n\nУведомления об освобождении разъёмов активированы.';

            await telegramService.sendMessage(messageText);
            break;
        }

        case '/stop': {
            await stateStore.put(MONITOR_CONFIG.enabledKey, 'false');
            await stateStore.delete(MONITOR_CONFIG.baselineKey);

            await telegramService.sendMessage(
                '🔴 <b>Lidl Charging Monitor выключен.</b>\n\nПроверки источника и уведомления временно остановлены.',
            );
            break;
        }

        default: {
            await telegramService.sendMessage(
                'Доступные команды:\n/start — включить мониторинг\n/stop — отключить мониторинг',
            );
        }
    }

    return Response.json({ ok: true });
}