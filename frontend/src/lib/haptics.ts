/**
 * 轻触震动反馈。
 *
 * Android/Chrome 支持 Vibration API；iOS Safari 和大多数 PWA 不暴露该 API，
 * 因此这里只做能力探测，调用方不能把震动当作功能可用性的前提。
 */
export function triggerHaptic(pattern: number | number[] = 10): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}
