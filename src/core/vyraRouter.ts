export type AIMode = 'auto' | 'online' | 'offline';
export type BackendStatus = 'checking' | 'online' | 'offline';
export type VYRAEngine = 'online' | 'offline' | 'blocked';

export interface VYRAPlan {
  engine: VYRAEngine;
  reason: string;
}

export function resolveVYRAPlan(input: {
  mode: AIMode;
  backendStatus: BackendStatus;
  hasAttachments: boolean;
}): VYRAPlan {
  const { mode, backendStatus, hasAttachments } = input;

  if (mode === 'offline') {
    return hasAttachments
      ? { engine: 'blocked', reason: 'Dhīr offline mode currently supports text chat only. Switch to Auto or Online for image and file analysis.' }
      : { engine: 'offline', reason: 'Offline mode was selected.' };
  }

  if (mode === 'online') {
    return { engine: 'online', reason: 'Online mode was selected.' };
  }

  if (hasAttachments) {
    return { engine: 'online', reason: 'Image and file analysis require the online engine.' };
  }

  if (backendStatus === 'offline') {
    return { engine: 'offline', reason: 'The online server is unavailable; use local Dhīr.' };
  }

  return { engine: 'online', reason: 'The online server is available.' };
}

export function shouldFallbackToOffline(input: {
  mode: AIMode;
  hasAttachments: boolean;
  errorCode?: string;
  errorMessage?: string;
}): boolean {
  if (input.mode !== 'auto' || input.hasAttachments) return false;
  const message = String(input.errorMessage || '');
  if (/unauthori[sz]ed|forbidden|invalid token|authentication/i.test(message)) return false;

  return input.errorCode === 'provider_unavailable' ||
    /failed to fetch|network request failed|load failed|backend unavailable|timeout|no ai provider|provider.*unavailable|quota|rate.?limit|502|503|504/i.test(message);
}
