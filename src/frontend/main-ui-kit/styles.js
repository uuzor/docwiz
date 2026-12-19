import { xcss } from '@forge/react';

/**
 * Every design-token style in the app is created here and nowhere else.
 *
 * `xcss` is the one UI Kit import that has already broken this app: `@atlaskit/css` v1 stopped
 * exporting it, the import resolved to `undefined`, and calling it at module load threw before the
 * app could signal ready — a macro that spins forever with no error anywhere. Keeping the single
 * call site in one file means `test/forge-imports.test.js` can assert both halves of that lesson:
 * `xcss` comes from `@forge/react`, and nothing else calls it.
 */

/** A light border so each finding reads as a card inside the page column. */
export const cardStyle = xcss({
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
  borderRadius: 'border.radius.300',
});
