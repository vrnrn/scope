// markdown-it plugin for the built-in Markdown preview: ```scope fences become placeholders that
// dist/md-preview.js renders. The escaped source stays visible if the preview script cannot run.
import { escapeHtml } from './logic.ts';

// The slice of markdown-it's API the plugin touches.
type Token = { info: string; content: string; attrJoin(name: string, value: string): void };
type RenderRule = (tokens: Token[], idx: number, options: unknown, env: unknown, self: Renderer) => string;
type Renderer = { rules: { fence: RenderRule }; renderAttrs(token: Token): string };
export type MarkdownIt = { renderer: Renderer };

export function isScopeFence(info: string): boolean {
  return info.trim().split(/\s+/, 1)[0].toLowerCase() === 'scope';
}

export function scopeFencePlugin(md: MarkdownIt): MarkdownIt {
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!isScopeFence(token.info)) return fence(tokens, idx, options, env, self);
    token.attrJoin('class', 'scope-fence');
    return `<div${self.renderAttrs(token)}><pre><code>${escapeHtml(token.content)}</code></pre></div>\n`;
  };
  return md;
}
