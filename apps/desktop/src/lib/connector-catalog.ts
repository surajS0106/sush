// Remote MCP servers offered under Customize → Connectors → Discover. Each was
// checked to speak MCP over HTTP; "oauth" ones support dynamic client
// registration or have a client Sush ships, so adding one just opens the
// browser to sign in. Servers that live on the user's own host (Databricks)
// have a `setup`: the editor asks for the host and which server, and builds the URL.

import context7Logo from "@/assets/brands/context7-mark.svg";
import granolaLogo from "@/assets/brands/granola-square.png";
import instamartLogo from "@/assets/brands/instamart-square.jpg";
import plinthLogo from "@/assets/brands/plinth-mark.png";
import swiggyLogo from "@/assets/brands/swiggy-square.jpg";
import yammerLogo from "@/assets/brands/yammer-mark.png";
import type { Connector } from "@/lib/library";

export type CatalogAuth =
  /** Sign in through the browser. */
  | "oauth"
  /** Public; no account needed. */
  | "none"
  /** Paste an access token (servers without automatic sign-in). */
  | "token";

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  publisher: string;
  url: string;
  auth: CatalogAuth;
  category: "Productivity" | "Lifestyle" | "Developer tools" | "Data & docs" | "Business";
  /** Brand color for the logo; omitted where it's too dark or light for either theme. */
  color?: string;
  /** For `token` auth: where to create one, and what it needs. */
  tokenHelp?: { url: string; hint: string };
  /** For `oauth` servers that can't register Sush by themselves: the user signs in with an OAuth
   *  app of their own, and adding asks for its client ID first. Where to create one, and how. */
  clientHelp?: { url: string; hint: string };
  /** The URL depends on the user's account; `url` is then only an example. */
  setup?: ConnectorSetup;
  /** For a server another app runs on this computer: how to turn it on, shown in place of the error
   *  while it can't be reached. */
  localHint?: string;
}

/** How to build a server URL from the user's host and the server they pick. */
export interface ConnectorSetup {
  host: { label: string; placeholder: string; hint: string };
  servers: SetupServer[];
  /** Servers that need it enabled first, e.g. a preview the admin turns on. */
  note?: string;
}

export interface SetupServer {
  id: string;
  label: string;
  description: string;
  /** Appended to `https://<host>`; `{key}` is filled from the field with that key. */
  path: string;
  fields: { key: string; label: string; placeholder: string }[];
}

export type SetupValues = { host: string; server: string } & Record<string, string>;

/** `adb-123.azuredatabricks.net` from whatever was pasted: a bare host, or a URL from the browser. */
export function normalizeHost(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const { protocol, hostname } = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    return protocol === "https:" && hostname.includes(".") ? hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The server URL for these values, or null while something is missing. */
export function setupUrl(setup: ConnectorSetup, values: SetupValues): string | null {
  const host = normalizeHost(values.host);
  const server = setup.servers.find((s) => s.id === values.server);
  if (!host || !server) return null;
  let missing = false;
  const path = server.path.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = values[key]?.trim();
    if (!value) missing = true;
    return encodeURIComponent(value ?? "");
  });
  return missing ? null : `https://${host}${path}`;
}

/** The values a saved URL was built from, so editing shows the form filled in. */
export function setupValues(setup: ConnectorSetup, url: string): SetupValues | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  for (const server of setup.servers) {
    const keys: string[] = [];
    const pattern = server.path
      .split(/(\{\w+\})/)
      .map((piece) => {
        const key = piece.match(/^\{(\w+)\}$/)?.[1];
        if (!key) return piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        keys.push(key);
        return "([^/]+)";
      })
      .join("");
    const m = parsed.pathname.match(new RegExp(`^${pattern}/?$`));
    if (!m) continue;
    const values: SetupValues = { host: parsed.hostname, server: server.id };
    keys.forEach((key, i) => (values[key] = decodeURIComponent(m[i + 1])));
    return values;
  }
  return null;
}

/** Logos shown as they are, whole, in place of the tile: Swiggy's brand rules forbid recolouring them, and
 *  the others are app icons on a background of their own. The icons below get recoloured as masks. */
const BRAND_LOGOS: Record<string, string> = {
  swiggy: swiggyLogo,
  instamart: instamartLogo,
  plinth: plinthLogo,
  yammer: yammerLogo,
  granola: granolaLogo,
  context7: context7Logo,
};

/** The full-colour logo of a catalog entry or a connector, if it has one. */
export const brandLogo = (item: { id?: string; catalogId?: string }): string | undefined => BRAND_LOGOS[item.catalogId ?? item.id ?? ""];

/** File name without folder or extension: `../assets/connectors/color/jam.dark.svg` → `jam.dark`. */
const slugOf = (path: string) => path.split("/").pop()!.replace(/\.(svg|png)$/, "");

// One-colour marks (official, mostly from Simple Icons), drawn as masks in the brand colour.
const icons = import.meta.glob<string>("../assets/connectors/*.{svg,png}", {
  eager: true,
  query: "?url",
  import: "default",
});
const ICONS: Record<string, string> = Object.fromEntries(Object.entries(icons).map(([path, url]) => [slugOf(path), url]));

// Marks whose official form is several colours (Microsoft's squares, monday.com's), drawn as they are
// inside the same tile. `<slug>.dark` is the brand's own variant for dark backgrounds, where it has one.
const colorIcons = import.meta.glob<string>("../assets/connectors/color/*.{svg,png}", {
  eager: true,
  query: "?url",
  import: "default",
});
const COLOR_ICONS: Record<string, string> = Object.fromEntries(
  Object.entries(colorIcons).map(([path, url]) => [slugOf(path), url]),
);

/** Catalog entries drawn with another entry's or a company's mark. */
const ICON_ALIASES: Record<string, string> = {
  "aws-knowledge": "aws",
  "microsoft-learn": "microsoft",
  "cloudflare-docs": "cloudflare",
};

/** A full-colour mark, with its dark-background variant if the brand has one. */
export interface ColorIcon {
  light: string;
  dark?: string;
}

/**
 * Whether a connector tool, by its name on the server, places an order or spends the user's
 * money. These always ask. Mirrors `sush_core::share::policy::places_order`.
 */
export const placesOrder = (tool: string) => /^(place|checkout|book|buy|purchase|pay|order)($|[_-])/i.test(tool);

export const CATALOG: CatalogEntry[] = [
  // Lifestyle
  {
    id: "swiggy",
    name: "Swiggy",
    description: "Order food with Swiggy: find restaurants, build a cart, place and track orders",
    publisher: "Swiggy",
    url: "https://mcp.swiggy.com/food",
    auth: "oauth",
    category: "Lifestyle",
  },
  {
    id: "instamart",
    name: "Instamart",
    description: "Shop groceries with Instamart: find products, build a cart, place and track orders",
    publisher: "Swiggy",
    url: "https://mcp.swiggy.com/im",
    auth: "oauth",
    category: "Lifestyle",
  },
  // Productivity
  {
    // Plinth, Sush's design app, on this computer: Plinth asks you before it lets Sush connect, and
    // only Plinth is told which thread is calling (connectors.rs).
    id: "plinth",
    name: "Plinth",
    description: "Design live in the file open in Plinth: read layers, build frames with auto layout, bind variables",
    publisher: "Sush",
    url: "http://127.0.0.1:47440/mcp",
    auth: "oauth",
    category: "Productivity",
  },
  {
    id: "gmail",
    name: "Gmail",
    description: "Search and read your mail, draft replies and organize with labels",
    publisher: "Google",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    // Google has no dynamic client registration: the user signs in with an OAuth client from
    // their own Google Cloud project (and Google asks for offline access, sush_core::mcp::oauth).
    auth: "oauth",
    category: "Productivity",
    color: "#EA4335",
    clientHelp: {
      url: "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
      hint: "In a Google Cloud project, enable the Gmail API and Gmail MCP API, set up the OAuth consent screen, then create an OAuth client ID of type Web application.",
    },
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search, read and update pages and databases in your workspace",
    publisher: "Notion",
    url: "https://mcp.notion.com/mcp",
    auth: "oauth",
    category: "Productivity",
  },
  {
    id: "linear",
    name: "Linear",
    description: "Find, create and update issues, projects and comments",
    publisher: "Linear",
    url: "https://mcp.linear.app/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#5E6AD2",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    description: "Work with Jira issues and Confluence pages",
    publisher: "Atlassian",
    url: "https://mcp.atlassian.com/v1/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#0052CC",
  },
  {
    id: "asana",
    name: "Asana",
    description: "Coordinate tasks, projects and goals",
    publisher: "Asana",
    url: "https://mcp.asana.com/sse",
    auth: "oauth",
    category: "Productivity",
    color: "#F06A6A",
  },
  {
    id: "monday",
    name: "monday.com",
    description: "Manage boards, items and updates",
    publisher: "monday.com",
    url: "https://mcp.monday.com/mcp",
    auth: "oauth",
    category: "Productivity",
  },
  {
    id: "clickup",
    name: "ClickUp",
    description: "Search and manage tasks, docs and lists",
    publisher: "ClickUp",
    url: "https://mcp.clickup.com/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#7B68EE",
  },
  {
    id: "todoist",
    name: "Todoist",
    description: "Add, organize and complete your tasks",
    publisher: "Doist",
    url: "https://ai.todoist.net/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#E44332",
  },
  {
    id: "airtable",
    name: "Airtable",
    description: "Read and write records across your bases",
    publisher: "Airtable",
    url: "https://mcp.airtable.com/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#18BFFF",
  },
  {
    id: "miro",
    name: "Miro",
    description: "Read and create content on your boards",
    publisher: "Miro",
    url: "https://mcp.miro.com",
    auth: "oauth",
    category: "Productivity",
  },
  {
    id: "canva",
    name: "Canva",
    description: "Search, create, autofill and export designs",
    publisher: "Canva",
    url: "https://mcp.canva.com/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#00C4CC",
  },
  {
    // The server built into Figma's desktop app. Figma's hosted one (mcp.figma.com) only lets apps
    // Figma has approved register for sign-in, and refuses Sush; this one needs no sign-in.
    id: "figma",
    name: "Figma",
    description: "Read the design open in the Figma desktop app: frames, components, variables and code for a selection",
    publisher: "Figma",
    url: "http://127.0.0.1:3845/mcp",
    auth: "none",
    category: "Productivity",
    localHint:
      "Open the Figma desktop app, then in a design file switch on Dev Mode and choose “Enable desktop MCP server” in the inspect panel (Preferences in older versions). Needs a Dev or Full seat.",
  },
  {
    id: "dropbox",
    name: "Dropbox",
    description: "Find, read and share files in your Dropbox",
    publisher: "Dropbox",
    url: "https://mcp.dropbox.com/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#0061FF",
  },
  {
    id: "granola",
    name: "Granola",
    description: "Search your meeting notes and transcripts",
    publisher: "Granola",
    url: "https://mcp.granola.ai/mcp",
    auth: "oauth",
    category: "Productivity",
  },
  {
    id: "zapier",
    name: "Zapier",
    description: "Run actions across thousands of apps",
    publisher: "Zapier",
    url: "https://mcp.zapier.com/api/mcp/mcp",
    auth: "oauth",
    category: "Productivity",
    color: "#FF4F00",
  },

  // Developer tools
  {
    id: "github",
    name: "GitHub",
    description: "Browse repositories, issues, pull requests and Actions",
    publisher: "GitHub",
    url: "https://api.githubcopilot.com/mcp/",
    // No dynamic registration; signs in with Sush's own OAuth app (connector_auth.rs).
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "gitlab",
    name: "GitLab",
    description: "Work with projects, issues and merge requests",
    publisher: "GitLab",
    url: "https://gitlab.com/api/v4/mcp",
    auth: "oauth",
    category: "Developer tools",
    color: "#FC6D26",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Investigate errors, issues and releases",
    publisher: "Sentry",
    url: "https://mcp.sentry.dev/mcp",
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "vercel",
    name: "Vercel",
    description: "Inspect projects, deployments and logs",
    publisher: "Vercel",
    url: "https://mcp.vercel.com",
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "netlify",
    name: "Netlify",
    description: "Create, deploy and manage sites",
    publisher: "Netlify",
    url: "https://netlify-mcp.netlify.app/mcp",
    auth: "oauth",
    category: "Developer tools",
    color: "#00C7B7",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description: "Manage Workers, DNS and other account resources",
    publisher: "Cloudflare",
    url: "https://mcp.cloudflare.com/mcp",
    auth: "oauth",
    category: "Developer tools",
    color: "#F38020",
  },
  {
    id: "supabase",
    name: "Supabase",
    description: "Query databases and manage projects",
    publisher: "Supabase",
    url: "https://mcp.supabase.com/mcp",
    auth: "oauth",
    category: "Developer tools",
    color: "#3FCF8E",
  },
  {
    id: "neon",
    name: "Neon",
    description: "Manage Postgres projects, branches and queries",
    publisher: "Neon",
    url: "https://mcp.neon.tech/mcp",
    auth: "oauth",
    category: "Developer tools",
    color: "#34D59A",
  },
  {
    id: "prisma",
    name: "Prisma Postgres",
    description: "Create and manage Prisma Postgres databases",
    publisher: "Prisma",
    url: "https://mcp.prisma.io/mcp",
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "databricks",
    name: "Databricks",
    description: "Query your lakehouse with SQL, Genie spaces, Unity Catalog functions and AI Search",
    publisher: "Databricks",
    url: "https://<workspace-host>/api/2.0/mcp/sql",
    // Databricks has no dynamic client registration: a personal access token, or an
    // OAuth app the user creates (its client ID goes under Advanced settings).
    auth: "token",
    category: "Developer tools",
    color: "#FF3621",
    tokenHelp: {
      url: "https://docs.databricks.com/aws/en/dev-tools/auth/pat",
      hint: "A personal access token from Settings → Developer → Access tokens in your workspace. Or leave it empty and sign in with your own OAuth app under Advanced settings.",
    },
    setup: {
      host: {
        label: "Workspace URL",
        placeholder: "adb-1234567890123456.7.azuredatabricks.net",
        hint: "The address you open Databricks at.",
      },
      note: "A workspace admin needs to turn on Managed MCP Servers under Previews in the workspace.",
      servers: [
        {
          id: "sql",
          label: "Databricks SQL",
          description: "Run SQL on your SQL warehouses",
          path: "/api/2.0/mcp/sql",
          fields: [],
        },
        {
          id: "genie",
          label: "Genie space",
          description: "Ask questions of a Genie space in plain language",
          path: "/api/2.0/mcp/genie/{space}",
          fields: [{ key: "space", label: "Genie space ID", placeholder: "01ef…" }],
        },
        {
          id: "functions",
          label: "Unity Catalog functions",
          description: "Call the functions in a schema as tools",
          path: "/api/2.0/mcp/functions/{catalog}/{schema}",
          fields: [
            { key: "catalog", label: "Catalog", placeholder: "main" },
            { key: "schema", label: "Schema", placeholder: "default" },
          ],
        },
        {
          id: "ai-search",
          label: "AI Search",
          description: "Search a vector index",
          path: "/api/2.0/mcp/ai-search/{catalog}/{schema}/{index}",
          fields: [
            { key: "catalog", label: "Catalog", placeholder: "main" },
            { key: "schema", label: "Schema", placeholder: "default" },
            { key: "index", label: "Index", placeholder: "docs_index" },
          ],
        },
      ],
    },
  },
  {
    id: "posthog",
    name: "PostHog",
    description: "Query analytics, feature flags and experiments",
    publisher: "PostHog",
    url: "https://mcp.posthog.com/mcp",
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "semgrep",
    name: "Semgrep",
    description: "Scan code for security issues",
    publisher: "Semgrep",
    url: "https://mcp.semgrep.ai/mcp",
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "sanity",
    name: "Sanity",
    description: "Query and edit content in your Sanity projects",
    publisher: "Sanity",
    url: "https://mcp.sanity.io",
    auth: "oauth",
    category: "Developer tools",
  },
  {
    id: "jam",
    name: "Jam",
    description: "Read bug reports with console logs and network requests",
    publisher: "Jam",
    url: "https://mcp.jam.dev/mcp",
    auth: "oauth",
    category: "Developer tools",
  },

  // Data & docs (public, no account)
  {
    id: "huggingface",
    name: "Hugging Face",
    description: "Search models, datasets, Spaces and papers",
    publisher: "Hugging Face",
    url: "https://huggingface.co/mcp",
    auth: "none",
    category: "Data & docs",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    description: "Ask questions about public GitHub repositories",
    publisher: "Cognition",
    url: "https://mcp.deepwiki.com/mcp",
    auth: "none",
    category: "Data & docs",
  },
  {
    id: "context7",
    name: "Context7",
    description: "Up-to-date docs and code examples for libraries",
    publisher: "Upstash",
    url: "https://mcp.context7.com/mcp",
    auth: "none",
    category: "Data & docs",
  },
  {
    id: "microsoft-learn",
    name: "Microsoft Learn",
    description: "Search official Microsoft and Azure documentation",
    publisher: "Microsoft",
    url: "https://learn.microsoft.com/api/mcp",
    auth: "none",
    category: "Data & docs",
  },
  {
    id: "aws-knowledge",
    name: "AWS Knowledge",
    description: "Search AWS documentation, guides and announcements",
    publisher: "Amazon Web Services",
    url: "https://knowledge-mcp.global.api.aws",
    auth: "none",
    category: "Data & docs",
  },
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    description: "Search Cloudflare's developer documentation",
    publisher: "Cloudflare",
    url: "https://docs.mcp.cloudflare.com/mcp",
    auth: "none",
    category: "Data & docs",
    color: "#F38020",
  },

  // Business
  {
    id: "stripe",
    name: "Stripe",
    description: "Look up customers, payments and subscriptions",
    publisher: "Stripe",
    url: "https://mcp.stripe.com",
    auth: "oauth",
    category: "Business",
    color: "#635BFF",
  },
  {
    id: "paypal",
    name: "PayPal",
    description: "Manage invoices, orders and transactions",
    publisher: "PayPal",
    url: "https://mcp.paypal.com/mcp",
    auth: "oauth",
    category: "Business",
    color: "#002991",
  },
  {
    id: "square",
    name: "Square",
    description: "Work with payments, catalog and customers",
    publisher: "Block",
    url: "https://mcp.squareup.com/sse",
    auth: "oauth",
    category: "Business",
  },
  {
    id: "intercom",
    name: "Intercom",
    description: "Search conversations and customer data",
    publisher: "Intercom",
    url: "https://mcp.intercom.com/mcp",
    auth: "oauth",
    category: "Business",
  },
  {
    id: "attio",
    name: "Attio",
    description: "Search and update records in your CRM",
    publisher: "Attio",
    url: "https://mcp.attio.com/mcp",
    auth: "oauth",
    category: "Business",
  },
  {
    id: "close",
    name: "Close",
    description: "Work with leads, opportunities and activities",
    publisher: "Close",
    url: "https://mcp.close.com/mcp",
    auth: "oauth",
    category: "Business",
  },
  {
    id: "odoo",
    name: "Odoo",
    description: "Search and read records across your Odoo apps: CRM, sales, inventory, accounting and more",
    publisher: "Odoo",
    url: "https://<database>.odoo.com/mcp",
    // Each database is its own server. OAuth needs an admin to allow the client first
    // (Settings → Integrations → MCP OAuth), so an API key with the MCP scope is the default.
    auth: "token",
    category: "Business",
    color: "#714B67",
    tokenHelp: {
      url: "https://www.odoo.com/documentation/master/applications/productivity/ai/mcp_server.html",
      hint: "An API key from your avatar → My Preferences → Security → Create API Key, with the MCP scope. Or leave it empty and sign in with an OAuth client your admin approved, under Advanced settings.",
    },
    setup: {
      host: {
        label: "Database URL",
        placeholder: "mycompany.odoo.com",
        hint: "The address you open Odoo at.",
      },
      note: "Odoo offers only the tools an admin makes available: Settings → Technical → Server Actions, Usage tab, Available in MCP.",
      servers: [{ id: "mcp", label: "Odoo", description: "Your database's MCP server", path: "/mcp", fields: [] }],
    },
  },
  {
    id: "webflow",
    name: "Webflow",
    description: "Manage sites, pages and CMS collections",
    publisher: "Webflow",
    url: "https://mcp.webflow.com/sse",
    auth: "oauth",
    category: "Business",
    color: "#146EF5",
  },
  {
    id: "wix",
    name: "Wix",
    description: "Manage your Wix sites and business apps",
    publisher: "Wix",
    url: "https://mcp.wix.com/sse",
    auth: "oauth",
    category: "Business",
    color: "#0C6EFC",
  },
];

export const CATEGORIES = ["Productivity", "Lifestyle", "Developer tools", "Data & docs", "Business"] as const;

export const catalogEntry = (id?: string) => CATALOG.find((e) => e.id === id);

type IconItem = { id?: string; catalogId?: string; server?: Connector["server"] };

/** The icon slug for a catalog entry or a connector: by catalog id, else a known host (a pasted
 *  `https://mcp.linear.app/…` gets Linear's). */
function iconSlug(item: IconItem): string | undefined {
  const entry = catalogEntry(item.catalogId ?? item.id);
  if (entry) {
    const slug = ICON_ALIASES[entry.id] ?? entry.id;
    if (ICONS[slug] || COLOR_ICONS[slug]) return slug;
  }
  if (item.server?.type !== "http") return undefined;
  let parts: string[];
  try {
    parts = new URL(item.server.url).hostname.split(".");
  } catch {
    return undefined;
  }
  return [...Object.keys(ICONS), ...Object.keys(COLOR_ICONS)].find((s) => parts.includes(s));
}

/** One-colour logo for a catalog entry or a connector, to draw as a mask in its brand colour. */
export function connectorIcon(item: IconItem): string | undefined {
  const slug = iconSlug(item);
  return slug ? ICONS[slug] : undefined;
}

/** Full-colour logo for a catalog entry or a connector, to draw as it is, inside the usual tile. */
export function connectorColorIcon(item: IconItem): ColorIcon | undefined {
  const slug = iconSlug(item);
  if (!slug || !COLOR_ICONS[slug]) return undefined;
  return { light: COLOR_ICONS[slug], dark: COLOR_ICONS[`${slug}.dark`] };
}
