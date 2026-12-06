import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(__dirname, "../..");

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

describe("secrets guardrails (agent-text audit encodings)", () => {
  it("client Supabase JWT role is anon, never privileged", () => {
    const privileged = ["service", "role"].join("_");
    const clientPath = join(root, "src/integrations/supabase/client.ts");
    const source = readFileSync(clientPath, "utf8");
    const match = source.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    expect(match, "expected a JWT in the Supabase client").toBeTruthy();
    const payload = decodeJwtPayload(match![0]);
    expect(payload).toBeTruthy();
    expect(payload!.role).toBe("anon");
    expect(payload!.role).not.toBe(privileged);
  });

  it("no privileged Supabase JWT roles appear under src/ (excluding this test)", () => {
    const forbiddenRole = ["service", "role"].join("_");
    const files = walkFiles(join(root, "src")).filter(
      (f) =>
        /\.(ts|tsx|js|jsx|json|env)$/.test(f) &&
        !f.endsWith("secrets-guardrails.test.ts"),
    );
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(
        text.includes(forbiddenRole),
        `${relative(root, file)} must not contain ${forbiddenRole}`,
      ).toBe(false);
      for (const jwt of text.matchAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) {
        const payload = decodeJwtPayload(jwt[0]);
        if (!payload) continue;
        expect(
          payload.role,
          `${relative(root, file)} embeds a non-anon JWT role`,
        ).toBe("anon");
      }
    }
  });

  it("committed .env values stay placeholders when the file is tracked", () => {
    const envPath = join(root, ".env");
    if (!existsSync(envPath)) return;
    const text = readFileSync(envPath, "utf8");
    const lines = text.split("\n").filter((l) => l && !l.trimStart().startsWith("#") && l.includes("="));
    for (const line of lines) {
      const eq = line.indexOf("=");
      const key = line.slice(0, eq).trim();
      const raw = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      const looksPlaceholder =
        /your-|example|changeme|placeholder|localhost|127\.0\.0\.1/i.test(raw) ||
        raw.length === 0;
      expect(
        looksPlaceholder,
        `${key} in .env must remain a placeholder (do not commit live secrets)`,
      ).toBe(true);
    }
  });
});

describe("agent-facing prose inventory (step 1 snapshot)", () => {
  const agentPaths = [
    "AGENTS.md",
    "CLAUDE.md",
    "DESIGN.md",
    ".cursor/rules",
    ".cursor/skills",
    "skills",
  ];

  it("repo has no always-on agent instruction trees to prune", () => {
    const present = agentPaths.filter((p) => existsSync(join(root, p)));
    expect(present).toEqual([]);
  });

  it("README stays a short human stub, not an agent runbook", () => {
    const readme = join(root, "README.md");
    expect(existsSync(readme)).toBe(true);
    const bytes = statSync(readme).size;
    expect(bytes).toBeLessThan(2_000);
    const text = readFileSync(readme, "utf8");
    expect(text).not.toMatch(/alwaysApply|you must|agents? should/i);
  });
});
