import { PageHeader } from "@/components/ui";
import { ThreadTable } from "./BotControlPage";

/** Nhóm chat: danh sách nhóm đã đồng bộ (getAllGroups + getGroupInfo) kèm điều khiển BOT từng nhóm */
export default function GroupsPage() {
  return (
    <div className="p-4 lg:p-6">
      <PageHeader
        title="Nhóm chat"
        description="Nhóm Zalo mà tài khoản đang tham gia. BOT chỉ hoạt động trong nhóm được bật. Sự kiện hệ thống (thành viên vào/rời nhóm) không được BOT phản hồi."
      />
      <ThreadTable threadType="GROUP" />
    </div>
  );
}
