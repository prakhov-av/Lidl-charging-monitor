
export const CONFIG = Object.freeze({
    source: {
        url: 'https://ladestatistik.de/chemnitz/lidl-limbacher-strasse-31/',
        timeoutMs: 15_000,
    },
    connectors: Object.freeze([
        { id: '4590', evseId: 'DE*LDL*E00004590' },
        { id: '6871', evseId: 'DE*LDL*E00006871' },
    ]),
});

export const CONNECTOR_STATUS = Object.freeze({
    OCCUPIED: 'OCCUPIED',
    AVAILABLE: 'AVAILABLE',
    OFFLINE: 'OFFLINE',
});

export const MONITOR_CONFIG = Object.freeze({
    enabledKey: 'monitor:enabled',
    baselineKey: 'monitor:baseline-pending',
    sessionDateKey: 'monitor:session-date',
    defaultEnabled: false,
});

export const SCHEDULE_CONFIG = Object.freeze({
    timezone: 'Europe/Berlin',
    startHour: 7,
    endHour: 20,
    workingDays: [1, 2, 3, 4, 5, 6],
});
