"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { answerRequestAction } from "@/app/actions";
import { useNotice } from "@/components/Notice";
import { useUnread } from "@/components/UnreadReplies";
import type { OwnerRequest } from "@/lib/repo";

function About({ about }: { about: OwnerRequest["about"] }) {
  const name = about.type === "message" ? `Message: ${about.title}` : about.type === "task" ? `#${about.number} ${about.title}` : `Doc: ${about.title}`;
  if (about.deleted) return <span className="block truncate text-zinc-500">{name} (deleted)</span>;
  const href = about.type === "message" ? `/feed?message=${about.id}` : `/${about.type}s/${about.id}`;
  return (
    <Link href={href} prefetch={false} className="block truncate py-1 text-indigo-600 touch:py-3 hover:underline dark:text-indigo-400">
      {name}
    </Link>
  );
}

/** One open question. The question is passed in as children, because the server renders its markdown. */
export function RequestCard({ request, when, showAbout, children }: { request: OwnerRequest; when: string; showAbout: boolean; children: React.ReactNode }) {
  const { check } = useUnread();
  const showNotice = useNotice();
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const answer = (value: string) =>
    startTransition(async () => {
      setError(undefined);
      try {
        const result = await answerRequestAction({ id: request.id, answer: value });
        // By then this card is gone from the page, so the message can't be on it.
        if (result.error) showNotice(`${result.error} Your answer was not saved: "${value}"`);
      } catch {
        setError("That didn't save. Check your connection and try again.");
      }
      await check();
    });

  return (
    <li className="card" data-testid="request">
      <div className="text-xs text-zinc-500">
        <span className="font-medium text-violet-600 dark:text-violet-400">{request.asked_by.display_name}</span> · {when}
      </div>
      <div className="mt-1 break-words">{children}</div>
      {showAbout && (
        <div className="mt-1 text-sm">
          <About about={request.about} />
        </div>
      )}
      {request.choices.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {request.choices.map((choice) => (
            <button
              key={choice}
              type="button"
              disabled={pending}
              onClick={() => answer(choice)}
              className="min-h-11 rounded-2xl border-2 border-ink bg-white px-4 text-sm font-bold hover:bg-sun disabled:opacity-40"
            >
              {choice}
            </button>
          ))}
        </div>
      )}
      <form
        data-unsaved={text.trim() ? true : undefined}
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) answer(text);
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
          aria-label="Your answer"
          placeholder={request.choices.length ? "Or in your own words" : "Your answer"}
          className="input min-w-0 flex-1"
        />
        <button className="btn-primary" disabled={pending || !text.trim()}>
          Answer
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </li>
  );
}
