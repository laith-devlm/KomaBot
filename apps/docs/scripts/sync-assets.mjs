import { copyFile, mkdir } from 'node:fs/promises';

const iconSource = new URL('../../../public/app-icon.svg', import.meta.url);
const publicDir = new URL('../public/', import.meta.url);

await mkdir(publicDir, { recursive: true });
await copyFile(iconSource, new URL('app-icon.svg', publicDir));
