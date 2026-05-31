"use client";

import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export function CopyLinkButton({ link }: { link: string }) {
  function handleCopy() {
    navigator.clipboard.writeText(link);
    toast.success("Link copied to clipboard!");
  }

  return (
    <Button variant="outline" onClick={handleCopy}>
      <Copy className="w-4 h-4 mr-2" />
      Copy Link
    </Button>
  );
}