/**
 * Self-check for system configuration merging.
 * Run: node src/server/test-system-config.js
 */
const assert = require('assert');
const path = require('path');
const {
  loadSystemConfig,
  mergeConfig,
  resolveConfigFile,
  writeConfigFile,
  assertSettable,
  leafPaths
} = require('./system-config');

const defaults = {
  port: 8000,
  bind: '127.0.0.1',
  enabledServices: ['CoreServiceProvider', 'AuthServiceProvider'],
  vfs: {
    root: '/srv/vfs',
    mountpoints: [{name: 'home'}, {name: 'tmp'}]
  },
  express: {maxFileSize: 100, maxBodySize: '200mb'},
  client: {}
};

// scalars override, untouched keys survive
let merged = mergeConfig(defaults, {port: 9000});
assert.strictEqual(merged.port, 9000);
assert.strictEqual(merged.bind, '127.0.0.1');

// nested objects merge rather than replace wholesale
merged = mergeConfig(defaults, {express: {maxFileSize: 5}});
assert.strictEqual(merged.express.maxFileSize, 5);
assert.strictEqual(merged.express.maxBodySize, '200mb', 'sibling key was dropped');

// arrays REPLACE - this is the behaviour that differs from deepmerge's default
merged = mergeConfig(defaults, {enabledServices: ['CoreServiceProvider']});
assert.deepStrictEqual(merged.enabledServices, ['CoreServiceProvider']);

merged = mergeConfig(defaults, {vfs: {mountpoints: [{name: 'shared'}]}});
assert.deepStrictEqual(merged.vfs.mountpoints, [{name: 'shared'}]);
assert.strictEqual(merged.vfs.root, '/srv/vfs', 'sibling key was dropped');

// defaults are not mutated
assert.deepStrictEqual(defaults.enabledServices, ['CoreServiceProvider', 'AuthServiceProvider']);
assert.strictEqual(defaults.port, 8000);

// empty / missing input is a no-op
assert.deepStrictEqual(mergeConfig(defaults, {}), defaults);
assert.deepStrictEqual(mergeConfig(defaults, undefined), defaults);

// file location: env wins, otherwise the VFS root
delete process.env.KANAMEOS_CONFIG;
assert.strictEqual(
  resolveConfigFile(defaults),
  path.join('/srv/vfs', 'kaname.config.json')
);
process.env.KANAMEOS_CONFIG = '/etc/kaname.json';
assert.strictEqual(resolveConfigFile(defaults), '/etc/kaname.json');
delete process.env.KANAMEOS_CONFIG;

// no file -> defaults returned untouched, nothing logged
let logged = 0;
assert.strictEqual(
  loadSystemConfig(defaults, {exists: () => false, log: () => logged++}),
  defaults
);
assert.strictEqual(logged, 0);

// present file -> merged
merged = loadSystemConfig(defaults, {
  exists: () => true,
  read: () => ({port: 1234, client: {branding: {name: 'Acme'}}}),
  log: () => {}
});
assert.strictEqual(merged.port, 1234);
assert.strictEqual(merged.client.branding.name, 'Acme');

// unparseable file -> fails loudly, does NOT silently boot on defaults
let failedWith = null;
let errored = '';
loadSystemConfig(defaults, {
  exists: () => true,
  read: () => {
    throw new Error('Unexpected token }');
  },
  error: (msg) => (errored = msg),
  fail: (code) => (failedWith = code)
});
assert.strictEqual(failedWith, 1, 'invalid config must exit non-zero');
assert.ok(/Invalid configuration/.test(errored), 'invalid config must say so');

// --- leaf path collection ---

assert.deepStrictEqual(leafPaths({a: {b: 1, c: 2}}), ['a.b', 'a.c']);
assert.deepStrictEqual(leafPaths({a: [1, 2]}), ['a'], 'arrays are leaves');
assert.deepStrictEqual(leafPaths({a: {}}), ['a'], 'empty object is a leaf');
assert.deepStrictEqual(leafPaths({a: null}), ['a']);
assert.deepStrictEqual(leafPaths({}), [], 'the root itself is not a path');

// --- the write whitelist ---

// allowed: exact match, and anything nested under an allowed prefix
assert.doesNotThrow(() => assertSettable({client: {branding: {name: 'Acme'}}}));
assert.doesNotThrow(() => assertSettable({client: {locale: {language: 'sv_SE'}}}));
assert.doesNotThrow(() => assertSettable({enabledServices: ['CoreServiceProvider']}));
assert.doesNotThrow(() => assertSettable({port: 9000}));
assert.doesNotThrow(() => assertSettable({}));

// rejected: the things an admin session must not be able to reach
const forbidden = [
  {session: {options: {secret: 'stolen'}}},
  {vfs: {mountpoints: [{attributes: {root: '/'}}]}},
  {vfs: {root: '/'}},
  {https: {options: {key: '/etc/shadow'}}},
  {auth: {denyUsers: []}},
  {client: {branding: {name: 'ok'}}, session: {options: {secret: 'x'}}}
];

forbidden.forEach(values => {
  assert.throws(
    () => assertSettable(values),
    /Key not settable/,
    `should have rejected: ${JSON.stringify(values)}`
  );
});

// a prefix that merely starts with an allowed string must not slip through
assert.throws(() => assertSettable({portOfEntry: 1}), /Key not settable/);
assert.throws(() => assertSettable({clientSecret: 'x'}), /Key not settable/);

// --- writing ---

(async () => {
  const written = [];
  const moved = [];

  const io = {
    exists: () => true,
    read: () => ({client: {branding: {name: 'Old', logo: '/old.png'}}}),
    write: async (file, data) => written.push({file, data}),
    move: async (from, to) => moved.push({from, to})
  };

  const next = await writeConfigFile(defaults, {
    client: {branding: {name: 'New'}}
  }, io);

  // merged, not replaced: the untouched sibling survives
  assert.strictEqual(next.client.branding.name, 'New');
  assert.strictEqual(next.client.branding.logo, '/old.png');

  // written to a temp file first, then renamed over the real one
  assert.strictEqual(written.length, 1);
  assert.ok(written[0].file.endsWith('.tmp'), 'must write to a temp file');
  assert.strictEqual(moved.length, 1);
  assert.strictEqual(moved[0].from, written[0].file);
  assert.ok(!moved[0].to.endsWith('.tmp'));

  // a rejected key must not touch the filesystem at all
  written.length = 0;
  moved.length = 0;
  await assert.rejects(
    () => writeConfigFile(defaults, {session: {options: {secret: 'x'}}}, io),
    /Key not settable/
  );
  assert.strictEqual(written.length, 0, 'rejected write must not write');
  assert.strictEqual(moved.length, 0, 'rejected write must not rename');

  // which writes need a restart: client keys are hot-applied, the rest are not.
  // The setup wizard depends on this being false for its own payload, otherwise
  // it is back to needing a supervisor that may not exist.
  const needsRestart = values => Object.keys(values).some(key => key !== 'client');

  assert.strictEqual(needsRestart({client: {branding: {name: 'Acme'}}}), false);
  assert.strictEqual(needsRestart({client: {locale: {language: 'sv_SE'}}}), false);
  assert.strictEqual(needsRestart({port: 9000}), true);
  assert.strictEqual(needsRestart({client: {}, enabledServices: []}), true);

  console.log('ok');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
