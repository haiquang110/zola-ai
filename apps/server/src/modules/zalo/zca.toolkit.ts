/**
 * Zalo Toolkit – registry các API zca-js 2.4.0 chưa có giao diện riêng, phơi ra Dashboard qua form tự sinh.
 * Mỗi mục gọi ĐÚNG chữ ký trong node_modules/zca-js/dist/apis/*.d.ts (TypeScript kiểm tra lúc build) – không có API giả.
 *
 * level: read = chỉ đọc · write = thay đổi dữ liệu / gửi tin · danger = không hoàn tác được (bắt buộc gõ xác nhận)
 * KHÔNG phơi ra: login/loginQR/listen/logout (quản lý ở Tài khoản Zalo), getContext/getCookie (lộ phiên đăng nhập),
 * custom (gọi endpoint tùy ý), syncMessages/lostFocus (nội bộ, dùng callback).
 */
import {
  AutoReplyScope,
  AvatarSize,
  BinBankCard,
  ChatTTL,
  DestType,
  Gender,
  MuteAction,
  MuteDuration,
  ReminderRepeatMode,
  ReportReason,
  ThreadType,
  UpdateLangAvailableLanguages,
  UpdateSettingsType,
  type API,
  type LabelData,
} from "zca-js";

export type ToolkitLevel = "read" | "write" | "danger";
export type FieldKind = "text" | "longtext" | "number" | "bool" | "select" | "list" | "json" | "file" | "datetime";
export interface ToolkitField {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** select: danh sách lựa chọn; numeric => giá trị là số */
  options?: { value: string; label: string }[];
  numeric?: boolean;
  default?: string | number | boolean;
  hint?: string;
}
export interface ToolkitApi {
  name: string;
  category: string;
  label: string;
  desc: string;
  level: ToolkitLevel;
  fields: ToolkitField[];
  /** Gửi tin / thao tác vào một cuộc trò chuyện (để ghi nhận là thao tác thủ công) */
  threadKey?: string;
  run: (api: API, a: Args) => Promise<unknown>;
}
type Args = Record<string, unknown> & { files?: string[] };

// ---------------------------------------------------------------- helpers
const enumOptions = (e: Record<string, string | number>) =>
  Object.entries(e)
    .filter(([k]) => Number.isNaN(Number(k)))
    .map(([k, v]) => ({ value: String(v), label: k }));
const s = (v: unknown) => String(v ?? "").trim();
const n = (v: unknown) => Number(v);
const opt = <T>(v: unknown, f: (x: unknown) => T): T | undefined => (v === undefined || v === null || v === "" ? undefined : f(v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : String(v ?? "").split(/[\s,;]+/)).map((x) => x.trim()).filter(Boolean);
const tt = (v: unknown) => (v === "group" || v === ThreadType.Group || v === "1" ? ThreadType.Group : ThreadType.User);
const file = (a: Args, i = 0) => {
  const f = a.files?.[i];
  if (!f) throw new Error("Cần chọn file");
  return f;
};

const F = {
  thread: (label = "ID cuộc trò chuyện (UID người dùng hoặc ID nhóm)"): ToolkitField => ({ key: "threadId", label, kind: "text", required: true }),
  type: (): ToolkitField => ({ key: "type", label: "Loại", kind: "select", options: [{ value: "user", label: "Cá nhân" }, { value: "group", label: "Nhóm" }], default: "user" }),
  uid: (label = "UID người dùng", key = "userId"): ToolkitField => ({ key, label, kind: "text", required: true }),
  uids: (label = "Danh sách UID (cách nhau dấu phẩy / xuống dòng)", key = "userIds"): ToolkitField => ({ key, label, kind: "list", required: true }),
  group: (label = "ID nhóm"): ToolkitField => ({ key: "groupId", label, kind: "text", required: true }),
  page: (): ToolkitField[] => [
    { key: "count", label: "Số lượng", kind: "number", default: 50 },
    { key: "page", label: "Trang", kind: "number", default: 1 },
  ],
  avatarSize: (): ToolkitField => ({ key: "avatarSize", label: "Cỡ ảnh đại diện", kind: "select", numeric: true, options: enumOptions(AvatarSize as never), default: String(AvatarSize.Medium) }),
  ttl: (): ToolkitField => ({ key: "ttl", label: "Tự hủy sau (ms, để trống = không)", kind: "number" }),
};

const BANKS = enumOptions(BinBankCard as never).sort((x, y) => x.label.localeCompare(y.label));

// ---------------------------------------------------------------- registry
export const TOOLKIT: ToolkitApi[] = [
  // ======================= Tài khoản & hồ sơ =======================
  { name: "getOwnId", category: "Tài khoản & hồ sơ", label: "UID của tài khoản", desc: "Lấy UID Zalo của tài khoản đang đăng nhập.", level: "read", fields: [], run: async (api) => api.getOwnId() },
  { name: "fetchAccountInfo", category: "Tài khoản & hồ sơ", label: "Thông tin tài khoản", desc: "Hồ sơ đầy đủ của tài khoản đang đăng nhập.", level: "read", fields: [], run: (api) => api.fetchAccountInfo() },
  { name: "getSettings", category: "Tài khoản & hồ sơ", label: "Cài đặt riêng tư", desc: "Cài đặt quyền riêng tư / nhắn tin của tài khoản.", level: "read", fields: [], run: (api) => api.getSettings() },
  {
    name: "updateSettings",
    category: "Tài khoản & hồ sơ",
    label: "Đổi cài đặt riêng tư",
    desc: "Bật/tắt hoặc đặt giá trị cho một cài đặt (VD hiện trạng thái online, cho kết bạn qua số điện thoại...). Giá trị thường là 0/1.",
    level: "write",
    fields: [
      { key: "type", label: "Cài đặt", kind: "select", options: enumOptions(UpdateSettingsType as never), required: true },
      { key: "value", label: "Giá trị (0 = tắt, 1 = bật; một số mục có thêm 2, 3)", kind: "number", required: true, default: 1 },
    ],
    run: (api, a) => api.updateSettings(s(a.type) as UpdateSettingsType, n(a.value)),
  },
  {
    name: "updateProfile",
    category: "Tài khoản & hồ sơ",
    label: "Cập nhật hồ sơ",
    desc: "Đổi tên hiển thị, ngày sinh, giới tính của tài khoản.",
    level: "write",
    fields: [
      { key: "name", label: "Tên hiển thị", kind: "text", required: true },
      { key: "dob", label: "Ngày sinh (YYYY-MM-DD)", kind: "text", required: true },
      { key: "gender", label: "Giới tính", kind: "select", numeric: true, options: enumOptions(Gender as never), default: "0" },
    ],
    run: (api, a) => api.updateProfile({ profile: { name: s(a.name), dob: s(a.dob) as `${string}-${string}-${string}`, gender: n(a.gender) as Gender } }),
  },
  { name: "updateProfileBio", category: "Tài khoản & hồ sơ", label: "Đổi giới thiệu (bio)", desc: "Dòng trạng thái / giới thiệu trên hồ sơ.", level: "write", fields: [{ key: "status", label: "Nội dung", kind: "longtext" }], run: (api, a) => api.updateProfileBio(s(a.status)) },
  { name: "changeAccountAvatar", category: "Tài khoản & hồ sơ", label: "Đổi ảnh đại diện", desc: "Tải ảnh lên làm ảnh đại diện tài khoản.", level: "write", fields: [{ key: "file", label: "Ảnh", kind: "file", required: true }], run: (api, a) => api.changeAccountAvatar(file(a)) },
  { name: "getAvatarList", category: "Tài khoản & hồ sơ", label: "Kho ảnh đại diện", desc: "Danh sách ảnh đại diện đã dùng.", level: "read", fields: F.page(), run: (api, a) => api.getAvatarList(opt(a.count, n), opt(a.page, n)) },
  { name: "reuseAvatar", category: "Tài khoản & hồ sơ", label: "Dùng lại ảnh đại diện cũ", desc: "Đặt lại một ảnh trong kho ảnh đại diện (photoId lấy từ 'Kho ảnh đại diện').", level: "write", fields: [{ key: "photoId", label: "photoId", kind: "text", required: true }], run: (api, a) => api.reuseAvatar(s(a.photoId)) },
  { name: "deleteAvatar", category: "Tài khoản & hồ sơ", label: "Xóa ảnh khỏi kho ảnh đại diện", desc: "Xóa vĩnh viễn ảnh trong kho ảnh đại diện.", level: "danger", fields: [{ key: "photoIds", label: "photoId (nhiều, cách nhau dấu phẩy)", kind: "list", required: true }], run: (api, a) => api.deleteAvatar(list(a.photoIds)) },
  { name: "updateLang", category: "Tài khoản & hồ sơ", label: "Ngôn ngữ", desc: "Đổi ngôn ngữ tài khoản Zalo.", level: "write", fields: [{ key: "lang", label: "Ngôn ngữ", kind: "select", options: enumOptions(UpdateLangAvailableLanguages as never), default: "VI" }], run: (api, a) => api.updateLang(s(a.lang) as UpdateLangAvailableLanguages) },
  { name: "updateActiveStatus", category: "Tài khoản & hồ sơ", label: "Trạng thái hoạt động", desc: "Bật/tắt hiển thị đang hoạt động.", level: "write", fields: [{ key: "active", label: "Đang hoạt động", kind: "bool", default: true }], run: (api, a) => api.updateActiveStatus(a.active === true) },
  { name: "getListDevice", category: "Tài khoản & hồ sơ", label: "Thiết bị đăng nhập", desc: "Danh sách thiết bị đang đăng nhập tài khoản.", level: "read", fields: [], run: (api) => api.getListDevice() },
  { name: "getQR", category: "Tài khoản & hồ sơ", label: "Mã QR cá nhân", desc: "Link mã QR kết bạn của người dùng.", level: "read", fields: [F.uids("UID (nhiều)")], run: (api, a) => api.getQR(list(a.userIds)) },
  { name: "keepAlive", category: "Tài khoản & hồ sơ", label: "Giữ phiên (keep alive)", desc: "Ping máy chủ Zalo để giữ phiên đăng nhập.", level: "read", fields: [], run: (api) => api.keepAlive() },

  // ======================= Bạn bè & người dùng =======================
  { name: "findUser", category: "Bạn bè", label: "Tìm theo số điện thoại", desc: "Tìm người dùng Zalo bằng số điện thoại.", level: "read", fields: [{ key: "phone", label: "Số điện thoại", kind: "text", required: true }, F.avatarSize()], run: (api, a) => api.findUser(s(a.phone), opt(a.avatarSize, n) as AvatarSize | undefined) },
  { name: "findUserByUsername", category: "Bạn bè", label: "Tìm theo username", desc: "Tìm người dùng bằng username Zalo.", level: "read", fields: [{ key: "username", label: "Username", kind: "text", required: true }, F.avatarSize()], run: (api, a) => api.findUserByUsername(s(a.username), opt(a.avatarSize, n) as AvatarSize | undefined) },
  { name: "getMultiUsersByPhones", category: "Bạn bè", label: "Tìm nhiều số điện thoại", desc: "Tra nhiều số điện thoại cùng lúc.", level: "read", fields: [{ key: "phones", label: "Số điện thoại (nhiều)", kind: "list", required: true }, F.avatarSize()], run: (api, a) => api.getMultiUsersByPhones(list(a.phones), opt(a.avatarSize, n) as AvatarSize | undefined) },
  { name: "getUserInfo", category: "Bạn bè", label: "Thông tin người dùng", desc: "Hồ sơ người dùng theo UID.", level: "read", fields: [F.uids("UID (nhiều)")], run: (api, a) => api.getUserInfo(list(a.userIds)) },
  { name: "getMiniProfiles", category: "Bạn bè", label: "Hồ sơ rút gọn", desc: "Tên & ảnh rút gọn theo UID.", level: "read", fields: [F.uids("UID (nhiều)"), F.avatarSize()], run: (api, a) => api.getMiniProfiles(list(a.userIds), opt(a.avatarSize, n) as AvatarSize | undefined) },
  { name: "getExtraFriendInfo", category: "Bạn bè", label: "Thông tin bạn bè mở rộng", desc: "Thông tin bổ sung về bạn bè.", level: "read", fields: [F.uids("UID (nhiều)")], run: (api, a) => api.getExtraFriendInfo(list(a.userIds)) },
  { name: "getAvatarUrlProfile", category: "Bạn bè", label: "Link ảnh đại diện", desc: "URL ảnh đại diện theo UID.", level: "read", fields: [F.uids("UID (nhiều)"), F.avatarSize()], run: (api, a) => api.getAvatarUrlProfile(list(a.userIds), opt(a.avatarSize, n) as AvatarSize | undefined) },
  { name: "getFullAvatar", category: "Bạn bè", label: "Ảnh đại diện gốc", desc: "Ảnh đại diện kích thước đầy đủ.", level: "read", fields: [F.uid()], run: (api, a) => api.getFullAvatar(s(a.userId)) },
  { name: "getBizAccount", category: "Bạn bè", label: "Tài khoản doanh nghiệp", desc: "Thông tin Zalo Business của người dùng.", level: "read", fields: [F.uid()], run: (api, a) => api.getBizAccount(s(a.userId)) },
  { name: "lastOnline", category: "Bạn bè", label: "Lần online cuối", desc: "Thời điểm hoạt động gần nhất.", level: "read", fields: [F.uid()], run: (api, a) => api.lastOnline(s(a.userId)) },
  { name: "getFriendOnlines", category: "Bạn bè", label: "Bạn bè đang online", desc: "Danh sách bạn bè đang hoạt động.", level: "read", fields: [], run: (api) => api.getFriendOnlines() },
  { name: "getCloseFriends", category: "Bạn bè", label: "Bạn thân", desc: "Danh sách bạn thân.", level: "read", fields: [], run: (api) => api.getCloseFriends() },
  { name: "getAllFriends", category: "Bạn bè", label: "Tất cả bạn bè", desc: "Danh sách bạn bè (dữ liệu gốc).", level: "read", fields: [], run: (api) => api.getAllFriends() },
  { name: "getFriendRecommendations", category: "Bạn bè", label: "Gợi ý kết bạn", desc: "Danh sách gợi ý & lời mời kết bạn đến.", level: "read", fields: [], run: (api) => api.getFriendRecommendations() },
  { name: "getSentFriendRequest", category: "Bạn bè", label: "Lời mời đã gửi", desc: "Lời mời kết bạn đang chờ.", level: "read", fields: [], run: (api) => api.getSentFriendRequest() },
  { name: "getFriendRequestStatus", category: "Bạn bè", label: "Trạng thái kết bạn", desc: "Trạng thái lời mời kết bạn với một người.", level: "read", fields: [F.uid()], run: (api, a) => api.getFriendRequestStatus(s(a.userId)) },
  { name: "sendFriendRequest", category: "Bạn bè", label: "Gửi lời mời kết bạn", desc: "Gửi lời mời kèm lời nhắn.", level: "write", fields: [F.uid(), { key: "msg", label: "Lời nhắn", kind: "longtext", default: "Xin chào, kết bạn nhé!" }], run: (api, a) => api.sendFriendRequest(s(a.msg), s(a.userId)) },
  { name: "acceptFriendRequest", category: "Bạn bè", label: "Chấp nhận kết bạn", desc: "Đồng ý lời mời kết bạn.", level: "write", fields: [F.uid()], run: (api, a) => api.acceptFriendRequest(s(a.userId)) },
  { name: "rejectFriendRequest", category: "Bạn bè", label: "Từ chối kết bạn", desc: "Từ chối lời mời kết bạn.", level: "write", fields: [F.uid()], run: (api, a) => api.rejectFriendRequest(s(a.userId)) },
  { name: "undoFriendRequest", category: "Bạn bè", label: "Thu hồi lời mời", desc: "Hủy lời mời kết bạn đã gửi.", level: "write", fields: [F.uid()], run: (api, a) => api.undoFriendRequest(s(a.userId)) },
  { name: "removeFriend", category: "Bạn bè", label: "Hủy kết bạn", desc: "Xóa người này khỏi danh sách bạn bè.", level: "danger", fields: [F.uid()], run: (api, a) => api.removeFriend(s(a.userId)) },
  { name: "getAliasList", category: "Bạn bè", label: "Danh sách tên gợi nhớ", desc: "Biệt danh đã đặt cho bạn bè.", level: "read", fields: F.page(), run: (api, a) => api.getAliasList(opt(a.count, n), opt(a.page, n)) },
  { name: "changeFriendAlias", category: "Bạn bè", label: "Đặt tên gợi nhớ", desc: "Đặt biệt danh cho bạn bè.", level: "write", fields: [F.uid(), { key: "alias", label: "Tên gợi nhớ", kind: "text", required: true }], run: (api, a) => api.changeFriendAlias(s(a.alias), s(a.userId)) },
  { name: "removeFriendAlias", category: "Bạn bè", label: "Xóa tên gợi nhớ", desc: "Bỏ biệt danh.", level: "write", fields: [F.uid()], run: (api, a) => api.removeFriendAlias(s(a.userId)) },
  { name: "blockUser", category: "Bạn bè", label: "Chặn tin nhắn", desc: "Chặn người dùng nhắn tin cho tài khoản.", level: "danger", fields: [F.uid()], run: (api, a) => api.blockUser(s(a.userId)) },
  { name: "unblockUser", category: "Bạn bè", label: "Bỏ chặn tin nhắn", desc: "Bỏ chặn người dùng.", level: "write", fields: [F.uid()], run: (api, a) => api.unblockUser(s(a.userId)) },
  { name: "blockViewFeed", category: "Bạn bè", label: "Chặn xem nhật ký", desc: "Không cho người này xem nhật ký (bật) hoặc bỏ chặn (tắt).", level: "write", fields: [F.uid(), { key: "block", label: "Chặn xem nhật ký", kind: "bool", default: true }], run: (api, a) => api.blockViewFeed(a.block === true, s(a.userId)) },
  { name: "getRelatedFriendGroup", category: "Bạn bè", label: "Nhóm chung", desc: "Các nhóm chung với người dùng.", level: "read", fields: [F.uids("UID (nhiều)")], run: (api, a) => api.getRelatedFriendGroup(list(a.userIds)) },
  { name: "getFriendBoardList", category: "Bạn bè", label: "Bảng tin cuộc trò chuyện cá nhân", desc: "Ghi chú / ghim trong cuộc trò chuyện 1-1.", level: "read", fields: [F.uid("UID cuộc trò chuyện", "conversationId")], run: (api, a) => api.getFriendBoardList(s(a.conversationId)) },
  { name: "decryptGlobalID", category: "Bạn bè", label: "Giải mã Global ID", desc: "Đổi Global ID sang UID.", level: "read", fields: [{ key: "ids", label: "Global ID (nhiều)", kind: "list", required: true }], run: (api, a) => api.decryptGlobalID(list(a.ids)) },
  { name: "encryptGlobalID", category: "Bạn bè", label: "Mã hóa Global ID", desc: "Đổi UID sang Global ID.", level: "read", fields: [{ key: "ids", label: "UID (nhiều)", kind: "list", required: true }], run: (api, a) => api.encryptGlobalID(list(a.ids)) },

  // ======================= Gửi tin & media =======================
  {
    name: "sendSticker",
    category: "Gửi tin & media",
    label: "Gửi sticker",
    desc: "Gửi sticker (id, cateId, type lấy từ 'Tìm sticker' / 'Chi tiết sticker').",
    level: "write",
    threadKey: "threadId",
    fields: [F.thread(), F.type(), { key: "id", label: "Sticker id", kind: "number", required: true }, { key: "cateId", label: "cateId", kind: "number", required: true }, { key: "stype", label: "type", kind: "number", required: true, default: 7 }],
    run: (api, a) => api.sendSticker({ id: n(a.id), cateId: n(a.cateId), type: n(a.stype) }, s(a.threadId), tt(a.type)),
  },
  { name: "searchSticker", category: "Gửi tin & media", label: "Tìm sticker", desc: "Tìm sticker theo từ khóa (trả về thông tin để gửi).", level: "read", fields: [{ key: "keyword", label: "Từ khóa", kind: "text", required: true }, { key: "limit", label: "Số lượng", kind: "number", default: 20 }], run: (api, a) => api.searchSticker(s(a.keyword), opt(a.limit, n)) },
  { name: "getStickers", category: "Gửi tin & media", label: "ID sticker theo từ khóa", desc: "Danh sách id sticker gợi ý cho từ khóa.", level: "read", fields: [{ key: "keyword", label: "Từ khóa", kind: "text", required: true }], run: (api, a) => api.getStickers(s(a.keyword)) },
  { name: "getStickersDetail", category: "Gửi tin & media", label: "Chi tiết sticker", desc: "Thông tin chi tiết (cateId, type, ảnh) theo id.", level: "read", fields: [{ key: "ids", label: "Sticker id (nhiều)", kind: "list", required: true }], run: (api, a) => api.getStickersDetail(list(a.ids).map(Number)) },
  { name: "getStickerCategories", category: "Gửi tin & media", label: "Bộ sticker", desc: "Danh sách bộ sticker.", level: "read", fields: [], run: (api) => api.getStickerCategories() },
  { name: "getStickerCategoryDetail", category: "Gửi tin & media", label: "Sticker trong bộ", desc: "Danh sách sticker của một bộ.", level: "read", fields: [{ key: "cateId", label: "cateId", kind: "number", required: true }], run: (api, a) => api.getStickerCategoryDetail(n(a.cateId)) },
  { name: "getStickerCategoryInfo", category: "Gửi tin & media", label: "Thông tin bộ sticker", desc: "Thông tin một bộ sticker.", level: "read", fields: [{ key: "cateId", label: "cateId", kind: "number", required: true }], run: (api, a) => api.getStickerCategoryInfo(n(a.cateId)) },
  { name: "getStickerSuggestedKeywords", category: "Gửi tin & media", label: "Từ khóa sticker gợi ý", desc: "Từ khóa phổ biến để tìm sticker.", level: "read", fields: [], run: (api) => api.getStickerSuggestedKeywords() },
  { name: "getTenorStickerMapping", category: "Gửi tin & media", label: "Bảng ánh xạ Tenor", desc: "Ánh xạ sticker Tenor.", level: "read", fields: [], run: (api) => api.getTenorStickerMapping() },
  { name: "searchGiphyGif", category: "Gửi tin & media", label: "Tìm GIF (Giphy)", desc: "Tìm ảnh GIF.", level: "read", fields: [{ key: "keyword", label: "Từ khóa", kind: "text", required: true }, { key: "offset", label: "Offset", kind: "number", default: 0 }, { key: "limit", label: "Số lượng", kind: "number", default: 20 }], run: (api, a) => api.searchGiphyGif(s(a.keyword), opt(a.offset, n), opt(a.limit, n)) },
  { name: "getGiphyGifTrending", category: "Gửi tin & media", label: "GIF thịnh hành", desc: "GIF đang thịnh hành.", level: "read", fields: [{ key: "offset", label: "Offset", kind: "number", default: 0 }, { key: "limit", label: "Số lượng", kind: "number", default: 20 }], run: (api, a) => api.getGiphyGifTrending(opt(a.offset, n), opt(a.limit, n)) },
  { name: "getGiphyCategories", category: "Gửi tin & media", label: "Danh mục GIF", desc: "Danh mục Giphy.", level: "read", fields: [{ key: "offset", label: "Offset", kind: "number", default: 0 }, { key: "limit", label: "Số lượng", kind: "number", default: 20 }], run: (api, a) => api.getGiphyCategories(opt(a.offset, n), opt(a.limit, n)) },
  { name: "getGiphyGifDictionaries", category: "Gửi tin & media", label: "Từ điển GIF", desc: "Từ khóa Giphy.", level: "read", fields: [{ key: "offset", label: "Offset", kind: "number", default: 0 }, { key: "limit", label: "Số lượng", kind: "number", default: 20 }], run: (api, a) => api.getGiphyGifDictionaries(opt(a.offset, n), opt(a.limit, n)) },
  {
    name: "sendLink",
    category: "Gửi tin & media",
    label: "Gửi link (có xem trước)",
    desc: "Gửi đường link kèm thẻ xem trước.",
    level: "write",
    threadKey: "threadId",
    fields: [F.thread(), F.type(), { key: "link", label: "Link", kind: "text", required: true }, { key: "msg", label: "Lời nhắn", kind: "longtext" }, F.ttl()],
    run: (api, a) => api.sendLink({ link: s(a.link), msg: opt(a.msg, s), ttl: opt(a.ttl, n) }, s(a.threadId), tt(a.type)),
  },
  {
    name: "sendVideo",
    category: "Gửi tin & media",
    label: "Gửi video (URL)",
    desc: "Gửi video từ URL công khai (cần URL ảnh bìa).",
    level: "write",
    threadKey: "threadId",
    fields: [
      F.thread(),
      F.type(),
      { key: "videoUrl", label: "URL video (.mp4)", kind: "text", required: true },
      { key: "thumbnailUrl", label: "URL ảnh bìa", kind: "text", required: true },
      { key: "msg", label: "Lời nhắn", kind: "text" },
      { key: "duration", label: "Thời lượng (ms)", kind: "number" },
      { key: "width", label: "Rộng", kind: "number" },
      { key: "height", label: "Cao", kind: "number" },
      F.ttl(),
    ],
    run: (api, a) =>
      api.sendVideo(
        { videoUrl: s(a.videoUrl), thumbnailUrl: s(a.thumbnailUrl), msg: opt(a.msg, s), duration: opt(a.duration, n), width: opt(a.width, n), height: opt(a.height, n), ttl: opt(a.ttl, n) },
        s(a.threadId),
        tt(a.type),
      ),
  },
  { name: "sendVoice", category: "Gửi tin & media", label: "Gửi ghi âm (URL)", desc: "Gửi tin nhắn thoại từ URL file âm thanh (.aac/.m4a).", level: "write", threadKey: "threadId", fields: [F.thread(), F.type(), { key: "voiceUrl", label: "URL ghi âm", kind: "text", required: true }, F.ttl()], run: (api, a) => api.sendVoice({ voiceUrl: s(a.voiceUrl), ttl: opt(a.ttl, n) }, s(a.threadId), tt(a.type)) },
  { name: "sendCard", category: "Gửi tin & media", label: "Gửi danh thiếp", desc: "Gửi danh thiếp Zalo của một người.", level: "write", threadKey: "threadId", fields: [F.thread(), F.type(), F.uid("UID trên danh thiếp", "cardUserId"), { key: "phoneNumber", label: "Số điện thoại hiển thị", kind: "text" }, F.ttl()], run: (api, a) => api.sendCard({ userId: s(a.cardUserId), phoneNumber: opt(a.phoneNumber, s), ttl: opt(a.ttl, n) }, s(a.threadId), tt(a.type)) },
  {
    name: "sendBankCard",
    category: "Gửi tin & media",
    label: "Gửi thẻ ngân hàng",
    desc: "Gửi thông tin chuyển khoản (thẻ ngân hàng).",
    level: "write",
    threadKey: "threadId",
    fields: [F.thread(), F.type(), { key: "binBank", label: "Ngân hàng", kind: "select", numeric: true, options: BANKS, required: true }, { key: "numAccBank", label: "Số tài khoản", kind: "text", required: true }, { key: "nameAccBank", label: "Tên chủ tài khoản", kind: "text" }],
    run: (api, a) => api.sendBankCard({ binBank: n(a.binBank) as BinBankCard, numAccBank: s(a.numAccBank), nameAccBank: opt(a.nameAccBank, s) }, s(a.threadId), tt(a.type)),
  },
  {
    name: "forwardMessage",
    category: "Gửi tin & media",
    label: "Chuyển tiếp tin nhắn",
    desc: "Gửi một nội dung tới nhiều cuộc trò chuyện cùng loại.",
    level: "write",
    fields: [{ key: "message", label: "Nội dung", kind: "longtext", required: true }, { key: "threadIds", label: "ID các cuộc trò chuyện (nhiều)", kind: "list", required: true }, F.type(), F.ttl()],
    run: (api, a) => api.forwardMessage({ message: s(a.message), ttl: opt(a.ttl, n) }, list(a.threadIds), tt(a.type)),
  },
  { name: "undo", category: "Gửi tin & media", label: "Thu hồi tin đã gửi", desc: "Thu hồi tin nhắn do tài khoản gửi (msgId + cliMsgId xem trong dữ liệu tin).", level: "write", threadKey: "threadId", fields: [F.thread(), F.type(), { key: "msgId", label: "msgId", kind: "text", required: true }, { key: "cliMsgId", label: "cliMsgId", kind: "text", required: true }], run: (api, a) => api.undo({ msgId: s(a.msgId), cliMsgId: s(a.cliMsgId) }, s(a.threadId), tt(a.type)) },
  { name: "uploadAttachment", category: "Gửi tin & media", label: "Tải file lên Zalo", desc: "Tải file lên máy chủ Zalo (không gửi tin) – trả về URL/fileId.", level: "write", fields: [F.thread(), F.type(), { key: "file", label: "File", kind: "file", required: true }], run: (api, a) => api.uploadAttachment(file(a), s(a.threadId), tt(a.type)) },
  { name: "parseLink", category: "Gửi tin & media", label: "Xem trước link", desc: "Lấy tiêu đề / ảnh xem trước của một link.", level: "read", fields: [{ key: "link", label: "Link", kind: "text", required: true }], run: (api, a) => api.parseLink(s(a.link)) },
  { name: "scanURL", category: "Gửi tin & media", label: "Kiểm tra link", desc: "Zalo phân tích/kiểm tra độ an toàn của URL.", level: "read", fields: [{ key: "url", label: "URL", kind: "text", required: true }], run: (api, a) => api.scanURL(s(a.url)) },
  { name: "sendTypingEvent", category: "Gửi tin & media", label: "Hiện 'đang soạn tin'", desc: "Gửi trạng thái đang soạn tin.", level: "write", fields: [F.thread(), F.type(), { key: "destType", label: "Đích (chỉ cá nhân)", kind: "select", numeric: true, options: enumOptions(DestType as never), default: String(DestType.User) }], run: (api, a) => api.sendTypingEvent(s(a.threadId), tt(a.type), opt(a.destType, n) as DestType | undefined) },
  {
    name: "sendReport",
    category: "Gửi tin & media",
    label: "Báo cáo người dùng / nhóm",
    desc: "Gửi báo cáo vi phạm lên Zalo.",
    level: "danger",
    fields: [F.thread(), F.type(), { key: "reason", label: "Lý do", kind: "select", numeric: true, options: enumOptions(ReportReason as never), default: String(ReportReason.Annoy) }, { key: "content", label: "Nội dung (bắt buộc khi lý do Other)", kind: "longtext" }],
    run: (api, a) =>
      n(a.reason) === ReportReason.Other
        ? api.sendReport({ reason: ReportReason.Other, content: s(a.content) }, s(a.threadId), tt(a.type))
        : api.sendReport({ reason: n(a.reason) as Exclude<ReportReason, ReportReason.Other> }, s(a.threadId), tt(a.type)),
  },
  {
    name: "sendSeenEvent",
    category: "Gửi tin & media",
    label: "Đánh dấu đã xem",
    desc: "Gửi trạng thái đã xem. Dữ liệu tin (JSON mảng: msgId, cliMsgId, uidFrom, idTo, msgType, st, at, cmd, ts).",
    level: "write",
    fields: [{ key: "messages", label: "Tin (JSON)", kind: "json", required: true }, F.type()],
    run: (api, a) => api.sendSeenEvent(a.messages as never, tt(a.type)),
  },
  {
    name: "sendDeliveredEvent",
    category: "Gửi tin & media",
    label: "Đánh dấu đã nhận",
    desc: "Gửi trạng thái đã nhận (JSON mảng giống 'Đánh dấu đã xem').",
    level: "write",
    fields: [{ key: "isSeen", label: "Đồng thời đã xem", kind: "bool", default: false }, { key: "messages", label: "Tin (JSON)", kind: "json", required: true }, F.type()],
    run: (api, a) => api.sendDeliveredEvent(a.isSeen === true, a.messages as never, tt(a.type)),
  },

  // ======================= Hội thoại =======================
  { name: "getPinConversations", category: "Hội thoại", label: "Hội thoại đã ghim", desc: "Danh sách hội thoại được ghim.", level: "read", fields: [], run: (api) => api.getPinConversations() },
  { name: "setPinnedConversations", category: "Hội thoại", label: "Ghim / bỏ ghim hội thoại", desc: "Ghim hội thoại lên đầu danh sách.", level: "write", fields: [{ key: "threadIds", label: "ID hội thoại (nhiều)", kind: "list", required: true }, F.type(), { key: "pinned", label: "Ghim", kind: "bool", default: true }], run: (api, a) => api.setPinnedConversations(a.pinned === true, list(a.threadIds), tt(a.type)) },
  { name: "getMute", category: "Hội thoại", label: "Hội thoại đang tắt thông báo", desc: "Danh sách tắt thông báo.", level: "read", fields: [], run: (api) => api.getMute() },
  {
    name: "setMute",
    category: "Hội thoại",
    label: "Tắt / bật thông báo",
    desc: "Tắt thông báo hội thoại trong một khoảng thời gian.",
    level: "write",
    fields: [
      F.thread(),
      F.type(),
      { key: "action", label: "Hành động", kind: "select", numeric: true, options: enumOptions(MuteAction as never), default: String(MuteAction.MUTE) },
      { key: "duration", label: "Thời gian", kind: "select", options: enumOptions(MuteDuration as never), default: String(MuteDuration.ONE_HOUR) },
    ],
    run: (api, a) => {
      const d = s(a.duration);
      return api.setMute({ action: n(a.action) as MuteAction, duration: d === MuteDuration.UNTIL_8AM ? MuteDuration.UNTIL_8AM : (Number(d) as MuteDuration) }, s(a.threadId), tt(a.type));
    },
  },
  { name: "getHiddenConversations", category: "Hội thoại", label: "Hội thoại ẩn", desc: "Danh sách hội thoại bị ẩn.", level: "read", fields: [], run: (api) => api.getHiddenConversations() },
  { name: "setHiddenConversations", category: "Hội thoại", label: "Ẩn / hiện hội thoại", desc: "Ẩn hội thoại (cần mã PIN để xem).", level: "write", fields: [{ key: "threadIds", label: "ID hội thoại (nhiều)", kind: "list", required: true }, F.type(), { key: "hidden", label: "Ẩn", kind: "bool", default: true }], run: (api, a) => api.setHiddenConversations(a.hidden === true, list(a.threadIds), tt(a.type)) },
  { name: "updateHiddenConversPin", category: "Hội thoại", label: "Đổi mã PIN hội thoại ẩn", desc: "Đặt mã PIN 4 số.", level: "write", fields: [{ key: "pin", label: "Mã PIN (4 số)", kind: "text", required: true }], run: (api, a) => api.updateHiddenConversPin(s(a.pin)) },
  { name: "resetHiddenConversPin", category: "Hội thoại", label: "Xóa mã PIN hội thoại ẩn", desc: "Đặt lại mã PIN (hội thoại ẩn sẽ hiện lại).", level: "danger", fields: [], run: (api) => api.resetHiddenConversPin() },
  { name: "getArchivedChatList", category: "Hội thoại", label: "Hội thoại lưu trữ", desc: "Danh sách lưu trữ.", level: "read", fields: [], run: (api) => api.getArchivedChatList() },
  {
    name: "updateArchivedChatList",
    category: "Hội thoại",
    label: "Lưu trữ / bỏ lưu trữ",
    desc: "Chuyển hội thoại vào mục lưu trữ.",
    level: "write",
    fields: [F.thread(), F.type(), { key: "archived", label: "Lưu trữ", kind: "bool", default: true }],
    run: (api, a) => api.updateArchivedChatList(a.archived === true, { id: s(a.threadId), type: tt(a.type) }),
  },
  { name: "getAutoDeleteChat", category: "Hội thoại", label: "Tin tự xóa", desc: "Cài đặt tin nhắn tự xóa của các hội thoại.", level: "read", fields: [], run: (api) => api.getAutoDeleteChat() },
  { name: "updateAutoDeleteChat", category: "Hội thoại", label: "Đặt tin tự xóa", desc: "Tin nhắn mới trong hội thoại tự xóa sau thời gian chọn.", level: "write", fields: [F.thread(), F.type(), { key: "ttl", label: "Tự xóa sau", kind: "select", numeric: true, options: enumOptions(ChatTTL as never), default: String(ChatTTL.NO_DELETE) }], run: (api, a) => api.updateAutoDeleteChat(n(a.ttl) as ChatTTL, s(a.threadId), tt(a.type)) },
  { name: "getUnreadMark", category: "Hội thoại", label: "Đánh dấu chưa đọc", desc: "Danh sách hội thoại đánh dấu chưa đọc.", level: "read", fields: [], run: (api) => api.getUnreadMark() },
  { name: "addUnreadMark", category: "Hội thoại", label: "Đánh dấu chưa đọc", desc: "Đánh dấu hội thoại là chưa đọc.", level: "write", fields: [F.thread(), F.type()], run: (api, a) => api.addUnreadMark(s(a.threadId), tt(a.type)) },
  { name: "removeUnreadMark", category: "Hội thoại", label: "Bỏ đánh dấu chưa đọc", desc: "Bỏ đánh dấu chưa đọc.", level: "write", fields: [F.thread(), F.type()], run: (api, a) => api.removeUnreadMark(s(a.threadId), tt(a.type)) },
  {
    name: "deleteChat",
    category: "Hội thoại",
    label: "Xóa lịch sử hội thoại",
    desc: "Xóa toàn bộ lịch sử (phía tài khoản) đến tin cuối cùng. Cần ownerId/cliMsgId/globalMsgId của tin cuối.",
    level: "danger",
    fields: [F.thread(), F.type(), { key: "ownerId", label: "UID người gửi tin cuối", kind: "text", required: true }, { key: "cliMsgId", label: "cliMsgId tin cuối", kind: "text", required: true }, { key: "globalMsgId", label: "msgId tin cuối", kind: "text", required: true }],
    run: (api, a) => api.deleteChat({ ownerId: s(a.ownerId), cliMsgId: s(a.cliMsgId), globalMsgId: s(a.globalMsgId) }, s(a.threadId), tt(a.type)),
  },
  { name: "getLabels", category: "Hội thoại", label: "Nhãn phân loại", desc: "Nhãn (label) và hội thoại được gắn.", level: "read", fields: [], run: (api) => api.getLabels() },
  {
    name: "updateLabels",
    category: "Hội thoại",
    label: "Cập nhật nhãn phân loại",
    desc: "Ghi đè TOÀN BỘ danh sách nhãn: lấy dữ liệu từ 'Nhãn phân loại', sửa rồi dán lại kèm version.",
    level: "danger",
    fields: [{ key: "labelData", label: "labelData (JSON mảng)", kind: "json", required: true }, { key: "version", label: "version", kind: "number", required: true }],
    run: (api, a) => api.updateLabels({ labelData: a.labelData as LabelData[], version: n(a.version) }),
  },
  { name: "getCloudMessage", category: "Hội thoại", label: "Tin nhắn trên cloud (nhóm)", desc: "Tải tin nhắn cũ của nhóm từ máy chủ Zalo.", level: "read", fields: [F.group(), { key: "lastMsgId", label: "Từ msgId (để trống = mới nhất)", kind: "text" }], run: (api, a) => api.getCloudMessage(s(a.groupId), opt(a.lastMsgId, s)) },

  // ======================= Tin nhắn nhanh & trả lời tự động =======================
  { name: "getQuickMessageList", category: "Tin nhắn nhanh & trả lời tự động", label: "Tin nhắn nhanh", desc: "Danh sách tin nhắn nhanh (gõ /từ khóa trên Zalo).", level: "read", fields: [], run: (api) => api.getQuickMessageList() },
  { name: "addQuickMessage", category: "Tin nhắn nhanh & trả lời tự động", label: "Thêm tin nhắn nhanh", desc: "Tạo tin nhắn nhanh mới (có thể kèm ảnh).", level: "write", fields: [{ key: "keyword", label: "Từ khóa", kind: "text", required: true }, { key: "title", label: "Nội dung", kind: "longtext", required: true }, { key: "file", label: "Ảnh (tùy chọn)", kind: "file" }], run: (api, a) => api.addQuickMessage({ keyword: s(a.keyword), title: s(a.title), media: a.files?.[0] }) },
  { name: "updateQuickMessage", category: "Tin nhắn nhanh & trả lời tự động", label: "Sửa tin nhắn nhanh", desc: "Sửa theo itemId.", level: "write", fields: [{ key: "itemId", label: "itemId", kind: "number", required: true }, { key: "keyword", label: "Từ khóa", kind: "text", required: true }, { key: "title", label: "Nội dung", kind: "longtext", required: true }, { key: "file", label: "Ảnh (tùy chọn)", kind: "file" }], run: (api, a) => api.updateQuickMessage({ keyword: s(a.keyword), title: s(a.title), media: a.files?.[0] }, n(a.itemId)) },
  { name: "removeQuickMessage", category: "Tin nhắn nhanh & trả lời tự động", label: "Xóa tin nhắn nhanh", desc: "Xóa theo itemId.", level: "write", fields: [{ key: "itemIds", label: "itemId (nhiều)", kind: "list", required: true }], run: (api, a) => api.removeQuickMessage(list(a.itemIds).map(Number)) },
  { name: "getAutoReplyList", category: "Tin nhắn nhanh & trả lời tự động", label: "Trả lời tự động (Zalo)", desc: "Trả lời tự động có sẵn của Zalo (độc lập với BOT AI của hệ thống).", level: "read", fields: [], run: (api) => api.getAutoReplyList() },
  {
    name: "createAutoReply",
    category: "Tin nhắn nhanh & trả lời tự động",
    label: "Tạo trả lời tự động (Zalo)",
    desc: "Zalo tự trả lời trong khung giờ (tính năng của Zalo, không qua BOT AI).",
    level: "write",
    fields: [
      { key: "content", label: "Nội dung", kind: "longtext", required: true },
      { key: "isEnable", label: "Bật", kind: "bool", default: true },
      { key: "startTime", label: "Bắt đầu", kind: "datetime", required: true },
      { key: "endTime", label: "Kết thúc", kind: "datetime", required: true },
      { key: "scope", label: "Áp dụng cho", kind: "select", numeric: true, options: enumOptions(AutoReplyScope as never), default: String(AutoReplyScope.Everyone) },
      { key: "uids", label: "UID (khi chọn bạn cụ thể / trừ)", kind: "list" },
    ],
    run: (api, a) => api.createAutoReply({ content: s(a.content), isEnable: a.isEnable === true, startTime: n(a.startTime), endTime: n(a.endTime), scope: n(a.scope) as AutoReplyScope, uids: list(a.uids) }),
  },
  {
    name: "updateAutoReply",
    category: "Tin nhắn nhanh & trả lời tự động",
    label: "Sửa trả lời tự động (Zalo)",
    desc: "Sửa theo id.",
    level: "write",
    fields: [
      { key: "id", label: "id", kind: "number", required: true },
      { key: "content", label: "Nội dung", kind: "longtext", required: true },
      { key: "isEnable", label: "Bật", kind: "bool", default: true },
      { key: "startTime", label: "Bắt đầu", kind: "datetime", required: true },
      { key: "endTime", label: "Kết thúc", kind: "datetime", required: true },
      { key: "scope", label: "Áp dụng cho", kind: "select", numeric: true, options: enumOptions(AutoReplyScope as never), default: String(AutoReplyScope.Everyone) },
      { key: "uids", label: "UID", kind: "list" },
    ],
    run: (api, a) => api.updateAutoReply({ id: n(a.id), content: s(a.content), isEnable: a.isEnable === true, startTime: n(a.startTime), endTime: n(a.endTime), scope: n(a.scope) as AutoReplyScope, uids: list(a.uids) }),
  },
  { name: "deleteAutoReply", category: "Tin nhắn nhanh & trả lời tự động", label: "Xóa trả lời tự động (Zalo)", desc: "Xóa theo id.", level: "write", fields: [{ key: "id", label: "id", kind: "number", required: true }], run: (api, a) => api.deleteAutoReply(n(a.id)) },

  // ======================= Nhóm (bổ sung) =======================
  { name: "createGroup", category: "Nhóm", label: "Tạo nhóm", desc: "Tạo nhóm mới với các thành viên.", level: "write", fields: [{ key: "name", label: "Tên nhóm", kind: "text" }, F.uids("UID thành viên (nhiều)", "members"), { key: "file", label: "Ảnh nhóm (tùy chọn)", kind: "file" }], run: (api, a) => api.createGroup({ name: opt(a.name, s), members: list(a.members), avatarSource: a.files?.[0] }) },
  { name: "getGroupInfo", category: "Nhóm", label: "Thông tin nhóm", desc: "Dữ liệu gốc của nhóm.", level: "read", fields: [{ key: "groupIds", label: "ID nhóm (nhiều)", kind: "list", required: true }], run: (api, a) => api.getGroupInfo(list(a.groupIds)) },
  { name: "getExtraGroupInfo", category: "Nhóm", label: "Thông tin nhóm mở rộng", desc: "Thông tin bổ sung.", level: "read", fields: [{ key: "groupIds", label: "ID nhóm (nhiều)", kind: "list", required: true }], run: (api, a) => api.getExtraGroupInfo(list(a.groupIds)) },
  { name: "getGroupChatHistory", category: "Nhóm", label: "Lịch sử chat nhóm", desc: "Tin nhắn gần đây của nhóm từ máy chủ.", level: "read", fields: [F.group(), { key: "count", label: "Số tin", kind: "number", default: 50 }], run: (api, a) => api.getGroupChatHistory(s(a.groupId), opt(a.count, n)) },
  { name: "inviteUserToGroups", category: "Nhóm", label: "Mời vào nhiều nhóm", desc: "Mời một người vào nhiều nhóm cùng lúc.", level: "write", fields: [F.uid(), { key: "groupIds", label: "ID nhóm (nhiều)", kind: "list", required: true }], run: (api, a) => api.inviteUserToGroups(s(a.userId), list(a.groupIds)) },
  { name: "getGroupLinkInfo", category: "Nhóm", label: "Xem nhóm qua link", desc: "Thông tin nhóm từ link mời.", level: "read", fields: [{ key: "link", label: "Link nhóm (zalo.me/g/...)", kind: "text", required: true }, { key: "memberPage", label: "Trang thành viên", kind: "number", default: 1 }], run: (api, a) => api.getGroupLinkInfo({ link: s(a.link), memberPage: opt(a.memberPage, n) }) },
  { name: "joinGroupLink", category: "Nhóm", label: "Vào nhóm qua link", desc: "Tài khoản tham gia nhóm bằng link mời.", level: "write", fields: [{ key: "link", label: "Link nhóm", kind: "text", required: true }], run: (api, a) => api.joinGroupLink(s(a.link)) },
  { name: "getGroupInviteBoxList", category: "Nhóm", label: "Lời mời vào nhóm", desc: "Danh sách lời mời vào nhóm đang chờ.", level: "read", fields: [], run: (api) => api.getGroupInviteBoxList() },
  { name: "getGroupInviteBoxInfo", category: "Nhóm", label: "Chi tiết lời mời vào nhóm", desc: "Thông tin nhóm trong lời mời.", level: "read", fields: [F.group()], run: (api, a) => api.getGroupInviteBoxInfo({ groupId: s(a.groupId) }) },
  { name: "joinGroupInviteBox", category: "Nhóm", label: "Chấp nhận lời mời vào nhóm", desc: "Tham gia nhóm từ lời mời.", level: "write", fields: [F.group()], run: (api, a) => api.joinGroupInviteBox(s(a.groupId)) },
  { name: "deleteGroupInviteBox", category: "Nhóm", label: "Từ chối lời mời vào nhóm", desc: "Xóa lời mời (có thể chặn mời lại).", level: "write", fields: [{ key: "groupIds", label: "ID nhóm (nhiều)", kind: "list", required: true }, { key: "block", label: "Chặn mời lại", kind: "bool", default: false }], run: (api, a) => api.deleteGroupInviteBox(list(a.groupIds), a.block === true) },
  { name: "leaveGroup", category: "Nhóm", label: "Rời nhóm", desc: "Tài khoản rời khỏi nhóm.", level: "danger", fields: [F.group(), { key: "silent", label: "Rời im lặng", kind: "bool", default: false }], run: (api, a) => api.leaveGroup(s(a.groupId), a.silent === true) },
  { name: "disperseGroup", category: "Nhóm", label: "Giải tán nhóm", desc: "XÓA VĨNH VIỄN nhóm (chỉ trưởng nhóm). Không thể hoàn tác.", level: "danger", fields: [F.group()], run: (api, a) => api.disperseGroup(s(a.groupId)) },
  { name: "upgradeGroupToCommunity", category: "Nhóm", label: "Nâng cấp thành Cộng đồng", desc: "Chuyển nhóm thành Cộng đồng. Không thể hoàn tác.", level: "danger", fields: [F.group()], run: (api, a) => api.upgradeGroupToCommunity(s(a.groupId)) },
  { name: "getPollDetail", category: "Nhóm", label: "Chi tiết bình chọn", desc: "Kết quả bình chọn.", level: "read", fields: [{ key: "pollId", label: "pollId", kind: "number", required: true }], run: (api, a) => api.getPollDetail(n(a.pollId)) },
  { name: "votePoll", category: "Nhóm", label: "Bỏ phiếu", desc: "Tài khoản bỏ phiếu cho lựa chọn.", level: "write", fields: [{ key: "pollId", label: "pollId", kind: "number", required: true }, { key: "optionIds", label: "optionId (nhiều)", kind: "list", required: true }], run: (api, a) => api.votePoll(n(a.pollId), list(a.optionIds).map(Number)) },
  {
    name: "addPollOptions",
    category: "Nhóm",
    label: "Thêm lựa chọn bình chọn",
    desc: "Thêm lựa chọn mới (bình chọn cho phép thêm).",
    level: "write",
    fields: [{ key: "pollId", label: "pollId", kind: "number", required: true }, { key: "options", label: "Lựa chọn mới (nhiều)", kind: "list", required: true }, { key: "voted", label: "Bỏ phiếu luôn cho lựa chọn mới", kind: "bool", default: false }, { key: "votedOptionIds", label: "Giữ phiếu cho optionId (nhiều)", kind: "list" }],
    run: (api, a) => api.addPollOptions({ pollId: n(a.pollId), options: list(a.options).map((content) => ({ content, voted: a.voted === true })), votedOptionIds: list(a.votedOptionIds).map(Number) }),
  },
  { name: "sharePoll", category: "Nhóm", label: "Chia sẻ bình chọn", desc: "Gửi lại bình chọn vào nhóm.", level: "write", fields: [{ key: "pollId", label: "pollId", kind: "number", required: true }], run: (api, a) => api.sharePoll(n(a.pollId)) },
  { name: "getReminder", category: "Nhóm", label: "Chi tiết nhắc hẹn", desc: "Thông tin nhắc hẹn.", level: "read", fields: [{ key: "reminderId", label: "reminderId", kind: "text", required: true }], run: (api, a) => api.getReminder(s(a.reminderId)) },
  { name: "getReminderResponses", category: "Nhóm", label: "Ai tham gia nhắc hẹn", desc: "Danh sách đồng ý / từ chối.", level: "read", fields: [{ key: "reminderId", label: "reminderId", kind: "text", required: true }], run: (api, a) => api.getReminderResponses(s(a.reminderId)) },
  {
    name: "editReminder",
    category: "Nhóm",
    label: "Sửa nhắc hẹn",
    desc: "Sửa nhắc hẹn (topicId = id nhắc hẹn).",
    level: "write",
    fields: [F.thread(), F.type(), { key: "topicId", label: "topicId", kind: "text", required: true }, { key: "title", label: "Tiêu đề", kind: "text", required: true }, { key: "startTime", label: "Thời gian", kind: "datetime" }, { key: "repeat", label: "Lặp", kind: "select", numeric: true, options: enumOptions(ReminderRepeatMode as never), default: String(ReminderRepeatMode.None) }, { key: "emoji", label: "Emoji", kind: "text" }],
    run: (api, a) => api.editReminder({ topicId: s(a.topicId), title: s(a.title), startTime: opt(a.startTime, n), repeat: opt(a.repeat, n) as ReminderRepeatMode | undefined, emoji: opt(a.emoji, s) }, s(a.threadId), tt(a.type)),
  },
  {
    name: "createReminder",
    category: "Nhóm",
    label: "Nhắc hẹn cá nhân / nhóm",
    desc: "Tạo nhắc hẹn trong cuộc trò chuyện cá nhân hoặc nhóm.",
    level: "write",
    fields: [F.thread(), F.type(), { key: "title", label: "Tiêu đề", kind: "text", required: true }, { key: "startTime", label: "Thời gian", kind: "datetime", required: true }, { key: "repeat", label: "Lặp", kind: "select", numeric: true, options: enumOptions(ReminderRepeatMode as never), default: String(ReminderRepeatMode.None) }, { key: "emoji", label: "Emoji", kind: "text" }],
    run: (api, a) => api.createReminder({ title: s(a.title), startTime: n(a.startTime), repeat: n(a.repeat) as ReminderRepeatMode, emoji: opt(a.emoji, s) }, s(a.threadId), tt(a.type)),
  },

  // ======================= Zalo Business: catalog & ngân hàng =======================
  { name: "registerCatalog", category: "Business & ngân hàng", label: "Bật/tắt Catalog", desc: "Đăng ký tính năng catalog sản phẩm (Zalo Business).", level: "write", fields: [{ key: "enable", label: "Bật", kind: "bool", default: true }], run: (api, a) => api.registerCatalog(a.enable === true) },
  { name: "getCatalogList", category: "Business & ngân hàng", label: "Danh mục sản phẩm", desc: "Danh sách catalog.", level: "read", fields: [{ key: "limit", label: "Số lượng", kind: "number", default: 20 }, { key: "page", label: "Trang", kind: "number", default: 0 }], run: (api, a) => api.getCatalogList({ limit: opt(a.limit, n), page: opt(a.page, n) }) },
  { name: "createCatalog", category: "Business & ngân hàng", label: "Tạo danh mục", desc: "Tạo catalog mới.", level: "write", fields: [{ key: "name", label: "Tên danh mục", kind: "text", required: true }], run: (api, a) => api.createCatalog(s(a.name)) },
  { name: "updateCatalog", category: "Business & ngân hàng", label: "Đổi tên danh mục", desc: "Sửa catalog.", level: "write", fields: [{ key: "catalogId", label: "catalogId", kind: "text", required: true }, { key: "catalogName", label: "Tên mới", kind: "text", required: true }], run: (api, a) => api.updateCatalog({ catalogId: s(a.catalogId), catalogName: s(a.catalogName) }) },
  { name: "deleteCatalog", category: "Business & ngân hàng", label: "Xóa danh mục", desc: "Xóa catalog và sản phẩm bên trong.", level: "danger", fields: [{ key: "catalogId", label: "catalogId", kind: "text", required: true }], run: (api, a) => api.deleteCatalog(s(a.catalogId)) },
  { name: "getProductCatalogList", category: "Business & ngân hàng", label: "Sản phẩm trong danh mục", desc: "Danh sách sản phẩm.", level: "read", fields: [{ key: "catalogId", label: "catalogId", kind: "text", required: true }, { key: "limit", label: "Số lượng", kind: "number", default: 50 }, { key: "page", label: "Trang", kind: "number", default: 0 }], run: (api, a) => api.getProductCatalogList({ catalogId: s(a.catalogId), limit: opt(a.limit, n), page: opt(a.page, n) }) },
  {
    name: "createProductCatalog",
    category: "Business & ngân hàng",
    label: "Thêm sản phẩm",
    desc: "Thêm sản phẩm vào danh mục (ảnh tùy chọn).",
    level: "write",
    fields: [{ key: "catalogId", label: "catalogId", kind: "text", required: true }, { key: "productName", label: "Tên sản phẩm", kind: "text", required: true }, { key: "price", label: "Giá", kind: "text", required: true }, { key: "description", label: "Mô tả", kind: "longtext", required: true }, { key: "file", label: "Ảnh sản phẩm", kind: "file" }],
    run: (api, a) => api.createProductCatalog({ catalogId: s(a.catalogId), productName: s(a.productName), price: s(a.price), description: s(a.description), files: a.files?.length ? a.files : undefined }),
  },
  {
    name: "updateProductCatalog",
    category: "Business & ngân hàng",
    label: "Sửa sản phẩm",
    desc: "Sửa sản phẩm (createTime lấy từ danh sách sản phẩm).",
    level: "write",
    fields: [{ key: "catalogId", label: "catalogId", kind: "text", required: true }, { key: "productId", label: "productId", kind: "text", required: true }, { key: "productName", label: "Tên sản phẩm", kind: "text", required: true }, { key: "price", label: "Giá", kind: "text", required: true }, { key: "description", label: "Mô tả", kind: "longtext", required: true }, { key: "createTime", label: "createTime", kind: "number", required: true }, { key: "file", label: "Ảnh mới", kind: "file" }],
    run: (api, a) => api.updateProductCatalog({ catalogId: s(a.catalogId), productId: s(a.productId), productName: s(a.productName), price: s(a.price), description: s(a.description), createTime: n(a.createTime), files: a.files?.length ? a.files : undefined }),
  },
  { name: "deleteProductCatalog", category: "Business & ngân hàng", label: "Xóa sản phẩm", desc: "Xóa sản phẩm khỏi danh mục.", level: "danger", fields: [{ key: "catalogId", label: "catalogId", kind: "text", required: true }, { key: "productIds", label: "productId (nhiều)", kind: "list", required: true }], run: (api, a) => api.deleteProductCatalog({ catalogId: s(a.catalogId), productIds: list(a.productIds) }) },
  { name: "uploadProductPhoto", category: "Business & ngân hàng", label: "Tải ảnh sản phẩm", desc: "Tải ảnh lên để dùng cho sản phẩm.", level: "write", fields: [{ key: "file", label: "Ảnh", kind: "file", required: true }], run: (api, a) => api.uploadProductPhoto({ file: file(a) }) },
  { name: "getListBank", category: "Business & ngân hàng", label: "Ngân hàng hỗ trợ", desc: "Danh sách ngân hàng Zalo hỗ trợ.", level: "read", fields: [], run: (api) => api.getListBank() },
  { name: "getListBankAccount", category: "Business & ngân hàng", label: "Tài khoản ngân hàng đã lưu", desc: "Tài khoản ngân hàng gắn với Zalo.", level: "read", fields: [{ key: "page", label: "Trang", kind: "number", default: 1 }, { key: "limit", label: "Số lượng", kind: "number", default: 20 }], run: (api, a) => api.getListBankAccount(opt(a.page, n), opt(a.limit, n)) },
  { name: "createBankAccount", category: "Business & ngân hàng", label: "Thêm tài khoản ngân hàng", desc: "Lưu tài khoản ngân hàng vào Zalo.", level: "write", fields: [{ key: "binBank", label: "Ngân hàng", kind: "select", numeric: true, options: BANKS, required: true }, { key: "numAccBank", label: "Số tài khoản", kind: "text", required: true }, { key: "nameAccBank", label: "Tên chủ tài khoản", kind: "text", required: true }], run: (api, a) => api.createBankAccount({ binBank: n(a.binBank) as BinBankCard, numAccBank: s(a.numAccBank), nameAccBank: s(a.nameAccBank) }) },
  { name: "updateBankAccount", category: "Business & ngân hàng", label: "Sửa tài khoản ngân hàng", desc: "Sửa theo accountId.", level: "write", fields: [{ key: "accountId", label: "accountId", kind: "number", required: true }, { key: "binBank", label: "Ngân hàng", kind: "select", numeric: true, options: BANKS, required: true }, { key: "numAccBank", label: "Số tài khoản", kind: "text", required: true }, { key: "nameAccBank", label: "Tên chủ tài khoản", kind: "text", required: true }], run: (api, a) => api.updateBankAccount({ accountId: n(a.accountId), binBank: n(a.binBank) as BinBankCard, numAccBank: s(a.numAccBank), nameAccBank: s(a.nameAccBank) }) },
  { name: "deleteBankAccount", category: "Business & ngân hàng", label: "Xóa tài khoản ngân hàng", desc: "Xóa theo accountId.", level: "danger", fields: [{ key: "accountId", label: "accountId", kind: "number", required: true }, { key: "isDefault", label: "Là tài khoản mặc định", kind: "bool", default: false }], run: (api, a) => api.deleteBankAccount({ accountId: n(a.accountId), isDefault: a.isDefault === true }) },
];

/** API không phơi ra Dashboard (và lý do) */
export const TOOLKIT_EXCLUDED: Record<string, string> = {
  login: "Quản lý tự động ở trang Tài khoản Zalo",
  loginQR: "Dùng nút Đăng nhập QR ở trang Tài khoản Zalo",
  listen: "Listener realtime chạy nền",
  logout: "Dùng nút Đăng xuất / Xóa ở trang Tài khoản Zalo",
  getContext: "Chứa cookie/imei – không bao giờ trả về trình duyệt",
  getCookie: "Chứa cookie phiên – không bao giờ trả về trình duyệt",
  custom: "Gọi endpoint Zalo tùy ý – không an toàn để phơi ra",
  syncMessages: "Đồng bộ nội bộ dùng callback – hệ thống tự đồng bộ qua listener",
  lostFocus: "Sự kiện nội bộ của client web",
};

export const toolkitByName = new Map(TOOLKIT.map((t) => [t.name, t]));

/** Chuyển giá trị form (chuỗi) sang đúng kiểu theo định nghĩa field */
export function coerceArgs(def: ToolkitApi, raw: Record<string, unknown>): Args {
  const out: Args = {};
  for (const f of def.fields) {
    if (f.kind === "file") continue;
    let v = raw[f.key];
    if (v === undefined || v === null || v === "") v = f.default;
    if ((v === undefined || v === "") && f.required) throw new Error(`Thiếu "${f.label}"`);
    if (v === undefined || v === "") continue;
    switch (f.kind) {
      case "number":
        if (Number.isNaN(Number(v))) throw new Error(`"${f.label}" phải là số`);
        out[f.key] = Number(v);
        break;
      case "bool":
        out[f.key] = v === true || v === "true" || v === "1" || v === 1;
        break;
      case "datetime": {
        const t = typeof v === "number" ? v : Date.parse(String(v));
        if (Number.isNaN(t)) throw new Error(`"${f.label}" không phải thời gian hợp lệ`);
        out[f.key] = t;
        break;
      }
      case "json":
        try {
          out[f.key] = typeof v === "string" ? JSON.parse(v) : v;
        } catch {
          throw new Error(`"${f.label}" không phải JSON hợp lệ`);
        }
        break;
      case "list":
        out[f.key] = list(v);
        if (f.required && !(out[f.key] as string[]).length) throw new Error(`Thiếu "${f.label}"`);
        break;
      case "select":
        if (f.options && !f.options.some((o) => o.value === String(v))) throw new Error(`"${f.label}" không hợp lệ`);
        out[f.key] = String(v);
        break;
      default:
        out[f.key] = String(v);
    }
  }
  return out;
}
