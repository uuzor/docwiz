import React from 'react';
import { Inline, Select } from '@forge/react';

import { CATEGORY_OPTIONS, PRIORITY_OPTIONS, STATUS_OPTIONS } from './findings.js';

/** Three independent filters, each clearable: a reader can narrow without losing the others. */
export const Filters = ({ filters, onChange }) => (
  <Inline space="space.100" alignBlock="center" shouldWrap>
    <Select
      spacing="compact"
      isClearable
      placeholder="Any priority"
      options={PRIORITY_OPTIONS}
      value={PRIORITY_OPTIONS.find((option) => option.value === filters.priority) ?? null}
      onChange={(option) => onChange({ priority: option?.value ?? null })}
    />
    <Select
      spacing="compact"
      isClearable
      placeholder="Any category"
      options={CATEGORY_OPTIONS}
      value={CATEGORY_OPTIONS.find((option) => option.value === filters.category) ?? null}
      onChange={(option) => onChange({ category: option?.value ?? null })}
    />
    <Select
      spacing="compact"
      isClearable
      placeholder="Any status"
      options={STATUS_OPTIONS}
      value={STATUS_OPTIONS.find((option) => option.value === filters.status) ?? null}
      onChange={(option) => onChange({ status: option?.value ?? null })}
    />
  </Inline>
);
