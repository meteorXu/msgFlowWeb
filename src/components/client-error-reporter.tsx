"use client";

import { useEffect } from "react";

/**
 * 把浏览器端未捕获的异常上报到服务端日志。
 *
 * 没有它的时候，页面在客户端炸掉这件事在服务端完全看不见 ——
 * 请求日志是 200、页面却是空的，只能靠用户描述，排查全靠猜。
 * 有了它，下一次复现就能在服务端日志里直接读到原因。
 *
 * 只上报错误本身与当前路径，不带任何业务数据。
 */
export function ClientErrorReporter() {
  useEffect(() => {
    const report = (kind: string, error: unknown, source?: string) => {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : String(error ?? "unknown error");
      const stack = error instanceof Error ? (error.stack ?? "") : "";
      try {
        void fetch("/api/client-error", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind,
            message,
            stack,
            source,
            pathname: window.location.pathname,
          }),
          keepalive: true,
        });
      } catch {
        // 上报本身失败就算了，别再抛一层
      }
    };

    const onError = (event: ErrorEvent) => {
      // 资源加载失败（图片/接口 404）也会触发 window.error，
      // 但那些不是 JS 异常 —— 只有带 error 对象的才是，上报它们只会淹掉真错误。
      if (!event.error) return;
      report("error", event.error, `${event.filename}:${event.lineno}:${event.colno}`);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      report("unhandledrejection", event.reason);
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
