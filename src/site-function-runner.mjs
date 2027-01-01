import vm from 'node:vm';
import { Console } from 'node:console';
import crypto from 'node:crypto';
import querystring from 'node:querystring';

process.on('message', async ({ code, event, stores }) => {
  try {
    const kvs = id => {
      const store = stores[id ?? 'default'];
      if (!store) throw Error('Key-value store is unavailable');
      return {
        async get(key, options = {}) {
          if (!Object.hasOwn(store, key)) throw Error('Key not found');
          if (options.format === 'json') return JSON.parse(store[key]);
          if (options.format && options.format !== 'string') throw Error('Invalid format');
          return store[key];
        },
        async exists(key) { return Object.hasOwn(store, key); },
        async meta() { return { keyCount: Object.keys(store).length, lastUpdatedDateTime: new Date(0).toISOString() }; },
      };
    };
    const context = vm.createContext({ console: new Console(process.stderr), Buffer, atob, btoa, TextEncoder, TextDecoder });
    const modules = { cloudfront: { kvs }, crypto, querystring };
    const source = new vm.SourceTextModule(`${code}\n;globalThis.__handler = handler;`, { context });
    await source.link(async name => {
      if (!Object.hasOwn(modules, name)) throw Error('Unsupported module');
      return new vm.SyntheticModule(['default'], function () { this.setExport('default', modules[name]); }, { context });
    });
    await source.evaluate();
    const result = await context.__handler(event);
    process.send({ result });
  } catch {
    process.send({ error: true });
  }
});
