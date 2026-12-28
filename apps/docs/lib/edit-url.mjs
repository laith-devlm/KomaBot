import { contentIdentity } from './publication.mjs';

export function editSourceUrl(path, locale, env = process.env) {
  const identity = contentIdentity(path);
  if (!identity || identity.locale !== locale || identity.extension !== 'mdx') throw new Error(`Invalid source identity: ${path}`);
  const branch = env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF ? env.VERCEL_GIT_COMMIT_REF : 'main';
  return `https://github.com/laith-devlm/KomaBot/edit/${encodeURIComponent(branch)}/apps/docs/content/docs/${path.split('/').map(encodeURIComponent).join('/')}`;
}
