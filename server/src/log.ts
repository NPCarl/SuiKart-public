// Minimal structured logger (JSON lines on stderr). Never pass key material
// here: any field whose name looks secret is redacted defensively.
const SECRET = /key|secret|token|signature|seed|mnemonic|private/i;
let sink: (line: string) => void = (l) => process.stderr.write(l + '\n');
let level = (process.env.SUIKART_LOG_LEVEL ?? 'info') as 'debug' | 'info' | 'warn' | 'error' | 'silent';
const ORDER = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

export function setLogSink(fn: (line: string) => void) {
  sink = fn;
}
export function setLogLevel(l: typeof level) {
  level = l;
}

function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    // Race seeds and nonces are not secret; allow the explicit safe names.
    if (SECRET.test(k) && !['raceSeed', 'tokenExp'].includes(k)) out[k] = '[redacted]';
    else out[k] = v;
  }
  return out;
}
function emit(lv: keyof typeof ORDER, msg: string, fields: Record<string, unknown> = {}) {
  if (ORDER[lv] < ORDER[level]) return;
  sink(
    JSON.stringify({ ts: new Date().toISOString(), lv, msg, ...redact(fields) }, (_k, v) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
}
export const log = {
  debug: (m: string, f?: Record<string, unknown>) => emit('debug', m, f),
  info: (m: string, f?: Record<string, unknown>) => emit('info', m, f),
  warn: (m: string, f?: Record<string, unknown>) => emit('warn', m, f),
  error: (m: string, f?: Record<string, unknown>) => emit('error', m, f),
};
