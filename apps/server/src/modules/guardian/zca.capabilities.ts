/**
 * Báo cáo mức độ tích hợp zca-js – đọc THẬT danh sách API từ node_modules/zca-js/dist/apis/*.d.ts
 * (không liệt kê API giả). USED = đang được source gọi; NOTE = lý do chưa tích hợp / giới hạn.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { TOOLKIT, TOOLKIT_EXCLUDED } from "../zalo/zca.toolkit.js";

export const ZCA_USED: Record<string, string> = {
  login: "Đăng nhập bằng phiên đã lưu (Tài khoản Zalo)",
  loginQR: "Đăng nhập QR (Tài khoản Zalo)",
  listen: "Listener realtime: message, old_messages, undo, reaction, group_event",
  getContext: "Lưu phiên (cookie/imei mã hóa)",
  fetchAccountInfo: "Tên & ảnh tài khoản",
  getAllFriends: "Đồng bộ danh bạ",
  getAllGroups: "Đồng bộ nhóm",
  getGroupInfo: "Đồng bộ nhóm, Group Guardian (quyền, thành viên, cài đặt)",
  getGroupMembersInfo: "Group Guardian: hồ sơ thành viên",
  getUserInfo: "Tên người gửi",
  sendMessage: "Gửi tin (chat, AI, tự động hóa, Guardian: tag/@All, cảnh cáo, chào mừng)",
  addReaction: "Thả cảm xúc (thủ công + tự động ⚡)",
  deleteMessage: "Group Guardian: xóa tin vi phạm",
  removeUserFromGroup: "Group Guardian: kick",
  addUserToGroup: "Group Guardian: thêm thành viên",
  addGroupBlockedMember: "Group Guardian: ban",
  removeGroupBlockedMember: "Group Guardian: unban",
  getGroupBlockedMember: "Group Guardian: danh sách bị chặn",
  addGroupDeputy: "Group Guardian: thêm phó nhóm",
  removeGroupDeputy: "Group Guardian: gỡ phó nhóm",
  changeGroupOwner: "Group Guardian: chuyển trưởng nhóm",
  getPendingGroupMembers: "Group Guardian: danh sách chờ duyệt",
  reviewPendingMemberRequest: "Group Guardian: duyệt / từ chối thành viên",
  updateGroupSettings: "Group Guardian: quyền thành viên, khóa/mở chat",
  getGroupLinkDetail: "Group Guardian: xem link nhóm",
  enableGroupLink: "Group Guardian: tạo link mới",
  disableGroupLink: "Group Guardian: tắt link",
  changeGroupName: "Group Guardian: đổi tên / khôi phục tên nhóm",
  changeGroupAvatar: "Group Guardian: khôi phục ảnh nhóm",
  getListBoard: "Group Guardian: bảng tin (ghi chú, bình chọn, tin ghim)",
  createNote: "Group Guardian: tạo ghi chú (có ghim)",
  editNote: "Group Guardian: sửa / ghim / bỏ ghim ghi chú",
  createPoll: "Group Guardian: tạo bình chọn",
  lockPoll: "Group Guardian: khóa bình chọn",
  getListReminder: "Group Guardian: danh sách nhắc hẹn",
  createReminder: "Group Guardian: tạo nhắc hẹn",
  removeReminder: "Group Guardian: xóa nhắc hẹn",
};

/** Ghi chú cho API chưa tích hợp (theo nhóm chức năng) */
export const ZCA_NOTES: Record<string, string> = {
  disperseGroup: "Giải tán nhóm – không tích hợp có chủ đích (không thể hoàn tác)",
  leaveGroup: "Rời nhóm – chưa tích hợp (dễ thao tác nhầm)",
  createGroup: "Tạo nhóm – ngoài phạm vi Group Guardian",
  upgradeGroupToCommunity: "Nâng cấp cộng đồng – không thể hoàn tác, chưa tích hợp",
  getGroupChatHistory: "Lịch sử chat nhóm từ server – chưa tích hợp",
  addPollOptions: "Thêm lựa chọn bình chọn – chưa có UI",
  votePoll: "Bỏ phiếu thay tài khoản – chưa tích hợp",
  getPollDetail: "Chi tiết bình chọn – dữ liệu đã có trong getListBoard",
  sharePoll: "Chia sẻ bình chọn – chưa tích hợp",
  editReminder: "Sửa nhắc hẹn – chưa có UI (xóa + tạo lại)",
  getReminder: "Chi tiết nhắc hẹn – dữ liệu đã có trong getListReminder",
  getReminderResponses: "Danh sách tham gia nhắc hẹn – chưa tích hợp",
  inviteUserToGroups: "Mời vào nhiều nhóm – chưa tích hợp",
  getGroupLinkInfo: "Xem nhóm qua link – chưa tích hợp",
  joinGroupLink: "Tham gia nhóm qua link – chưa tích hợp",
  getExtraGroupInfo: "Thông tin nhóm mở rộng – chưa tích hợp",
  blockUser: "Chặn người dùng (cá nhân) – chưa tích hợp",
  unblockUser: "Bỏ chặn người dùng (cá nhân) – chưa tích hợp",
  forwardMessage: "Chuyển tiếp tin – chưa tích hợp",
  undo: "Thu hồi tin đã gửi – chưa tích hợp",
  sendSticker: "Gửi sticker – chưa tích hợp",
  sendVoice: "Gửi ghi âm – chưa tích hợp",
  sendVideo: "Gửi video qua URL – chưa tích hợp (gửi file đính kèm đã có)",
  sendLink: "Gửi link preview – chưa tích hợp",
  sendCard: "Gửi danh thiếp – chưa tích hợp",
  createAutoReply: "Trả lời tự động của Zalo Business – hệ thống dùng Tự động hóa riêng",
};

const require = createRequire(import.meta.url);

export async function zcaCapabilities() {
  // package "exports" chỉ có "." => dò ngược từ entry chính lên thư mục gốc của gói
  let root = path.dirname(require.resolve("zca-js"));
  while (!(await fs.stat(path.join(root, "package.json")).catch(() => null)) && path.dirname(root) !== root) root = path.dirname(root);
  const pkg = path.join(root, "package.json");
  const dir = path.join(root, "dist", "apis");
  const version = (JSON.parse(await fs.readFile(pkg, "utf8")) as { version: string }).version;
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".d.ts")).map((f) => f.replace(/\.d\.ts$/, ""));
  const all = files.sort();
  const toolkit = new Map(TOOLKIT.map((t) => [t.name, `Zalo Toolkit › ${t.category} › ${t.label}`]));
  const usage = (a: string) => [ZCA_USED[a], toolkit.get(a)].filter(Boolean).join(" · ");
  const used = all.filter((a) => ZCA_USED[a] || toolkit.has(a)).map((a) => ({ api: a, usage: usage(a) }));
  const unused = all.filter((a) => !ZCA_USED[a] && !toolkit.has(a)).map((a) => ({ api: a, note: TOOLKIT_EXCLUDED[a] ?? ZCA_NOTES[a] ?? "Chưa tích hợp" }));
  return { version, total: all.length, usedCount: used.length, used, unused };
}
