/** CSS imported as text (wrangler.jsonc `rules`: *.css are Text modules), e.g. src/features/og/og.css. */
declare module '*.css' {
  const text: string;
  export default text;
}
