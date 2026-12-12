import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";

const root = createRoot(document.getElementById("root")!);

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  // Fail visibly instead of rendering a blank page when Netlify is missing
  // VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.
  root.render(
    <div className="mx-auto max-w-lg px-6 py-16">
      <h1 className="text-xl font-bold">部署配置缺失</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        请在 Netlify 的环境变量中设置{" "}
        <code className="rounded bg-muted px-1">VITE_SUPABASE_URL</code> 和{" "}
        <code className="rounded bg-muted px-1">VITE_SUPABASE_ANON_KEY</code>，
        然后重新部署（环境变量在构建时注入）。
      </p>
    </div>,
  );
} else {
  // Import App lazily so lib/supabase.ts only runs when configuration exists.
  void import("./App").then(({ default: App }) => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
}
