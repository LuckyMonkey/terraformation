function refs(value, found = []) {
  if (Array.isArray(value)) for (const v of value) refs(v, found);
  else if (value && typeof value === 'object') {
    if (value.Ref) found.push({ kind: 'Ref', target: value.Ref });
    if (value['Fn::GetAtt']) { const a = value['Fn::GetAtt']; found.push({ kind: 'GetAtt', target: Array.isArray(a) ? a[0] : String(a).split('.')[0] }); }
    if (value['Fn::ImportValue']) found.push({ kind: 'ImportValue', target: value['Fn::ImportValue'] });
    if (value['Fn::Sub']) { const t = Array.isArray(value['Fn::Sub']) ? value['Fn::Sub'][0] : value['Fn::Sub']; for (const m of String(t).matchAll(/\${([A-Za-z0-9_-]+)(?:\.[^}]+)?}/g)) found.push({ kind: 'Sub', target: m[1] }); }
    for (const v of Object.values(value)) refs(v, found);
  }
  return found;
}
export function buildGraph(assembly) {
  const nodes = [], edges = [];
  for (const stack of assembly.stacks) for (const [logicalId, resource] of Object.entries(stack.template.Resources ?? {})) {
    const id = `${stack.name}/${logicalId}`; nodes.push({ id, stack: stack.name, logicalId, type: resource.Type });
    for (const ref of refs(resource.Properties)) edges.push({ from: id, to: `${stack.name}/${ref.target}`, kind: ref.kind });
    for (const dep of [].concat(resource.DependsOn ?? [])) edges.push({ from: id, to: `${stack.name}/${dep}`, kind: 'DependsOn' });
  }
  return { nodes, edges };
}

