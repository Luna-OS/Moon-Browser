/**
 * The key Luma's profile is encrypted with: the system's keyring through
 * Electron's safeStorage (DPAPI on Windows, the Keychain on macOS, the
 * secret service on Linux). Where the system has none (a Linux session
 * without a keyring, where safeStorage would only pretend), there is no
 * cipher and the profile stays as it was, as for the passwords.
 */
import { safeStorage } from "electron";
import type { StoreCipher } from "./store";

export function profileCipher(): StoreCipher | null {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    if (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
      return null;
  } catch {
    return null;
  }
  return {
    encrypt: (text) => safeStorage.encryptString(text),
    decrypt: (data) => safeStorage.decryptString(data),
  };
}
