import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Button, Card, CardContent, Field, Input } from "@/components/ui";
import { api } from "@/services/api";
import { useAuth, type CurrentUser } from "@/stores";

export function LoginPage() {
  const setUser = useAuth((s) => s.setUser);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const setup = useQuery({ queryKey: ["setup-status"], queryFn: () => api.get<{ needsSetup: boolean }>("/api/auth/setup-status") });
  const needsSetup = setup.data?.needsSetup;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (needsSetup && password !== password2) return setError("Mật khẩu nhập lại không khớp");
    setLoading(true);
    try {
      const r = needsSetup
        ? await api.post<{ user: CurrentUser }>("/api/auth/setup", { username, password, displayName: displayName || undefined })
        : await api.post<{ user: CurrentUser }>("/api/auth/login", { username, password });
      setUser(r.user);
      qc.setQueryData(["me"], r);
      navigate("/");
    } catch (err) {
      const d = (err as { details?: { fieldErrors?: Record<string, string[]> } }).details;
      const fe = d?.fieldErrors ? Object.values(d.fieldErrors).flat().join(". ") : "";
      setError(fe || (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardContent className="space-y-5 p-6">
          <div className="space-y-1 text-center">
            <div className="mx-auto flex size-11 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">Q</div>
            <h1 className="text-lg font-semibold">QUANG ZALO AI</h1>
            <p className="text-sm text-muted-foreground">{needsSetup ? "Tạo tài khoản quản trị viên đầu tiên" : "Đăng nhập Dashboard quản trị"}</p>
          </div>
          {needsSetup && (
            <div className="flex gap-2 rounded-md bg-primary/10 p-3 text-xs text-primary">
              <ShieldCheck className="size-4 shrink-0" />
              Hệ thống chưa có quản trị viên. Không có mật khẩu mặc định – hãy tự đặt mật khẩu mạnh (≥ 10 ký tự, gồm chữ và số). Chỉ tạo được từ máy chủ (localhost).
            </div>
          )}
          <form onSubmit={submit} className="space-y-3">
            <Field label="Tên đăng nhập">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required autoFocus />
            </Field>
            {needsSetup && (
              <Field label="Tên hiển thị">
                <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </Field>
            )}
            <Field label="Mật khẩu">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={needsSetup ? "new-password" : "current-password"} required />
            </Field>
            {needsSetup && (
              <Field label="Nhập lại mật khẩu">
                <Input type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} autoComplete="new-password" required />
              </Field>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" loading={loading}>
              {needsSetup ? "Tạo quản trị viên" : "Đăng nhập"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
