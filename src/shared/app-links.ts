/** Links to apps on the computer (discord:, spotify:, zoommtg:, mailto:, …). */

/** Chromium's own list of what a page never opens, and what isn't an app's. */
const NEVER = new Set(
  (
    "afp data disk disks file hcp ie.http javascript mk ms-help nntp res shell vbscript view-source vnd.ms.radio " +
    // Windows' own handlers that were misused to run things from a link.
    "ms-msdt search search-ms ms-officecmd ms-appinstaller " +
    "http https ws wss ftp about blob filesystem moon chrome chrome-extension chrome-untrusted devtools"
  ).split(" "),
);

/** Whether an address opens an app rather than a page — and may be offered to. */
export function isAppLink(url: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1].toLowerCase();
  return !!scheme && !NEVER.has(scheme);
}
