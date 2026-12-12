import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Mail, PawPrint } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

export function LoginPage() {
  const { user, login, register, loginWithMagicLink } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Magic-link redirects land back on /login with a session already restored.
  useEffect(() => {
    if (user) navigate(from, { replace: true });
  }, [user, from, navigate]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim() || !password) {
      setError("请填写邮箱和密码");
      return;
    }
    if (mode === "register" && password.length < 6) {
      setError("密码至少 6 位");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        await login(email, password);
        navigate(from, { replace: true });
      } else {
        const result = await register(email, password);
        if (result.needsEmailConfirmation) {
          setNotice(
            `确认邮件已发送到 ${email.trim()}，请点击邮件中的链接完成注册。`,
          );
          setMode("login");
          setPassword("");
        } else {
          navigate(from, { replace: true });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  const sendMagicLink = async () => {
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError("请先填写邮箱");
      return;
    }
    setBusy(true);
    try {
      await loginWithMagicLink(email);
      setNotice(`魔法链接已发送到 ${email.trim()}，请查收邮件并点击登录。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-sm flex-col items-center justify-center px-4 py-10">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-primary text-primary-foreground shadow-lg animate-bounce-soft">
        <PawPrint className="h-8 w-8" />
      </div>
      <h1 className="mt-5 text-2xl font-bold">
        {mode === "login" ? "欢迎回来" : "加入 Puppy Talkie"}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "login"
          ? "登录后就能和猫猫狗狗聊天啦"
          : "注册一个账号，开始你的毛茸茸陪伴"}
      </p>

      <form onSubmit={onSubmit} className="mt-8 w-full space-y-3">
        <Input
          type="email"
          autoComplete="email"
          placeholder="邮箱"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          placeholder="密码"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        {error && (
          <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
            {notice}
          </p>
        )}

        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? "请稍候…" : mode === "login" ? "登录" : "注册"}
        </Button>
      </form>

      <button
        type="button"
        onClick={sendMagicLink}
        disabled={busy}
        className="mt-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
      >
        <Mail className="h-4 w-4" />
        使用邮箱魔法链接登录
      </button>

      <button
        type="button"
        onClick={() => {
          setMode(mode === "login" ? "register" : "login");
          setError(null);
          setNotice(null);
        }}
        className="mt-5 text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {mode === "login" ? "还没有账号？去注册" : "已有账号？去登录"}
      </button>

      <p className="mt-8 max-w-xs text-center text-xs text-muted-foreground/70">
        账号由 Supabase Auth 管理，支持邮箱密码与邮件魔法链接。
      </p>
    </div>
  );
}
