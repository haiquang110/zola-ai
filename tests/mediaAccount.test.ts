/**
 * - normalize: sticker có URL ảnh, file ảnh/video được đánh dấu chờ tạo ảnh xem trước
 * - Tài khoản: gán số thứ tự + màu nhận diện (MongoDB THẬT)
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCOUNT_COLORS } from "@qza/shared";
import { ZaloAccount } from "../apps/server/src/database/models.js";
import { assignAccountSeq } from "../apps/server/src/modules/zalo/zalo.manager.js";
import { normalizeMessage, previewSourceOf } from "../apps/server/src/modules/zalo/zalo.normalize.js";

type ZMsg = Parameters<typeof normalizeMessage>[2];
const zmsg = (msgType: string, content: unknown) =>
  ({ type: 0, threadId: "111", isSelf: false, data: { msgType, content, msgId: "1", cliMsgId: "2", uidFrom: "111", dName: "Khách", ts: String(Date.now()) } }) as unknown as ZMsg;

describe("normalize media", () => {
  it("sticker => có URL ảnh sticker", () => {
    const n = normalizeMessage("a", "own", zmsg("chat.sticker", { id: 12345, catId: 10, type: 7 }));
    expect(n.msgKind).toBe("sticker");
    expect(n.attachments[0]?.url).toContain("eid=12345");
  });

  it("file ảnh / video => preview pending; file thường => không", () => {
    const img = normalizeMessage("a", "own", zmsg("share.file", { title: "anh.HEIC", href: "https://f1.zdn.vn/x", params: JSON.stringify({ fileSize: "1000", fileExt: "heic" }) }));
    expect(img.attachments[0]?.preview).toEqual({ status: "pending", from: "image" });
    const vid = normalizeMessage("a", "own", zmsg("share.file", { title: "clip.mov", href: "https://f1.zdn.vn/y", params: "{}" }));
    expect(vid.attachments[0]?.preview).toEqual({ status: "pending", from: "video" });
    const doc = normalizeMessage("a", "own", zmsg("share.file", { title: "baogia.pdf", href: "https://f1.zdn.vn/z", params: "{}" }));
    expect(doc.attachments[0]?.preview).toBeUndefined();
  });

  it("video gửi trực tiếp => giữ URL + thumb để phát trên dashboard", () => {
    const n = normalizeMessage("a", "own", zmsg("chat.video.msg", { href: "https://video.zdn.vn/v.mp4", thumb: "https://photo.zdn.vn/t.jpg", params: "{}" }));
    expect(n.attachments[0]).toMatchObject({ kind: "video", url: "https://video.zdn.vn/v.mp4", thumbUrl: "https://photo.zdn.vn/t.jpg" });
  });

  it("previewSourceOf", () => {
    expect(previewSourceOf("a.JPG")).toBe("image");
    expect(previewSourceOf("b.mkv")).toBe("video");
    expect(previewSourceOf("c.zip")).toBeNull();
    expect(previewSourceOf(undefined, ".png")).toBe("image");
  });
});

describe("số & màu nhận diện tài khoản", () => {
  const URI = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_test_accounts");
  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.db!.dropDatabase();
    await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
  });
  afterAll(async () => {
    await mongoose.disconnect();
  });

  it("gán #1, #2... theo thứ tự tạo, không đổi số đã gán, giữ màu tự chọn", async () => {
    const a = await ZaloAccount.create({ label: "A" });
    const b = await ZaloAccount.create({ label: "B", color: "#123456" });
    await assignAccountSeq();
    const c = await ZaloAccount.create({ label: "C" });
    await assignAccountSeq();
    const [ra, rb, rc] = await Promise.all([a, b, c].map((x) => ZaloAccount.findById(x._id).lean()));
    expect([ra?.seq, rb?.seq, rc?.seq]).toEqual([1, 2, 3]);
    expect(ra?.color).toBe(ACCOUNT_COLORS[0]);
    expect(rb?.color).toBe("#123456");
    expect(rc?.color).toBe(ACCOUNT_COLORS[2]);
  });
});
