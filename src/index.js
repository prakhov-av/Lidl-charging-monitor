
import { LadeStatistikService } from './services/ladestatistik.service.js';
import { MonitorService } from './services/monitor.service.js';
import { TelegramService } from './services/telegram.service.js';
import { KVStateStore } from './services/kv-state-store.js';
import { handleTelegramUpdate } from './handlers/telegram.handler.js';
import {
    CONNECTOR_STATUS,
    MONITOR_CONFIG,
    SCHEDULE_CONFIG,
} from './config/constants.js';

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

async function runMonitor(env) {
    const berlinTime = getBerlinDateTime();

    // Расписание проверяется до любых обращений к KV и источнику.
    if (!isWorkingTime(berlinTime)) {
        console.info(
            'Outside monitoring schedule. Skipping scheduled check.',
            {
                timezone: SCHEDULE_CONFIG.timezone,
                localHour: berlinTime.hour,
                weekday: berlinTime.weekday,
            },
        );

        return;
    }

    const stateStore = new KVStateStore(env.CONNECTOR_STATES);

    const monitoringEnabled = await stateStore.get(
        MONITOR_CONFIG.enabledKey,
    );

    const isEnabled =
        monitoringEnabled === null
            ? MONITOR_CONFIG.defaultEnabled
            : monitoringEnabled === 'true';

    if (!isEnabled) {
        console.info(
            'Monitoring is stopped. Skipping scheduled check.',
        );

        return;
    }

    // Сессия мониторинга действует только в день запуска.
    const sessionDate = await stateStore.get(
        MONITOR_CONFIG.sessionDateKey,
    );

    if (sessionDate !== berlinTime.date) {
        await stopMonitoring(stateStore);

        console.info(
            'Monitoring session expired. New /start is required.',
            {
                sessionDate,
                currentDate: berlinTime.date,
            },
        );

        return;
    }

    const baselineMode = await stateStore.get(
        MONITOR_CONFIG.baselineKey,
    );

    const connectorData =
        await ladeStatistikService.getConnectorStatuses();

    // Если хотя бы один разъём OFFLINE,
    // обработка обоих разъёмов приостанавливается.
    // После восстановления потребуется тихая синхронизация.
    const offlineConnectors = Object.entries(
        connectorData.connectors,
    )
        .filter(
            ([, connector]) =>
                connector.status === CONNECTOR_STATUS.OFFLINE,
        )
        .map(([connectorId]) => connectorId);

    if (offlineConnectors.length > 0) {
        await stateStore.put(
            MONITOR_CONFIG.baselineKey,
            'offline',
        );

        console.warn(
            'One or more connectors are offline. State processing is paused.',
            { offlineConnectors },
        );

        return;
    }

    const telegramService = new TelegramService(
        env.TELEGRAM_BOT_TOKEN,
        env.TELEGRAM_CHAT_ID,
    );

    // Новый запуск по команде /start.
    // Если разъём уже свободен, уведомляем сразу.
    // Значение true поддерживается для старых KV-записей.
    const isStartBaseline =
        baselineMode === 'start' ||
        baselineMode === 'true';

    if (isStartBaseline) {
        const availableConnectors = Object.entries(
            connectorData.connectors,
        )
            .filter(
                ([, connector]) =>
                    connector.status === CONNECTOR_STATUS.AVAILABLE,
            )
            .map(([connectorId, connector]) => ({
                connectorId,
                evseId: connector.evseId,
            }));

        if (availableConnectors.length > 0) {
            await telegramService.notifyAvailableConnectors(
                availableConnectors,
            );

            await stopMonitoring(stateStore);

            console.info(
                'Available connectors found during initial synchronization. Monitoring stopped.',
                { availableConnectors },
            );

            return;
        }
    }

    // При новом запуске или восстановлении после OFFLINE
    // сохраняем текущие статусы без уведомлений.
    if (baselineMode === 'start' ||
        baselineMode === 'true' ||
        baselineMode === 'offline') {

        const monitorService = new MonitorService(
            stateStore,
            telegramService,
        );

        const results = await monitorService.processStatuses(
            connectorData.connectors,
            false,
        );

        await stateStore.delete(
            MONITOR_CONFIG.baselineKey,
        );

        console.info('Baseline synchronization completed.', {
            mode: baselineMode,
            checkedAt: connectorData.checkedAt,
            results,
        });

        return results;
    }

    // Обычная проверка после начальной синхронизации.
    const monitorService = new MonitorService(
        stateStore,
        telegramService,
    );

    const results = await monitorService.processStatuses(
        connectorData.connectors,
        true,
    );

    // После уведомления поиск автоматически завершается.
    const notificationSent = results.some(
        result => result.notified,
    );

    if (notificationSent) {
        await stopMonitoring(stateStore);

        console.info(
            'Available connector detected. Monitoring stopped automatically.',
        );
    }

    console.info('Monitoring completed', {
        checkedAt: connectorData.checkedAt,
        notificationSent,
        results,
    });

    return results;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (
            url.pathname === '/api/status' &&
            request.method === 'GET'
        ) {
            try {
                const result =
                    await ladeStatistikService.getConnectorStatuses();

                return Response.json(result, {
                    headers: {
                        'Cache-Control': 'no-store',
                    },
                });
            } catch (error) {
                console.error('Status API error:', error);

                return Response.json(
                    {
                        error: 'Failed to retrieve connector statuses',
                    },
                    { status: 502 },
                );
            }
        }

        if (
            url.pathname === '/telegram/webhook' &&
            request.method === 'POST'
        ) {
            try {
                return await handleTelegramUpdate(request, env);
            } catch (error) {
                console.error(
                    'Telegram webhook error:',
                    error,
                );

                return Response.json(
                    {
                        error: 'Webhook processing failed',
                    },
                    { status: 500 },
                );
            }
        }

        return Response.json(
            { error: 'Not Found' },
            { status: 404 },
        );
    },

    async scheduled(controller, env, ctx) {
        ctx.waitUntil(
            runMonitor(env).catch(error => {
                console.error(
                    'Scheduled monitoring failed:',
                    error,
                );
            }),
        );
    },
};
