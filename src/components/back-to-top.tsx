"use client";

import { useEffect, useState, type RefObject } from "react";
import { ArrowUp } from "lucide-react";

/**
 * 右下角「回到顶部」小浮标。
 *
 * 滚过一整屏才出现 —— 页面短的时候不占地方；
 * 一直挂着又挡内容。
 *
 * 默认监听 window 滚动（main 布局没有自己的滚动容器）；
 * 直播间这类把滚动放在内部 div 的页面，用 scrollRef 传入那个容器。
 */
export function BackToTop({
  className,
  scrollRef,
}: {
  className?: string;
  /** 自定义滚动容器（如直播间的消息流）；缺省回退到 window */
  scrollRef?: RefObject<HTMLElement | null>;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const target: HTMLElement | Window = scrollRef?.current ?? window;
    const update = () => {
      const scrolled =
        target === window
          ? window.scrollY > window.innerHeight
          : (target as HTMLElement).scrollTop > (target as HTMLElement).clientHeight;
      setVisible(scrolled);
    };
    update();
    target.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      target.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [scrollRef]);

  const scrollToTop = () => {
    const target = scrollRef?.current;
    if (target) target.scrollTo({ top: 0, behavior: "smooth" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <button
      type="button"
      onClick={scrollToTop}
      aria-label="回到顶部"
      title="回到顶部"
      className={`fixed bottom-6 right-4 z-40 inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink/10 bg-paper/95 text-ink-mute shadow-md backdrop-blur transition-all duration-200 hover:border-ink/25 hover:text-ink focus:outline-none focus:ring-2 focus:ring-teal-900/20 ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
      } ${className ?? ""}`}
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}
