// Mantém os tokens/componentes publicados pelo design como fontes de verdade.
import { readFile, writeFile, copyFile } from 'node:fs/promises';
const root = new URL('../../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
await writeFile(new URL('viewer/shared/design-tokens.css', root),
  (await read('docs/design/redesign/tokens.css')).replaceAll('url("/fonts/', 'url("./fonts/'));
await copyFile(new URL('docs/design/components/bundle.css', root), new URL('viewer/shared/design-components.css', root));
for (const file of ['Geist-Variable.woff2', 'GeistMono-Variable.woff2', 'LICENSE-geist']) {
  await copyFile(new URL('apps/madscreen-app/public/fonts/' + file, root), new URL('viewer/shared/fonts/' + file, root));
}
console.log('Tokens, componentes e fontes Geist sincronizados com docs/design/.');
