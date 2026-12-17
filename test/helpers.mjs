import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import fontverter from 'fontverter';
import * as harfbuzz from 'harfbuzzjs';
import materialSymbols from '../src/index.mjs';

const testDir = path.dirname(fileURLToPath(import.meta.url));

export const createProject = async iconsYaml => {
  const dir = await mkdtemp(path.join(testDir, '.tmp-'));
  await writeFile(path.join(dir, 'icons.yaml'), iconsYaml);
  await writeFile(path.join(dir, 'main.js'), `import 'material-symbols:fonts';\n`);

  return {
    dir,
    options: {
      absWorkingDir: dir,
      entryPoints: ['main.js'],
      bundle: true,
      format: 'esm',
      outdir: 'dist',
      metafile: true,
      logLevel: 'silent',
      plugins: [materialSymbols({ icons: 'icons.yaml' })],
    },
    writeIcons: contents => writeFile(path.join(dir, 'icons.yaml'), contents),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
};

export const buildErrors = async options => {
  try {
    await esbuild.build(options);
  } catch (error) {
    return error.errors;
  }
  throw new Error('Expected the build to fail');
};

export const fontOutputs = result => {
  const fontFiles = Object.keys(result.metafile.outputs).filter(file => file.endsWith('.woff2'));
  const fontName = file => path.basename(file).replace(/-[A-Z0-9]+\.woff2$/, '');

  return Object.fromEntries(fontFiles.map(file => [fontName(file), file]));
};

export const inspectFont = async woff2 => {
  const truetype = await fontverter.convert(Buffer.from(woff2), 'truetype');
  const face = new harfbuzz.Face(new harfbuzz.Blob(truetype));
  const font = new harfbuzz.Font(face);

  const shapeToGlyphIds = text => {
    const buffer = new harfbuzz.Buffer();
    buffer.addText(text);
    buffer.guessSegmentProperties();
    harfbuzz.shape(font, buffer);
    return buffer.getGlyphInfos().map(glyph => glyph.codepoint);
  };

  const NOTDEF_GLYPH = 0;
  const COPYRIGHT_NAME_ID = 0;

  return {
    axes: face.getAxisInfos(),
    copyright: face.getName(COPYRIGHT_NAME_ID, 'en'),
    hasIcon: name => {
      const glyphIds = shapeToGlyphIds(name);
      return glyphIds.length === 1 && glyphIds[0] !== NOTDEF_GLYPH;
    },
    iconPath: name => font.glyphToPath(shapeToGlyphIds(name)[0]),
  };
};
