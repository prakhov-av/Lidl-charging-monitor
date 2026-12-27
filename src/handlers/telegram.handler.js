import { TelegramService } from '../services/telegram.service.js';
import { KVStateStore } from '../services/kv-state-store.js';
import {
    MONITOR_CONFIG,
    SCHEDULE_CONFIG,
} from '../config/constants.js';

function getBerlinDateTime(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: SCHEDULE_CONFIG.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);

    const values = Object.fromEntries(
        parts
            .filter(part => part.type !== 'literal')
            .map(part => [part.type, part.value]),
    );

    const localDate = `${values.year}-${values.month}-${values.day}`;

    return {
        hour: Number(values.hour),
        date: localDate,
        weekday: new Date(
            `${localDate}T00:00:00.000Z`,
        ).getUTCDay(),
    };
}

function isWorkingTime(berlinTime) {
    return (
        SCHEDULE_CONFIG.workingDays.includes(berlinTime.weekday) &&
        berlinTime.hour >= SCHEDULE_CONFIG.startHour &&
        berlinTime.hour < SCHEDULE_CONFIG.endHour
    );
}

export async function handleTelegramUpdate(request, env) {
    const webhookSecret = request.headers.get(
        'X-Telegram-Bot-Api-Secret-Token',
    );

    if (
        !env.TELEGRAM_WEBHOOK_SECRET ||
        webhookSecret !== env.TELEGRAM_WEBHOOK_SECRET
    ) {
        return new Response('Unauthorized', {
            status: 401,
        });
    }

    let update;

    try {
        update = await request.json();
    } catch {
        return Response.json(
            { error: 'Invalid JSON' },
            { status: 400 },
        );
    }

    const message = update.message;

    if (!message?.text || !message.chat?.id) {
        return Response.json({ ok: true });
    }

    if (
        String(message.chat.id) !==
        String(env.TELEGRAM_CHAT_ID)
    ) {
        return Response.json({ ok: true });
    }

    const messageText = message.text.trim();
    const normalizedText = messageText.toLowerCase();

    // Обработка кнопок постоянной клавиатуры.
    const command = normalizedText === '▶️ старт'
        ? '/start'
        : normalizedText === '⏹ стоп'
            ? '/stop'
            : messageText
                .split(/\s+/)[0]
                .split('@')[0]
                .toLowerCase();

    const telegramService = new TelegramService(
        env.TELEGRAM_BOT_TOKEN,
        env.TELEGRAM_CHAT_ID,
    );

    switch (command) {
        case '/start': {
            const berlinTime = getBerlinDateTime();

            // Проверяем разрешённое время запуска.
            if (!isWorkingTime(berlinTime)) {
                const startTime =
                    `${String(SCHEDULE_CONFIG.startHour).padStart(2, '0')}:00`;

                const endTime =
                    `${String(SCHEDULE_CONFIG.endHour).padStart(2, '0')}:00`;

                const isSunday = berlinTime.weekday === 0;

                const messageText = isSunday
                    ? '🔴 <b>Зарядная станция сегодня не работает.</b>\n\nВоскресенье — выходной. Мониторинг не запущен.'
                    : `🔴 <b>Мониторинг сейчас недоступен.</b>\n\nЗапуск разрешён только с понедельника по субботу, с ${startTime} до ${endTime} (${SCHEDULE_CONFIG.timezone}).\n\nМониторинг не запущен.`;

                await telegramService.sendMessage(messageText);

                break;
            }

            const stateStore = new KVStateStore(
                env.CONNECTOR_STATES,
            );

            const currentState = await stateStore.get(
                MONITOR_CONFIG.enabledKey,
            );

            const currentSessionDate = await stateStore.get(
                MONITOR_CONFIG.sessionDateKey,
            );

            const needsBaseline =
                currentState !== 'true' ||
                currentSessionDate !== berlinTime.date;

            if (needsBaseline) {
                await stateStore.put(
                    MONITOR_CONFIG.baselineKey,
                    'start',
                );

                await stateStore.put(
                    MONITOR_CONFIG.sessionDateKey,
                    berlinTime.date,
                );

                await stateStore.put(
                    MONITOR_CONFIG.enabledKey,
                    'true',
                );

                await telegramService.sendMessage(
                    '🟢 <b>Lidl Charging Monitor запущен.</b>\n\nПроверяю доступность разъёмов. Если один или оба уже свободны, сразу сообщу об этом. Если оба заняты, продолжу проверять их каждую минуту.\n\nПосле обнаружения свободного разъёма мониторинг автоматически остановится.',
                );
            } else {
                await telegramService.sendMessage(
                    '🟢 <b>Lidl Charging Monitor уже работает.</b>\n\nПоиск свободного разъёма продолжается.',
                );
            }

            break;
        }

        case '/stop': {
            const stateStore = new KVStateStore(
                env.CONNECTOR_STATES,
            );

            await stateStore.put(
                MONITOR_CONFIG.enabledKey,
                'false',
            );

            await stateStore.delete(
                MONITOR_CONFIG.baselineKey,
            );

            await stateStore.delete(
                MONITOR_CONFIG.sessionDateKey,
            );

            await telegramService.sendMessage(
                '🔴 <b>Lidl Charging Monitor выключен.</b>\n\nПоиск свободного разъёма отменён. Проверки источника остановлены.',
            );

            break;
        }

        default: {
            await telegramService.sendMessage(
                'Доступные команды:\n/start — начать поиск свободного разъёма\n/stop — отменить поиск',
            );
        }
    }

    return Response.json({ ok: true });
}