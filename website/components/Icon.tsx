import type { IconName } from "@/lib/content";

export default function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className ? `i ${className}` : "i"}>
      <use href={`#i-${name}`} />
    </svg>
  );
}
