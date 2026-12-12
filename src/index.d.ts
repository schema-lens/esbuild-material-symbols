import type { Plugin } from 'esbuild';

export interface MaterialSymbolsOptions {
  icons: string;
}

export declare function materialSymbols(options: MaterialSymbolsOptions): Plugin;

export default materialSymbols;
