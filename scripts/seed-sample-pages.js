#!/usr/bin/env node
/**
 * Seeds the Docwiz Sample Library into the development Confluence space.
 *
 * Uses the scoped Confluence API tokens from .env through the api.atlassian.com gateway:
 * CONFLUENCE_API_TOKEN reads, CONFLUENCE_WRITE_TOKEN creates pages. Idempotent by title:
 * existing pages are left untouched so edits made on the site are never overwritten.
 *
 *   node --env-file-if-exists=.env scripts/seed-sample-pages.js
 */
const CLOUD_ID = process.env.DOCWIZ_CONFLUENCE_CLOUD_ID ?? '3abc5886-5353-41ec-a597-2a9208e6ebc0';
const BASE = `https://api.atlassian.com/ex/confluence/${CLOUD_ID}/wiki/api/v2`;
const SPACE_KEY = process.env.DOCWIZ_SAMPLE_SPACE ?? 'solenym';
const PARENT_TITLE = 'Docwiz Sample Library';

import { SAMPLE_PAGES } from './lib/sample-pages.js';

const READ_TOKEN = process.env.CONFLUENCE_API_TOKEN;
const WRITE_TOKEN = process.env.CONFLUENCE_WRITE_TOKEN;
if (!READ_TOKEN || !WRITE_TOKEN) {
  console.error('Set CONFLUENCE_API_TOKEN and CONFLUENCE_WRITE_TOKEN in .env');
  process.exit(1);
}

const headers = (token) => ({ Authorization: `Bearer ${token}`, Accept: 'application/json' });

async function api(path, { token = READ_TOKEN, method = 'GET', body = null } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...headers(token), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function listSpacePages(spaceId) {
  const pages = [];
  let next = `/spaces/${spaceId}/pages?limit=250&status=current`;
  while (next) {
    const page = await api(next);
    pages.push(...(page.results ?? []));
    const nextLink = page._links?.next;
    next = nextLink ? nextLink.replace(/^\/wiki\/api\/v2/, '') : null;
  }
  return pages;
}



const space = (await api(`/spaces?keys=${encodeURIComponent(SPACE_KEY)}`)).results?.[0];
if (!space) throw new Error(`Space ${SPACE_KEY} not found`);
console.log(`space ${space.key} (${space.id})`);

const existing = await listSpacePages(space.id);
const byTitle = new Map(existing.map((page) => [page.title, page.id]));

let parentId = byTitle.get(PARENT_TITLE);
if (!parentId) {
  const created = await api('/pages', {
    token: WRITE_TOKEN,
    method: 'POST',
    body: {
      spaceId: space.id,
      parentId: space.homepageId,
      status: 'current',
      title: PARENT_TITLE,
      body: {
        representation: 'storage',
        value: '<h2>About this library</h2><p>Realistic sample pages for evaluating Docwiz: project plans, decisions, vendor obligations, policies, incidents, handovers and contradictory documents.</p>',
      },
    },
  });
  parentId = created.id;
  byTitle.set(PARENT_TITLE, parentId);
  console.log(`created parent ${PARENT_TITLE} (${parentId})`);
}

let createdCount = 0;
let skippedCount = 0;
for (const page of SAMPLE_PAGES) {
  if (byTitle.has(page.title)) {
    skippedCount += 1;
    console.log(`  skip   ${page.title} (${byTitle.get(page.title)})`);
    continue;
  }
  const created = await api('/pages', {
    token: WRITE_TOKEN,
    method: 'POST',
    body: {
      spaceId: space.id,
      parentId,
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: page.body },
    },
  });
  createdCount += 1;
  console.log(`  create ${page.title} (${created.id})`);
}

console.log(`done: ${createdCount} created, ${skippedCount} already present, parent ${parentId}`);
