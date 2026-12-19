import React from 'react';
import { DynamicTable, Heading, LinkButton, Lozenge, Stack, Text } from '@forge/react';

import {
  CHANGE_APPEARANCE,
  CHANGE_LABELS,
  PRIORITY_APPEARANCE,
  PRIORITY_LABELS,
} from '../messages.js';
import { pageUrl, short } from './format.js';

/**
 * What the last analysis changed. The caption carries the distinction the table cannot: quoted
 * text removed means the sentence is gone from the page, no longer flagged means it is still there
 * and the analysis stopped calling it out.
 */
export const DriftTable = ({ rows, spaceKey, siteUrl }) => (
  <Stack space="space.100">
    <Heading as="h3" size="small">
      What changed
    </Heading>
    <DynamicTable
      head={{
        cells: [
          { key: 'change', content: 'Change', width: 20 },
          { key: 'page', content: 'Page', width: 22 },
          { key: 'finding', content: 'Finding', width: 42 },
          { key: 'priority', content: 'Priority', width: 16 },
        ],
      }}
      rows={rows.map((row) => {
        const href = pageUrl(siteUrl, row.spaceKey ?? spaceKey, row.documentId);
        return {
          key: row.id,
          cells: [
            {
              key: 'change',
              content: (
                <Lozenge appearance={CHANGE_APPEARANCE[row.changeKind] ?? 'default'}>
                  {CHANGE_LABELS[row.changeKind] ?? row.changeKind}
                </Lozenge>
              ),
            },
            {
              key: 'page',
              content: href ? (
                <LinkButton href={href} appearance="link" spacing="none">
                  {row.documentTitle ?? 'Untitled page'}
                </LinkButton>
              ) : (
                <Text>{row.documentTitle ?? 'Untitled page'}</Text>
              ),
            },
            { key: 'finding', content: <Text>{short(row.quoteExcerpt, 140)}</Text> },
            {
              key: 'priority',
              content: (
                <Lozenge appearance={PRIORITY_APPEARANCE[row.priority] ?? 'default'}>
                  {PRIORITY_LABELS[row.priority] ?? row.priority}
                </Lozenge>
              ),
            },
          ],
        };
      })}
      isFixedSize
      rowsPerPage={10}
      label="What changed in the latest analysis"
      caption="Quoted text removed means the sentence the finding came from is no longer on the page. No longer flagged means the sentence is still there and the analysis stopped flagging it."
    />
  </Stack>
);
