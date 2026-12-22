#!/usr/bin/env node
/**
 * Loads one company's SEC filings into a Confluence space as long prose pages.
 *
 * The corpus is public-domain financial disclosure: 10-K and 10-Q filings from SEC EDGAR. Each
 * filing is split on its own Item headings and cut into pages of at least 4000 words, so the space
 * holds real accounting language — commitments, covenants, maturity dates, litigation, estimates —
 * rather than sample text written for a demo.
 *
 *   node --env-file-if-exists=.env scripts/load-finance-space.js --dry-run
 *   node --env-file-if-exists=.env scripts/load-finance-space.js
 *
 * Idempotent by title: a page that already exists is left alone, so edits on the site survive.
 */
const CLOUD_ID = process.env.DOCWIZ_CONFLUENCE_CLOUD_ID ?? '3abc5886-5353-41ec-a597-2a9208e6ebc0';
const BASE = `https://api.atlassian.com/ex/confluence/${CLOUD_ID}/wiki/api/v2`;
const SPACE_KEY = process.env.DOCWIZ_FINANCE_SPACE ?? 'FINOPS';
const SPACE_NAME = process.env.DOCWIZ_FINANCE_SPACE_NAME ?? 'Finance Operations';

const CIK = process.env.DOCWIZ_FINANCE_CIK ?? '0001018724'; // Amazon.com, Inc.
const FORMS = (process.env.DOCWIZ_FINANCE_FORMS ?? '10-K').split(',').map((form) => form.trim());
const FILINGS = Number(process.env.DOCWIZ_FINANCE_FILINGS ?? 5);
const MIN_WORDS = Number(process.env.DOCWIZ_FINANCE_MIN_WORDS ?? 4000);
const DRY_RUN = process.argv.includes('--dry-run');

const READ_TOKEN = process.env.CONFLUENCE_API_TOKEN;
const WRITE_TOKEN = process.env.CONFLUENCE_WRITE_TOKEN;
if (!DRY_RUN && (!READ_TOKEN || !WRITE_TOKEN)) {
  console.error('Set CONFLUENCE_API_TOKEN (reads) and CONFLUENCE_WRITE_TOKEN (page creation) in .env');
  process.exit(1);
}

const SEC_HEADERS = { 'User-Agent': 'docwiz hackathon corpus loader (openhands@all-hands.dev)' };

async function api(path, { method = 'GET', body = null, attempt = 1 } = {}) {
  // The scoped tokens are split by capability: the read token cannot create, the write token
  // cannot list. Each request uses the one that matches its method.
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${method === 'GET' ? READ_TOKEN : WRITE_TOKEN}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  // Creating fifty pages in a row meets the tenant's write throttle; back off rather than fail.
  if (response.status === 429 && attempt < 5) {
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    return api(path, { method, body, attempt: attempt + 1 });
  }
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const decode = (value) =>
  value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (unused, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (unused, code) => String.fromCharCode(parseInt(code, 16)));

const escapeXml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML to paragraphs: block-level boundaries become newlines, everything else becomes text. */
function toParagraphs(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decode(text)
    .split('\n')
    .map((line) => line.replace(/[\u00a0\s]+/g, ' ').trim())
    .filter((line) => line.length > 1);
}

const words = (value) => value.split(/\s+/).filter(Boolean).length;

const HEADING = /^item\s+\d+[a-z]?\.?\s+[a-z]/i;
const isHeading = (line) => HEADING.test(line) && line.length < 120 && words(line) <= 14;

/**
 * Cuts the filing into pages at paragraph boundaries, opening a page once it has reached the floor.
 * Headings are used only to label a page, never to bound it: a section that is shorter than the
 * floor would otherwise produce a page under it, which is the one thing the corpus must not do.
 */
function toPages(paragraphs) {
  const pages = [];
  let buffer = [];
  let count = 0;
  let carriedLabel = null;

  const label = () => {
    const heading = buffer.find(isHeading) ?? carriedLabel;
    if (heading) return heading.replace(/\s+/g, ' ').replace(/\.$/, '');
    return 'Statement';
  };

  const close = () => {
    if (buffer.length === 0) return;
    const heading = [...buffer].reverse().find(isHeading);
    if (heading) carriedLabel = heading.replace(/\s+/g, ' ').replace(/\.$/, '');
    pages.push({ title: label(), paragraphs: buffer, wordCount: count });
    buffer = [];
    count = 0;
  };

  for (const paragraph of paragraphs) {
    buffer.push(paragraph);
    count += words(paragraph);
    if (count >= MIN_WORDS) close();
  }
  // A tail under the floor joins the page before it rather than standing alone.
  if (buffer.length > 0) {
    if (count < MIN_WORDS && pages.length > 0) {
      const last = pages[pages.length - 1];
      last.paragraphs.push(...buffer);
      last.wordCount += count;
    } else {
      close();
    }
  }
  return pages;
}

async function latestFilings() {
  const response = await fetch(`https://data.sec.gov/submissions/CIK${CIK}.json`, { headers: SEC_HEADERS });
  if (!response.ok) throw new Error(`EDGAR submissions -> ${response.status}`);
  const submission = await response.json();
  const recent = submission.filings.recent;
  const filings = [];
  for (let index = 0; index < recent.form.length; index += 1) {
    if (!FORMS.includes(recent.form[index])) continue;
    filings.push({
      form: recent.form[index],
      filedAt: recent.filingDate[index],
      period: recent.reportDate[index],
      accession: recent.accessionNumber[index],
      document: recent.primaryDocument[index],
    });
    if (filings.length >= FILINGS) break;
  }
  return { name: submission.name, cik: submission.cik, filings };
}

async function filingPages(filing) {
  const path = filing.accession.replace(/-/g, '');
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(CIK)}/${path}/${filing.document}`;
  const response = await fetch(url, { headers: SEC_HEADERS });
  if (!response.ok) throw new Error(`${filing.form} ${filing.filedAt} -> ${response.status}`);
  const html = await response.text();
  const paragraphs = toParagraphs(html);
  const pages = toPages(paragraphs);
  return { url, pages, totalWords: paragraphs.reduce((sum, line) => sum + words(line), 0) };
}

function storageBody({ company, filing, title, paragraphs, index, total }) {
  const body = [
    `<h1>${escapeXml(title)}</h1>`,
    `<p>Source: ${escapeXml(company)} Form ${escapeXml(filing.form)}, filed ${escapeXml(filing.filedAt)} for the period ending ${escapeXml(filing.period ?? 'n/a')}, part ${index} of ${total}. Public filing, reproduced verbatim from SEC EDGAR.</p>`,
  ];
  for (const paragraph of paragraphs) body.push(`<p>${escapeXml(paragraph)}</p>`);
  return body.join('');
}

async function ensureSpace() {
  const found = await api(`/spaces?keys=${encodeURIComponent(SPACE_KEY)}`);
  if (found.results?.length > 0) return found.results[0];

  const created = await api('/spaces', {
    method: 'POST',
    body: {
      key: SPACE_KEY,
      name: SPACE_NAME,
      description: { value: 'Finance and accounting corpus loaded from public SEC filings.', representation: 'plain' },
    },
  });
  return created;
}

async function existingPages(spaceId) {
  const pages = new Map();
  let next = `/spaces/${spaceId}/pages?limit=250&status=current`;
  while (next) {
    const page = await api(next);
    for (const item of page.results ?? []) pages.set(item.title, item.id);
    next = page._links?.next ? page._links.next.replace(/^\/wiki\/api\/v2/, '') : null;
  }
  return pages;
}

async function createPage({ spaceId, parentId, title, body }) {
  return api('/pages', {
    method: 'POST',
    body: {
      spaceId,
      status: 'current',
      title,
      ...(parentId ? { parentId } : {}),
      body: { representation: 'storage', value: body },
    },
  });
}

const { name: company, filings } = await latestFilings();
console.log(`${company} (CIK ${CIK}): ${filings.length} filing(s)`);

const plan = [];
for (const filing of filings) {
  const { pages, totalWords } = await filingPages(filing);
  console.log(`\n${filing.form} filed ${filing.filedAt} — ${totalWords} words, ${pages.length} page(s)`);
  pages.forEach((page, index) => {
    const title = `${filing.form} ${filing.period ?? filing.filedAt} — Part ${index + 1} of ${pages.length}: ${page.title}`;
    console.log(`  ${String(page.wordCount).padStart(5)} words  ${title}`);
    plan.push({ filing, title, paragraphs: page.paragraphs, index: index + 1, total: pages.length });
  });
}

const short = plan.filter((page) => page.paragraphs.reduce((sum, line) => sum + words(line), 0) < MIN_WORDS);
console.log(`\n${plan.length} page(s), ${plan.reduce((sum, page) => sum + page.paragraphs.reduce((count, line) => count + words(line), 0), 0)} words total`);
if (short.length > 0) console.log(`${short.length} page(s) below ${MIN_WORDS} words (a filing section was shorter than the floor): ${short.map((page) => page.title).join(', ')}`);

if (DRY_RUN) {
  console.log('\n--dry-run: nothing written');
  process.exit(0);
}

const space = await ensureSpace();
console.log(`\nspace ${space.key} (${space.id})`);
const existing = await existingPages(space.id);

for (const filing of filings) {
  const parentTitle = `${filing.form} — period ending ${filing.period ?? filing.filedAt}`;
  let parentId = existing.get(parentTitle);
  if (!parentId) {
    const parent = await createPage({
      spaceId: space.id,
      title: parentTitle,
      body: `<h1>${escapeXml(parentTitle)}</h1><p>${escapeXml(company)} public filing, loaded verbatim for the docwiz corpus.</p>`,
    });
    parentId = parent.id;
    console.log(`created parent ${parentTitle}`);
  }
}

let created = 0;
let skipped = 0;
for (const page of plan) {
  if (existing.has(page.title)) {
    skipped += 1;
    continue;
  }
  const parentTitle = `${page.filing.form} — period ending ${page.filing.period ?? page.filing.filedAt}`;
  const parentId = existing.get(parentTitle) ?? (await api(`/spaces/${space.id}/pages?title=${encodeURIComponent(parentTitle)}`)).results?.[0]?.id;
  const body = storageBody({
    company,
    filing: page.filing,
    title: page.title,
    paragraphs: page.paragraphs,
    index: page.index,
    total: page.total,
  });
  await createPage({ spaceId: space.id, parentId, title: page.title, body });
  created += 1;
  console.log(`created ${page.title}`);
}

console.log(`\n${created} created, ${skipped} already present`);
