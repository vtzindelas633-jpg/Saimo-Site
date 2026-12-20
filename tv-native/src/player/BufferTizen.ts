import type { TVPreferences } from '../core/Storage';

/** Início e retomada em segundos. Só se aplicam ao abrir, com AVPlay em IDLE. */
export function bufferTizen(prefs: TVPreferences, aoVivo: boolean, tentativas: number) {
  if (aoVivo) {
    if (prefs.zeroDelay === 'agressivo') return [4, 4];
    if (prefs.zeroDelay === 'equilibrado') return [4, 6];
    return [5, 8];
  }
  if (prefs.zeroDelayVodTizen) return [4, 4];
  if (prefs.bufferTizen === 'equilibrado') return [5, 8];
  if (prefs.bufferTizen === 'estavel' || tentativas > 0) return [8, 12];
  return [4, 8];
}
