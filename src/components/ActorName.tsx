import type { Actor } from "@/lib/repo";

/** Agents show in violet, so it is clear at a glance who made a change. */
export function ActorName({ actor }: { actor: Pick<Actor, "display_name" | "kind"> }) {
  return (
    <span className={`font-medium ${actor.kind === "agent" ? "text-violet-600 dark:text-violet-400" : "text-zinc-800 dark:text-zinc-200"}`}>
      {actor.display_name}
    </span>
  );
}
