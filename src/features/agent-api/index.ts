import { buildApi } from './agentApi.ts';

type FIGMIIAgentApi = ReturnType<typeof buildApi>;

const deprecatedAliasWarnings = new Set<string>();

/**
 * Recursively freeze plain object namespaces on the exposed agent API without
 * invoking getters (such as `briefing`) or freezing Zustand store functions.
 */
function deepFreezeNamespace<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return value;
  }
  seen.add(value);

  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !('value' in desc)) continue;
    const child = desc.value;
    if (child !== null && typeof child === 'object') {
      deepFreezeNamespace(child, seen);
    }
  }

  return Object.freeze(value);
}

function defineReadOnlyApi(name: 'FIGMII', api: FIGMIIAgentApi): void {
  Object.defineProperty(window, name, {
    configurable: true,
    enumerable: true,
    value: api,
    writable: false,
  });
}

function defineDeprecatedApiAlias(name: 'FigMe' | 'Figmii', api: FIGMIIAgentApi): void {
  Object.defineProperty(window, name, {
    configurable: true,
    enumerable: true,
    get() {
      if (!deprecatedAliasWarnings.has(name)) {
        deprecatedAliasWarnings.add(name);
        console.warn(`[FIGMII] window.${name} is deprecated; use window.FIGMII instead.`);
      }
      return api;
    },
  });
}

/**
 * Mount the FIGMII agent API on window.FIGMII.
 * Call once at startup, before React renders.
 */
export function mountFigmiiApi(): void {
  const api = deepFreezeNamespace(buildApi());
  deprecatedAliasWarnings.clear();
  defineReadOnlyApi('FIGMII', api);
  defineDeprecatedApiAlias('FigMe', api);
  defineDeprecatedApiAlias('Figmii', api);
  console.log('[FIGMII] Agent API ready. Briefing: document.getElementById("figmii-agent-briefing") or window.FIGMII.briefing');
}
