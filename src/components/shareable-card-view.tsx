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
  renderExportCard,
  shareFilename,
  canShare = true,
}: {
  renderCard: (props: { cardId?: string; desktop?: boolean }) => ReactNode;
  /**
   * 导出用的另一份卡片（比如只要 LLM 汇总那一段）。
   *
   * 不传就还是导出竖版整张卡 —— 别的页面行为不变。
   * 这一份始终在屏外渲染（手机上也一样），截图时只抓它。
   */
  renderExportCard?: (props: { cardId?: string }) => ReactNode;
  shareFilename: string;
  canShare?: boolean;
}) {
  // 导出抓哪一份：有专门的导出卡就抓它，否则照旧抓竖版整张卡
  const exportId = renderExportCard ? "export-card" : "share-card";
  return (
    <div>
      {/* 桌面版:仅 PC 显示 */}
      <div className="hidden md:block">{renderCard({ cardId: "desktop-card", desktop: true })}</div>
      {/* 竖版卡:手机直接显示;PC 移到屏外(渲染但不可见,供截图)。导出目标 id=share-card */}
      <div className="md:fixed md:right-full md:left-auto md:top-0 md:pointer-events-none">{renderCard({ cardId: "share-card" })}</div>
      {/* 导出专用的一份:始终在屏外(手机上也一样,别在页面上露出来) */}
      {renderExportCard ? (
        <div className="fixed right-full left-auto top-0 pointer-events-none">{renderExportCard({ cardId: exportId })}</div>
      ) : null}
      {canShare && (
        <div className="mt-4 flex items-center justify-center">
          <SaveImageButton targetId={exportId} filename={shareFilename} label="保存图片去分享" />
        </div>
      )}
    </div>
  );
}
