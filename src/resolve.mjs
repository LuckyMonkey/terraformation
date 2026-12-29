const NO_VALUE = Symbol('AWS::NoValue');
export { NO_VALUE };

function isObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function contextError(ctx, message) { throw new Error(`${ctx.stack}/${ctx.logicalId} at ${ctx.path}: ${message}`); }

export class Resolver {
  constructor(assembly, options = {}) {
    this.assembly = assembly;
    this.options = options;
    this.stacks = new Map(assembly.stacks.map(s => [s.name, s]));
    this.resources = new Map();
    for (const stack of assembly.stacks) for (const [id, resource] of Object.entries(stack.template.Resources ?? {}))
      this.resources.set(`${stack.name}/${id}`, { stack, id, resource });
    this.exports = new Map();
    for (const stack of assembly.stacks) for (const output of Object.values(stack.template.Outputs ?? {})) {
      if (output.Export?.Name !== undefined) {
        const ctx = this.ctx(stack, '<output>', 'Outputs');
        this.exports.set(String(this.resolve(output.Export.Name, ctx)), this.resolve(output.Value, ctx));
      }
    }
  }
  ctx(stack, logicalId, path = '$') { return { stack: stack.name ?? stack, logicalId, path }; }
  pseudo(name, ctx) {
    const stack = this.stacks.get(ctx.stack);
    const [account, region] = String(stack?.environment ?? '').replace(/^aws:\/\//, '').split('/');
    const values = { 'AWS::AccountId': account && account !== 'unknown-account' ? account : '000000000000',
      'AWS::Region': region || 'us-east-1', 'AWS::Partition': 'aws', 'AWS::StackName': ctx.stack,
      'AWS::URLSuffix': 'amazonaws.com', 'AWS::NoValue': NO_VALUE };
    return values[name];
  }
  ref(name, ctx) {
    const pseudo = this.pseudo(name, ctx); if (pseudo !== undefined) return pseudo;
    const stack = this.stacks.get(ctx.stack); const resource = stack?.template.Resources?.[name];
    if (!resource) {
      const param = stack?.template.Parameters?.[name];
      if (param) return this.options.parameters?.[ctx.stack]?.[name] ?? param.Default ?? contextError(ctx, `parameter ${name} has no default`);
      contextError(ctx, `unresolvable Ref ${name}`);
    }
    return `\${tfm:${ctx.stack}/${name}}`;
  }
  getAtt(name, attr, ctx) {
    const resource = this.stacks.get(ctx.stack)?.template.Resources?.[name];
    if (!resource) contextError(ctx, `unresolvable GetAtt ${name}.${attr}`);
    return `\${tfm:${ctx.stack}/${name}.${attr}}`;
  }
  resolve(value, ctx, local = {}) {
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map((v, i) => this.resolve(v, { ...ctx, path: `${ctx.path}[${i}]` }, local));
    if (!isObject(value)) return value;
    const entries = Object.entries(value);
    if (entries.length === 1) {
      const [key, arg] = entries[0];
      if (key === 'Ref') return this.ref(arg, ctx);
      if (key === 'Fn::GetAtt') { const [n, a] = Array.isArray(arg) ? arg : [String(arg).split('.')[0], String(arg).split('.').slice(1).join('.')]; return this.getAtt(n, a, ctx); }
      if (key === 'Fn::Join') { const [sep, vals] = arg; return this.resolve(vals, ctx, local).filter(v => v !== NO_VALUE).join(sep); }
      if (key === 'Fn::Select') { const [index, vals] = arg; const v = this.resolve(vals, ctx, local); return v[index]; }
      if (key === 'Fn::Split') { const [sep, source] = arg; return String(this.resolve(source, ctx, local)).split(sep); }
      if (key === 'Fn::Base64') return Buffer.from(String(this.resolve(arg, ctx, local))).toString('base64');
      if (key === 'Fn::GetAZs') { const region = arg ? this.resolve(arg, ctx, local) : this.pseudo('AWS::Region', ctx); return [0, 1, 2].map(i => `${region}${String.fromCharCode(97 + i)}`); }
      if (key === 'Fn::ImportValue') { const name = String(this.resolve(arg, ctx, local)); if (!this.exports.has(name)) contextError(ctx, `unresolvable ImportValue ${name}`); return this.exports.get(name); }
      if (key === 'Fn::If') { const [condition, yes, no] = arg; const c = this.condition(condition, ctx, local); return this.resolve(c ? yes : no, ctx, local); }
      if (key === 'Fn::Sub') {
        const [template, vars = {}] = Array.isArray(arg) ? arg : [arg, {}];
        return String(template).replace(/\${([A-Za-z0-9_:.-]+)}/g, (_, token) => {
          const val = token.includes('.') ? this.getAtt(token.split('.')[0], token.split('.').slice(1).join('.'), ctx) : (token in vars ? this.resolve(vars[token], ctx, local) : this.ref(token, ctx));
          if (val === NO_VALUE || val === undefined) contextError(ctx, `unresolvable Sub ${token}`); return String(val);
        });
      }
    }
    const out = {};
    for (const [key, val] of entries) { const resolved = this.resolve(val, { ...ctx, path: `${ctx.path}.${key}` }, local); if (resolved !== NO_VALUE) out[key] = resolved; }
    return out;
  }
  condition(name, ctx, local = {}) {
    const raw = this.stacks.get(ctx.stack)?.template.Conditions?.[name];
    if (raw === undefined) contextError(ctx, `unknown condition ${name}`);
    return Boolean(this.resolveCondition(raw, ctx, local));
  }
  resolveCondition(raw, ctx, local) {
    if (!isObject(raw)) return Boolean(this.resolve(raw, ctx, local));
    const [key, arg] = Object.entries(raw)[0];
    if (key === 'Fn::Equals') { const [a, b] = arg.map(x => this.resolve(x, ctx, local)); return a === b; }
    if (key === 'Fn::Not') return !this.resolveCondition(arg[0], ctx, local);
    if (key === 'Fn::And') return arg.every(x => this.resolveCondition(x, ctx, local));
    if (key === 'Fn::Or') return arg.some(x => this.resolveCondition(x, ctx, local));
    return Boolean(this.resolve(raw, ctx, local));
  }
  resolveResource(stack, logicalId) {
    const resource = stack.template.Resources?.[logicalId];
    return this.resolve(resource, this.ctx(stack, logicalId, `Resources.${logicalId}`));
  }
  resolveTemplate(stack) { return this.resolve(stack.template, this.ctx(stack, '<template>')); }
}

export function resolveAssembly(assembly, options) { return new Resolver(assembly, options); }

