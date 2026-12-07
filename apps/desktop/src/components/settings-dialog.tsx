// Settings: one window for app preferences, the account, providers and the
// Customize sections. Opened at a section via openSettings (lib/library.ts).

import { ConfettiIcon } from "@phosphor-icons/react";
import {
  AudioLinesIcon,
  BlocksIcon,
  BrainIcon,
  CircleUserIcon,
  FishIcon,
  GaugeIcon,
  GlobeIcon,
  ImageIcon,
  KeyRoundIcon,
  LogOutIcon,
  MapIcon,
  MicIcon,
  PaletteIcon,
  PencilIcon,
  PlaneIcon,
  ScrollTextIcon,
  SearchIcon,
  SettingsIcon,
  ShapesIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState, type ComponentType, type FormEvent } from "react";
import { ArrowLeftIcon } from "lucide-react";
import { toast } from "sonner";

import { CurrencySelect } from "@/components/currency-select";
import { Mascot } from "@/components/mascot";
import { ChangelogSection, VersionRow } from "@/components/changelog";
import { DesignSection, PluginsSection, SkillsSection } from "@/components/customize-sections";
import { FlightsSection } from "@/components/flights-section";
import { ImagesSection } from "@/components/images-section";
import { MapsSection } from "@/components/maps-section";
import { MemorySection } from "@/components/memory-section";
import { ProvidersSection } from "@/components/providers-section";
import { SearchSection } from "@/components/search-section";
import { SharingSection } from "@/components/sharing-section";
import { Group, Page, Segmented, Setting } from "@/components/settings-layout";
import { SpeechSection } from "@/components/speech-section";
import { VoiceSection } from "@/components/voice-section";
import { SushiSection } from "@/components/sushi-section";
import { UsageSection } from "@/components/usage-section";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu } from "@/components/ui/DropdownMenu";
import {
  DropdownMenu as DropdownMenuRoot,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { setSimpleMode, useSimpleMode } from "@/lib/simple";
import { HoverHighlight, MotionHighlight } from "@/components/ui/motion-highlight";
import { AvatarSprite, UserAvatar } from "@/components/user-avatar";
import { loadCrm, saveSettings, useCrm } from "@/lib/crm";
import { ACCENTS, setAppearance, transitionTheme, useAppearance, type Accent, type ChatFont } from "@/lib/appearance";
import { changePassword, connectedApps, deleteAccount, disconnectApp, HAS_ACCOUNTS, signOut, updateProfile, useSession, type ConnectedApp } from "@/lib/auth";
import { AVATARS, avatarId, builtinAvatar, photoToDataUrl } from "@/lib/avatars";
import { useAppVersion } from "@/lib/changelog";
import { useIsMobile } from "@/hooks/use-mobile";
import { closeSettings, openSettings, useSettings, type SettingsSection } from "@/lib/library";
import { openOnboarding, setOnboardingAtLaunch, useOnboardingAtLaunch } from "@/lib/onboarding";
import type { ProviderView } from "@/lib/tauri";
import { useBackKey } from "@/lib/back";
import { cn, focusComposer, isAndroid, isMobile } from "@/lib/utils";
import { setTemperatureUnit, TEMPERATURE_UNITS, useTemperatureUnit } from "@/lib/weather";

interface NavItem {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Extra words the nav search matches, e.g. the settings on the page. */
  keywords: string;
  /** A phone's bento tile: a line of what's there, and the tile's colour. */
  hint: string;
  tint: string;
}

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Settings",
    items: [
      { id: "general", label: "General", icon: SettingsIcon, hint: "Theme, text and motion", tint: "var(--brand)", keywords: "appearance theme dark light accent color colour font text size width glass blur frosted composer motion animation units temperature celsius fahrenheit weather onboarding welcome tour intro getting started" },
      { id: "account", label: "Account", icon: CircleUserIcon, hint: "Profile and sign-in", tint: "oklch(0.6 0.18 255)", keywords: "profile email name photo picture avatar password sign out log out delete account" },
      { id: "sushi", label: "Sushi", icon: FishIcon, hint: "Pick your mascot", tint: "var(--coral)", keywords: "mascot character pet buddy companion avatar nigiri" },
      { id: "providers", label: "Providers", icon: KeyRoundIcon, hint: "Models and API keys", tint: "oklch(0.72 0.14 50)", keywords: "models api key openai anthropic azure bedrock local" },
      { id: "usage", label: "Usage", icon: GaugeIcon, hint: "Tokens and cost", tint: "oklch(0.63 0.15 150)", keywords: "tokens cost spend billing price money storage calculation" },
      { id: "search", label: "Search", icon: GlobeIcon, hint: "Searching the web", tint: "oklch(0.6 0.18 255)", keywords: "web search internet browse fetch pages research ollama api key sources citations" },
      { id: "speech", label: "Speech", icon: MicIcon, hint: "Dictation", tint: "oklch(0.66 0.2 355)", keywords: "dictation voice microphone transcribe whisper ollama gemma" },
      { id: "voice", label: "Voice mode", icon: AudioLinesIcon, hint: "Talk hands-free", tint: "oklch(0.6 0.2 293)", keywords: "voice mode conversation talk hands-free realtime openai grok xai sarvam elevenlabs voices male female speak" },
      { id: "images", label: "Images", icon: ImageIcon, hint: "Image generation", tint: "oklch(0.7 0.15 75)", keywords: "image generation picture draw art gpt-image dall-e openrouter gemini" },
      { id: "maps", label: "Maps", icon: MapIcon, hint: "Directions and places", tint: "oklch(0.63 0.15 150)", keywords: "google directions route location address home api key travel" },
      { id: "flights", label: "Flights", icon: PlaneIcon, hint: "Fare search", tint: "oklch(0.6 0.15 230)", keywords: "flight fares booking airline ticket ignav api key travel" },
      { id: "memory", label: "Memory", icon: BrainIcon, hint: "What Sush remembers", tint: "oklch(0.6 0.2 293)", keywords: "remember facts profile import past chats sensitive" },
      { id: "sharing", label: "Sharing", icon: UsersIcon, hint: "Live shared sessions", tint: "var(--coral)", keywords: "share live multiplayer relay invite watch team guests lan" },
      { id: "design", label: "Design systems", icon: PaletteIcon, hint: "Brand styles", tint: "oklch(0.66 0.2 355)", keywords: "brand style guidelines" },
    ],
  },
  {
    group: "Customize",
    items: [
      { id: "skills", label: "Skills", icon: ScrollTextIcon, hint: "Instructions on demand", tint: "oklch(0.48 0.08 195)", keywords: "instructions" },
      { id: "plugins", label: "Plugins", icon: BlocksIcon, hint: "Extensions", tint: "oklch(0.6 0.18 255)", keywords: "extensions install" },
    ],
  },
  {
    group: "About",
    items: [
      { id: "changelog", label: "What's new", icon: ConfettiIcon, hint: "Release notes", tint: "var(--brand)", keywords: "changelog release notes version updates upgrade" },
    ],
  },
];

/** Not in this build: signing in where there's no server for it, and the desktop's release notes on Android. */
// A phone has no folders, so no plugins to install from one.
const absent = (id: SettingsSection) => (id === "account" && !HAS_ACCOUNTS) || ((id === "changelog" || id === "plugins") && isMobile);

interface SettingsDialogProps {
  providers: ProviderView[];
  onProvidersChanged: () => void;
}

export function SettingsDialog({ providers, onProvidersChanged }: SettingsDialogProps) {
  const state = useSettings();
  const [query, setQuery] = useState("");
  /** The active section's nav button, which the active highlight glides to. */
  const [activeItem, setActiveItem] = useState<HTMLButtonElement | null>(null);
  /** Bumped when filtering moves the nav items, so the highlight re-measures. */
  const [revision, setRevision] = useState(0);
  const q = query.trim().toLowerCase();
  const groups = NAV.map(({ group, items }) => ({
    group,
    items: items.filter((i) => !absent(i.id) && (!q || `${i.label} ${i.keywords}`.toLowerCase().includes(q))),
  })).filter((g) => g.items.length > 0);

  // A phone shows the list or a section, one at a time. Opened at General, it starts with the list.
  const phone = useIsMobile();
  const [listed, setListed] = useState(false);
  const opened = state !== null;
  useEffect(() => {
    if (opened) setListed(state?.section === "general");
  }, [opened]);
  // Asked for from elsewhere while open.
  const section = state?.section;
  useEffect(() => {
    if (section && section !== "general") setListed(false);
  }, [section]);
  const inSection = phone && opened && !listed;

  // Opened at a section from elsewhere (e.g. Plugins), the nav shows it.
  useEffect(() => {
    activeItem?.scrollIntoView({ block: "nearest" });
  }, [activeItem]);

  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => {
        if (open) return;
        closeSettings();
        setQuery("");
      }}
    >
      <DialogContent
        className="flex h-[min(760px,90vh)] gap-0 overflow-hidden p-0 max-md:top-0 max-md:left-0 max-md:h-svh max-md:max-w-full max-md:translate-0 max-md:rounded-none sm:max-w-5xl max-md:sm:max-w-full"
        // Focus the search on open rather than ringing the first nav item.
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Back to the composer, e.g. after "New skill" opened a chat with /create-skill.
        onCloseAutoFocus={(e) => {
          if (focusComposer()) e.preventDefault();
        }}
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">App preferences, account, providers and customizations.</DialogDescription>
        <SectionBack active={inSection && isMobile} onBack={() => setListed(true)} />
        {phone && !inSection && (
          <p aria-hidden className="absolute top-2 left-4 z-10 flex h-9 items-center text-base font-semibold">
            Settings
          </p>
        )}
        {inSection && (
          <button
            type="button"
            onClick={() => setListed(true)}
            className="absolute top-2 left-2 z-10 flex h-9 items-center gap-2 rounded-md px-2 text-sm font-medium active:bg-muted"
          >
            <ArrowLeftIcon className="size-4" /> {NAV.flatMap((g) => g.items).find((i) => i.id === section)?.label}
          </button>
        )}
        <nav className={cn("flex w-56 shrink-0 flex-col border-r bg-sidebar max-md:w-full max-md:border-r-0 max-md:pt-10", inSection && "max-md:hidden")}>
          {/* The search stays put; only the list below it scrolls. */}
          <div className="shrink-0 p-3 pb-1">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setRevision((r) => r + 1);
                }}
                placeholder="Search"
                aria-label="Search settings"
                className="h-9 w-full rounded-lg border bg-background/50 pr-2.5 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            </div>
          </div>
          {phone ? (
            <SettingsBento
              groups={groups}
              onOpen={(id) => {
                openSettings({ section: id });
                setListed(false);
              }}
            />
          ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            <HoverHighlight className="flex flex-col gap-4" highlightClassName="rounded-lg bg-sidebar-accent">
              <MotionHighlight target={activeItem} revision={revision} className="rounded-lg bg-sidebar-accent" />
              {groups.map(({ group, items }) => (
                <div key={group} className="flex flex-col gap-0.5">
                  <p className="px-2.5 pb-1 text-xs text-muted-foreground">{group}</p>
                  {items.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      ref={state?.section === id ? setActiveItem : undefined}
                      type="button"
                      data-hover-item
                      aria-current={state?.section === id ? "page" : undefined}
                      onClick={() => {
                        openSettings({ section: id });
                        setListed(false);
                      }}
                      className={cn(
                        "relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 max-md:py-2.5 text-left text-sm text-sidebar-foreground/80 transition-colors hover:text-sidebar-foreground",
                        state?.section === id && "font-medium text-sidebar-foreground",
                      )}
                    >
                      <Icon className="size-4" /> {label}
                    </button>
                  ))}
                </div>
              ))}
              {groups.length === 0 && <p className="px-2.5 text-sm text-muted-foreground">No matching settings</p>}
            </HoverHighlight>
          </div>
          )}
        </nav>
        {/* Keyed by section: each one starts at the top and fades in instead of inheriting the last one's scroll.
            Starts below the close button so its scrollbar doesn't run underneath it. */}
        <motion.div
          key={state?.section}
          className={cn("mt-10 min-h-0 min-w-0 flex-1 overflow-y-auto max-md:mt-12", phone && listed && "hidden")}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          {state?.section === "general" && <GeneralSection />}
          {state?.section === "account" && <AccountSection />}
          {state?.section === "sushi" && <SushiSection />}
          {state?.section === "providers" && <ProvidersSection providers={providers} onChanged={onProvidersChanged} />}
          {state?.section === "usage" && <UsageSection providers={providers} />}
          {state?.section === "search" && <SearchSection />}
          {state?.section === "speech" && <SpeechSection providers={providers} />}
          {state?.section === "voice" && <VoiceSection />}
          {state?.section === "images" && <ImagesSection providers={providers} />}
          {state?.section === "maps" && <MapsSection />}
          {state?.section === "flights" && <FlightsSection />}
          {state?.section === "memory" && <MemorySection />}
          {state?.section === "sharing" && <SharingSection />}
          {state?.section === "design" && <DesignSection />}
          {state?.section === "skills" && <SkillsSection />}
          {state?.section === "plugins" && <PluginsSection />}
          {state?.section === "changelog" && <ChangelogSection />}
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}

/** Settings on a phone: a bento of tiles like Home's, Sushi's own tile tall with the mascot on it. */
function SettingsBento({ groups, onOpen }: { groups: { group: string; items: NavItem[] }[]; onOpen: (id: SettingsSection) => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-8">
      {groups.map(({ group, items }) => (
        <section key={group} className="mb-5">
          <h2 className="px-1 pb-2 text-xs font-medium text-muted-foreground">{group}</h2>
          <div className="grid grid-flow-row-dense grid-cols-2 gap-3">
            {items.map((item) => (
              <SettingsTile key={item.id} item={item} onOpen={onOpen} />
            ))}
          </div>
        </section>
      ))}
      {groups.length === 0 && <p className="px-1 text-sm text-muted-foreground">No matching settings</p>}
    </div>
  );
}

function SettingsTile({ item: { id, label, hint, tint, icon: Icon }, onOpen }: { item: NavItem; onOpen: (id: SettingsSection) => void }) {
  const tall = id === "sushi";
  return (
    <motion.button
      type="button"
      onClick={() => onOpen(id)}
      whileTap={{ scale: 0.97 }}
      transition={{ type: "spring", stiffness: 520, damping: 34 }}
      className={cn(
        "relative flex min-h-28 min-w-0 flex-col items-start rounded-3xl border bg-card p-4 text-left shadow-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        tall && "row-span-2",
      )}
    >
      {tall ? (
        <span
          aria-hidden
          className="pointer-events-none flex w-full flex-1 items-end justify-center rounded-2xl pb-2"
          style={{ backgroundColor: `color-mix(in oklch, ${tint} 14%, transparent)` }}
        >
          <span className="origin-bottom scale-[1.6]">
            <Mascot busy={false} draft="" still />
          </span>
        </span>
      ) : (
        <span
          aria-hidden
          className="flex size-10 items-center justify-center rounded-2xl"
          style={{ backgroundColor: `color-mix(in oklch, ${tint} 14%, transparent)`, color: tint }}
        >
          <Icon className="size-5" />
        </span>
      )}
      <span className="mt-auto pt-3 text-[15px] font-semibold">{label}</span>
      <span className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{hint}</span>
    </motion.button>
  );
}

/** On Android, Back goes from a section to the list before it closes Settings. */
function SectionBack({ active, onBack }: { active: boolean; onBack: () => void }) {
  useBackKey(active ? 1 : 0, onBack);
  return null;
}

// --- general -----------------------------------------------------------------------

// "mono" is DM Mono so a monospace preference saved before the second one
// existed still resolves.
const FONTS: { value: ChatFont; label: string; family: string }[] = [
  { value: "sans", label: "Plus Jakarta Sans", family: '"Plus Jakarta Sans Variable", sans-serif' },
  { value: "serif", label: "Lora", family: '"Lora Variable", Georgia, serif' },
  { value: "mono", label: "DM Mono", family: '"DM Mono", ui-monospace, monospace' },
  { value: "space-mono", label: "Space Mono", family: '"Space Mono", ui-monospace, monospace' },
  { value: "opendyslexic", label: "OpenDyslexic", family: '"OpenDyslexic", sans-serif' },
];

/** Android has no What's new section (its notes are the GitHub releases'), so its version and updates live here. */
function AboutGroup() {
  const version = useAppVersion();
  return (
    <Group title="About">
      <VersionRow version={version} />
    </Group>
  );
}

function GeneralSection() {
  const { theme = "system", setTheme } = useTheme();
  const appearance = useAppearance();

  return (
    <Page>
      <SimpleModeGroup />
      <Group title="Appearance">
        <Setting title="Theme">
          <ThemePicker value={theme} onChange={(t) => transitionTheme(() => setTheme(t))} />
        </Setting>
        <Setting title="Accent color" description="Highlight color for the send button, commands and other accents.">
          <AccentPicker
            value={appearance.accent}
            onChange={(accent) => setAppearance({ accent })}
            custom={appearance.customAccent}
            onCustomChange={(customAccent) => setAppearance({ customAccent })}
          />
        </Setting>
        <Setting title="Chat font">
          <DropdownMenu
            label="Chat font"
            align="end"
            value={appearance.chatFont}
            onChange={(chatFont) => setAppearance({ chatFont })}
            items={FONTS.map((f) => ({ value: f.value, label: f.label, style: { fontFamily: f.family } }))}
          />
        </Setting>
        <Setting title="Transcript text size" description="Size of the conversation transcript text.">
          <Segmented
            label="Transcript text size"
            value={appearance.textSize}
            onChange={(textSize) => setAppearance({ textSize })}
            options={[
              { value: "small", label: "Small" },
              { value: "medium", label: "Medium" },
              { value: "large", label: "Large" },
            ]}
          />
        </Setting>
        <Setting
          title="Transcript width"
          description={
            appearance.width === "custom"
              ? `Custom, ${appearance.customWidth}px. Drag the column's edges in a chat, or pick a preset.`
              : "Maximum width of the transcript and composer columns. You can also drag the column's edges in a chat."
          }
        >
          <Segmented
            label="Transcript width"
            value={appearance.width}
            onChange={(width) => setAppearance({ width })}
            options={[
              { value: "narrow", label: "Narrow" },
              { value: "medium", label: "Medium" },
              { value: "wide", label: "Wide" },
            ]}
          />
        </Setting>
        <Setting title="Composer glass" description="How the message box shows the conversation scrolling behind it.">
          <Segmented
            label="Composer glass"
            value={appearance.glass}
            onChange={(glass) => setAppearance({ glass })}
            options={[
              { value: "frosted", label: "Frosted" },
              { value: "clear", label: "Clear" },
              { value: "tinted", label: "Tinted" },
              { value: "solid", label: "Solid" },
            ]}
          />
        </Setting>
        <Setting title="Motion" description="Reduce animation in streaming responses and other interface elements.">
          <Segmented
            label="Motion"
            value={appearance.motion}
            onChange={(motion) => setAppearance({ motion })}
            options={[
              { value: "system", label: "System" },
              { value: "reduced", label: "Reduced" },
            ]}
          />
        </Setting>
      </Group>
      <TemperatureGroup />
      <OnboardingGroup />
      {isAndroid && <AboutGroup />}
    </Page>
  );
}

/** Simple mode (`lib/simple.ts`): Sush as a plain chat app that answers quickly. */
function SimpleModeGroup() {
  const simple = useSimpleMode();
  return (
    <Group title="Simple mode">
      <Setting
        title="Simple mode"
        description="Sush as a plain chat app: type a question, get a short answer quickly. Hides Cowork, the extra pages and the controls under the message box, and keeps the model's thinking to a minimum. Turn it off any time here."
      >
        <Switch checked={simple} onCheckedChange={setSimpleMode} aria-label="Simple mode" />
      </Setting>
    </Group>
  );
}

function OnboardingGroup() {
  const atLaunch = useOnboardingAtLaunch();
  return (
    <Group title="Getting started">
      <Setting title="Welcome tour" description="Show the tour of Sush the next time it opens. It turns itself off once you finish or skip it.">
        <Switch checked={atLaunch} onCheckedChange={setOnboardingAtLaunch} aria-label="Welcome tour" />
      </Setting>
      <Setting title="Take the tour now" description="A quick walk through the look, Chat and Cowork, the sidebar and connecting a model.">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            closeSettings();
            openOnboarding();
          }}
        >
          Start tour
        </Button>
      </Setting>
    </Group>
  );
}

function TemperatureGroup() {
  const unit = useTemperatureUnit();
  const crm = useCrm();
  useEffect(() => {
    void loadCrm();
  }, []);
  return (
    <Group title="Units">
      <Setting title="Temperature" description="Used on weather and flight cards.">
        <Segmented label="Temperature" value={unit} onChange={setTemperatureUnit} options={TEMPERATURE_UNITS} />
      </Setting>
      <Setting title="Currency" description="Amounts in your CRM and workflows are in this currency. Changing it relabels them; it doesn't convert them.">
        <CurrencySelect
          value={crm.loaded ? crm.settings.currency : undefined}
          onChange={(currency) => {
            if (currency !== crm.settings.currency) void saveSettings({ ...crm.settings, currency });
          }}
        />
      </Setting>
    </Group>
  );
}

const THEMES = [
  { value: "system", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

/** Theme choices as little window previews, like macOS's Appearance setting. */
export function ThemePicker({ value, onChange }: { value: string; onChange: (theme: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Theme" className="flex gap-4">
      {THEMES.map((t) => {
        const selected = value === t.value;
        return (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(t.value)}
            className="group flex flex-col items-center gap-2 rounded-lg outline-none"
          >
            <span
              className={cn(
                "rounded-[10px] p-0.5 ring-2 transition-shadow",
                selected ? "ring-brand" : "ring-transparent group-hover:ring-foreground/15",
                "group-focus-visible:ring-ring/50",
              )}
            >
              <span className="relative block h-14 w-20 overflow-hidden rounded-lg ring-1 ring-foreground/10">
                {t.value === "system" ? (
                  <>
                    <ThemePreview mode="light" />
                    {/* The dark half, cut on a slant like the macOS Auto tile. */}
                    <span className="absolute inset-0" style={{ clipPath: "polygon(55% 0, 100% 0, 100% 100%, 45% 100%)" }}>
                      <ThemePreview mode="dark" />
                    </span>
                  </>
                ) : (
                  <ThemePreview mode={t.value} />
                )}
              </span>
            </span>
            <span className={cn("text-xs", selected ? "font-semibold text-foreground" : "text-muted-foreground")}>
              {t.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A miniature desktop: accent wallpaper, a menu bar strip and a window with traffic lights. */
function ThemePreview({ mode }: { mode: "light" | "dark" }) {
  const dark = mode === "dark";
  const panel = dark ? "#1c1c1e" : "#ffffff";
  return (
    <span
      className="absolute inset-0 bg-brand"
      style={{
        backgroundImage: dark
          ? "linear-gradient(135deg, rgb(0 0 0 / 0.55), rgb(0 0 0 / 0.15) 60%, rgb(255 255 255 / 0.1))"
          : "linear-gradient(135deg, rgb(255 255 255 / 0.75), rgb(255 255 255 / 0.35) 60%, rgb(255 255 255 / 0.1))",
      }}
      aria-hidden
    >
      <span
        className="absolute top-1.5 left-1.5 flex h-3.5 w-11 items-center rounded-sm px-1 shadow-sm"
        style={{ background: dark ? "rgb(28 28 30 / 0.85)" : "rgb(255 255 255 / 0.85)" }}
      >
        <span className="h-1.5 w-full rounded-full bg-brand" />
      </span>
      <span className="absolute top-7 left-5 flex h-10 w-16 gap-1 rounded-md p-1.5 shadow-md" style={{ background: panel }}>
        <span className="size-1.5 rounded-full bg-[#ff5f57]" />
        <span className="size-1.5 rounded-full bg-[#febc2e]" />
        <span className="size-1.5 rounded-full bg-[#28c840]" />
      </span>
    </span>
  );
}

export function AccentPicker({
  value,
  onChange,
  custom,
  onCustomChange,
}: {
  value: Accent;
  onChange: (accent: Accent) => void;
  custom: string;
  onCustomChange: (hex: string) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      {value === "custom" && (
        <ColorPicker
          label="Custom accent color"
          value={custom}
          onChange={onCustomChange}
          swatches={[]}
          triggerClassName="size-5 rounded-full ring-1 ring-foreground/15 transition-transform hover:scale-110"
        />
      )}
      <DropdownMenu
        label="Accent color"
        align="end"
        value={value}
        onChange={onChange}
        items={ACCENTS.map((a) => ({ ...a, icon: <AccentSwatch accent={a.value} /> }))}
      />
    </div>
  );
}

function AccentSwatch({ accent }: { accent: Accent }) {
  if (accent === "custom") {
    return (
      <span
        className="size-3.5 shrink-0 rounded-full"
        style={{ background: "conic-gradient(#f43f5e, #f59e0b, #22c55e, #06b6d4, #6366f1, #d946ef, #f43f5e)" }}
        aria-hidden
      />
    );
  }
  // data-accent scopes --brand to this swatch (index.css).
  return <span data-accent={accent} className="size-3.5 shrink-0 rounded-full bg-brand" aria-hidden />;
}

// --- account -----------------------------------------------------------------------

function AccountSection() {
  const { data: session } = useSession();
  const user = session?.user;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const setImage = async (image: string | null, done: string) => {
    try {
      await updateProfile({ image });
      toast.success(done);
    } catch (e) {
      toast.error(`Couldn't update your picture: ${errorMessage(e)}`);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await setImage(await photoToDataUrl(file), "Photo updated");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Page>
      <Group title="Account">
        <div className="flex items-center gap-4 py-4">
          <div className="relative shrink-0">
            <UserAvatar image={user?.image} name={user?.name} email={user?.email} className="size-16 text-2xl" />
            <DropdownMenuRoot>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Change picture"
                  className="absolute -right-1 -bottom-1 flex size-7 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-xs transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:text-foreground"
                >
                  <PencilIcon className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-48">
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                  <ImageIcon /> Upload photo
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPickerOpen(true)}>
                  <ShapesIcon /> Choose an avatar
                </DropdownMenuItem>
                {user?.image && (
                  <DropdownMenuItem variant="destructive" onSelect={() => void setImage(null, "Picture removed")}>
                    <Trash2Icon /> Remove
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenuRoot>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/heic"
              className="hidden"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-medium">{user?.name || "Unnamed"}</p>
            <p className="truncate text-sm text-muted-foreground">{user?.email}</p>
          </div>
        </div>
        <Setting title="Full name">
          <ProfileField
            label="Full name"
            value={user?.name ?? ""}
            autoComplete="name"
            onSave={async (name) => {
              if (!name) throw new Error("Name can't be empty.");
              await updateProfile({ name });
              return "Name updated";
            }}
          />
        </Setting>
        <Setting title="Email" description="The address you sign in with.">
          <p className="max-w-72 truncate text-sm text-muted-foreground">{user?.email}</p>
        </Setting>
        <Setting title="Password">
          <Button variant="outline" size="sm" onClick={() => setPasswordOpen(true)}>
            <KeyRoundIcon /> Change password
          </Button>
        </Setting>
        <Setting title="Sign out" description="Sign out of Sush on this device. Your chats stay on this computer.">
          <Button variant="outline" size="sm" onClick={() => void signOut()}>
            <LogOutIcon /> Sign out
          </Button>
        </Setting>
        <Setting title="Delete account" description="Permanently delete your Sush account. This can't be undone.">
          <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
            <Trash2Icon /> Delete account
          </Button>
        </Setting>
      </Group>
      <ConnectedAppsGroup />
      <AvatarPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        current={user?.image}
        onPick={(key) => {
          setPickerOpen(false);
          void setImage(avatarId(key), "Avatar updated");
        }}
      />
      <PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
      <DeleteAccountDialog open={deleteOpen} onOpenChange={setDeleteOpen} />
    </Page>
  );
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Apps linked with "Sign in with Sush" (Plinth), each with Disconnect. Read when the section opens. */
function ConnectedAppsGroup() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    connectedApps()
      .then(setApps)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const disconnect = async (app: ConnectedApp) => {
    try {
      await disconnectApp(app.id);
      setApps((list) => list?.filter((a) => a.id !== app.id) ?? null);
      toast.success(`${app.name} disconnected`);
    } catch (e) {
      toast.error(`Couldn't disconnect ${app.name}: ${errorMessage(e)}`);
    }
  };
  const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
  return (
    <Group title="Connected apps">
      {error ? (
        <p className="py-3 text-sm text-muted-foreground">Couldn't list connected apps: {error}</p>
      ) : apps?.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">No apps use your Sush account. In Plinth, choose Sign in with Sush in Settings → Account.</p>
      ) : (
        apps?.map((app) => (
          <Setting
            key={app.id}
            title={app.name}
            description={`Linked ${when(app.linkedAt)} · last used ${when(app.lastUsedAt)}${app.devices > 1 ? ` · ${app.devices} devices` : ""}`}
          >
            <Button variant="outline" size="sm" onClick={() => void disconnect(app)}>
              <LogOutIcon /> Disconnect
            </Button>
          </Setting>
        ))
      )}
    </Group>
  );
}

/**
 * A text field that saves when it loses focus or on Enter. `onSave` returns
 * the toast to show, or throws and the saved value comes back.
 */
function ProfileField({
  label,
  value,
  autoComplete,
  onSave,
}: {
  label: string;
  value: string;
  autoComplete?: string;
  onSave: (value: string) => Promise<string>;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  // Follow the account when it changes elsewhere (or after a save).
  useEffect(() => setDraft(value), [value]);

  const commit = async () => {
    const next = draft.trim();
    if (next === value || saving) return setDraft(value);
    setSaving(true);
    try {
      toast.success(await onSave(next));
    } catch (e) {
      toast.error(errorMessage(e));
      setDraft(value);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Input
      aria-label={label}
      value={draft}
      autoComplete={autoComplete}
      spellCheck={false}
      disabled={saving}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="h-9 w-72"
    />
  );
}

function AvatarPicker({
  open,
  onOpenChange,
  current,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current?: string | null;
  onPick: (key: string) => void;
}) {
  const selected = builtinAvatar(current)?.key;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>Choose an avatar</DialogTitle>
        <DialogDescription>Shown in the sidebar and on your account instead of a photo.</DialogDescription>
        <div role="radiogroup" aria-label="Avatars" className="grid grid-cols-4 gap-3 pt-2">
          {AVATARS.map((a) => (
            <button
              key={a.key}
              type="button"
              role="radio"
              aria-checked={selected === a.key}
              onClick={() => onPick(a.key)}
              className="group flex flex-col items-center gap-2 rounded-xl p-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span
                className={cn(
                  "rounded-full p-0.5 ring-2 transition-shadow",
                  selected === a.key ? "ring-brand" : "ring-transparent group-hover:ring-foreground/15",
                )}
              >
                <AvatarSprite avatar={a} className="size-16 rounded-full" />
              </span>
              <span className="text-center text-xs text-muted-foreground group-hover:text-foreground">{a.label}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
    setError("");
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError("The new password needs at least 8 characters.");
    if (next !== confirm) return setError("The new passwords don't match.");
    setSaving(true);
    try {
      await changePassword(current, next);
      toast.success("Password changed. Other devices were signed out.");
      onOpenChange(false);
      reset();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogTitle>Change password</DialogTitle>
        <DialogDescription>Signs you out everywhere else.</DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 pt-1">
          <Input type="password" placeholder="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required className="h-9" />
          <Input type="password" placeholder="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required className="h-9" />
          <Input type="password" placeholder="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required className="h-9" />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={saving} className="mt-1">
            {saving ? "Saving…" : "Change password"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setDeleting(true);
    try {
      // Clears the session, so the app drops back to the sign-in screen.
      await deleteAccount(password);
      toast.success("Your account was deleted.");
    } catch (err) {
      setError(errorMessage(err));
      setDeleting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (deleting) return;
        onOpenChange(o);
        if (!o) {
          setPassword("");
          setError("");
        }
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogTitle>Delete account?</DialogTitle>
        <DialogDescription>
          Your Sush account is deleted and you're signed out everywhere. Your chats, memory and workspaces are stored on this
          computer, not on our server, so they stay here.
        </DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 pt-1">
          <Input
            type="password"
            placeholder="Password"
            aria-label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
            className="h-9"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" variant="destructive" disabled={deleting || !password} className="mt-1">
            {deleting ? "Deleting…" : "Delete account"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
