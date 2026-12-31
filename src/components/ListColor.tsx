import { colorListAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { LIST_COLORS, type ListColor } from "@/lib/choices";

const DOT: Record<ListColor, string> = {
  red: "bg-red-500",
  orange: "bg-orange-500",
  yellow: "bg-yellow-400",
  green: "bg-green-500",
  teal: "bg-teal-500",
  blue: "bg-blue-500",
  purple: "bg-purple-500",
  pink: "bg-pink-500",
};
const NO_COLOR = "bg-zinc-300 dark:bg-zinc-600";

export function ListDot({ color }: { color: ListColor | null }) {
  return <span aria-hidden="true" data-color={color ?? "none"} className={`size-2.5 shrink-0 rounded-full ${color ? DOT[color] : NO_COLOR}`} />;
}

export function ListColorPicker({ listId, color }: { listId: string; color: ListColor | null }) {
  return (
    <ActionForm action={colorListAction}>
      <input type="hidden" name="id" value={listId} />
      <div role="group" aria-label="List color" className="flex flex-wrap sm:gap-1">
        {[null, ...LIST_COLORS].map((c) => (
          <button
            key={c ?? "none"}
            name="color"
            value={c ?? ""}
            aria-label={c ? c[0].toUpperCase() + c.slice(1) : "No color"}
            aria-pressed={c === color}
            className={`flex size-11 mouse:size-10 items-center justify-center rounded-full border-2 ${
              c === color ? "border-indigo-600 dark:border-indigo-400" : "border-transparent hover:border-zinc-300 dark:hover:border-zinc-600"
            }`}
          >
            <span className={`size-6 rounded-full ${c ? DOT[c] : NO_COLOR}`} />
          </button>
        ))}
      </div>
    </ActionForm>
  );
}
