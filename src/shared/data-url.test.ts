import { describe, expect, it } from "vitest";
import { parseDataUrl } from "./data-url";

describe("parseDataUrl", () => {
  it("reads base64 and plain data: URLs", () => {
    const js = parseDataUrl("data:application/javascript;base64,KGZ1bmN0aW9uKCl7fSkoKTs=");
    expect(js?.type).toBe("application/javascript");
    expect(new TextDecoder().decode(js?.body)).toBe("(function(){})();");
    const text = parseDataUrl("data:text/plain,a%20b");
    expect(text?.type).toBe("text/plain");
    expect(new TextDecoder().decode(text?.body)).toBe("a b");
    expect(parseDataUrl("data:,")?.type).toBe("text/plain");
  });

  it("refuses what isn't one", () => {
    expect(parseDataUrl("https://example.com/")).toBeNull();
    expect(parseDataUrl("data:text/plain,%E0%A4%A")).toBeNull();
  });
});
