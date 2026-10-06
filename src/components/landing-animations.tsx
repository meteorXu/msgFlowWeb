"use client";

import { useEffect } from "react";

export function LandingAnimations() {
  useEffect(() => {
    // 动态导入 GSAP，避免 SSR 问题
    import("@/lib/gsap-ssr").then(({ gsap, ScrollTrigger }) => {
      // Hero 视差效果
      gsap.to(".hero-content", {
        y: -50,
        opacity: 0.8,
        scrollTrigger: {
          trigger: ".hero-section",
          start: "top top",
          end: "bottom top",
          scrub: 1.5,
        },
      });

      // AI 功能卡片依次揭示
      gsap.fromTo(
        ".feature-card",
        { opacity: 0, y: 40 },
        {
          opacity: 1,
          y: 0,
          duration: 0.6,
          stagger: 0.15,
          ease: "power2.out",
          scrollTrigger: {
            trigger: ".features-grid",
            start: "top 80%",
          },
        }
      );
    });

    return () => {
      // 清理 ScrollTrigger 实例
      import("@/lib/gsap-ssr").then(({ ScrollTrigger }) => {
        ScrollTrigger.getAll().forEach(t => t.kill());
      });
    };
  }, []);

  return null; // 这是一个纯逻辑组件，不渲染任何内容
}
