import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { afterEach, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import materialSymbols from '../src/index.mjs';
import { buildErrors, createProject, fontOutputs, inspectFont } from './helpers.mjs';

const ICON_LIST = `default:
  - add
  - home
high:
  - add
`;

describe('materialSymbols', () => {
  let project;

  afterEach(() => project?.remove());

  it('emits a default and an emphasis font with only the listed icons', async () => {
    project = await createProject(ICON_LIST);
    const result = await esbuild.build(project.options);
    const fonts = fontOutputs(result);

    assert.deepEqual(Object.keys(fonts).sort(), ['material-symbols-outlined', 'material-symbols-outlined-emphasis']);

    const readFont = file => readFile(path.join(project.dir, file)).then(inspectFont);
    const defaultFont = await readFont(fonts['material-symbols-outlined']);
    const emphasisFont = await readFont(fonts['material-symbols-outlined-emphasis']);

    assert.ok(defaultFont.hasIcon('add'));
    assert.ok(defaultFont.hasIcon('home'));

    assert.ok(!defaultFont.hasIcon('mood'), 'an unlisted icon stays out of the default font');
    assert.ok(emphasisFont.hasIcon('add'));
    assert.ok(!emphasisFont.hasIcon('home'), 'an icon listed only in default stays out of the emphasis font');

    assert.deepEqual(defaultFont.axes, {}, 'the variation axes are pinned');
    assert.deepEqual(emphasisFont.axes, {});
    assert.notDeepEqual(emphasisFont.iconPath('add'), defaultFont.iconPath('add'), 'the emphasis font has a higher grade');

    for (const font of [defaultFont, emphasisFont]) {
      assert.match(font.copyright, /Google LLC/, 'the upstream copyright stays');
    }
  });

  it('declares both font faces with URLs relative to the bundle', async () => {
    project = await createProject(ICON_LIST);
    const result = await esbuild.build(project.options);
    const fonts = fontOutputs(result);

    const appendedElements = [];
    globalThis.document = {
      createElement: tagName => ({ tagName }),
      head: { append: element => appendedElements.push(element) },
    };

    try {
      await import(pathToFileURL(path.join(project.dir, 'dist', 'main.js')).href);
    } finally {
      delete globalThis.document;
    }

    assert.equal(appendedElements.length, 1);
    const [style] = appendedElements;
    assert.equal(style.tagName, 'style');

    const css = style.textContent;
    assert.match(css, /font-family: 'Material Symbols Outlined';/);
    assert.match(css, /font-family: 'Material Symbols Outlined Emphasis';/);

    for (const file of Object.values(fonts)) {
      assert.ok(css.includes(`url('${pathToFileURL(path.join(project.dir, file)).href}')`), `${file} is referenced`);
    }
  });

  it('makes the icon list a build input, so watchers rebuild when it changes', async () => {
    project = await createProject(ICON_LIST);
    const result = await esbuild.build(project.options);

    assert.ok('icons.yaml' in result.metafile.inputs);
  });

  it('regenerates the fonts when the icon list changes between rebuilds', async () => {
    project = await createProject(ICON_LIST);
    const context = await esbuild.context({ ...project.options, write: false });
    try {
      const rebuildDefaultFont = async () => {
        const result = await context.rebuild();
        const file = result.outputFiles.find(output => /material-symbols-outlined-[A-Z0-9]+\.woff2$/.test(output.path));
        return inspectFont(file.contents);
      };

      assert.ok(!(await rebuildDefaultFont()).hasIcon('search'));

      await project.writeIcons(ICON_LIST.replace('  - home\n', '  - home\n  - search\n'));
      assert.ok((await rebuildDefaultFont()).hasIcon('search'));
    } finally {
      await context.dispose();
    }
  });

  it('reports unknown icons at their line', async () => {
    project = await createProject(ICON_LIST.replace('  - home', '  - not_an_icon'));
    const errors = await buildErrors(project.options);

    assert.equal(errors.length, 1);
    assert.equal(errors[0].text, 'Unknown Material Symbols icon "not_an_icon"');
    assert.equal(errors[0].location.file, 'icons.yaml');
    assert.equal(errors[0].location.line, 3);
    assert.equal(errors[0].location.lineText, '  - not_an_icon');
  });

  it('reports YAML syntax errors at their line', async () => {
    project = await createProject(ICON_LIST.replace('high:', 'high: ['));
    const errors = await buildErrors(project.options);

    assert.equal(errors.length, 1);
    assert.equal(errors[0].location.line, 5);
  });

  it('reports a missing list and names that are not strings', async () => {
    project = await createProject('default:\n  - add\n  - 42\n');
    const errors = await buildErrors(project.options);

    assert.deepEqual(errors.map(error => error.text).sort(), [
      'Expected a list of icon names under "high"',
      'Expected an icon name in "default"',
    ]);
  });

  it('reports an icon list that is not a mapping', async () => {
    project = await createProject('- add\n');
    const errors = await buildErrors(project.options);

    assert.deepEqual(errors.map(error => error.text), ['Expected a mapping with default and high icon lists']);
  });

  for (const { description, options, format } of [
    { description: 'the output format is omitted', options: { format: undefined }, format: 'iife' },
    { description: 'the output format is CommonJS', options: { format: 'cjs' }, format: 'cjs' },
    { description: 'the node platform default applies', options: { format: undefined, platform: 'node' }, format: 'cjs' },
  ]) {
    it(`rejects the fonts module when ${description}`, async () => {
      project = await createProject(ICON_LIST);
      const errors = await buildErrors({ ...project.options, ...options });

      assert.equal(errors.length, 1);
      assert.equal(errors[0].text, `material-symbols: the "material-symbols:fonts" module needs ESM output, but the output format is "${format}"`);
      assert.match(errors[0].notes[0].text, /format: 'esm'/);
      assert.equal(errors[0].location.file, 'main.js', 'the error points at the import');
    });
  }

  it('can be loaded with require(), as Nx does for plugins given by package name', () => {
    const required = createRequire(import.meta.url)('../src/index.mjs');

    assert.equal(required.default, materialSymbols);
  });

  it('requires the icons option', () => {
    assert.throws(() => materialSymbols(), /"icons" option/);
    assert.throws(() => materialSymbols({ icons: '' }), /"icons" option/);
  });
});
