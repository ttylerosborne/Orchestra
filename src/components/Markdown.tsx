import Link from "next/link";
import ReactMarkdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkRefs, type RefMap } from "@/lib/refs";

type PluggableList = NonNullable<Options["remarkPlugins"]>;

// Raw HTML is not rendered (react-markdown's default), so agent-written text can't inject markup.
// Pass refs (from resolveRefs) to turn #12 and [[doc:Title]] into links.
export function Markdown({ children, refs = {}, plugins = [] }: { children: string; refs?: RefMap; plugins?: PluggableList }) {
  return (
    <div className="prose-orc">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkRefs(refs), ...plugins]}
        components={{
          a: ({ href, title, children }) =>
            href && /^\/(tasks|docs)\//.test(href) ? (
              <Link href={href} title={title} prefetch={false}>
                {children}
              </Link>
            ) : (
              <a href={href} target={href?.startsWith("/") ? undefined : "_blank"} rel="noreferrer noopener">
                {children}
              </a>
            ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
