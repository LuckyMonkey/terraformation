import fs from 'node:fs/promises';
import path from 'node:path';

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
  return { directory: root, manifest, stacks: ordered };
}

