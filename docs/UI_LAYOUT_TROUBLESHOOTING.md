# Web UI 布局排障与防回归指南

更新日期：2026-11-28

## 案例：`/recap` PC 端有 DOM 但显示空白，移动端正常

### 现象

- PC 端页面只看到报告外框，正文和各个功能模块不可见。
- 移动端同一个页面完整显示。
- SSR HTML、页面 API、章节 DOM、文字颜色和 opacity 都正常，浏览器也没有运行时异常。
- 本地直接检查 DOM 时，标题和 section 的计算样式均为 visible，因此“数据没返回”或“SSR 失败”都不是根因。

### 根因

`ShareableCardView` 在桌面断点把竖版分享卡渲染到屏幕外，原实现使用：

```tsx
<div className="md:fixed md:left-[-9999px] md:top-0">
```

负坐标只移动了元素的左边界，没有限制元素宽度。报告中的表格和长内容让 fixed 容器的 intrinsic width 膨胀到约 11,424px，右边界最终回到约 1,425px，覆盖整个 1,440px 宽的 PC 视口。桌面正文仍在 DOM 中，却会被这个透明或白色覆盖层挡住。

移动端不启用 `md:fixed`，所以不受影响。这也解释了为什么“移动端正常、PC 空白”不能只靠移动端截图判断。

### 修复

不能再用固定负像素猜测元素宽度。让元素的右边界固定到视口左侧，无论内容多宽都整体留在屏外：

```tsx
<div className="md:fixed md:right-full md:left-auto md:top-0 md:pointer-events-none">
```

同一组件里的专用导出卡也使用了相同边界，并加上 `pointer-events-none`，避免内容因后续增长再次截获鼠标事件。

不要用 `display:none` 或 `visibility:hidden` 简单隐藏这类截图目标。`html-to-image` 需要节点保持可渲染；本次修复保留渲染能力，只保证其几何边界完全离开交互视口。

## 排查方法

1. 先分清四件事：数据是否存在、HTML 是否返回、元素样式是否正常、元素是否实际可交互。`/recap` 本次前三项都正常，问题只在第四项。
2. 用 `getBoundingClientRect()` 检查屏外元素。只检查 `x < 0` 不够，必须同时检查 `right <= 0`。
3. 对正文标题中心点调用 `document.elementsFromPoint(x, y)`。如果命中的是屏外分享卡的后代，而不是桌面标题，就能确认是层叠覆盖。
4. PC 和移动端分别截图。移动端正常不能证明桌面布局正常，因为响应式断点会改变 `position` 和宽度计算。
5. 如果 DOM、SSR 和 API 已经正常，不要为了一个覆盖问题重构成新的服务端渲染路径。先修复实际的渲染层，再做最小回归验证。

## 防回归检查

- 屏外但需要截图渲染的 fixed 元素，必须验证其完整矩形在视口外。
- 禁止用固定负像素值作为隐藏手段；优先使用 `right-full` 这类相对边界。
- 分享卡、导出卡等重复渲染层必须覆盖相同的数据增长场景，不能只检查短文本页面。
- 浏览器验证至少覆盖一个 PC 宽度和一个手机宽度，并记录标题命中结果、截图、console error。
- 共享组件修复后要抽查所有使用方，例如 `/recap`、`/intraday`、`/brief/today`、`/digest`、`/summary`、`/kol-compare`。
