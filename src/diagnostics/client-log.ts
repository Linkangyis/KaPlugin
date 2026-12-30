export type DiagnosticLevel = 'debug' | 'info' | 'warn' | 'error';
export type DiagnosticScalar = string | number | boolean | null;
export type DiagnosticContext = Record<string, DiagnosticScalar | undefined>;
export interface ClientLogEvent {
  timestamp: string;
  level: DiagnosticLevel;
  category: string;
  event: string;
  message?: string;
  context?: Record<string, DiagnosticScalar>;
}
export interface DiagnosticInput {
  level?: DiagnosticLevel;
  category: string;
  event: string;
  message?: unknown;
  context?: unknown;
}
export interface DiagnosticOptions {
  /** Return false when a native host is unavailable; standalone browser mode never fetches. */
  send?: (events: ClientLogEvent[], signal: AbortSignal) => Promise<unknown>;
  sample?: () => DiagnosticContext | undefined;
  heartbeatMs?: number;
  batchDelayMs?: number;
  sendTimeoutMs?: number;
  retryDelayMs?: number;
}
const MAX_QUEUE = 100;
const MAX_BATCH = 20;
const allowedContext = new Set([
  'toolName',
  'projectId',
  'revision',
  'partCount',
  'assetCount',
  'durationMs',
  'success',
  'errorCode',
  'heapUsedBytes',
  'heapTotalBytes',
  'heapLimitBytes',
  'geometries',
  'textures',
  'programs',
  'renderCalls',
  'visible',
  'online',
  'width',
  'height',
  'eventType',
  'source',
  'line',
  'column',
  'stack',
  'reasonCode',
  'operationId',
  'phase',
  'fps',
  'queued',
  'dropped',
  'attempt',
  'sourceType',
  'simulatedSeconds',
  'steps',
  'direction',
]);
const name = (value: string) => (/^[a-zA-Z0-9_.-]{1,64}$/.test(value) ? value : 'client');

/** Diagnostic text is a bounded summary, never a payload transport or raw URL dump. */
export function sanitizeDiagnosticText(value: unknown, limit = 500): string {
  if (typeof value !== 'string') {
    return value instanceof Error ? sanitizeDiagnosticText(value.message, limit) : '[非文本错误内容已省略]';
  }
  return (
    value
      .slice(0, 8192)
      .replace(/data:[^\s,"'<>)]*/gi, '[data omitted]')
      .replace(/\bBearer\s+[^\s,;"'<>]+/gi, 'Bearer [redacted]')
      .replace(/\b(?:https?|file|blob):[^\s<>"')]+/gi, (match) => {
        try {
          const url = new URL(match);
          return url.protocol === 'http:' || url.protocol === 'https:'
            ? `${url.origin}${url.pathname}`
            : '[local URL omitted]';
        } catch {
          return '[URL omitted]';
        }
      })
      .replace(
        /\b(?:token|authorization|password|secret|license|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
        '[credential redacted]',
      )
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[token redacted]')
      .replace(/[A-Za-z0-9+/_=-]{80,}/g, '[encoded content omitted]')
      .replace(/[[{][\s\S]*[\]}]/g, '[structured content omitted]')
      // eslint-disable-next-line no-control-regex -- Explicitly reject non-printable characters.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .slice(0, limit)
  );
}
export function sanitizeDiagnosticContext(value: unknown): Record<string, DiagnosticScalar> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const result: Record<string, DiagnosticScalar> = {};
  let descriptors: PropertyDescriptorMap;
  try {
    descriptors = Object.getOwnPropertyDescriptors(value);
  } catch {
    return undefined;
  }
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!allowedContext.has(key) || !('value' in descriptor)) {
      continue;
    }
    const item = descriptor.value;
    if (item === null || typeof item === 'boolean') {
      result[key] = item;
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      result[key] = item;
    } else if (typeof item === 'string') {
      result[key] = sanitizeDiagnosticText(item, key === 'stack' ? 2000 : 160);
    }
  }
  return Object.keys(result).length ? result : undefined;
}

/** Small in-memory journal plus a bounded, serial native delivery queue.
 * Failed delivery is retried once, then dropped without recursively logging it.
 */
export class DiagnosticLogger {
  private ring: ClientLogEvent[] = [];
  private queue: ClientLogEvent[] = [];
  private options: DiagnosticOptions = {};
  private timer?: ReturnType<typeof setTimeout>;
  private flight?: Promise<void>;
  private request?: AbortController;
  private active = false;
  private generation = 0;
  private dropped = 0;
  start(options: DiagnosticOptions = {}) {
    this.stop();
    this.options = options;
    this.active = true;
    this.queue = options.send ? [...this.ring] : [];
    this.schedule();
  }
  record(input: DiagnosticInput) {
    const entry: ClientLogEvent = {
      timestamp: new Date().toISOString(),
      level: input.level && ['debug', 'info', 'warn', 'error'].includes(input.level) ? input.level : 'info',
      category: name(input.category),
      event: name(input.event),
      ...(input.message !== undefined ? { message: sanitizeDiagnosticText(input.message) } : {}),
    };
    const context = sanitizeDiagnosticContext(input.context);
    if (context) {
      entry.context = context;
    }
    this.ring.push(entry);
    if (this.ring.length > MAX_QUEUE) {
      this.ring.shift();
    }
    if (this.active && this.options.send) {
      this.queue.push(entry);
      if (this.queue.length > MAX_QUEUE) {
        this.queue.shift();
        this.dropped++;
      }
      this.schedule();
    }
  }
  snapshot(): ClientLogEvent[] {
    return this.ring.map((entry) => ({
      ...entry,
      ...(entry.context ? { context: { ...entry.context } } : {}),
    }));
  }
  get status() {
    return { queued: this.queue.length, dropped: this.dropped };
  }
  private schedule() {
    if (this.timer || !this.active || !this.options.send || !this.queue.length || this.flight) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, this.options.batchDelayMs ?? 750);
  }
  flush(): Promise<void> {
    if (this.flight) {
      return this.flight;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.flight = this.deliver().finally(() => {
      this.flight = undefined;
      this.schedule();
    });
    return this.flight;
  }
  private async deliver() {
    const send = this.options.send;
    if (!this.active || !send) {
      return;
    }
    const generation = this.generation;
    const valid = () => this.active && generation === this.generation;
    for (let batchIndex = 0; batchIndex < 5 && valid() && this.queue.length; batchIndex++) {
      const batch = this.queue.splice(0, MAX_BATCH);
      let sent = false;
      for (let attempt = 0; attempt < 2 && valid(); attempt++) {
        const controller = (this.request = new AbortController());
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('Diagnostic delivery timeout'));
            }, this.options.sendTimeoutMs ?? 3000);
          });
          const result = await Promise.race([send(batch, controller.signal), timeout]);
          if (result === false) {
            break;
          }
          sent = true;
          break;
        } catch {
          if (attempt === 0 && valid()) {
            await new Promise((resolve) => setTimeout(resolve, this.options.retryDelayMs ?? 1000));
          }
        } finally {
          if (timer) {
            clearTimeout(timer);
          }
          if (this.request === controller) {
            this.request = undefined;
          }
        }
      }
      if (!sent && valid()) {
        this.dropped += batch.length;
      }
    }
  }
  stop() {
    this.active = false;
    this.generation++;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = undefined;
    this.request?.abort();
    this.request = undefined;
    this.queue = [];
  }
}

const logger = new DiagnosticLogger();
let uninstall: (() => void) | undefined;
export const logDiagnostic = (input: DiagnosticInput): void => {
  try {
    logger.record(input);
  } catch {
    /* Logging must never replace an editor error or break an operation. */
  }
};
export const getDiagnosticEvents = (): ClientLogEvent[] => logger.snapshot();
export const flushDiagnosticLogs = (): Promise<void> => logger.flush();

export function initializeDiagnostics(options: DiagnosticOptions = {}) {
  uninstall?.();
  logger.start(options);
  const events = new AbortController();
  if (typeof window !== 'undefined') {
    window.addEventListener(
      'error',
      (event) => {
        logDiagnostic({
          level: 'error',
          category: 'javascript',
          event: 'window-error',
          message: event.message || '资源加载失败',
          context: {
            source: event.filename,
            line: event.lineno,
            column: event.colno,
            stack: event.error instanceof Error ? event.error.stack : undefined,
          },
        });
      },
      { signal: events.signal },
    );
    window.addEventListener(
      'unhandledrejection',
      (event) => {
        logDiagnostic({
          level: 'error',
          category: 'javascript',
          event: 'unhandled-rejection',
          message:
            event.reason instanceof Error
              ? event.reason.message
              : typeof event.reason === 'string'
                ? event.reason
                : 'Promise 被拒绝（非文本内容已省略）',
          context: { stack: event.reason instanceof Error ? event.reason.stack : undefined },
        });
      },
      { signal: events.signal },
    );
    window.addEventListener(
      'pagehide',
      () => {
        logDiagnostic({ category: 'runtime', event: 'page-hide' });
        void logger.flush();
      },
      { signal: events.signal },
    );
  }
  const heartbeat = setInterval(() => {
    const memory =
      typeof performance === 'undefined'
        ? undefined
        : (
            performance as Performance & {
              memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
            }
          ).memory;
    let sample: DiagnosticContext | undefined;
    try {
      sample = options.sample?.();
    } catch {
      /* A diagnostic sampler cannot break the editor. */
    }
    logDiagnostic({
      category: 'runtime',
      event: 'heartbeat',
      context: {
        ...sample,
        heapUsedBytes: memory?.usedJSHeapSize,
        heapTotalBytes: memory?.totalJSHeapSize,
        heapLimitBytes: memory?.jsHeapSizeLimit,
        visible: typeof document === 'undefined' ? undefined : !document.hidden,
        online: typeof navigator === 'undefined' ? undefined : navigator.onLine,
        ...logger.status,
      },
    });
  }, options.heartbeatMs ?? 30000);
  logDiagnostic({ category: 'runtime', event: 'logging-started' });
  const dispose = () => {
    events.abort();
    clearInterval(heartbeat);
    logger.stop();
    if (uninstall === dispose) {
      uninstall = undefined;
    }
  };
  uninstall = dispose;
  return { dispose, flush: () => logger.flush(), snapshot: () => logger.snapshot() };
}
