import { describe, it, expect } from "vitest";
import { chunkText, detectType, extractText } from "../src/client.js";
import { MessageItemType } from "../src/types.js";

describe("chunkText", () => {
  it("splits text into chunks of max length", () => {
    const result = chunkText("abcdefghij", 3);
    expect(result).toEqual(["abc", "def", "ghi", "j"]);
  });

  it("handles text shorter than max length", () => {
    const result = chunkText("hello", 10);
    expect(result).toEqual(["hello"]);
  });

  it("filters empty chunks", () => {
    const result = chunkText("a  b  c", 1);
    expect(result).toContain("a");
    expect(result).toContain("b");
    expect(result).toContain("c");
  });
});

describe("detectType", () => {
  it("detects text type", () => {
    const result = detectType([{ type: MessageItemType.TEXT, text_item: { text: "hi" } }]);
    expect(result).toBe("text");
  });

  it("detects image type", () => {
    const result = detectType([{ type: MessageItemType.IMAGE, image_item: {} }]);
    expect(result).toBe("image");
  });

  it("detects voice type", () => {
    const result = detectType([{ type: MessageItemType.VOICE, voice_item: {} }]);
    expect(result).toBe("voice");
  });

  it("detects file type", () => {
    const result = detectType([
      { type: MessageItemType.FILE, file_item: { file_name: "doc.pdf" } },
    ]);
    expect(result).toBe("file");
  });

  it("detects video type", () => {
    const result = detectType([{ type: MessageItemType.VIDEO, video_item: {} }]);
    expect(result).toBe("video");
  });

  it("defaults to text for empty items", () => {
    const result = detectType([]);
    expect(result).toBe("text");
  });
});

describe("extractText", () => {
  it("extracts text from text items", () => {
    const items = [
      { type: MessageItemType.TEXT, text_item: { text: "Hello" } },
      { type: MessageItemType.TEXT, text_item: { text: "World" } },
    ];
    const result = extractText(items, "text");
    expect(result).toBe("Hello\nWorld");
  });

  it("returns placeholder for image type without text", () => {
    const items = [{ type: MessageItemType.IMAGE, image_item: {} }];
    const result = extractText(items, "image");
    expect(result).toContain("图片");
  });

  it("returns voice transcription when available", () => {
    const items = [{ type: MessageItemType.VOICE, voice_item: { text: "你好" } }];
    const result = extractText(items, "voice");
    expect(result).toBe("[语音] 你好");
  });

  it("returns file name for file type", () => {
    const items = [{ type: MessageItemType.FILE, file_item: { file_name: "report.pdf" } }];
    const result = extractText(items, "file");
    expect(result).toContain("report.pdf");
  });

  it("returns placeholder for video type", () => {
    const items = [{ type: MessageItemType.VIDEO, video_item: {} }];
    const result = extractText(items, "video");
    expect(result).toContain("视频");
  });
});
