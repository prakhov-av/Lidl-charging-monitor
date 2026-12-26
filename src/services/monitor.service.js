import { CONNECTOR_STATUS } from '../config/constants.js';

const STATE_KEY_PREFIX = 'connector:';

export class MonitorService {
    constructor(stateStore, notificationService = null) {
        this.stateStore = stateStore;
        this.notificationService = notificationService;
    }

    async processStatuses(connectors, notificationsEnabled = true) {
        const results = [];

        for (const [connectorId, connector] of Object.entries(connectors)) {
            const key = `${STATE_KEY_PREFIX}${connectorId}:status`;
            const currentStatus = connector.status;

            this.validateStatus(currentStatus);

            const previousStatus = await this.stateStore.get(key);

            if (previousStatus === null) {
                await this.stateStore.put(key, currentStatus);

                results.push({
                    connectorId,
                    previousStatus: null,
                    currentStatus,
                    initialized: true,
                    notified: false,
                });

                continue;
            }

            this.validateStatus(previousStatus);

            const becameAvailable =
                previousStatus === CONNECTOR_STATUS.OCCUPIED &&
                currentStatus === CONNECTOR_STATUS.AVAILABLE;

            const shouldNotify =
                becameAvailable && notificationsEnabled;

            if (shouldNotify) {
                if (!this.notificationService) {
                    throw new Error('Notification service is not configured');
                }

                await this.notificationService.notifyAvailable({
                    connectorId,
                    evseId: connector.evseId,
                });
            }

            if (previousStatus !== currentStatus) {
                await this.stateStore.put(key, currentStatus);
            }

            results.push({
                connectorId,
                previousStatus,
                currentStatus,
                initialized: false,
                notified: shouldNotify,
            });
        }

        return results;
    }

    validateStatus(status) {
        if (!Object.values(CONNECTOR_STATUS).includes(status)) {
            throw new Error(`Invalid connector status: ${status}`);
        }
    }
}
