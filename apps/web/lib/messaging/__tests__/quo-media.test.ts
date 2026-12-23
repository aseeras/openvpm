import { describe, expect, it } from "vitest";
import {
  textedMediaFromQuo,
  textedMediaIdempotencyKey,
} from "../quo-media";

describe("textedMediaFromQuo", () => {
  it("keeps https attachment links with their type", () => {
    expect(
      textedMediaFromQuo([
        { url: "https://media.example.com/a.jpg", type: "Image/JPEG" },
        { url: "https://media.example.com/b.pdf" },
      ]),
    ).toEqual([
      { url: "https://media.example.com/a.jpg", type: "image/jpeg" },
      { url: "https://media.example.com/b.pdf", type: null },
    ]);
  });

  it("drops links that could point the server inward", () => {
    expect(
      textedMediaFromQuo([
        { url: "http://media.example.com/a.jpg" },
        { url: "https://127.0.0.1/a.jpg" },
        { url: "https://[::1]/a.jpg" },
        { url: "https://localhost/a.jpg" },
        { url: "https://metadata.internal/a.jpg" },
        { url: "https://printer.local/a.jpg" },
        { url: "https://user:pw@media.example.com/a.jpg" },
        { url: "file:///etc/passwd" },
        { url: 42 },
        "https://media.example.com/a.jpg",
        null,
      ]),
    ).toEqual([]);
  });

  it("ignores anything that is not a list and caps the count", () => {
    expect(textedMediaFromQuo(undefined)).toEqual([]);
    expect(textedMediaFromQuo({ url: "https://media.example.com/a.jpg" })).toEqual([]);
    const many = Array.from({ length: 25 }, (_, i) => ({
      url: `https://media.example.com/${i}.jpg`,
    }));
    expect(textedMediaFromQuo(many)).toHaveLength(10);
  });
});

describe("textedMediaIdempotencyKey", () => {
  it("is a stable UUID per message and attachment", () => {
    const key = textedMediaIdempotencyKey("AC123", 0);
    expect(key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(textedMediaIdempotencyKey("AC123", 0)).toBe(key);
    expect(textedMediaIdempotencyKey("AC123", 1)).not.toBe(key);
    expect(textedMediaIdempotencyKey("AC124", 0)).not.toBe(key);
  });
});
