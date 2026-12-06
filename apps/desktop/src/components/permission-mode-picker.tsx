// The composer's permission control. In a chat it is a toggle: on = Auto (connector and app
// tools run on their own), off = Manual (asks first). In a Cowork session edits and commands
// follow the folder's mode instead (decided in Rust, `workspace::tools::approval`), so there it
// becomes the folder's mode picker, the same setting as the header's folder chip, with the
// connector toggle kept as one row of its menu.

import { ChevronDownIcon, EyeIcon, HandIcon, ZapIcon } from "lucide-react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setPrefs, usePrefs } from "@/lib/library";
import { errorMessage } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { setWorkspaceMode, useWorkspace, WORKSPACE_MODES, workspaceMode, type WorkspaceMode } from "@/lib/workspaces";

const PILL = "flex h-7 cursor-pointer items-center gap-2 rounded-full border pl-2.5 pr-1.5 text-xs font-medium shadow-xs transition-colors";
const AUTO_TONE =
  "border-sush/50 bg-sush/15 text-sush-deep hover:bg-sush/25 dark:bg-sush/20 dark:text-sush dark:hover:bg-sush/30";
const ASK_TONE =
  "border-amber-500/50 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:bg-amber-500/20 dark:text-amber-300 dark:hover:bg-amber-500/30";
const READ_TONE = "border-foreground/10 bg-foreground/[0.03] text-muted-foreground hover:bg-foreground/[0.06] dark:border-white/10 dark:bg-white/5";

export function PermissionModePicker({ workspaceId }: { workspaceId?: string }) {
  const workspace = useWorkspace(workspaceId);
  return workspace ? <FolderModePicker workspace={workspace} /> : <AutoToggle />;
}

function AutoToggle() {
  const auto = usePrefs().permissionMode === "auto";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={auto}
      aria-label="Auto mode"
      title={
        auto
          ? "Auto: Sush runs on its own and pauses to ask if anything looks unsafe."
          : "Manual: Sush asks before using connector tools."
      }
      onClick={() => setPrefs({ permissionMode: auto ? "manual" : "auto" })}
      className={cn(PILL, auto ? AUTO_TONE : ASK_TONE)}
    >
      {auto ? <ZapIcon className="size-3.5 fill-current" /> : <HandIcon className="size-3.5" />}
      {/* In a narrow composer the icon and switch say it; the word comes back when there's room. */}
      <span className="hidden @md:inline">{auto ? "Auto" : "Manual"}</span>
      <span
        aria-hidden
        className={cn(
          "relative h-4 w-7 rounded-full transition-colors",
          auto ? "bg-sush-deep dark:bg-sush" : "bg-amber-500/50 dark:bg-amber-400/50",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-3 rounded-full bg-white shadow-sm transition-all",
            auto ? "left-3.5" : "left-0.5",
          )}
        />
      </span>
    </button>
  );
}

const MODE_LOOK: Record<WorkspaceMode, { icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  "read-only": { icon: EyeIcon, tone: READ_TONE },
  ask: { icon: HandIcon, tone: ASK_TONE },
  "auto-edits": { icon: ZapIcon, tone: AUTO_TONE },
};

function FolderModePicker({ workspace }: { workspace: NonNullable<ReturnType<typeof useWorkspace>> }) {
  const connectorsAuto = usePrefs().permissionMode === "auto";
  const mode = WORKSPACE_MODES.find((m) => m.value === workspaceMode(workspace))!;
  const { icon: Icon, tone } = MODE_LOOK[mode.value];
  const pick = (value: string) => {
    void setWorkspaceMode(workspace, value as WorkspaceMode).catch((e) => toast.error(errorMessage(e)));
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Permissions in ${workspace.name}: ${mode.label}`}
          title={`${mode.label}: ${mode.hint}`}
          className={cn(PILL, "pr-2", tone)}
        >
          <Icon className={cn("size-3.5", mode.value === "auto-edits" && "fill-current")} />
          <span className="hidden @md:inline">{mode.short}</span>
          <ChevronDownIcon className="size-3 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
          In {workspace.name}, edits and commands
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mode.value} onValueChange={pick}>
          {WORKSPACE_MODES.map((m) => {
            const { icon: ItemIcon } = MODE_LOOK[m.value];
            return (
              <DropdownMenuRadioItem key={m.value} value={m.value} className="items-start">
                <ItemIcon className="mt-0.5 size-4 shrink-0" />
                <span className="flex flex-col gap-0">
                  <span>{m.label}</span>
                  <span className="text-xs text-muted-foreground">{m.hint}</span>
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={connectorsAuto}
          onCheckedChange={(on) => setPrefs({ permissionMode: on ? "auto" : "manual" })}
          onSelect={(e) => e.preventDefault()}
          className="items-start"
        >
          <span className="flex flex-col gap-0">
            <span>Run connectors without asking</span>
            <span className="text-xs text-muted-foreground">
              Connector, Board and CRM tools, in every chat. Anything that looks unsafe or spends money still asks.
            </span>
          </span>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
