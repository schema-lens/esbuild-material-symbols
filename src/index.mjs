import path from 'node:path';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import fontverter from 'fontverter';
import subsetFont from 'subset-font';
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';

const PLUGIN_NAME = 'material-symbols';
const FONTS_MODULE = 'material-symbols:fonts';
const FONT_MODULE_PREFIX = 'material-symbols:font:';
const SOURCE_FONT_FILE = 'material-symbols/material-symbols-outlined.woff2';

const PINNED_AXES = { FILL: 1, wght: 400, opsz: 24 };

const FONTS = {
  default: { family: 'Material Symbols Outlined', fileName: 'material-symbols-outlined.woff2', grade: 0 },
  high: { family: 'Material Symbols Outlined Emphasis', fileName: 'material-symbols-outlined-emphasis.woff2', grade: 200 },
};

const EMPHASIS_LEVELS = Object.keys(FONTS);
const PRIVATE_USE_AREA_START = 0xe000;

export const materialSymbols = ({ icons: iconListPath } = {}) => {
  if (typeof iconListPath !== 'string' || iconListPath === '') {
    throw new Error(`${PLUGIN_NAME}: the "icons" option must be the path to the icon list`);
  }

  return {
    name: PLUGIN_NAME,
    setup(build) {
      const iconListFile = path.resolve(build.initialOptions.absWorkingDir ?? process.cwd(), iconListPath);
      const subsetsByCacheKey = new Map();
      let iconLists;

      build.onResolve({ filter: exactly(FONTS_MODULE) }, () => {
        const format = outputFormat(build.initialOptions);

        if (format !== 'esm') {
          const text = `${PLUGIN_NAME}: the "${FONTS_MODULE}" module needs ESM output, but the output format is "${format}"`;
          const notes = [{ text: `The module resolves font URLs against import.meta.url. Set format: 'esm' in the build options.` }];
          return { errors: [{ text, notes }] };
        }

        return { path: iconListFile };
      });

      build.onResolve({ filter: startingWith(FONT_MODULE_PREFIX) }, args => {
        const emphasis = args.path.slice(FONT_MODULE_PREFIX.length);
        return { path: FONTS[emphasis].fileName, namespace: PLUGIN_NAME, pluginData: { emphasis } };
      });

      build.onLoad({ filter: exactly(iconListFile), namespace: 'file' }, async () => {
        const source = await readFile(iconListFile, 'utf8');
        const sourceFont = await loadSourceFont(iconListFile);
        const result = parseIconLists(source, iconListFile, sourceFont);

        if (result.errors) {
          return { errors: result.errors };
        }

        iconLists = result.iconLists;
        return { contents: createFontsModuleSource(), loader: 'js', resolveDir: path.dirname(iconListFile) };
      });

      build.onLoad({ filter: /\.woff2$/, namespace: PLUGIN_NAME }, async args => {
        const { emphasis } = args.pluginData;
        const { grade } = FONTS[emphasis];
        const iconNames = iconLists[emphasis];
        const cacheKey = `${grade}:${iconNames.join(',')}`;

        const subset = getOrCreate(subsetsByCacheKey, cacheKey, async () => {
          const sourceFont = await loadSourceFont(iconListFile);
          return createSubset(sourceFont, iconNames, grade);
        });

        return { contents: await subset, loader: 'file' };
      });
    },
  };
};

const outputFormat = ({ format, platform = 'browser' }) =>
  format ?? { browser: 'iife', node: 'cjs', neutral: 'esm' }[platform];

const escapeForGoRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactly = text => new RegExp(`^${escapeForGoRegExp(text)}$`);
const startingWith = text => new RegExp(`^${escapeForGoRegExp(text)}`);

const createFontsModuleSource = () => {
  const imports = EMPHASIS_LEVELS.map(emphasis => `import ${emphasis}Url from '${FONT_MODULE_PREFIX}${emphasis}';`);
  const fontFaces = Object.entries(FONTS).map(([emphasis, { family }]) => `fontFace(${JSON.stringify(family)}, ${emphasis}Url)`);

  return `${imports.join('\n')}

const fontFace = (family, url) => \`@font-face {
  font-family: '\${family}';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url('\${new URL(url, import.meta.url)}') format('woff2');
}\`;

const style = document.createElement('style');
style.textContent = [${fontFaces.join(', ')}].join('\\n');
document.head.append(style);
`;
};

const sourceFontsByFile = new Map();

const loadSourceFont = iconListFile => {
  const fontFile = createRequire(iconListFile).resolve(SOURCE_FONT_FILE);
  return getOrCreate(sourceFontsByFile, fontFile, () => readSourceFont(fontFile));
};

const readSourceFont = async fontFile => {
  const harfbuzz = await import('harfbuzzjs');
  const truetype = await fontverter.convert(await readFile(fontFile), 'truetype');
  const face = new harfbuzz.Face(new harfbuzz.Blob(truetype));
  const font = new harfbuzz.Font(face);
  const privateUseCodePointsByGlyph = mapGlyphsToPrivateUseCodePoints(face, font);

  const findIconCodePoint = name => {
    const glyphs = shapeText(harfbuzz, font, name);
    return glyphs.length === 1 ? privateUseCodePointsByGlyph.get(glyphs[0].codepoint) : undefined;
  };

  return { truetype, findIconCodePoint };
};

const mapGlyphsToPrivateUseCodePoints = (face, font) => {
  const codePointsByGlyph = new Map();

  for (const codePoint of face.collectUnicodes()) {
    if (codePoint >= PRIVATE_USE_AREA_START) {
      codePointsByGlyph.set(font.nominalGlyph(codePoint), codePoint);
    }
  }

  return codePointsByGlyph;
};

const shapeText = (harfbuzz, font, text) => {
  const buffer = new harfbuzz.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  harfbuzz.shape(font, buffer);
  return buffer.getGlyphInfos();
};

const createSubset = ({ truetype, findIconCodePoint }, iconNames, grade) => {
  const iconCharacters = iconNames.map(name => String.fromCodePoint(findIconCodePoint(name)));
  const ligatureCharacters = new Set(iconNames.join(''));
  const charactersToKeep = [...iconCharacters, ...ligatureCharacters].join('');

  return subsetFont(truetype, charactersToKeep, {
    targetFormat: 'woff2',
    preserveNameIds: [13, 14], // keep license description and URL
    noLayoutClosure: true,
    variationAxes: { ...PINNED_AXES, GRAD: grade },
  });
};

const parseIconLists = (source, iconListFile, { findIconCodePoint }) => {
  const lineCounter = new LineCounter();
  const document = parseDocument(source, { lineCounter });
  const sourceLines = source.split('\n');

  const locateOffset = offset => {
    const { line, col } = lineCounter.linePos(offset);
    return { file: iconListFile, line, column: col - 1, lineText: sourceLines[line - 1] };
  };
  const errorAt = (text, node) => ({ text, location: locateOffset(node?.range?.[0] ?? 0) });

  if (document.errors.length > 0) {
    const [firstError] = document.errors;
    const [firstLine] = firstError.message.split('\n');
    return { errors: [{ text: firstLine, location: locateOffset(firstError.pos[0]) }] };
  }

  if (!isMap(document.contents)) {
    const text = `Expected a mapping with ${EMPHASIS_LEVELS.join(' and ')} icon lists`;
    return { errors: [{ text, location: { file: iconListFile } }] };
  }

  const iconLists = {};
  const errors = [];

  for (const emphasis of EMPHASIS_LEVELS) {
    const list = document.contents.get(emphasis, true);

    if (!isSeq(list)) {
      errors.push(errorAt(`Expected a list of icon names under "${emphasis}"`, list));
      continue;
    }

    for (const item of list.items) {
      const problem = findIconNameProblem(item, emphasis, findIconCodePoint);

      if (problem) {
        errors.push(errorAt(problem, item));
      }
    }

    iconLists[emphasis] = list.toJSON();
  }

  return errors.length > 0 ? { errors } : { iconLists };
};

const findIconNameProblem = (item, emphasis, findIconCodePoint) => {
  if (!isScalar(item) || typeof item.value !== 'string') {
    return `Expected an icon name in "${emphasis}"`;
  }
  if (findIconCodePoint(item.value) === undefined) {
    return `Unknown Material Symbols icon "${item.value}"`;
  }
  return undefined;
};

const getOrCreate = (cache, key, create) => {
  if (!cache.has(key)) {
    cache.set(key, create());
  }
  return cache.get(key);
};

export default materialSymbols;
