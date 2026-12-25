/**
 * What plays in the tabs, for the media button in the toolbar: found out and
 * controlled through the pages' own <video> and <audio> elements, in every
 * frame. A page that plays without one (Web Audio) can only be muted there.
 */
import type { WebContents, WebFrameMain } from "electron";

export interface MediaFound {
  /** Something is playing with sound. */
  playing: boolean;
  /** Something was playing and is paused in the middle. */
  held: boolean;
}

const script = (action: "look" | "pause" | "play") => `(() => {
  const all = Array.from(document.querySelectorAll("video, audio"));
  const heard = (m) => !m.paused && !m.ended && !m.muted && m.volume > 0;
  // A notification's ding isn't something to go on with.
  const held = (m) => m.paused && !m.ended && !m.muted && m.currentTime > 0 && m.duration >= 5;
  const size = (m) => m.clientWidth * m.clientHeight;
  const action = "${action}";
  if (action === "pause") for (const m of all.filter(heard)) m.pause();
  if (action === "play") {
    const next = all.filter(held).sort((a, b) => size(b) - size(a))[0];
    if (next) Promise.resolve(next.play()).catch(() => undefined);
  }
  return { playing: all.some(heard), held: all.some(held) };
})()`;

async function inFrame(
  frame: WebFrameMain,
  action: "look" | "pause" | "play",
): Promise<MediaFound> {
  // Pages answer this: only yes or no is taken from it. A frame that hangs
  // is not waited for. Only going on, which the person asked for, counts as
  // their click there: anything else would let the page open windows by itself.
  const answer: unknown = await Promise.race([
    frame.executeJavaScript(script(action), action === "play").catch(() => null),
    new Promise((resolve) => setTimeout(resolve, 1500, null)),
  ]);
  const found = (answer ?? {}) as Record<string, unknown>;
  return { playing: found.playing === true, held: found.held === true };
}

export async function lookAtMedia(wc: WebContents): Promise<MediaFound> {
  if (wc.isDestroyed()) return { playing: false, held: false };
  const found = await Promise.all(wc.mainFrame.framesInSubtree.map((f) => inFrame(f, "look")));
  return { playing: found.some((f) => f.playing), held: found.some((f) => f.held) };
}

/** Pauses everything heard in the page, or goes on with what was paused. */
export async function controlMedia(wc: WebContents, action: "pause" | "play"): Promise<MediaFound> {
  if (wc.isDestroyed()) return { playing: false, held: false };
  const frames = wc.mainFrame.framesInSubtree;
  if (action === "pause") await Promise.all(frames.map((f) => inFrame(f, "pause")));
  else {
    // One thing goes on, not one in every frame.
    for (const frame of frames)
      if ((await inFrame(frame, "look")).held) {
        await inFrame(frame, "play");
        break;
      }
  }
  return lookAtMedia(wc);
}
