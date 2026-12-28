
import { TelegramService } from '../services/telegram.service.js';
import { LadeStatistikService } from '../services/ladestatistik.service.js';
import { KVStateStore } from '../services/kv-state-store.js';
import {
    CONFIG,
    CONNECTOR_STATUS,
    MONITOR_CONFIG,
    SCHEDULE_CONFIG,
} from '../config/constants.js';

const ladeStatistikService = new LadeStatistikService();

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

async function stopMonitoring(stateStore) {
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
}

function isStartCommand(text) {
    const normalized = text.trim().toLowerCase();
    const buttonText = normalized.replace(/[^\p{L}]/gu, '');

    return (
        normalized.split(/\s+/)[0].split('@')[0] === '/start' ||
        buttonText === 'старт'
    );
}

function isStopCommand(text) {
    const normalized = text.trim().toLowerCase();
    const buttonText = normalized.replace(/[^\p{L}]/gu, '');

    return (
        normalized.split(/\s+/)[0].split('@')[0] === '/stop' ||
        buttonText === 'стоп'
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

    const telegramService = new TelegramService(
        env.TELEGRAM_BOT_TOKEN,
        env.TELEGRAM_CHAT_ID,
    );

    if (isStartCommand(message.text)) {
        const berlinTime = getBerlinDateTime();

        if (!isWorkingTime(berlinTime)) {
            const startTime =
                `${String(SCHEDULE_CONFIG.startHour).padStart(2, '0')}:00`;

            const endTime =
                `${String(SCHEDULE_CONFIG.endHour).padStart(2, '0')}:00`;

            const isSunday = berlinTime.weekday === 0;

            const messageText = isSunday
                ? '🔴 <b>Зарядная станция сегодня не работает.</b>'
                : `🔴 <b>Монитор сейчас недоступен.</b>\n\nЗапуск разрешён с понедельника по субботу, с ${startTime} до ${endTime}.`;

            await telegramService.sendMessage(messageText);

            return Response.json({ ok: true });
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

        // Не выполняем повторную начальную проверку,
        // если монитор уже работает в текущей сессии.
        if (
            currentState === 'true' &&
            currentSessionDate === berlinTime.date
        ) {
            await telegramService.sendMessage(
                '🟢 <b>Монитор уже запущен.</b>',
            );

            return Response.json({ ok: true });
        }

        let connectorData;

        try {
            connectorData =
                await ladeStatistikService.getConnectorStatuses();
        } catch (error) {
            console.error(
                'Initial connector status check failed:',
                error,
            );

            await telegramService.sendMessage(
                '⚠️ <b>Не удалось проверить разъёмы.</b>',
            );

            return Response.json({ ok: true });
        }

        const connectors = connectorData.connectors;

        // Если хотя бы один разъём OFFLINE
        // или его статус неизвестен, мониторинг не запускаем.
        const hasOfflineOrUnknown = CONFIG.connectors.some(
            ({ id }) => {
                const status = connectors[id]?.status;

                return (
                    !status ||
                    status === CONNECTOR_STATUS.OFFLINE ||
                    (
                        status !== CONNECTOR_STATUS.OCCUPIED &&
                        status !== CONNECTOR_STATUS.AVAILABLE
                    )
                );
            },
        );

        if (hasOfflineOrUnknown) {
            await telegramService.sendMessage(
                '⚠️ <b>Не удалось проверить разъёмы.</b>',
            );

            return Response.json({ ok: true });
        }

        // Если хотя бы один разъём уже свободен,
        // сообщаем об этом и не запускаем мониторинг.
        const availableConnectors = CONFIG.connectors
            .filter(
                ({ id }) =>
                    connectors[id].status ===
                    CONNECTOR_STATUS.AVAILABLE,
            )
            .map(({ id, evseId }) => ({
                connectorId: id,
                evseId,
            }));

        if (availableConnectors.length > 0) {
            await stopMonitoring(stateStore);

            await telegramService.notifyAvailableConnectors(
                availableConnectors,
            );

            console.info(
                'Available connector found during /start. Monitoring not started.',
                { availableConnectors },
            );

            return Response.json({ ok: true });
        }

        // Все разъёмы заняты.
        // Подготавливаем новую сессию мониторинга.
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
            '🟡 <b>Все разъёмы заняты.</b>\n\n🟢 <b>Монитор запущен.</b>',
        );

        console.info(
            'Monitoring started. All connectors are occupied.',
        );

        return Response.json({ ok: true });
    }

    if (isStopCommand(message.text)) {
        const stateStore = new KVStateStore(
            env.CONNECTOR_STATES,
        );

        await stopMonitoring(stateStore);

        await telegramService.sendMessage(
            '🔴 <b>Монитор выключен.</b>',
        );

        return Response.json({ ok: true });
    }

    await telegramService.sendMessage(
        'Доступные команды:\nСтарт — начать поиск\nСтоп — отменить поиск',
    );

    return Response.json({ ok: true });
}
