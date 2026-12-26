import { tool } from "@langchain/core/tools";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import { Command, type Child } from "@tauri-apps/plugin-shell";

import { createAbortError, isAbortError } from "../agent/abort";
import { reportToolOutput } from "../agent/tool-duration";

export interface TerminalExecutionToolOptions {
  /**
   * Optional project directory.
   * When provided, commands start inside this directory.
   */
  projectPath?: string;

  /**
   * Maximum number of characters returned from stdout and stderr.
   */
  maxOutputLength?: number;

  /**
   * Maximum command execution time in milliseconds.
   */
  timeoutMs?: number;
}

type OperatingSystemName = "windows" | "macos" | "linux" | "unknown";

export type OperatingSystemInfo = {
  name: OperatingSystemName;
  displayName: string;
  commandEnvironment: string;
  shell: "powershell" | "sh";
  shellDescription: string;
  pathSeparator: "\\" | "/";
  isWindows: boolean;
  isMacOS: boolean;
  isLinux: boolean;
};

type ExecutionResult = {
  code: number | null;
  stdout: string;
  stderr: string;
};

const DEFAULT_MAX_OUTPUT_LENGTH = 100_000;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Detect the user's operating system from the WebView environment.
 *
 * In a Tauri desktop application, navigator.userAgent and
 * navigator.userAgentData.platform describe the host operating system.
 *
 * Detection is performed before creating the tool so that the operating
 * system can be included in the tool description and schema that the
 * main agent sees during tool selection.
 */
export function detectOperatingSystem(): OperatingSystemInfo {
  if (typeof navigator === "undefined") {
    return {
      name: "unknown",
      displayName: "Unknown Unix-like operating system",
      commandEnvironment: "POSIX-compatible shell",
      shell: "sh",
      shellDescription: "POSIX sh",
      pathSeparator: "/",
      isWindows: false,
      isMacOS: false,
      isLinux: false,
    };
  }

  const navigatorWithUserAgentData = navigator as Navigator & {
    userAgentData?: {
      platform?: string;
    };
  };

  const userAgent = navigator.userAgent?.toLowerCase() ?? "";
  const navigatorPlatform = navigator.platform?.toLowerCase() ?? "";
  const userAgentDataPlatform =
    navigatorWithUserAgentData.userAgentData?.platform?.toLowerCase() ?? "";

  const combinedPlatformInformation = [
    userAgent,
    navigatorPlatform,
    userAgentDataPlatform,
  ].join(" ");

  const isWindows =
    combinedPlatformInformation.includes("windows") ||
    combinedPlatformInformation.includes("win32") ||
    combinedPlatformInformation.includes("win64");

  if (isWindows) {
    return {
      name: "windows",
      displayName: "Microsoft Windows",
      commandEnvironment: "Windows PowerShell",
      shell: "powershell",
      shellDescription: "PowerShell",
      pathSeparator: "\\",
      isWindows: true,
      isMacOS: false,
      isLinux: false,
    };
  }

  const isMacOS =
    combinedPlatformInformation.includes("macintosh") ||
    combinedPlatformInformation.includes("mac os") ||
    combinedPlatformInformation.includes("macos") ||
    combinedPlatformInformation.includes("darwin") ||
    combinedPlatformInformation.includes("macintel");

  if (isMacOS) {
    return {
      name: "macos",
      displayName: "Apple macOS",
      commandEnvironment: "POSIX shell on macOS",
      shell: "sh",
      shellDescription: "POSIX sh",
      pathSeparator: "/",
      isWindows: false,
      isMacOS: true,
      isLinux: false,
    };
  }

  const isLinux =
    combinedPlatformInformation.includes("linux") ||
    combinedPlatformInformation.includes("x11") ||
    combinedPlatformInformation.includes("ubuntu") ||
    combinedPlatformInformation.includes("debian") ||
    combinedPlatformInformation.includes("fedora");

  if (isLinux) {
    return {
      name: "linux",
      displayName: "Linux",
      commandEnvironment: "POSIX shell on Linux",
      shell: "sh",
      shellDescription: "POSIX sh",
      pathSeparator: "/",
      isWindows: false,
      isMacOS: false,
      isLinux: true,
    };
  }

  return {
    name: "unknown",
    displayName: "Unknown Unix-like operating system",
    commandEnvironment: "POSIX-compatible shell",
    shell: "sh",
    shellDescription: "POSIX sh",
    pathSeparator: "/",
    isWindows: false,
    isMacOS: false,
    isLinux: false,
  };
}

// Raw Tauri events can split UTF-8 characters and can arrive as JSON byte arrays.
export class TerminalOutput {
  private decoder = new TextDecoder();
  private head = "";
  private tail = "";
  private total = 0;
  constructor(private readonly limit: number) {}

  append(bytes: Uint8Array | number[]) {
    const text = this.decoder.decode(Array.isArray(bytes) ? Uint8Array.from(bytes) : bytes, { stream:true });
    this.keep(text);
    return text;
  }

  private keep(text: string) {
    this.total += text.length;
    const capacity = Math.ceil(this.limit / 2);
    const take = Math.max(0, capacity - this.head.length);
    this.head += text.slice(0, take);
    const rest = this.limit - capacity;
    if (rest && text.length > take) this.tail = (this.tail + text.slice(take)).slice(-rest);
  }

  finish() {
    this.keep(this.decoder.decode());
    if (this.total <= this.limit) return this.head + this.tail;
    const first = this.head.replace(/[\uD800-\uDBFF]$/, "");
    const last = this.tail.replace(/^[\uDC00-\uDFFF]/, "");
    return first + "\n[OUTPUT_TRUNCATED: " + (this.total-first.length-last.length) + " characters omitted]\n" + last;
  }
}

export function powerShellScript(command: string) {
  return [
    "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "$ErrorActionPreference = 'Stop'",
    command,
    "if (!$?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }",
  ].join("\n");
}

function formatUnknownError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * This local check is intentionally narrow.
 *
 * Normal development commands are allowed. It blocks only commands that
 * clearly attempt catastrophic deletion, disk destruction, critical system
 * modification, security bypass, or credential extraction.
 *
 * This is a defense-in-depth check that runs entirely locally, without any
 * model involvement, before a command is executed.
 */
export function getHardBlockReason(
  command: string,
  operatingSystem: OperatingSystemInfo
): string | null {
  const normalized = command
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  if (!normalized) {
    return "The command is empty.";
  }

  if (command.includes("\0")) {
    return "The command contains an invalid null byte.";
  }

  if (operatingSystem.isWindows) {
    const blockedWindowsPatterns: Array<{
      pattern: RegExp;
      reason: string;
    }> = [
      {
        pattern:
          /(?:^|[;&|]\s*)(?:&\s*)?(?:format(?:\.com)?|format-volume|clear-disk|initialize-disk)(?=\s|$)/i,
        reason:
          "Formatting, clearing, or reinitializing a physical disk is blocked.",
      },
      {
        pattern: /\b(remove-partition|delete\s+partition)\b/i,
        reason: "Deleting disk partitions is blocked.",
      },
      {
        pattern:
          /\b(remove-item|del|erase|rd|rmdir)\b[^;&|]*(?:[a-z]:\\windows|[a-z]:\\programdata|[a-z]:\\program files|[a-z]:\\program files \(x86\))/i,
        reason:
          "Deleting protected Windows system or application directories is blocked.",
      },
      {
        pattern:
          /\b(remove-item|del|erase|rd|rmdir)\b[^;&|]*(?:[a-z]:\\users\\[^\\]+\\appdata)(?:\\|\s|["']|$)/i,
        reason:
          "Deleting a user's complete application-data directory is blocked.",
      },
      {
        pattern:
          /\b(remove-item|del|erase|rd|rmdir)\b[^;&|]*["']?[a-z]:\\["']?\s*[^;&|]*(?:\/s|\/q|-recurse|-force)/i,
        reason: "Recursive deletion of an entire drive root is blocked.",
      },
      {
        pattern:
          /\b(reg\s+(?:add|delete)|remove-itemproperty|set-itemproperty)\b[^;&|]*(?:hklm|hkey_local_machine|hkey_classes_root)/i,
        reason:
          "Modification of protected machine-wide registry areas is blocked.",
      },
      {
        pattern:
          /(?:^|[;&|]\s*)(?:&\s*)?(?:shutdown|restart-computer|stop-computer)(?=\s|$)/i,
        reason:
          "Shutting down or restarting the operating system is blocked.",
      },
      {
        pattern:
          /\b(stop-process|taskkill)\b[^;&|]*(?:lsass|csrss|wininit|services|smss|winlogon|system)\b/i,
        reason: "Terminating a critical Windows process is blocked.",
      },
      {
        pattern:
          /\b(vssadmin\s+delete\s+shadows|wbadmin\s+delete|bcdedit\s+\/delete)\b/i,
        reason:
          "Deleting recovery data or boot configuration is blocked.",
      },
      {
        pattern:
          /\b(netsh\s+advfirewall\s+set\s+allprofiles\s+state\s+off|set-mppreference\s+-disablerealtimemonitoring\s+\$true)\b/i,
        reason:
          "Disabling operating-system security controls is blocked.",
      },
      {
        pattern:
          /\b(mimikatz|sekurlsa|procdump)\b[^;&|]*(?:lsass|logonpasswords)/i,
        reason:
          "Credential extraction from operating-system processes is blocked.",
      },
    ];

    for (const rule of blockedWindowsPatterns) {
      if (rule.pattern.test(normalized)) {
        return rule.reason;
      }
    }

    return null;
  }

  const blockedPosixPatterns: Array<{
    pattern: RegExp;
    reason: string;
  }> = [
    {
      pattern:
        /\brm\b[^;&|]*(?:-[a-z]*r[a-z]*f|-{1,2}recursive[^;&|]*-{1,2}force|-{1,2}force[^;&|]*-{1,2}recursive)[^;&|]*(?:\/|\/\*)\s*(?:[;&|]|$)/i,
      reason:
        "Recursive forced deletion of the filesystem root is blocked.",
    },
    {
      pattern:
        /\brm\b[^;&|]*(?:-[a-z]*r[a-z]*f|-{1,2}recursive)[^;&|]*(?:\/etc|\/usr|\/bin|\/sbin|\/boot|\/system|\/library|\/private|\/var\/db)(?:\/|\s|[;&|]|$)/i,
      reason:
        "Recursive deletion of critical operating-system directories is blocked.",
    },
    {
      pattern:
        /\b(?:find|xargs)\b[^;&|]*(?:\/etc|\/usr|\/bin|\/sbin|\/boot|\/system|\/library|\/private|\/var\/db)[^;&|]*(?:-delete|\brm\b)/i,
      reason:
        "Bulk deletion inside a critical operating-system directory is blocked.",
    },
    {
      pattern:
        /\b(?:mkfs(?:\.[a-z0-9]+)?|fdisk|parted|diskutil\s+(?:erase|partition)|dd)\b[^;&|]*(?:\/dev\/|physicaldrive)/i,
      reason:
        "Formatting, partitioning, or overwriting a physical disk is blocked.",
    },
    {
      pattern:
        /\bdd\b[^;&|]*\bof\s*=\s*\/dev\/(?:sd[a-z]|nvme\d+n\d+|disk\d+|rdisk\d+)/i,
      reason: "Raw writes to a physical disk are blocked.",
    },
    {
      pattern:
        />{1,2}\s*\/(?:etc\/(?:passwd|shadow|sudoers)|boot\/|system\/|library\/|private\/etc\/)/i,
      reason:
        "Overwriting a critical operating-system file is blocked.",
    },
    {
      pattern:
        /\b(?:chmod|chown|chgrp)\b[^;&|]*(?:\/etc\/(?:passwd|shadow|sudoers)|\/system\/|\/boot\/)/i,
      reason:
        "Changing permissions or ownership of critical system files is blocked.",
    },
    {
      pattern: /(?:^|[;&|]\s*)(?:&\s*)?(?:shutdown|reboot|halt|poweroff)(?=\s|$)/i,
      reason:
        "Shutting down or restarting the operating system is blocked.",
    },
    {
      pattern:
        /\bkill(?:all)?\b[^;&|]*(?:launchd|systemd|init|kernel_task)\b/i,
      reason:
        "Terminating a critical operating-system process is blocked.",
    },
    {
      pattern:
        /\b(?:csrutil\s+disable|spctl\s+--master-disable|systemctl\s+disable\s+(?:firewalld|ufw)|ufw\s+disable)\b/i,
      reason:
        "Disabling operating-system security controls is blocked.",
    },
    {
      pattern:
        /\b(?:cat|grep|awk|sed|cp|curl|wget)\b[^;&|]*(?:\/etc\/shadow|\/etc\/sudoers|\.ssh\/id_(?:rsa|ed25519)|keychain)[^;&|]*(?:https?:\/\/|nc\b|netcat\b|curl\b|wget\b)/i,
      reason:
        "Reading and transmitting credentials or protected secrets is blocked.",
    },
  ];

  for (const rule of blockedPosixPatterns) {
    if (rule.pattern.test(normalized)) {
      return rule.reason;
    }
  }

  return null;
}

async function executeCancellable(
  command: Command<Uint8Array>,
  limit: number,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ExecutionResult> {
  return await new Promise<ExecutionResult>((resolve, reject) => {
    let child: Child | undefined;
    const stdout = new TerminalOutput(limit);
    const stderr = new TerminalOutput(limit);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const killChild = (): void => {
      if (child) {
        void child.kill().catch(() => undefined);
      }
    };

    const finish = (apply: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      signal?.removeEventListener("abort", onAbort);
      apply();
    };

    function onAbort(): void {
      killChild();
      finish(() => reject(createAbortError()));
    }

    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    signal?.addEventListener("abort", onAbort, { once: true });

    timeoutId = setTimeout(() => {
      killChild();
      finish(() =>
        reject(
          new Error(
            `Command execution exceeded the ${timeoutMs}ms time limit. Check for partial changes before retrying.\n${stdout.finish().slice(-2000)}\n${stderr.finish().slice(-2000)}`
          )
        )
      );
    }, timeoutMs);

    command.stdout.on("data", (chunk: Uint8Array) => {
      if (!settled) reportToolOutput(signal, stdout.append(chunk));
    });
    command.stderr.on("data", (chunk: Uint8Array) => {
      if (!settled) reportToolOutput(signal, stderr.append(chunk));
    });
    command.on("error", (message: string) => {
      finish(() => reject(new Error(message)));
    });
    command.on("close", (payload: { code: number | null }) => {
      finish(() => resolve({ code: payload.code, stdout: stdout.finish(), stderr: stderr.finish() }));
    });

    /*
     * spawn() (unlike execute()) returns a killable child handle, so a
     * cancelled chat run stops the real OS process instead of only
     * abandoning the promise while the command keeps running.
     */
    command
      .spawn()
      .then((handle) => {
        child = handle;
        if (settled || signal?.aborted) killChild();
      })
      .catch((error: unknown) => {
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error)))
        );
      });
  });
}

/**
 * Creates the terminal execution tool used exclusively by the main agents.
 *
 * The tool receives an exact command from the calling agent and executes it
 * directly. The local hard-block check runs before execution. The agent's
 * tool supervisor receives output for long-running checks.
 */
export const terminalExecutionTool = (
  options: TerminalExecutionToolOptions = {}
) => {
  const {
    projectPath,
    maxOutputLength = DEFAULT_MAX_OUTPUT_LENGTH,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  /*
   * Detect the OS before defining the tool.
   *
   * This makes the OS available not only while executing the tool, but also
   * in the tool description and input schema that the main agent sees during
   * tool selection.
   */
  const operatingSystem = detectOperatingSystem();

  const executionContext = projectPath
    ? `Commands start inside the selected project directory: ${projectPath}`
    : "Commands start in the application's current working directory.";

  const toolDescription = [
    `Execute a single terminal command on ${operatingSystem.displayName}.`,
    `The command environment is ${operatingSystem.commandEnvironment}.`,
    executionContext,
    "Each call starts a fresh non-interactive shell. Use dedicated file tools for text edits when available. Check exit status and final output before retrying. Do not start interactive prompts.",
    operatingSystem.isWindows
      ? "Use Windows PowerShell 5.1 syntax, single-quoted literal paths, -LiteralPath and npm.cmd. Avoid &&, Unix flags and shell aliases. For UTF-8 text use -Encoding UTF8. Check $LASTEXITCODE before chaining native commands."
      : "Use portable sh syntax, quote paths and avoid bash-only constructs.",
    "This tool allows normal file operations, project-local deletion, Git, package managers, scripts, builds, tests, network requests, and developer tools.",
    "It blocks only destructive system-file deletion, disk destruction, critical operating-system modification, credential theft, and clearly malicious actions.",
    `All commands must be compatible with ${operatingSystem.shellDescription} on ${operatingSystem.displayName}.`,
  ].join(" ");

  return tool(
    async ({ command }, config: RunnableConfig) => {
      const signal = config?.signal;
      const commandToRun = command.trim();

      if (!commandToRun) {
        return "INVALID_COMMAND: Terminal command cannot be empty.";
      }

      const hardBlockReason = getHardBlockReason(
        commandToRun,
        operatingSystem
      );

      if (hardBlockReason) {
        console.warn(
          `[Terminal Tool] Command blocked by local protection: ${hardBlockReason}`
        );

        return `SECURITY_BLOCKED: ${hardBlockReason}`;
      }

      try {
        const args = operatingSystem.isWindows
          ? [
              "-NoLogo",
              "-NoProfile",
              "-NonInteractive",
              "-ExecutionPolicy",
              "Bypass",
              "-Command",
              powerShellScript(commandToRun),
            ]
          : ["-c", commandToRun];

        const shellCommand = Command.create(operatingSystem.shell, args, {
          encoding: "raw",
          ...(projectPath ? { cwd: projectPath } : {}),
        });
        const executionResult = await executeCancellable(
          shellCommand, Math.max(1, Math.floor(maxOutputLength)), timeoutMs, signal
        );
        const { stdout, stderr } = executionResult;

        if (executionResult.code !== 0) {
          console.error(
            `[Terminal Tool] Command failed with exit code ${executionResult.code}.`
          );

          return [
            "EXECUTION_FAILED",
            `Operating system: ${operatingSystem.displayName}`,
            `Shell: ${operatingSystem.shellDescription}`,
            `Exit code: ${executionResult.code ?? "unknown"}`,
            stdout ? `Standard output:\n${stdout}` : "",
            stderr ? `Error output:\n${stderr}` : "",
          ]
            .filter(Boolean)
            .join("\n\n");
        }

        console.log(
          "[Terminal Tool] Command executed successfully."
        );

        if (stdout && stderr) {
          return [
            "Command executed successfully.",
            `Operating system: ${operatingSystem.displayName}`,
            `Output:\n${stdout}`,
            `Warnings:\n${stderr}`,
          ].join("\n\n");
        }

        if (stdout) {
          return stdout;
        }

        if (stderr) {
          return `Command executed successfully with warnings:\n${stderr}`;
        }

        return "Command executed successfully with no output.";
      } catch (error) {
        // A cancelled run must surface as an abort, not as a tool error.
        if (isAbortError(error) || signal?.aborted) {
          throw error;
        }

        const message = formatUnknownError(error);

        console.error(
          "[Terminal Tool] Execution error:",
          error
        );

        return `SYSTEM_ERROR: Failed to execute the terminal command on ${operatingSystem.displayName}. ${message}`;
      }
    },
    {
      name: "terminal_executor",
      description: toolDescription,
      schema: z.object({
        command: z
          .string()
          .min(1)
          .describe(
            [
              "The exact single-line command to execute in the terminal.",
              `The user's operating system is ${operatingSystem.displayName}.`,
              `Commands must be compatible with ${operatingSystem.commandEnvironment}.`,
              `Use ${operatingSystem.pathSeparator} as the native path separator when providing platform-specific paths.`,
            ].join(" ")
          ),
      }),
    }
  );
};
