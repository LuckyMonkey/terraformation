import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readSiteAsset } from './site-assets.mjs';

export async function readAssembly(directory) {
  const root = path.resolve(directory);
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
  const artifacts = Object.entries(manifest.artifacts ?? {})
    .filter(([, artifact]) => artifact.type === 'aws:cloudformation:stack')
    .map(([name, artifact]) => ({
      name,
      displayName: artifact.displayName ?? name,
      dependencies: (artifact.dependencies ?? []).filter(d => manifest.artifacts?.[d]?.type === 'aws:cloudformation:stack'),
      environment: artifact.environment,
      properties: artifact.properties ?? {},
    }));
  const byName = new Map(artifacts.map(s => [s.name, s]));
  const visiting = new Set();
  const visited = new Set();
  const ordered = [];
  function visit(stack) {
    if (visited.has(stack.name)) return;
    if (visiting.has(stack.name)) throw new Error(`assembly dependency cycle at ${stack.name}`);
    visiting.add(stack.name);
    for (const dep of [...stack.dependencies].sort()) visit(byName.get(dep));
    visiting.delete(stack.name); visited.add(stack.name); ordered.push(stack);
  }
  for (const stack of [...artifacts].sort((a, b) => a.name.localeCompare(b.name))) visit(stack);
  for (const stack of ordered) {
    const file = stack.properties.templateFile;
    if (!file) throw new Error(`stack ${stack.name} has no templateFile`);
    stack.template = JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
  }
  // Capture asset contents at read time, so comparisons are pure snapshots even if files later change.
  const assetHashes = {};
  for (const stack of ordered) for (const [id, resource] of Object.entries(stack.template.Resources ?? {})) {
    if (resource.Type !== 'AWS::Lambda::Function') continue;
    const key = resource.Properties?.Code?.S3Key;
    if (typeof key !== 'string') continue;
    const name = key.replace(/\.zip$/, '').split(':').pop();
    if (!name || path.isAbsolute(name) || name.includes('/') || name.includes('\\')) continue;
    const dir = path.join(root, name.startsWith('asset.') ? name : `asset.${name}`);
    try {
      const realRoot = await fs.realpath(root), asset = await fs.realpath(dir);
      if (!asset.startsWith(realRoot + path.sep)) continue;
      const hash = createHash('sha256');
      const visit = async (folder, relative, ancestors) => {
        const real = await fs.realpath(folder);
        if ((real !== asset && !real.startsWith(asset + path.sep)) || ancestors.has(real)) throw Error('invalid asset');
        const next = new Set(ancestors); next.add(real);
        for (const entry of (await fs.readdir(folder)).sort()) {
          const file = path.join(folder, entry), rel = path.join(relative, entry), target = await fs.realpath(file);
          if (!target.startsWith(asset + path.sep)) throw Error('invalid asset');
          const stat = await fs.stat(file);
          if (stat.isDirectory()) await visit(file, rel, next);
          else if (stat.isFile()) { const data = await fs.readFile(file); hash.update(JSON.stringify([rel, data.length])); hash.update(data); }
          else throw Error('invalid asset');
        }
      };
      await visit(asset, '', new Set()); assetHashes[`${stack.name}/${id}`] = hash.digest('hex');
    } catch { /* Missing or invalid assets remain unavailable to the local runner. */ }
  }
  const siteAssetHashes = {};
  for (const stack of ordered) for (const [id, resource] of Object.entries(stack.template.Resources ?? {})) {
    if (resource.Type !== 'Custom::CDKBucketDeployment') continue;
    const keys = resource.Properties?.SourceObjectKeys;
    if (!Array.isArray(keys)) continue;
    const hash = createHash('sha256'), budget = { count: 0, bytes: 0 };
    try {
      for (const key of keys) {
        if (typeof key !== 'string') continue;
        const name = key.replace(/\.zip$/, '').split(':').pop();
        if (!name || /[/\\]/.test(name) || name === '.' || name === '..') throw Error('invalid asset');
        let file = path.join(root, name.startsWith('asset.') ? name : `asset.${name}`);
        try { await fs.lstat(file); } catch (error) { if (error.code !== 'ENOENT') throw error; file += '.zip'; }
        for (const [rel, data] of await readSiteAsset(file, budget)) { hash.update(JSON.stringify([rel, data.length])); hash.update(data); }
      }
      siteAssetHashes[`${stack.name}/${id}`] = hash.digest('hex');
    } catch { siteAssetHashes[`${stack.name}/${id}`] = null; }
  }
  return { directory: root, manifest, stacks: ordered, assetHashes, siteAssetHashes };
}

