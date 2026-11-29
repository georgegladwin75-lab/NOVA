export type AIMode = 'auto' | 'online' | 'offline';
export type BackendStatus = 'checking' | 'online' | 'offline';

export function resolveAIMode(mode: AIMode, backendStatus: BackendStatus): 'online' | 'offline' {
  if (mode === 'offline') return 'offline';
  if (mode === 'online') return 'online';
  return backendStatus === 'offline' ? 'offline' : 'online';
}
