import { describe, expect, it } from "vitest";
import { loginOrigin, loginsFromCsv, mergeLogins, parseCsv, type SavedLogin } from "./passwords";

describe("loginOrigin", () => {
  it("keeps the origin of web addresses only", () => {
    expect(loginOrigin("https://accounts.example.com/login?next=/")).toBe(
      "https://accounts.example.com",
    );
    expect(loginOrigin("http://localhost:8080/x")).toBe("http://localhost:8080");
    expect(loginOrigin("example.com")).toBe("https://example.com");
    expect(loginOrigin("android://abc@com.example/")).toBeNull();
    expect(loginOrigin("ftp://example.com")).toBeNull();
    expect(loginOrigin("")).toBeNull();
  });
});

describe("parseCsv", () => {
  it("reads quoted fields with commas, quotes and line breaks", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\n\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
    ]);
  });
});

describe("loginsFromCsv", () => {
  it("reads Chrome's export", () => {
    const csv =
      "name,url,username,password,note\n" +
      'example.com,https://example.com/login,me@example.com,"p,w""1",\n' +
      "app,android://hash@com.app/,me,pw,\n" +
      "empty,https://empty.example,me,,\n";
    expect(loginsFromCsv(csv)).toEqual({
      logins: [{ origin: "https://example.com", username: "me@example.com", password: 'p,w"1' }],
      skipped: 2,
    });
  });

  it("reads Bitwarden's and Firefox's columns", () => {
    expect(
      loginsFromCsv(
        "folder,name,login_uri,login_username,login_password\n,x,https://a.example/,u,p\n",
      ).logins,
    ).toEqual([{ origin: "https://a.example", username: "u", password: "p" }]);
    expect(
      loginsFromCsv('"url","username","password","httpRealm"\n"https://b.example","","secret",""\n')
        .logins,
    ).toEqual([{ origin: "https://b.example", username: "", password: "secret" }]);
  });

  it("refuses a file that is no password export", () => {
    expect(() => loginsFromCsv("title,body\nx,y\n")).toThrow();
  });
});

describe("mergeLogins", () => {
  it("adds new logins and updates changed passwords", () => {
    const list: SavedLogin[] = [
      {
        id: "1",
        origin: "https://a.example",
        username: "me",
        password: "old",
        created: 1,
        used: 1,
      },
    ];
    let n = 0;
    const changed = mergeLogins(
      list,
      [
        { origin: "https://a.example", username: "me", password: "new" },
        { origin: "https://a.example", username: "me", password: "new" },
        { origin: "https://b.example", username: "me", password: "pw" },
      ],
      () => `id${++n}`,
      100,
    );
    expect(changed).toBe(2);
    expect(list.map((l) => [l.id, l.origin, l.password])).toEqual([
      ["1", "https://a.example", "new"],
      ["id1", "https://b.example", "pw"],
    ]);
    expect(list[0]?.used).toBe(100);
  });
});
