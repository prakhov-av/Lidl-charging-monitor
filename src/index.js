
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

    return {
        hour: Number(values.hour),
        date: `${values.year}-${values.month}-${values.day}`,
    };
}

async function runMonitor(env) {
    const berlinTime = getBerlinDateTime();

    // Проверяем рабочее окно до обращения к KV.
    if (
        berlinTime.hour < SCHEDULE_CONFIG.startHour ||
        berlinTime.hour >= SCHEDULE_CONFIG.endHour
    ) {
        console.info('Outside monitoring hours. Skipping scheduled check.', {
            timezone: SCHEDULE_CONFIG.timezone,
            localHour: berlinTime.hour,
        });
        return;
    }

    const stateStore = new KVStateStore(env.CONNECTOR_STATES);

    // Проверяем, включён ли мониторинг командой /start.
    const monitoringEnabled = await stateStore.get(
        MONITOR_CONFIG.enabledKey,
    );

    const isEnabled =
        monitoringEnabled === null
            ? MONITOR_CONFIG.defaultEnabled
            : monitoringEnabled === 'true';

    if (!isEnabled) {
        console.info('Monitoring is stopped. Skipping scheduled check.');
        return;
    }

    const baselinePending = await stateStore.get(
        MONITOR_CONFIG.baselineKey,
    );

    const lastBaselineDate = await stateStore.get(
        MONITOR_CONFIG.baselineDateKey,
    );

    // Первая проверка нового дня всегда выполняется без уведомлений.
    const needsBaseline =
        baselinePending === 'true' ||
        lastBaselineDate !== berlinTime.date;

    const connectorData = await ladeStatistikService.getConnectorStatuses();

    // Если хотя бы один разъём OFFLINE, не обрабатываем ни один разъём.
    const offlineConnectors = Object.entries(connectorData.connectors)
        .filter(([, connector]) => connector.status === CONNECTOR_STATUS.OFFLINE)
        .map(([connectorId]) => connectorId);

    if (offlineConnectors.length > 0) {
        await stateStore.put(MONITOR_CONFIG.baselineKey, 'true');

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

    const monitorService = new MonitorService(
        stateStore,
        telegramService,
    );

    const notificationsEnabled = !needsBaseline;

    const results = await monitorService.processStatuses(
        connectorData.connectors,
        notificationsEnabled,
    );

    if (needsBaseline) {
        await stateStore.put(
            MONITOR_CONFIG.baselineDateKey,
            berlinTime.date,
        );

        await stateStore.delete(MONITOR_CONFIG.baselineKey);

        console.info('Baseline synchronization completed.', {
            date: berlinTime.date,
        });
    }

    console.info('Monitoring completed', {
        checkedAt: connectorData.checkedAt,
        notificationsEnabled,
        results,
    });

    return results;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (url.pathname === '/api/status' && request.method === 'GET') {
            try {
                const result = await ladeStatistikService.getConnectorStatuses();

                return Response.json(result, {
                    headers: { 'Cache-Control': 'no-store' },
                });
            } catch (error) {
                console.error('Status API error:', error);

                return Response.json(
                    { error: 'Failed to retrieve connector statuses' },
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
                console.error('Telegram webhook error:', error);

                return Response.json(
                    { error: 'Webhook processing failed' },
                    { status: 500 },
                );
            }
        }

        return Response.json({ error: 'Not Found' }, { status: 404 });
    },

    async scheduled(controller, env, ctx) {
        ctx.waitUntil(
            runMonitor(env).catch(error => {
                console.error('Scheduled monitoring failed:', error);
            }),
        );
    },
};
