// How `artifact_write` calls and web citations appear inside a message.

import type { DynamicToolUIPart } from "ai";
import { FileIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { defaultComponents, type Components, type ExtraProps } from "streamdown";

import { ToolResultRow } from "@/components/tool-approval-card";
import { Artifact, type Version } from "@/components/ui/Artifact";
import { Citation, SourceList } from "@/components/ui/Sources";
import type { ArtifactView } from "@/lib/artifacts";
import { isCitationText, type CitedSource } from "@/lib/citations";
import { isPassageUrl, openPassage, passageKey } from "@/lib/notebooks";
import { meetingOfLink, openLink } from "@/lib/yammer";
import { api, errorMessage } from "@/lib/tauri";

// --- artifacts ---------------------------------------------------------------------

export function ArtifactPart({ part, view }: { part: DynamicToolUIPart; view?: ArtifactView }) {
  if (part.state === "output-error") {
    return (
      <ToolResultRow
        error
        detail={part.errorText}
        label={
          <>
            <FileIcon className="size-4 shrink-0" />
            <span className="line-clamp-1 text-left">Couldn't show the artifact</span>
          </>
        }
      />
    );
  }
  if (!view) return null;
  return (
    <Artifact
      className="w-full"
      title={view.filename}
      versions={view.versions}
      generating={part.state === "input-streaming"}
      onDownload={(version) => void saveArtifact(view.filename, version)}
    />
  );
}

async function saveArtifact(filename: string, version: Version) {
  try {
    await api.saveTextFileAs(filename, version.code);
  } catch (e) {
    toast.error(`Couldn't save ${filename}: ${errorMessage(e)}`);
  }
}

// --- citations ---------------------------------------------------------------------

const DefaultLink = defaultComponents.a;
const DefaultParagraph = defaultComponents.p;

/** Markdown overrides that render `[cite](url)` links as numbered citation markers. */
export function citationComponents(sources: CitedSource[]): Components {
  const sourceOf = (href: string | undefined) => sources.find((s) => sameUrl(s.url, href));
  const open = (source: CitedSource, href?: string) => {
    if (isPassageUrl(source.url)) return () => openPassage(href ? safeDecode(href) : source.url);
    if (meetingOfLink(source.url) !== null) return () => openLink(source.url);
    return undefined;
  };
  return {
    // A paragraph of nothing but citations (a reply ending in its sources) would read as a row of
    // page numbers, and the source list under every cited reply already lists them, so it's dropped.
    p: (props: ComponentProps<"p"> & ExtraProps) => {
      const hrefs = citationOnlyHrefs(props.node);
      if (hrefs?.some((href) => sourceOf(href))) return null;
      if (DefaultParagraph) return <DefaultParagraph {...props} />;
      const { node: _node, ...rest } = props;
      return <p {...rest} />;
    },
    a: (props: ComponentProps<"a"> & ExtraProps) => {
      // A Yammer meeting opens in Yammer, not the browser.
      if (meetingOfLink(props.href) !== null && !isCitationText(props.children)) {
        return (
          <a
            href={props.href}
            title="Open this meeting in Yammer"
            className="cursor-pointer font-medium text-primary underline underline-offset-4"
            onClick={(e) => {
              e.preventDefault();
              openLink(props.href!);
            }}
          >
            {props.children}
          </a>
        );
      }
      if (!isCitationText(props.children)) return DefaultLink ? <DefaultLink {...props} /> : <a {...props} />;
      const source = sourceOf(props.href);
      if (!source) return null;
      // A notebook passage opens in the notebook's viewer, highlighting the words this citation quotes.
      return <Citation n={source.n} title={source.title} onOpen={open(source, props.href)} />;
    },
  };
}

type HastNode = { type: string; tagName?: string; value?: string; properties?: { href?: unknown }; children?: HastNode[] };

/** The citation links of a paragraph made only of citations (and the spaces or commas between them), else null. */
function citationOnlyHrefs(node: unknown): string[] | null {
  const children = (node as HastNode | undefined)?.children;
  if (!children?.length) return null;
  const hrefs: string[] = [];
  for (const c of children) {
    if (c.type === "text" && /^[\s,;·|]*$/.test(c.value ?? "")) continue;
    const text = c.children?.length === 1 && c.children[0].type === "text" ? c.children[0].value : undefined;
    if (c.type !== "element" || c.tagName !== "a" || !isCitationText(text) || typeof c.properties?.href !== "string") return null;
    hrefs.push(c.properties.href);
  }
  return hrefs.length >= 2 ? hrefs : null;
}

export function CitedSourceList({ sources }: { sources: CitedSource[] }) {
  return <SourceList sources={sources} onOpen={(s) => s.url && (isPassageUrl(s.url) ? openPassage(s.url) : openLink(s.url))} />;
}

function safeDecode(s: string) {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** The renderer may re-encode hrefs, so compare decoded forms. */
function sameUrl(url: string, href: string | undefined) {
  if (!href) return false;
  if (href === url) return true;
  // A passage is one source whatever words a citation quotes from it.
  if (isPassageUrl(url)) return passageKey(safeDecode(href)) === passageKey(url);
  try {
    return decodeURI(href) === url || href === encodeURI(url);
  } catch {
    return false;
  }
}
