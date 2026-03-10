import {
  ActionPanel,
  Action,
  List,
  LocalStorage,
  showToast,
  Toast,
  closeMainWindow,
  Icon,
  getApplications,
} from "@raycast/api";
import { useState, useEffect, useCallback } from "react";
import { runAppleScript } from "@raycast/utils";
import { execFile as execFileCb } from "child_process";
import { promisify } from "util";
import { existsSync } from "fs";
import { homedir } from "os";

const execFileAsync = promisify(execFileCb);

const STORAGE_KEY = "recentProjectPaths";
const TERMINAL_STORAGE_KEY = "selectedTerminal";
const MAX_RECENT_PATHS = 10;

const AGENTS = [
  { title: "Claude", value: "claude" },
  { title: "Gemini", value: "gemini" },
  { title: "Codex", value: "codex" },
];

const KNOWN_TERMINALS = [
  { title: "Terminal", bundleId: "com.apple.Terminal", value: "terminal" },
  { title: "iTerm2", bundleId: "com.googlecode.iterm2", value: "iterm2" },
  { title: "Warp", bundleId: "dev.warp.Warp-Stable", value: "warp" },
  { title: "Alacritty", bundleId: "org.alacritty", value: "alacritty" },
  { title: "Kitty", bundleId: "net.kovidgoyal.kitty", value: "kitty" },
  { title: "WezTerm", bundleId: "com.github.wez.wezterm", value: "wezterm" },
  { title: "Ghostty", bundleId: "com.mitchellh.ghostty", value: "ghostty" },
];

function expandTilde(path: string): string {
  if (path === "~" || path.startsWith("~/")) {
    return homedir() + path.slice(1);
  }
  return path;
}

function escapeForShell(s: string): string {
  return "'" + expandTilde(s).replace(/'/g, "'\\''") + "'";
}

function escapeForAppleScript(s: string): string {
  return expandTilde(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function launchInTerminal(terminalValue: string, command: string) {
  const escapedCommand = escapeForAppleScript(command);
  const shell = process.env.SHELL || "/bin/zsh";

  switch (terminalValue) {
    case "terminal":
      await runAppleScript(`tell application "Terminal"
        activate
        do script "${escapedCommand}"
      end tell`);
      break;
    case "iterm2":
      await runAppleScript(`tell application "iTerm"
        activate
        set newWindow to (create window with default profile)
        tell current session of newWindow
          write text "${escapedCommand}"
        end tell
      end tell`);
      break;
    case "warp":
      await runAppleScript(`tell application "Warp"
        activate
        do script "${escapedCommand}"
      end tell`);
      break;
    case "alacritty":
      await execFileAsync("open", ["-na", "Alacritty", "--args", "-e", shell, "-lic", command]);
      break;
    case "kitty":
      await execFileAsync("open", ["-na", "kitty", "--args", shell, "-lic", command]);
      break;
    case "wezterm":
      await execFileAsync("open", ["-na", "WezTerm", "--args", "start", "--", shell, "-lic", command]);
      break;
    case "ghostty":
      await execFileAsync("open", ["-na", "Ghostty", "--args", "-e", shell, "-lic", command]);
      break;
  }
}

async function getRecentPaths(): Promise<string[]> {
  const raw = await LocalStorage.getItem<string>(STORAGE_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

async function addRecentPath(path: string): Promise<string[]> {
  const paths = await getRecentPaths();
  const updated = [path, ...paths.filter((p) => p !== path)].slice(0, MAX_RECENT_PATHS);
  await LocalStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

async function removeRecentPath(path: string): Promise<string[]> {
  const paths = await getRecentPaths();
  const updated = paths.filter((p) => p !== path);
  await LocalStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

export default function Command() {
  const [agent, setAgent] = useState<string>("");
  const [recentPaths, setRecentPaths] = useState<string[]>([]);
  const [searchText, setSearchText] = useState<string>("");
  const [terminals, setTerminals] = useState<typeof KNOWN_TERMINALS>([]);
  const [terminal, setTerminal] = useState<string>("");

  useEffect(() => {
    getRecentPaths().then(setRecentPaths);
  }, []);

  useEffect(() => {
    async function loadTerminals() {
      const apps = await getApplications();
      const bundleIds = new Set(apps.map((a) => a.bundleId));
      const available = KNOWN_TERMINALS.filter((t) => bundleIds.has(t.bundleId));
      setTerminals(available);

      const saved = await LocalStorage.getItem<string>(TERMINAL_STORAGE_KEY);
      if (saved && available.some((t) => t.value === saved)) {
        setTerminal(saved);
      } else if (available.length > 0) {
        setTerminal(available[0].value);
      }
    }
    loadTerminals();
  }, []);

  const currentTerminalTitle = terminals.find((t) => t.value === terminal)?.title ?? "Terminal";

  const filteredPaths = searchText
    ? recentPaths.filter((p) => p.toLowerCase().includes(searchText.toLowerCase()))
    : recentPaths;

  const showCustomPath = searchText && !recentPaths.includes(searchText);

  const launchSandbox = useCallback(
    async (path: string, terminalOverride?: string) => {
      const t = terminalOverride || terminal;

      if (!path.trim()) {
        await showToast({ style: Toast.Style.Failure, title: "Path cannot be empty" });
        return;
      }

      const expandedPath = expandTilde(path.trim());
      if (!existsSync(expandedPath)) {
        await showToast({ style: Toast.Style.Failure, title: "Path does not exist", message: expandedPath });
        return;
      }

      if (!agent) {
        await showToast({ style: Toast.Style.Failure, title: "No agent selected" });
        return;
      }

      if (!t) {
        await showToast({ style: Toast.Style.Failure, title: "No terminal app found" });
        return;
      }

      await showToast({ style: Toast.Style.Animated, title: "Launching Hole sandbox..." });

      const updated = await addRecentPath(path);
      setRecentPaths(updated);

      const command = `hole start ${agent} ${escapeForShell(path)}`;

      try {
        await launchInTerminal(t, command);
        await LocalStorage.setItem(TERMINAL_STORAGE_KEY, t);
      } catch (error) {
        await showToast({
          style: Toast.Style.Failure,
          title: "Failed to launch sandbox",
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      await closeMainWindow();
    },
    [agent, terminal],
  );

  const handleRemove = useCallback(async (path: string) => {
    const updated = await removeRecentPath(path);
    setRecentPaths(updated);
    await showToast({ style: Toast.Style.Success, title: "Removed from recent projects" });
  }, []);

  function buildActions(path: string, isRecent = false) {
    return (
      <ActionPanel>
        <Action
          title={`Launch in ${currentTerminalTitle}`}
          icon={Icon.Terminal}
          onAction={() => launchSandbox(path)}
        />
        {terminals.length > 1 && (
          <ActionPanel.Submenu title="Open In..." icon={Icon.Window}>
            {terminals.map((t) => (
              <Action key={t.value} title={t.title} onAction={() => launchSandbox(path, t.value)} />
            ))}
          </ActionPanel.Submenu>
        )}
        {isRecent && (
          <Action
            title="Remove from Recent"
            icon={Icon.Trash}
            style={Action.Style.Destructive}
            shortcut={{ modifiers: ["cmd"], key: "d" }}
            onAction={() => handleRemove(path)}
          />
        )}
      </ActionPanel>
    );
  }

  return (
    <List
      filtering={false}
      searchText={searchText}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder="Type a project path..."
      searchBarAccessory={
        <List.Dropdown tooltip="Select Agent" storeValue={true} onChange={setAgent}>
          {AGENTS.map((a) => (
            <List.Dropdown.Item key={a.value} title={a.title} value={a.value} />
          ))}
        </List.Dropdown>
      }
    >
      {!searchText && recentPaths.length === 0 && (
        <List.EmptyView title="No Recent Projects" description="Type a project path to get started" />
      )}

      {showCustomPath && (
        <List.Item icon={Icon.Folder} title={searchText} subtitle="Use this path" actions={buildActions(searchText)} />
      )}

      {filteredPaths.length > 0 && (
        <List.Section title="Recent Projects">
          {filteredPaths.map((path) => (
            <List.Item key={path} icon={Icon.Clock} title={path} actions={buildActions(path, true)} />
          ))}
        </List.Section>
      )}
    </List>
  );
}
