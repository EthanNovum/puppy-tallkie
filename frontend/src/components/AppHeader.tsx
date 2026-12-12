import { Link, useNavigate } from "react-router-dom";
import { LogOut, MessageSquare, PawPrint } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ThemeToggle } from "./ThemeToggle";
import { Button } from "./ui/button";

export function AppHeader() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4">
        <Link to="/" className="flex items-center gap-2 font-bold">
          <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
            <PawPrint className="h-5 w-5" />
          </span>
          <span className="text-lg tracking-tight">Puppy Talkie</span>
        </Link>

        <div className="flex items-center gap-1.5">
          {user && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="会话历史"
              title="会话历史"
              onClick={() => navigate("/chat")}
            >
              <MessageSquare className="h-5 w-5" />
            </Button>
          )}
          <ThemeToggle />
          {user ? (
            <>
              <span className="hidden max-w-[140px] truncate text-sm text-muted-foreground sm:inline">
                {user.email}
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label="退出登录"
                onClick={async () => {
                  await logout();
                  navigate("/");
                }}
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">退出</span>
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={() => navigate("/login")}>
              登录
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
