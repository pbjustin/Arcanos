// cheerio-select 2 and css-select 5 use domutils as their selector adapter.
// domutils 4 dropped the isTag re-export. Keep all traversal in the patched package.
export * from 'domutils';
export { isTag } from 'domhandler';
