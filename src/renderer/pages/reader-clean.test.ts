// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanArticle } from "./reader-clean";

const html = (input: string) => {
  const div = document.createElement("div");
  div.append(cleanArticle(input));
  return div.innerHTML;
};

describe("the reader view's article", () => {
  it("keeps the text, its structure, links and pictures", () => {
    const out = html(
      '<h2>Moon</h2><p>Full <em>moon</em> <a href="https://example.com/x">tonight</a>.</p><img src="https://example.com/m.png" alt="the moon">',
    );
    expect(out).toContain("<h2>Moon</h2>");
    expect(out).toContain("<em>moon</em>");
    expect(out).toContain('href="https://example.com/x"');
    expect(out).toContain('rel="noreferrer"');
    expect(out).toContain('src="https://example.com/m.png"');
    expect(out).toContain('referrerpolicy="no-referrer"');
  });

  it("drops scripts, handlers, styles, forms and frames", () => {
    const out = html(
      '<p onclick="steal()" style="color:red" class="x">Hi</p><script>steal()</script><img src="x" onerror="steal()"><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="p"></form><style>*{}</style>',
    );
    expect(out).not.toMatch(/script|onclick|onerror|style|iframe|form|input|class=/i);
    expect(out).toContain("<p>Hi</p>");
  });

  it("allows only web links and pictures, never javascript: or data:", () => {
    const out = html(
      '<a href="javascript:steal()">a</a><a href="moon://settings">b</a><img src="data:image/png;base64,AAAA"><img src="file:///etc/passwd">',
    );
    expect(out).not.toMatch(/javascript:|moon:|data:|file:/i);
  });
});

describe("pictures without an address", () => {
  it("are left out instead of showing as broken", () => {
    expect(
      html('<p>a</p><img data-src="https://x.example/a.png"><img src="https://x.example/b.png">'),
    ).toBe(
      '<p>a</p><img src="https://x.example/b.png" loading="lazy" referrerpolicy="no-referrer">',
    );
  });
});
