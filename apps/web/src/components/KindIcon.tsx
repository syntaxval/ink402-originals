import type { CatalogItemPreview } from "@ink402/shared";
import { Code2, Film, Image as ImageIcon, Music, NotebookPen, Utensils } from "lucide-react";

export function KindIcon({ kind }: { kind: CatalogItemPreview["kind"] }) {
  if (kind === "recipe") return <Utensils className="h-4 w-4 text-amber-400" />;
  if (kind === "essay") return <NotebookPen className="h-4 w-4 text-amber-400" />;
  if (kind === "photo") return <ImageIcon className="h-4 w-4 text-sky-400" />;
  if (kind === "video") return <Film className="h-4 w-4 text-violet-400" />;
  if (kind === "audio") return <Music className="h-4 w-4 text-rose-400" />;
  return <Code2 className="h-4 w-4 text-emerald-400" />;
}
