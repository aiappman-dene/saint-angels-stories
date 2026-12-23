// =============================================================================
// Toast notification system — pure DOM, no external dependencies
// =============================================================================

let activeToast = null;
let dismissTimer = null;

export function showToast(message, type = "info", duration = 3000) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  // Toasts are transient status, not a queue: replace the current message so
  // repeated generation/library events never stack over the reader controls.
  if (activeToast) activeToast.remove();
  if (dismissTimer) clearTimeout(dismissTimer);

  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  activeToast = toast;

  requestAnimationFrame(() => toast.classList.add("toast-visible"));

  dismissTimer = setTimeout(() => {
    toast.classList.remove("toast-visible");
    const remove = () => {
      toast.remove();
      if (activeToast === toast) activeToast = null;
      if (dismissTimer) { clearTimeout(dismissTimer); dismissTimer = null; }
    };
    toast.addEventListener("transitionend", remove, { once: true });
    // Some native WebViews and reduced-motion modes do not emit transitionend.
    setTimeout(remove, 350);
  }, Math.min(Math.max(Number(duration) || 3000, 0), 3000));
}
