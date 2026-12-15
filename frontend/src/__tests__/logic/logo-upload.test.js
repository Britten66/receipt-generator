/*
  uploadLogo: logos are prepared in the browser before upload, and nothing
  goes to an outside service.

  The prepared logo (white background removed, trimmed, PNG) is what gets
  uploaded. If the browser cannot open the file, the original still uploads,
  as before. Profile pictures are never changed.
*/

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const { uploadMock, prepareMock } = vi.hoisted(() => ({ uploadMock: vi.fn(), prepareMock: vi.fn() }));

vi.mock("../../lib/supabase", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "user-123" } } }) },
    storage: {
      from: () => ({
        upload: uploadMock,
        getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.example/logos/${path}` } }),
      }),
    },
  },
}));
vi.mock("../../lib/logoPrep", () => ({ prepareLogoFile: prepareMock }));

import { uploadLogo } from "../../api/uploadLogo";

const SRC = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../api/uploadLogo.js"), "utf8");

describe("uploadLogo: logos are prepared first", () => {
  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue({ error: null });
    prepareMock.mockReset();
  });

  it("uploads the prepared PNG", async () => {
    const original = new File(["jpg"], "logo.jpg", { type: "image/jpeg" });
    const png = new File(["png"], "logo.png", { type: "image/png" });
    prepareMock.mockResolvedValue(png);
    await uploadLogo({ file: original, type: "logo" });
    expect(prepareMock).toHaveBeenCalledWith(original);
    expect(uploadMock.mock.calls[0][1]).toBe(png);
    expect(uploadMock.mock.calls[0][2]).toMatchObject({ contentType: "image/png", upsert: true });
  });

  it("uploads the original when the browser cannot open it", async () => {
    const original = new File(["heic"], "logo.heic", { type: "image/heic" });
    prepareMock.mockRejectedValue(new Error("cannot decode"));
    const url = await uploadLogo({ file: original, type: "logo" });
    expect(uploadMock.mock.calls[0][1]).toBe(original);
    expect(url).toContain("user-123/logo");
  });

  it("never changes a profile picture", async () => {
    const me = new File(["me"], "me.jpg", { type: "image/jpeg" });
    await uploadLogo({ file: me, type: "avatar" });
    expect(prepareMock).not.toHaveBeenCalled();
    expect(uploadMock.mock.calls[0][1]).toBe(me);
  });

  it("sends nothing to remove.bg or any other outside service", () => {
    expect(SRC).not.toMatch(/api\.remove\.bg|VITE_REMOVEBG|fetch\(/);
  });
});
