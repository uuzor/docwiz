import { sql as defaultSql } from '@forge/sql';

import { assertInstant } from '../../../../core/instant.js';
import { ConfigRepository } from '../../../../ports/config-repository.js';
import { formatDbTimestamp, isDuplicateKeyError } from '../mappers.js';

/**
 * `app_config` holds the handful of settings that change without a deploy — currently the
 * excluded-space list. Insert-then-update because ON DUPLICATE KEY UPDATE is MySQL-only syntax
 * the query policy rejects.
 */
export const SELECT_CONFIG = `SELECT config_key, config_value FROM app_config WHERE config_key = ?`;
export const INSERT_CONFIG = `INSERT INTO app_config (config_key, config_value, updated_at) VALUES (?, ?, ?)`;
export const UPDATE_CONFIG = `UPDATE app_config SET config_value = ?, updated_at = ? WHERE config_key = ?`;
export const DELETE_CONFIG = `DELETE FROM app_config WHERE config_key = ?`;

export class SqlConfigRepository extends ConfigRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async run(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    return result?.rows ?? [];
  }

  async get(key) {
    const rows = await this.run(SELECT_CONFIG, [key]);
    return rows.length === 0 ? null : rows[0].config_value;
  }

  async delete(key) {
    await this.run(DELETE_CONFIG, [key]);
  }

  async set(key, value, at) {
    assertInstant(at, 'config set at');
    const stamp = formatDbTimestamp(at);

    try {
      await this.run(INSERT_CONFIG, [key, value, stamp]);
      return 'inserted';
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      await this.run(UPDATE_CONFIG, [value, stamp, key]);
      return 'updated';
    }
  }
}
