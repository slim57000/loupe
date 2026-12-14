'use strict';

// Journal en lignes JSON. Règle : jamais d'adresse IP, de requête utilisateur (marque,
// code-barres) ni d'en-tête dans les journaux. Seuls des événements techniques.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function createLogger({ level = 'info', write } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const out = write || ((line, severity) => {
    (severity >= LEVELS.warn ? process.stderr : process.stdout).write(`${line}\n`);
  });
  function emit(name, event, fields) {
    const severity = LEVELS[name];
    if (severity < threshold) return;
    const entry = { t: new Date().toISOString(), level: name, event, ...fields };
    out(JSON.stringify(entry), severity);
  }
  return {
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields)
  };
}

const silentLogger = createLogger({ level: 'silent' });

module.exports = { createLogger, silentLogger };
