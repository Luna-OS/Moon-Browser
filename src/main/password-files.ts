/**
 * Passwords in and out of a CSV file, the format every browser and
 * password manager exports and imports (Chrome's columns:
 * name,url,username,password,note).
 */
import { dialog, type BrowserWindow } from "electron";
import { readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { loginsFromCsv } from "@shared/passwords";
import type { PasswordStore } from "./passwords";

export interface PasswordFileResult {
  added: number;
  skipped: number;
  error?: string;
}

const MAX_FILE = 32 * 1024 * 1024;

export async function importPasswordFile(
  win: BrowserWindow,
  store: PasswordStore,
): Promise<PasswordFileResult | null> {
  const result = await dialog.showOpenDialog(win, {
    title: "Import passwords",
    buttonLabel: "Import",
    defaultPath: join(homedir(), "Downloads"),
    filters: [{ name: "Password export (CSV)", extensions: ["csv"] }],
    properties: ["openFile"],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file) return null;
  try {
    if ((await stat(file)).size > MAX_FILE) throw new Error("This file is too large");
    const { logins, skipped } = loginsFromCsv(await readFile(file, "utf8"));
    return { added: store.add(logins), skipped };
  } catch (err) {
    return { added: 0, skipped: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

const csvField = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export async function exportPasswordFile(
  win: BrowserWindow,
  store: PasswordStore,
): Promise<boolean> {
  const result = await dialog.showSaveDialog(win, {
    title: "Export passwords",
    defaultPath: join(homedir(), "Downloads", "Luma Passwords.csv"),
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (result.canceled || !result.filePath) return false;
  const rows = [["name", "url", "username", "password", "note"].join(",")];
  for (const l of store.all()) {
    let host = l.origin;
    try {
      host = new URL(l.origin).host;
    } catch {
      // Kept as it is.
    }
    rows.push([host, l.origin, l.username, l.password, ""].map(csvField).join(","));
  }
  await writeFile(result.filePath, `${rows.join("\n")}\n`, { mode: 0o600 });
  return true;
}
