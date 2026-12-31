/** Whether this device's shortcuts are made with ⌘: what a page says beside a command, never what it listens to. */
export const APPLE: boolean = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
