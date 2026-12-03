import { describe, expect, it } from "vitest";
import { validateReferenceFile } from "../src/features/reference/reference-import";

function photo(bytes: number[], type: string, extension = type.split("/")[1]) {
  return new File([new Uint8Array(bytes)], `reference.${extension}`, { type });
}

describe("reference file validation", () => {
  it("accepts JPEG, PNG and WebP headers matching their declared type", async () => {
    await expect(validateReferenceFile(photo([255, 216, 255], "image/jpeg"))).resolves.toBeUndefined();
    await expect(validateReferenceFile(photo([137, 80, 78, 71, 13, 10, 26, 10], "image/png"))).resolves.toBeUndefined();
    const webp = new File(["RIFF0000WEBP"], "reference.WEBP", { type: "image/webp" });
    await expect(validateReferenceFile(webp)).resolves.toBeUndefined();
  });

  it("rejects unsupported formats and mismatched signatures", async () => {
    await expect(validateReferenceFile(photo([255, 216, 255], "image/svg+xml"))).resolves.toMatch(/JPEG/);
    await expect(validateReferenceFile(photo([255, 216, 255], "image/png"))).resolves.toMatch(/JPEG/);
    await expect(validateReferenceFile(photo([255, 216, 255], "image/jpeg", "png"))).resolves.toMatch(/확장자/);
  });

  it("rejects oversized and empty files before reading content", async () => {
    const unexpectedSlice = () => { throw new Error("File should not be read"); };
    const file = { name: "reference.jpg", type: "image/jpeg", size: 12 * 1024 * 1024 + 1, slice: unexpectedSlice };
    await expect(validateReferenceFile(file)).resolves.toMatch(/12MB/);
    await expect(validateReferenceFile({ ...file, size: 0 })).resolves.toMatch(/12MB/);
  });
});
