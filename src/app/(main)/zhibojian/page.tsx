"use client";

import dynamic from "next/dynamic";
import ZhibojianLoadingShell from "./zhibojian-loading-shell";

const ZhibojianClientPage = dynamic(() => import("./zhibojian"), {
  ssr: false,
  loading: () => <ZhibojianLoadingShell />,
});

export default function ZhibojianPage() {
  return <ZhibojianClientPage />;
}
