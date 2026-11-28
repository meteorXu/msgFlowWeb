import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ShareableCardView } from "@/components/shareable-card-view";

function renderCard(cardId?: string) {
  return React.createElement("article", { id: cardId }, cardId);
}

function renderView(renderExportCard?: (props: { cardId?: string }) => React.ReactNode) {
  return renderToStaticMarkup(
    React.createElement(ShareableCardView, {
      shareFilename: "test.png",
      renderCard: ({ cardId }) => renderCard(cardId),
      renderExportCard,
    }),
  );
}

test("desktop portrait card is pinned off-screen by its right edge", () => {
  const html = renderView();

  assert.match(
    html,
    /class="md:fixed md:right-full md:left-auto md:top-0 md:pointer-events-none"/,
  );
  assert.doesNotMatch(html, /left-\[-9999px\]/);
  assert.match(html, /id="share-card"/);
});

test("dedicated export card uses the same safe off-screen boundary", () => {
  const html = renderView(({ cardId }) => renderCard(cardId));

  assert.match(
    html,
    /class="fixed right-full left-auto top-0 pointer-events-none"/,
  );
  assert.match(html, /id="export-card"/);
});
