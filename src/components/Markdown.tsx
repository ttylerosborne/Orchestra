import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Raw HTML is not rendered (react-markdown's default), so agent-written text can't inject markup.
export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-orc">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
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
