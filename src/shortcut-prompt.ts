// Shared bits for pages that hand a prompt to iOS Shortcuts' "Describe a shortcut".

// Embed a server-side string as a JS literal inside a <script> block.
export function script(value: string) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

// Defines copy(buttonId, fieldId). Falls back to selecting the field when the
// clipboard is unavailable (non-secure context, denied permission, old iOS).
export function copyScript(zh: boolean) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  return `async function copy(button, field) {
  const b = el(button), f = el(field);
  b.dataset.label ??= b.textContent;
  try {
    await navigator.clipboard.writeText(f.value);
    b.textContent = "${t("已复制 ✓", "Copied ✓")}";
  } catch {
    f.focus();
    f.select();
    f.setSelectionRange(0, f.value.length);
    b.textContent = "${t("已选中，请手动复制", "Selected. Copy manually")}";
  }
  clearTimeout(b.timer);
  b.timer = setTimeout(() => { b.textContent = b.dataset.label; }, 2500);
}`;
}
