import React from 'react';
import { Button, EmptyState, SectionMessage, Text } from '@forge/react';

/** The whole screen could not load: nothing else on it is worth rendering. */
export const ScreenError = ({ message }) => (
  <SectionMessage appearance="error" title="Docwiz could not load this screen">
    <Text>{message}</Text>
  </SectionMessage>
);

/** No space is configured, so there is nothing to select and nothing to show. */
export const NoSpaces = ({ onCheckAgain }) => (
  <EmptyState
    header="No spaces are indexed yet"
    description="Choose which Confluence spaces Docwiz may read, then start the first crawl. Nothing is indexed until you do."
    primaryAction={
      <Button appearance="primary" onClick={onCheckAgain}>
        Check again
      </Button>
    }
  />
);

/**
 * The four reasons a space can show no rows, kept in one place because they are easy to confuse:
 * nothing analyzed yet, nothing analyzed that this reader can open, everything filtered out, and
 * findings recorded but none of them on readable pages. The last one is the permissions case and
 * must not tell the reader to clear a filter they never set.
 */
export const EmptyViews = ({ data, counts, coverage, filtersActive, onRefresh, onClearFilters }) => {
  if (data.empty && data.hiddenDocuments && coverage.live === 0) {
    return (
      <EmptyState
        header="No analyzed pages you can open"
        description="Docwiz has no analyzed pages in this space that your account can read, so there are no findings to show here."
      />
    );
  }

  if (data.empty) {
    return (
      <EmptyState
        header="Nothing has been analyzed in this space yet"
        description="Press Index space above to crawl this space, then choose Analyze in Docwiz settings to analyze the indexed pages. The dashboard fills in as pages are analyzed."
      />
    );
  }

  if (data.findings.length === 0 && filtersActive) {
    return (
      <EmptyState
        header="No findings match these filters"
        description={`${counts.total} findings exist in ${data.spaceKey}. Clear a filter to see them.`}
        primaryAction={<Button onClick={onClearFilters}>Clear filters</Button>}
      />
    );
  }

  if (data.findings.length === 0) {
    return (
      <EmptyState
        header="No findings on pages you can open"
        description={`No findings were recorded on pages you can open in ${data.spaceKey}.`}
        primaryAction={<Button onClick={onRefresh}>Refresh</Button>}
      />
    );
  }

  return null;
};
