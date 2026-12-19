import React from 'react';
import { DynamicTable, Heading, LinkButton, Stack, Text } from '@forge/react';

import { pageUrl } from './format.js';

/** Pages with the most open items, worst first: the management view of where the debt is. */
export const AttentionTable = ({ documents, spaceKey, siteUrl }) => (
  <Stack space="space.100">
    <Heading as="h3" size="small">
      Pages that need attention
    </Heading>
    <DynamicTable
      head={{
        cells: [
          { key: 'page', content: 'Page', width: 46 },
          { key: 'critical', content: 'Critical', width: 12 },
          { key: 'high', content: 'High', width: 12 },
          { key: 'needsVerification', content: 'Needs review', width: 14 },
          { key: 'total', content: 'Open', width: 16 },
        ],
      }}
      rows={documents.map((document) => {
        const href = pageUrl(siteUrl, spaceKey, document.documentId);
        return {
          key: document.documentId,
          cells: [
            {
              key: 'page',
              content: href ? (
                <LinkButton href={href} appearance="link" spacing="none">
                  {document.documentTitle ?? 'Untitled page'}
                </LinkButton>
              ) : (
                <Text>{document.documentTitle ?? 'Untitled page'}</Text>
              ),
            },
            { key: 'critical', content: <Text>{document.critical}</Text> },
            { key: 'high', content: <Text>{document.high}</Text> },
            { key: 'needsVerification', content: <Text>{document.needsVerification}</Text> },
            { key: 'total', content: <Text>{document.total}</Text> },
          ],
        };
      })}
      isFixedSize
      rowsPerPage={10}
      label="Pages with unresolved findings"
      caption="Unresolved findings per page, worst first. Rejected and resolved findings are not counted."
    />
  </Stack>
);
