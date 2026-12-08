/**
 * 复制文本到剪贴板。
 *
 * 优先使用异步 Clipboard API；在非安全上下文或权限被拒时回退到
 * textarea + execCommand，保证本地 http 调试环境也能复制。
 * 返回是否复制成功，调用方据此决定是否显示“已复制”。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限被拒或浏览器限制时继续走降级方案。
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
