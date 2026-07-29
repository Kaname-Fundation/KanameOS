
const fs = require('fs-extra');
const path = require('path');
const crypto = require('crypto');

// OWASP-recommended minimum for PBKDF2-HMAC-SHA512.
// Users hashed with fewer iterations are re-hashed on their next successful login.
const ITERATIONS = 210000;
const LEGACY_ITERATIONS = 1000;

// Usernames become directory names under vfs/users, so keep them path-safe.
const VALID_USERNAME = /^[\w.-]+$/;

// ponytail: pbkdf2Sync blocks the event loop ~150ms per login; switch to
// promisified crypto.pbkdf2 if concurrent logins ever matter.
const hashPassword = (password, salt, iterations = ITERATIONS) => {
  return crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512').toString('hex');
};

const hashEquals = (a, b) => {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

const createUserRecord = (db, {username, password, name, groups}) => {
  const salt = crypto.randomBytes(16).toString('hex');

  return {
    id: db.length > 0 ? Math.max(...db.map(u => u.id)) + 1 : 1,
    username,
    name: name || username,
    groups: groups || [],
    salt,
    iterations: ITERATIONS,
    hash: hashPassword(password, salt)
  };
};

module.exports = (core, options) => {
  const vfsRoot = core.configuration.vfs.root;
  const DB_FILE = path.resolve(vfsRoot, 'users.json');

  const loadDb = async () => {
    if (await fs.pathExists(DB_FILE)) {
      try {
        return await fs.readJson(DB_FILE);
      } catch (e) {
        return [];
      }
    }
    return [];
  };

  const saveDb = async (db) => {
    await fs.writeJson(DB_FILE, db, {spaces: 2});
  };

  return {
    init: async () => {
      try {
        await loadDb();
      } catch (e) {
        console.error('Error initializing Arima Auth Adapter:', e);
      }
      return true;
    },

    checkInit: async () => {
      const db = await loadDb();
      return db.length > 0;
    },

    destroy: async () => true,

    register: async (req, res) => {
      const {username, password} = req.body;
      if (!username || !password) {
        throw new Error('Missing username or password');
      }

      if (!VALID_USERNAME.test(username)) {
        throw new Error('Username may only contain letters, numbers, dot, dash and underscore');
      }

      const db = await loadDb();
      if (db.find(u => u.username === username)) {
        throw new Error('User already exists');
      }

      const newUser = createUserRecord(db, {
        username,
        password,
        groups: db.length === 0 ? ['admin'] : []
      });

      db.push(newUser);
      await saveDb(db);

      return {
        id: newUser.id,
        username: newUser.username,
        name: newUser.name,
        groups: newUser.groups
      };
    },

    login: async (req, res) => {
      const {username, password} = req.body;
      const db = await loadDb();
      const user = db.find(u => u.username === username);

      if (!user || !password) {
        return false;
      }

      const iterations = user.iterations || LEGACY_ITERATIONS;
      const hash = hashPassword(password, user.salt, iterations);

      if (!hashEquals(hash, user.hash)) {
        return false;
      }

      // Transparently upgrade legacy hashes now that we have the plaintext
      if (iterations < ITERATIONS) {
        user.iterations = ITERATIONS;
        user.hash = hashPassword(password, user.salt);
        await saveDb(db);
      }

      return {
        id: user.id,
        username: user.username,
        name: user.name,
        groups: user.groups
      };
    },

    verifyGroup: async (username, group) => {
      const db = await loadDb();
      const user = db.find(u => u.username === username);
      return user && user.groups && user.groups.includes(group);
    },

    getUsers: async () => {
      const db = await loadDb();
      return db.map(u => ({
        id: u.id,
        username: u.username,
        name: u.name,
        groups: u.groups || []
      }));
    },

    createUser: async (user) => {
      if (!user.username || !user.password) {
        throw new Error('Missing username or password');
      }

      if (!VALID_USERNAME.test(user.username)) {
        throw new Error('Username may only contain letters, numbers, dot, dash and underscore');
      }

      const db = await loadDb();
      if (db.find(u => u.username === user.username)) {
        throw new Error('User already exists');
      }

      db.push(createUserRecord(db, user));
      await saveDb(db);
      return true;
    },

    removeUser: async (username) => {
      const db = await loadDb();
      const index = db.findIndex(u => u.username === username);
      if (index !== -1) {
        db.splice(index, 1);
        await saveDb(db);
        return true;
      }
      return false;
    },

    logout: async (req, res) => true
  };
};
