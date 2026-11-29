import type React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronRight, Circle, XCircle } from "lucide-react";
import type { BotStatusDTO } from "@qza/shared";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui";
import { useAccounts } from "@/components/AccountBadge";
import { api } from "@/services/api";
import { cn } from "@/lib/utils";

/** Trang hướng dẫn cấu hình – checklist theo trạng thái thật + hướng dẫn từng chức năng */
export default function HelpPage() {
  const accounts = useAccounts();
  const providers = useQuery({ queryKey: ["ai", "providers"], queryFn: () => api.get<{ items: { enabled: boolean; type: string; name: string }[] }>("/api/ai/providers") });
  const bot = useQuery({ queryKey: ["bot", "status"], queryFn: () => api.get<BotStatusDTO>("/api/bot/status") });
  const accs = accounts.data?.items ?? [];
  const online = accs.filter((a) => a.state === "ONLINE");
  const gemini = (providers.data?.items ?? []).filter((p) => p.enabled);
  const steps: { ok: boolean | null; title: string; detail: string; to: string; action: string }[] = [
    {
      ok: accounts.isLoading ? null : accs.length > 0 && online.length > 0,
      title: "1. Đăng nhập tài khoản Zalo",
      detail: accs.length ? `${online.length}/${accs.length} tài khoản đang online.` : "Chưa có tài khoản nào.",
      to: "/accounts",
      action: "Tài khoản Zalo → Thêm tài khoản → Đăng nhập QR → quét bằng Zalo trên điện thoại → bấm Đăng nhập trên điện thoại.",
    },
    {
      ok: providers.isLoading ? null : gemini.length > 0,
      title: "2. Kết nối AI (Google Gemini)",
      detail: gemini.length ? `Đang bật: ${gemini.map((p) => p.name).join(", ")}` : "Chưa có provider AI đang bật.",
      to: "/ai-settings",
      action: "Lấy API key tại aistudio.google.com/apikey → Cài đặt AI → Thêm provider → Google Gemini → dán key → Test. Hoặc đặt GEMINI_API_KEY trong .env rồi khởi động lại.",
    },
    {
      ok: bot.isLoading ? null : !!bot.data?.masterEnabled,
      title: "3. Bật MASTER BOT",
      detail: bot.data?.masterEnabled ? "MASTER BOT đang BẬT." : "MASTER BOT đang TẮT – không có phản hồi tự động nào.",
      to: "/bot",
      action: "Công tắc MASTER BOT ở góc dưới thanh bên trái. Emergency Stop tắt ngay mọi BOT (AI, tự động hóa, Guardian).",
    },
    {
      ok: null,
      title: "4. Bật BOT cho từng cuộc trò chuyện",
      detail: "Mặc định mọi cuộc trò chuyện TẮT – BOT không trả lời ai cho đến khi bạn bật.",
      to: "/bot",
      action: "BOT Control → Đồng bộ → chọn nhóm / người → bật và chọn chế độ (AUTO, MENTION, KEYWORD, APPROVAL, SUGGEST). Hoặc bật ngay trên đầu khung chat ở trang Tin nhắn.",
    },
  ];
  return (
    <div className="space-y-5 p-4 lg:p-6">
      <PageHeader title="Hướng dẫn cấu hình" description="Làm lần lượt các bước bên dưới. Trạng thái ✓/✗ được kiểm tra trực tiếp từ hệ thống." />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bắt đầu nhanh</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {steps.map((s) => (
            <Link key={s.title} to={s.to} className="flex items-start gap-3 rounded-lg border p-3 hover:bg-accent/40">
              {s.ok === null ? <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" /> : s.ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.title}</p>
                <p className={cn("text-xs", s.ok === false ? "text-destructive" : "text-muted-foreground")}>{s.detail}</p>
                <p className="mt-1 text-xs">{s.action}</p>
              </div>
              <ChevronRight className="mt-1 size-4 text-muted-foreground" />
            </Link>
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Guide
          title="Chế độ phản hồi của BOT"
          to="/bot"
          items={[
            ["AUTO", "Tự trả lời mọi tin nhắn (theo giới hạn trong Cài đặt AI, 0 = không giới hạn)."],
            ["MENTION", "Chỉ trả lời khi được @tag tài khoản. Hợp với nhóm đông."],
            ["KEYWORD", "Chỉ trả lời khi tin chứa từ khóa bạn đặt."],
            ["APPROVAL", "AI soạn sẵn, chờ bạn duyệt ở 'Phản hồi chờ duyệt' rồi mới gửi."],
            ["SUGGEST", "Không gửi – chỉ hiện gợi ý trong khung chat để bạn bấm gửi."],
            ["Lệnh nhóm", "/ai <câu hỏi>, /ask, /summary, /help. /ai pause | resume chỉ trưởng/phó nhóm."],
            ["Tag", "Trong nhóm, câu trả lời của BOT bắt đầu bằng @Tên người hỏi để biết đang trả lời ai."],
            ["HUMAN TAKEOVER", "Bạn tự nhắn (điện thoại, PC hoặc dashboard) => BOT tạm dừng ở cuộc trò chuyện đó (mặc định 30 giây, đổi ở BOT Control)."],
          ]}
        />
        <Guide
          title="AI Persona & Knowledge Base"
          to="/personas"
          items={[
            ["Persona", "Tính cách, giọng văn, quy tắc trả lời. Gán cho tài khoản (Tài khoản Zalo) hoặc từng cuộc trò chuyện."],
            ["Knowledge Base", "Tải tài liệu (PDF, TXT...) – AI tra cứu khi trả lời, có ghi nguồn."],
            ["AI Memory", "AI ghi nhớ thông tin khách theo từng cuộc trò chuyện, không lẫn giữa các khách."],
            ["AI Assistant", "Hỏi thử AI với cấu hình hiện tại trước khi bật cho khách."],
          ]}
        />
        <Guide
          title="Tự động hóa"
          to="/automation"
          items={[
            ["Kích hoạt", "Tin nhắn mới, từ khóa, liên hệ cụ thể, tin trong nhóm, ngoài giờ làm việc, cần hỗ trợ."],
            ["Hành động", "Trả lời mẫu, AI trả lời, đưa vào hàng duyệt, gắn tag, ghi chú, báo quản trị viên, đổi chế độ BOT, tạm dừng BOT, thả cảm xúc (⚡ sấm sét...)."],
            ["Cooldown", "Sau khi chạy ở một cuộc trò chuyện, quy tắc nghỉ N phút ở cuộc đó. 0 = chạy mọi tin (VD thả ⚡ mọi tin)."],
            ["Lưu ý", "Mọi hành động gửi đi vẫn phải được BOT cho phép ở cuộc trò chuyện đó."],
          ]}
        />
        <Guide
          title="Group Guardian (quản trị nhóm)"
          to="/guardian"
          items={[
            ["Điều kiện", "Tài khoản BOT phải là trưởng hoặc phó nhóm để xóa tin, kick, ban, duyệt, đổi cài đặt."],
            ["Bật", "Chọn nhóm → bật công tắc Group Guardian → chọn chế độ cho từng chức năng → Lưu."],
            ["THỦ CÔNG", "Chỉ phát hiện & ghi vào tab Vi phạm – bạn tự bấm xử lý. Khuyên dùng trước 1–2 ngày."],
            ["TỰ ĐỘNG", "Tự xử phạt theo hình thức đã chọn. Trưởng/phó nhóm, tài khoản BOT, whitelist không bao giờ bị xử lý."],
            ["Cảnh cáo", "Đủ N lần cảnh cáo trong X giờ => tự kick / ban (tab Danh sách & xử phạt)."],
            ["Độc lập", "Guardian chạy độc lập với AI Chat; Emergency Stop dừng cả Guardian."],
          ]}
        />
        <Guide
          title="Zalo Toolkit"
          to="/toolkit"
          items={[
            ["Là gì", "Giao diện cho toàn bộ API zca-js còn lại: bạn bè, hồ sơ, sticker, ghim/ẩn/lưu trữ hội thoại, tin nhắn nhanh, catalog, ngân hàng..."],
            ["Mức độ", "Xám = chỉ đọc · Vàng = thay đổi dữ liệu · Đỏ = không hoàn tác được (phải gõ tên API để xác nhận)."],
            ["ID", "UID / ID nhóm: xem ở trang Liên hệ, Nhóm chat, hoặc gõ vào ô ID để chọn từ danh sách cuộc trò chuyện."],
          ]}
        />
        <Guide
          title="Thông báo & realtime"
          to="/messages"
          items={[
            ["Tin mới", "Hiện thông báo + âm báo khi bạn không mở đúng cuộc trò chuyện. Bật/tắt bằng biểu tượng 🔔 trên thanh bên."],
            ["Windows", "Bật 'Thông báo Windows khi ở tab khác' và cho phép trình duyệt hiển thị thông báo."],
            ["Mất kết nối", "Chấm đỏ cạnh tên ứng dụng = mất realtime. Tự kết nối lại và tải lại dữ liệu."],
            ["Tài khoản", "Mỗi tài khoản có số (#1, #2) và màu riêng hiển thị ở hội thoại, danh bạ, nhóm. Đổi màu ở Tài khoản Zalo."],
          ]}
        />
      </div>
    </div>
  );
}

function Guide({ title, to, items }: { title: string; to: string; items: [string, React.ReactNode][] }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-sm">{title}</CardTitle>
        <Link to={to} className="text-xs text-primary hover:underline">
          Mở →
        </Link>
      </CardHeader>
      <CardContent>
        <CardDescription className="sr-only">{title}</CardDescription>
        <dl className="space-y-1.5 text-sm">
          {items.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="w-28 shrink-0">
                <Badge variant="outline">{k}</Badge>
              </dt>
              <dd className="text-muted-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
