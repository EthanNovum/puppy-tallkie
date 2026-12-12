import { Moon, Sun } from "lucide-react";
import { useTheme, type Theme } from "../context/ThemeContext";
import { Button } from "./ui/button";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();

  const cycle = (): Theme => {
    if (resolvedTheme === "light") return "dark";
    return "light";
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="切换主题"
      title="切换深浅色模式"
      onClick={() => setTheme(cycle())}
    >
      {resolvedTheme === "dark" ? (
        <Sun className="h-5 w-5" />
      ) : (
        <Moon className="h-5 w-5" />
      )}
    </Button>
  );
}
