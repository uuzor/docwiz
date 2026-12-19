import React from 'react';
import { Heading, Inline, LinkButton, SectionMessage, Stack, Text } from '@forge/react';

import { PRIORITY_LABELS } from '../messages.js';
import { pageUrl, short } from './format.js';

/**
 * The "This week" panel renders the same digest payload the attention-digest Rovo/MCP tool
 * returns, so the agent surface is visible in the product without building an agent first.
 */
export const DigestPanel = ({ digest, spaceKey, siteUrl }) => {
  if (!digest || digest.excluded) return null;

  return (
    <Stack space="space.100">
      <Heading as="h3" size="small">
        This week
      </Heading>
      <SectionMessage appearance="information" title={digest.headline}>
        <Stack space="space.100">
          <Text size="small" color="color.text.subtle">
            The same permission-filtered digest returned by the attention-digest Rovo action and MCP
            tool.
          </Text>

          {digest.pages.slice(0, 3).map((page) => {
            const href = pageUrl(siteUrl, spaceKey, page.documentId);
            return (
              <Inline key={page.documentId} space="space.100" alignBlock="center" shouldWrap>
                {href ? (
                  <LinkButton href={href} appearance="link" spacing="none">
                    {page.title ?? 'Untitled page'}
                  </LinkButton>
                ) : (
                  <Text weight="medium">{page.title ?? 'Untitled page'}</Text>
                )}
                <Text size="small" color="color.text.subtle">
                  {page.counts.total} finding{page.counts.total === 1 ? '' : 's'}
                  {page.counts.critical > 0 ? ` · ${page.counts.critical} critical` : ''}
                  {page.counts.high > 0 ? ` · ${page.counts.high} high` : ''}
                  {page.counts.needsVerification > 0
                    ? ` · ${page.counts.needsVerification} awaiting review`
                    : ''}
                </Text>
              </Inline>
            );
          })}

          {digest.pages.length === 0 ? (
            <Text size="small">No pages currently need attention on the pages you can open.</Text>
          ) : null}

          {digest.changed.length > 0 ? (
            <Text size="small" color="color.text.subtle">
              {digest.changed.length} finding{digest.changed.length === 1 ? '' : 's'} changed since{' '}
              {String(digest.since ?? '').slice(0, 10)}: “{short(digest.changed[0].quoteExcerpt, 100)}” (
              {PRIORITY_LABELS[digest.changed[0].priority] ?? digest.changed[0].priority})
            </Text>
          ) : null}

          {digest.truncated?.pages || digest.truncated?.changed ? (
            <Text size="small" color="color.text.subtle">
              The digest is capped; counts marked “at least” are a lower bound.
            </Text>
          ) : null}
        </Stack>
      </SectionMessage>
    </Stack>
  );
};
