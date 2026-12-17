# @schema-lens/esbuild-material-symbols

An esbuild plugin that bundles the [Material Symbols](https://fonts.google.com/icons) Outlined font cut down to the icons an app lists. It emits two small `woff2` files with fixed variation axes (filled, weight 400, optical size 24):

| Font family | Grade | Icons |
|---|---|---|
| `Material Symbols Outlined` | 0 | the `default` list |
| `Material Symbols Outlined Emphasis` | 200 | the `high` list |

The fonts are generated at build time from the [`material-symbols`](https://www.npmjs.com/package/material-symbols) package, which is licensed under the Apache License 2.0. The app imports a virtual module that adds their `@font-face` rules, and a browser only downloads a font once something on the page uses it.

## Installation

The package isn't published to a registry. Install it from this repository's release tags:

```bash
npm install --save-dev github:schema-lens/esbuild-material-symbols#semver:^1.0.0 material-symbols
```

## Usage

### Icon list

List every icon the app renders under `default`. List the icons that are rendered with high emphasis under `high` as well.

```yaml
default:
  - add
  - delete
  - home
high:
  - add
```

The build fails with the file and line when a name isn't a Material Symbols icon, or when the file isn't in this shape.

### Build configuration

Pass the path to the icon list, relative to esbuild's working directory. The build must output ES modules, because the generated module resolves the font URLs against `import.meta.url`:

```js
import materialSymbols from '@schema-lens/esbuild-material-symbols';

await esbuild.build({
  // ...
  bundle: true,
  format: 'esm',
  plugins: [materialSymbols({ icons: 'src/icons/icons.yaml' })],
});
```

When the output format is anything else, including esbuild's default of `iife` for browser bundles, the build fails at the `material-symbols:fonts` import.

For Nx's `@nx/angular:application` executor, add it to the build target's `plugins` in `project.json`:

```json
"plugins": [
  { "path": "@schema-lens/esbuild-material-symbols", "options": { "icons": "src/icons/icons.yaml" } }
]
```

The plugin resolves the icon list as a build input. Watchers that follow build inputs, such as Angular's, rebuild the fonts when the list changes.

### Application code

Import the virtual module once, before the app renders:

```ts
import 'material-symbols:fonts';
```

If TypeScript reports the import (with `noUncheckedSideEffectImports`), declare the module in a `.d.ts` file: `declare module 'material-symbols:fonts';`.

The module adds a `<style>` element with the `@font-face` rules rather than using the `FontFace` API, so DOM-to-image tools such as html-to-image embed the fonts in exports. It only declares font faces. Style the icon elements with the family names, for example:

```css
.material-symbols-outlined {
  font-family: 'Material Symbols Outlined';
  font-weight: normal;
  font-style: normal;
  font-size: 24px;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  word-wrap: normal;
  direction: ltr;
  -webkit-font-feature-settings: 'liga';
  -webkit-font-smoothing: antialiased;
}

.material-symbols-outlined.emphasis-high {
  font-family: 'Material Symbols Outlined Emphasis';
}
```

An icon missing from the list for its font renders as its name in plain text. That includes an emphasized icon listed only under `default`, because the emphasis font contains every letter used by its icons.

## How it works

Material Symbols renders an icon by replacing its name, such as `home`, with the icon glyph through a ligature. Each icon also has its own private use code point. The plugin processes every listed name with HarfBuzz to find that code point. It then subsets the font with `subset-font`.

## Development

```bash
npm ci
npm run lint
npm test
```

The tests build small projects with esbuild and inspect the generated fonts with HarfBuzz.

## Releasing

1. Update `version` in `package.json` and merge it to `master`.
2. Push a tag `v<version>`, for example `v1.1.0`.
