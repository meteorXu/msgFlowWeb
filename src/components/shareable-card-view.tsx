"use client";

import type { ReactNode } from "react";
import SaveImageButton from "@/components/save-image-button";

/**
 * 桌面/移动双形态 + 分享导出 的统一外壳。
 *   - PC(md+):显示传入卡片的 desktop 版(更宽);竖版卡移到屏外(仍可被截图导出)。
 *   - 移动端:直接显示竖版卡。
 *   - "保存图片"始终导出竖版卡(id=share-card),所以分享图永远是小红书竖版。
 * renderCard 用同一份数据渲染两种形态(desktop / 竖版),避免重复。
 */
export function ShareableCardView({
  renderCard,
  shareFilename,
  canShare = true,
}: {
  renderCard: (props: { cardId?: string; desktop?: boolean }) => ReactNode;
  shareFilename: string;
  canShare?: boolean;
}) {
  return (
    <div>
      {/* 桌面版:仅 PC 显示 */}
      <div className="hidden md:block">{renderCard({ cardId: "desktop-card", desktop: true })}</div>
      {/* 竖版卡:手机直接显示;PC 移到屏外(渲染但不可见,供截图)。导出目标 id=share-card */}
      <div className="md:fixed md:left-[-9999px] md:top-0">{renderCard({ cardId: "share-card" })}</div>
      {canShare && (
        <div className="mt-4 flex items-center justify-center">
          <SaveImageButton targetId="share-card" filename={shareFilename} label="保存图片去分享" />
        </div>
      )}
    </div>
  );
}
