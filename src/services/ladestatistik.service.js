
import { CONFIG, CONNECTOR_STATUS } from '../config/constants.js';

const STATUS_CLASS_MAP = Object.freeze({
    occupied: CONNECTOR_STATUS.OCCUPIED,
    available: CONNECTOR_STATUS.AVAILABLE,
    offline: CONNECTOR_STATUS.OFFLINE,
});

export class LadeStatistikService {
    async getConnectorStatuses() {
        const controller = new AbortController();
        const timeout = setTimeout(
            () => controller.abort(),
            CONFIG.source.timeoutMs,
        );

        try {
            const response = await fetch(CONFIG.source.url, {
                method: 'GET',
                headers: {
                    'User-Agent': 'Mozilla/5.0',
                    Accept: 'text/html',
                    'Cache-Control': 'no-cache',
                    Pragma: 'no-cache',
                },
                signal: controller.signal,
                cf: {
                    cacheTtl: 0,
                    cacheEverything: false,
                },
            });

            if (!response.ok) {
                throw new Error(
                    `LadeStatistik HTTP error: ${response.status}`,
                );
            }

            const contentType = response.headers.get('content-type') || '';

            if (!contentType.includes('text/html')) {
                throw new Error(
                    `Unexpected content type: ${contentType}`,
                );
            }

            const html = await response.text();

            if (!html || html.length < 1000) {
                throw new Error('LadeStatistik returned empty or invalid HTML');
            }

            return this.parseConnectorStatuses(html);
        } finally {
            clearTimeout(timeout);
        }
    }

    parseConnectorStatuses(html) {
        if (typeof html !== 'string' || !html) {
            throw new Error('Invalid HTML input');
        }

        const statuses = {};

        for (const connector of CONFIG.connectors) {
            const card = this.findConnectorCard(
                html,
                connector.evseId,
            );

            if (!card) {
                throw new Error(
                    `Connector not found: ${connector.evseId}`,
                );
            }

            const status = this.extractStatus(card);

            statuses[connector.id] = {
                evseId: connector.evseId,
                status,
            };
        }

        return {
            source: 'ladestatistik',
            checkedAt: new Date().toISOString(),
            connectors: statuses,
        };
    }

    findConnectorCard(html, evseId) {
        const cards = html.match(
            /<a\b[^>]*class=["'][^"']*\bevse-card\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi,
        ) || [];

        return cards.find(card => {
            return card.includes(evseId);
        }) || null;
    }

    extractStatus(card) {
        const match = card.match(
            /<span\b[^>]*class=["'][^"']*\bevse-status\s+([a-z_-]+)[^"']*["'][^>]*>/i,
        );

        if (!match) {
            throw new Error('Connector status element not found');
        }

        const statusClass = match[1].toLowerCase();
        const status = STATUS_CLASS_MAP[statusClass];

        if (!status) {
            throw new Error(
                `Unsupported connector status: ${statusClass}`,
            );
        }

        return status;
    }
}
