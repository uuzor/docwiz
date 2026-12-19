import React from 'react';
import { Inline, Lozenge, Text } from '@forge/react';

import { PRIORITY_APPEARANCE, PRIORITY_LABELS } from '../messages.js';

/**
 * Counts first, coverage second: a reader wants to know how much needs attention, a reviewer wants
 * to know how much of the space has been looked at. Both are computed over documents this reader
 * can open, so the numbers always describe the same permission-filtered corpus as the tables.
 */
export const SummaryStrip = ({ counts, coverage, coveragePartial }) => {
  const needsReview = (counts.byStatus?.inferred ?? 0) + (counts.byStatus?.needs_verification ?? 0);
  const needsReverification = counts.byStatus?.needs_reverification ?? 0;

  return (
    <Inline space="space.200" alignBlock="center" shouldWrap>
      <Text weight="medium">
        {counts.total} {counts.total === 1 ? 'finding' : 'findings'}
      </Text>
      {(['critical', 'high']).map((priority) =>
        counts.byPriority?.[priority] ? (
          <Inline key={priority} space="space.050" alignBlock="center">
            <Lozenge appearance={PRIORITY_APPEARANCE[priority]}>{PRIORITY_LABELS[priority]}</Lozenge>
            <Text>{counts.byPriority[priority]}</Text>
          </Inline>
        ) : null,
      )}
      {needsReview > 0 ? (
        <Inline space="space.050" alignBlock="center">
          <Lozenge appearance="moved">Needs review</Lozenge>
          <Text>{needsReview}</Text>
        </Inline>
      ) : null}
      {needsReverification > 0 ? (
        <Inline space="space.050" alignBlock="center">
          <Lozenge appearance="new">Needs re-verification</Lozenge>
          <Text>{needsReverification}</Text>
        </Inline>
      ) : null}
      <Text color="color.text.subtle">
        {coverage.analyzed} of {coverage.live} pages analyzed
        {coverage.stale > 0 ? ` · ${coverage.stale} stale` : ''}
        {coverage.unanalyzed > 0 ? ` · ${coverage.unanalyzed} not analyzed` : ''}
        {coverage.indexing > 0 ? ` · ${coverage.indexing} indexing` : ''}
        {coverage.trashed > 0 ? ` · ${coverage.trashed} trashed` : ''}
        {coveragePartial ? ' · coverage covers the first 500 pages' : ''}
      </Text>
    </Inline>
  );
};
