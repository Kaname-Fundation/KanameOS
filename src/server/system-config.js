const fs = require("fs-extra");
const path = require("path");
const deepmerge = require("deepmerge");

/**
 * Where the optional system configuration file lives.
 *
 * Defaults into the VFS root because that is the only persistent volume in the
 * Docker setup. The file cannot relocate that directory - use KANAMEOS_VFS_PATH
 * or KANAMEOS_CONFIG for that.
 */
const resolveConfigFile = (defaults) => process.env.KANAMEOS_CONFIG
  || path.join(defaults.vfs.root, "kaname.config.json");

/**
 * Merges a system configuration object over the compiled defaults.
 *
 * Arrays replace rather than concatenate: writing "enabledServices" in the file
 * means exactly that list, not the defaults plus that list.
 */
const mergeConfig = (defaults, loaded) => deepmerge(defaults, loaded || {}, {
  arrayMerge: (target, source) => source
});

/**
 * Reads and merges the system configuration file, if one exists.
 *
 * @param {object} defaults Compiled default configuration
 * @param {object} [io] Injection seam for the self-check
 * @return {object} Merged configuration
 */
const loadSystemConfig = (defaults, io = {}) => {
  const {
    exists = fs.existsSync,
    read = fs.readJsonSync,
    log = console.log,
    error = console.error,
    fail = (code) => process.exit(code)
  } = io;

  const configFile = resolveConfigFile(defaults);

  if (!exists(configFile)) {
    return defaults;
  }

  let loaded;
  try {
    loaded = read(configFile);
  } catch (e) {
    // Loud, not silent: a config quietly ignored is worse than no config at all
    error(`[KanameOS™] Invalid configuration at ${configFile}: ${e.message}`);
    return fail(1);
  }

  log(`[KanameOS™] Loaded configuration from ${configFile}`);

  return mergeConfig(defaults, loaded);
};

/**
 * Config paths the running system is allowed to change through the HTTP API.
 *
 * Deliberately narrow. An admin session is not the same trust level as shell
 * access to the host: without this list, a stolen session could repoint a
 * mountpoint at "/" or rewrite the session secret. Anything outside this list
 * is edited by hand in kaname.config.json and applied on restart.
 */
const SETTABLE_KEYS = [
  'client.branding',
  'client.locale',
  'client.desktop',
  'client.packages.hidden',
  'port',
  'enabledServices'
];

/**
 * Collects every leaf path in an object. Arrays count as leaves.
 */
const leafPaths = (value, prefix = '') => {
  const isPlainObject = value !== null
    && typeof value === 'object'
    && !Array.isArray(value);

  // An empty prefix means the root itself, which is not a settable path
  if (!isPlainObject) {
    return prefix ? [prefix] : [];
  }

  const keys = Object.keys(value);

  if (keys.length === 0) {
    return prefix ? [prefix] : [];
  }

  return keys.reduce((acc, key) => acc.concat(
    leafPaths(value[key], prefix ? `${prefix}.${key}` : key)
  ), []);
};

/**
 * Throws if the given object touches anything outside SETTABLE_KEYS.
 *
 * @param {object} values Partial configuration
 * @param {string[]} [allowed] Override for the self-check
 */
const assertSettable = (values, allowed = SETTABLE_KEYS) => {
  leafPaths(values).forEach(path => {
    const ok = allowed.some(key => path === key || path.startsWith(`${key}.`));

    if (!ok) {
      throw new Error(`Key not settable through the API: ${path}`);
    }
  });

  return values;
};

/**
 * Reads the raw configuration file, without the defaults merged in.
 * Returns an empty object when there is no file yet.
 */
const readConfigFile = (defaults, io = {}) => {
  const {exists = fs.existsSync, read = fs.readJsonSync} = io;
  const configFile = resolveConfigFile(defaults);

  return exists(configFile) ? read(configFile) : {};
};

/**
 * Merges values into the configuration file and writes it back.
 *
 * Written to a temporary file and renamed, so a crash mid-write cannot leave
 * a truncated config that stops the system booting.
 */
const writeConfigFile = async (defaults, values, io = {}) => {
  const {
    exists = fs.existsSync,
    read = fs.readJsonSync,
    write = fs.outputJson,
    move = fs.move
  } = io;

  assertSettable(values);

  const configFile = resolveConfigFile(defaults);
  const current = exists(configFile) ? read(configFile) : {};
  const next = mergeConfig(current, values);
  const tempFile = `${configFile}.tmp`;

  await write(tempFile, next, {spaces: 2});
  await move(tempFile, configFile, {overwrite: true});

  return next;
};

module.exports = {
  loadSystemConfig,
  mergeConfig,
  resolveConfigFile,
  readConfigFile,
  writeConfigFile,
  assertSettable,
  leafPaths,
  SETTABLE_KEYS
};
