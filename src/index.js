import { LadeStatistikService } from './services/ladestatistik.service.js';
import { MonitorService } from './services/monitor.service.js';
import { TelegramService } from './services/telegram.service.js';
import { KVStateStore } from './services/kv-state-store.js';
import { handleTelegramUpdate } from './handlers/telegram.handler.js';
import { MONITOR_CONFIG } from './config/constants.js';

const ladeStatistikService = new LadeStatistikService();

async function runMonitor(env) {
    const stateStore = new KVStateStore(env.CONNECTOR_STATES);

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

    const connectorData = await ladeStatistikService.getConnectorStatuses();

    const telegramService = new TelegramService(
        env.TELEGRAM_BOT_TOKEN,
        env.TELEGRAM_CHAT_ID,
    );

    const monitorService = new MonitorService(
        stateStore,
        telegramService,
    );

    const notificationsEnabled = baselinePending !== 'true';

    const results = await monitorService.processStatuses(
        connectorData.connectors,
        notificationsEnabled,
    );

    if (baselinePending === 'true') {
        await stateStore.delete(MONITOR_CONFIG.baselineKey);
        console.info('Baseline synchronization completed.');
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