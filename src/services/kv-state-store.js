export class KVStateStore {
    constructor(kvNamespace) {
        if (!kvNamespace) {
            throw new Error('KV Namespace binding is missing');
        }

        this.kv = kvNamespace;
    }

    async get(key) {
        return this.kv.get(key);
    }

    async put(key, value) {
        await this.kv.put(key, value);
    }

    async delete(key) {
        await this.kv.delete(key);
    }
}