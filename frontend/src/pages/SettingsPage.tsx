import { useNavigate } from "react-router-dom";
import { LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme, type Theme } from "../context/ThemeContext";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";

const themeOptions: { value: Theme; label: string; icon: JSX.Element }[] = [
  { value: "light", label: "浅色", icon: <Sun className="h-4 w-4" /> },
  { value: "dark", label: "深色", icon: <Moon className="h-4 w-4" /> },
  { value: "system", label: "跟随系统", icon: <Monitor className="h-4 w-4" /> },
];

export function SettingsPage() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();

  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <h1 className="text-2xl font-bold">设置</h1>

      <section className="mt-6 rounded-3xl border bg-card p-5">
        <h2 className="font-semibold">主题</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          选择深浅色模式，选择会自动保存。
        </p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {themeOptions.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setTheme(opt.value)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-2xl border px-3 py-4 text-sm transition-colors",
                theme === opt.value
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-input text-muted-foreground hover:bg-accent",
              )}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-6 rounded-3xl border bg-card p-5">
        <h2 className="font-semibold">账号</h2>
        <p className="mt-2 break-all text-sm text-muted-foreground">
          {user?.email ?? "未登录"}
        </p>
        <p className="mt-3 text-xs text-muted-foreground/70">
          账号由 Supabase Auth 管理，登录态会自动刷新并持久化。修改密码、邮箱验证等
          功能将在后续版本开放。
        </p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={async () => {
            await logout();
            navigate("/");
          }}
        >
          <LogOut className="h-4 w-4" />
          退出登录
        </Button>
      </section>
    </div>
  );
}
