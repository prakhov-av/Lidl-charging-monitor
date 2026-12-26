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
});

export const MONITOR_CONFIG = Object.freeze({
    enabledKey: 'monitor:enabled',
    baselineKey: 'monitor:baseline-pending',
    defaultEnabled: false,
});