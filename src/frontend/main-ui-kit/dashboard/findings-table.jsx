import React from 'react';
import { Button, DynamicTable, Heading, Inline, LinkButton, Lozenge, Stack, Text, User } from '@forge/react';

import { editedInVersionLabel, whyImportant } from '../finding-detail.js';
import {
  CATEGORY_LABELS,
  PRIORITY_APPEARANCE,
  PRIORITY_LABELS,
  SENSITIVITY_APPEARANCE,
  STATUS_APPEARANCE,
  STATUS_LABELS,
  sensitivityLabel,
} from '../messages.js';
import { SORTS, sortFindings } from './findings.js';
import { moneyLabel, pageUrl, short, urgencyLabel } from './format.js';

// Rebalanced when "Why it matters" and "Edited by" replaced the verifier, confidence and date
// cells: those three live in the details modal now, where they have room to be read.
const COLUMN = Object.freeze({
  priority: 7,
  category: 8,
  page: 15,
  exposure: 13,
  why: 22,
  author: 10,
  status: 10,
  sensitivity: 7,
  details: 8,
});

/** The findings table: one row per finding, one line per cell, the whole sentence in the modal. */
export const FindingsTable = ({ findings, spaceKey, siteUrl, sort, onSortChange, onOpen, caption }) => (
  <Stack space="space.100">
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Heading as="h3" size="small">
        Findings
      </Heading>
      <Text size="small" color="color.text.subtle">
        Sort
      </Text>
      {SORTS.map((option) => (
        <Button
          key={option.key}
          appearance={sort === option.key ? 'primary' : 'subtle'}
          spacing="compact"
          onClick={() => onSortChange(option.key)}
        >
          {option.label}
        </Button>
      ))}
    </Inline>
    <DynamicTable
      head={{
        cells: [
          { key: 'priority', content: 'Priority', width: COLUMN.priority },
          { key: 'category', content: 'Category', width: COLUMN.category },
          { key: 'page', content: 'Page', width: COLUMN.page },
          { key: 'exposure', content: 'Amount · date', width: COLUMN.exposure },
          { key: 'why', content: 'Why it matters', width: COLUMN.why },
          { key: 'author', content: 'Edited by', width: COLUMN.author },
          { key: 'status', content: 'Status', width: COLUMN.status },
          { key: 'sensitivity', content: 'Sensitivity', width: COLUMN.sensitivity },
          { key: 'details', content: 'Details', width: COLUMN.details },
        ],
      }}
      rows={sortFindings(findings, sort).map((finding) => {
        const href = pageUrl(siteUrl, finding.spaceKey ?? spaceKey, finding.documentId);
        return {
          key: finding.id,
          cells: [
            {
              key: 'priority',
              content: (
                <Lozenge appearance={PRIORITY_APPEARANCE[finding.priority] ?? 'default'}>
                  {PRIORITY_LABELS[finding.priority] ?? finding.priority}
                </Lozenge>
              ),
            },
            { key: 'category', content: <Text>{CATEGORY_LABELS[finding.category] ?? finding.category}</Text> },
            {
              key: 'page',
              content: href ? (
                <LinkButton href={href} appearance="link" spacing="none">
                  {finding.documentTitle ?? 'Untitled page'}
                </LinkButton>
              ) : (
                <Text>{finding.documentTitle ?? 'Untitled page'}</Text>
              ),
            },
            {
              // Money and date first: a finance reader decides from these two, and a category
              // label cannot tell them whether to stop reading.
              key: 'exposure',
              content: (
                <Stack space="space.050">
                  <Text weight="medium">{moneyLabel(finding.exposure?.money) ?? '—'}</Text>
                  {urgencyLabel(finding.exposure?.due) ? (
                    <Text
                      size="small"
                      color={urgencyLabel(finding.exposure?.due).overdue ? 'color.text.danger' : 'color.text.subtle'}
                    >
                      {urgencyLabel(finding.exposure?.due).text}
                    </Text>
                  ) : null}
                </Stack>
              ),
            },
            {
              key: 'why',
              content: (
                <Stack space="space.050">
                  <Text>{short(finding.reason ?? whyImportant(finding))}</Text>
                  <Text size="small" color="color.text.subtle">
                    “{short(finding.quoteExcerpt, 70)}”
                  </Text>
                </Stack>
              ),
            },
            {
              key: 'author',
              content: (
                <Stack space="space.050">
                  {finding.authorAccountId ? (
                    <User accountId={finding.authorAccountId} />
                  ) : (
                    <Text color="color.text.subtle">—</Text>
                  )}
                  {editedInVersionLabel(finding.versionNumber) ? (
                    <Text size="small" color="color.text.subtle">
                      {editedInVersionLabel(finding.versionNumber)}
                    </Text>
                  ) : null}
                </Stack>
              ),
            },
            {
              key: 'status',
              content: (
                <Lozenge appearance={STATUS_APPEARANCE[finding.status] ?? 'default'}>
                  {STATUS_LABELS[finding.status] ?? finding.status}
                </Lozenge>
              ),
            },
            {
              key: 'sensitivity',
              content: finding.sensitivity ? (
                <Lozenge appearance={SENSITIVITY_APPEARANCE[finding.sensitivity.level] ?? 'default'}>
                  {sensitivityLabel(finding.sensitivity.level)}
                </Lozenge>
              ) : (
                <Text color="color.text.subtle">—</Text>
              ),
            },
            {
              key: 'details',
              content: (
                <Button appearance="subtle" spacing="compact" onClick={() => onOpen(finding)}>
                  Open
                </Button>
              ),
            },
          ],
        };
      })}
      isFixedSize
      rowsPerPage={10}
      label="Findings in this space"
      caption={caption}
    />
  </Stack>
);
