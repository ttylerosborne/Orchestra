import ReactMarkdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

type PluggableList = NonNullable<Options["remarkPlugins"]>;

// Raw HTML is not rendered (react-markdown's default), so agent-written text can't inject markup.
export function Markdown({ children, plugins = [] }: { children: string; plugins?: PluggableList }) {
  return (
    <div className="prose-orc">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, ...plugins]}
        components={{
          a: ({ href, children }) => (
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
