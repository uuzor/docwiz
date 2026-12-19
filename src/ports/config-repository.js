/** Small mutable settings that are not worth their own table. */
export class ConfigRepository {
  /** @returns {Promise<string|null>} */
  async get(_key) {
    throw new Error('get not implemented');
  }

  async set(_key, _value, _at) {
    throw new Error('set not implemented');
  }

  /**
   * Removing a key means "fall back to the built-in default". The settings screen relies on this:
   * an emptied box must not shadow the default with a copy of the same number.
   */
  async delete(_key) {
    throw new Error('delete not implemented');
  }
}
