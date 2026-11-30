// dev-server-command — dev-server aday-komut zinciri, TEK KAYNAK PROFİL (KATI #1).
//
// Tarihçe: 2026-07-14 güvenilirlik denetimi commandsFor hardcode switch'inin profillerden
// saptığını bulmuş, profil `dev`'i zincirin başına eklemişti (hibrit). 2026-07-16'da switch
// tümüyle silindi → non-Node zincir DOĞRUDAN profilden gelir: `dev` (web dev-server) önce,
// `run` (generic çalıştır) fallback. Bugünkü zincirle birebir (ör. python-pip: uvicorn →
// python main.py) ama sıfır hardcode. Node DOKUNULMAZ — commandsFor'un zengin script-tespiti
// (dev/dev:frontend/vite chain) profil jenerik `npm run dev`'ten iyidir (2026-07-14 dersi).

import { commandsFor, NODE_STACKS, type StackId } from "./intent-router/handlers/command.js";
import { withDepsBinOnPath } from "./dev-server-launcher.js";
import { loadProfile, resolveCommand } from "./profile-loader.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * SAF (prompt 93): `Procfile` metninden `web:` sürecinin komutu. Satır başındaki `web:`'den sonrası komut; `#` yorumları,
 * boş satırlar ve öteki süreç adları (`worker:` …) yok sayılır. `web` yoksa ya da komut boşsa null.
 */
export function procfileWebCommand(text: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^web\s*:\s*(.+)$/.exec(line);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return null;
}

/**
 * Dev-server için denenecek aday komutlar. Node: commandsFor aynen (script-tespiti; Procfile yok sayılır).
 * Non-Node: kökte `Procfile` `web:` süreci varsa (prompt 93; koşu 73) İLK aday — bağımlılık klasörünün `bin`'i PATH'te
 * (`deps_dir` profilden; yoksa önek yok) — ardından profil `dev` → `run` (dedup'lu). Procfile okunamazsa bugünkü zincir.
 * Profil yoksa ve Procfile yoksa boş liste — caller görünür hata verir (KATI #4: uydurma komut yok). TÜM dev-server
 * çağıranları (phase-5 launch, smoke-test/verify-feature re-launch, dast port türetme) bunu kullanmalı → tek kaynak.
 */
export async function devServerCandidates(
  stack: StackId,
  scripts: Record<string, string>,
  projectRoot?: string,
): Promise<string[]> {
  if (NODE_STACKS.has(stack)) return commandsFor(stack, "run", scripts);
  const profile = await loadProfile(stack);
  const chain = [resolveCommand(profile, "dev"), resolveCommand(profile, "run")]
    .filter((c): c is string => Boolean(c));
  if (projectRoot) {
    let web: string | null = null;
    try {
      web = procfileWebCommand(readFileSync(join(projectRoot, "Procfile"), "utf-8"));
    } catch {
      web = null; // Procfile yok ya da okunamadı → bugünkü zincir
    }
    if (web) chain.unshift(withDepsBinOnPath(web, projectRoot, profile?.deps_dir));
  }
  return [...new Set(chain)];
}
