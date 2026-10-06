import { cn } from "@/lib/utils";

interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function GlassCard({ children, className, ...props }: GlassCardProps) {
  return (
    <div className={cn("glass-panel rounded-xl p-6 shadow-custom-lg", className)} {...props}>
      {children}
    </div>
  );
}
