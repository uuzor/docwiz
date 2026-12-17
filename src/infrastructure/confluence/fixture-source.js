import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DocumentSource } from '../../ports/content-port.js';

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

/** Storage-format XHTML to plain text, preserving sentence boundaries. */
export function storageToText(html) {
  return html
    .replace(/<\/(p|h[1-6]|li|tr|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (match) => ENTITIES[match] ?? match)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Serves the golden corpus from disk. Lets the whole pipeline run without a live site,
 * a working API token, or an installed app — which is what makes the tests deterministic.
 */
export class FixtureSource extends DocumentSource {
  constructor(corpusDir) {
    super();
    this.corpusDir = corpusDir;
    this.cache = null;
  }

  async load() {
    if (this.cache) return this.cache;
    const files = (await readdir(this.corpusDir)).filter((name) => name.endsWith('.json'));
    const documents = await Promise.all(
      files.map(async (name) => JSON.parse(await readFile(join(this.corpusDir, name), 'utf8'))),
    );
    this.cache = new Map(documents.map((doc) => [doc.documentId, doc]));
    return this.cache;
  }

  async listDocuments(spaceKey, cursor = null) {
    const documents = [...(await this.load()).values()]
      .filter((doc) => !spaceKey || doc.spaceKey === spaceKey)
      .sort((a, b) => a.documentId.localeCompare(b.documentId));

    const start = cursor ? documents.findIndex((doc) => doc.documentId === cursor) + 1 : 0;
    const items = documents.slice(start).map((doc) => ({
      documentId: doc.documentId,
      sourceKind: doc.sourceKind,
      spaceKey: doc.spaceKey,
      title: doc.title,
      version: doc.version,
      updatedAt: doc.updatedAt,
    }));

    return { items, nextCursor: null };
  }

  async fetchDocument(documentId, version = null) {
    const doc = (await this.load()).get(documentId);
    if (!doc) throw new Error(`Unknown document: ${documentId}`);
    if (version !== null && version !== doc.version) {
      throw new Error(`Unknown version ${version} for ${documentId}`);
    }

    return {
      ref: {
        documentId: doc.documentId,
        sourceKind: doc.sourceKind,
        spaceKey: doc.spaceKey,
        title: doc.title,
        version: doc.version,
        updatedAt: doc.updatedAt,
      },
      bodyStorage: doc.bodyStorage,
      author: doc.author,
      authorSource: 'version_history',
      labels: doc.labels ?? [],
    };
  }

  extractText(snapshot) {
    return storageToText(snapshot.bodyStorage);
  }
}
