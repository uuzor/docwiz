/** Small mutable settings that are not worth their own table. */
export class ConfigRepository {
  /** @returns {Promise<string|null>} */
  async get(_key) {
    throw new Error('get not implemented');
  }

  async set(_key, _value, _at) {
    throw new Error('set not implemented');
  }
}
