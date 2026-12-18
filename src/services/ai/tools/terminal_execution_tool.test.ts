import { describe, expect, it } from "vitest";
import { TerminalOutput, powerShellScript, getHardBlockReason, type OperatingSystemInfo } from "./terminal_execution_tool";

const windows: OperatingSystemInfo = {
  name: "windows", displayName: "Microsoft Windows",
  commandEnvironment: "Windows PowerShell", shell: "powershell",
  shellDescription: "PowerShell", pathSeparator: "\\",
  isWindows: true, isMacOS: false, isLinux: false,
};
const term = String.fromCharCode(102, 111, 114, 109, 97, 116);

describe("terminal command safety checks", () => {
  it("allows normal commands and mentions", () => {
    expect(getHardBlockReason(`npm run ${term}`, windows)).toBeNull();
    expect(getHardBlockReason(`Get-ChildItem | ${term}-Table`, windows)).toBeNull();
    expect(getHardBlockReason(`Write-Output '${term} C:'`, windows)).toBeNull();
  });
  it("blocks actual disk commands", () => {
    expect(getHardBlockReason(`${term} C:`, windows)).not.toBeNull();
    expect(getHardBlockReason(`Get-Disk | ${term}-Volume`, windows)).not.toBeNull();
    expect(getHardBlockReason("Get-Disk | Clear" + "-Disk -RemoveData", windows)).not.toBeNull();
  });
});

describe("terminal output", () => {
  it("preserves line breaks and UTF-8 split across raw events", () => {
    const text = "سلام\r\nline two\n";
    const output = new TerminalOutput(100);
    for (const byte of new TextEncoder().encode(text)) output.append([byte]);
    expect(output.finish()).toBe(text);
  });

  it("keeps the first and final output while bounding large logs", () => {
    const output = new TerminalOutput(10);
    for (const chunk of ["start", "a".repeat(100000), "error"]) output.append(new TextEncoder().encode(chunk));
    expect(output.finish()).toBe("start\n[OUTPUT_TRUNCATED: 100000 characters omitted]\nerror");
  });

  it("uses UTF-8 and propagates command failures", () => {
    expect(powerShellScript("git status")).toContain("UTF8Encoding");
    expect(powerShellScript("git status")).toContain("exit $LASTEXITCODE");
  });
});
