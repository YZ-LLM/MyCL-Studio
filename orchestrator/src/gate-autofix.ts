// gate-autofix — auto-düzeltilebilir mekanik gate'lerin (lint vb.) KENDİ İÇİNDE düzeltmesi.
//
// YZLLM (2026-06-10): "lint ayrı bir faz; o faza gelince ÇALIŞMASI (düzeltip geçmesi) gerekiyordu." Sorun: lint
// fazının tek otomatik silahı `eslint --fix` ve o `no-unused-vars` gibi şeyleri SİLMEZ → faz fail olup 1 satırlık
// işi debug→Faz 8 codegen döngüsüne atıyordu (orantısız). Çözüm: deterministik fix_cmd yetmezse, fazın İÇİNDE,
// TAM o hatalara odaklı MİNİMAL bir düzeltme yap (Edit) + caller gate'i yeniden koşar. Backend-aware
// (createCodegenBackend → cli/api). Yalnız bildirilen hataları düzeltir; refactor/davranış değişikliği YOK.

import { createCodegenBackend } from "./codegen/backend.js";
import { TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import type { ToolDef } from "./claude-api.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { buildProjectFacts } from "./project-facts.js";
import { snapshotBeforeAutofix, type FixSnapshot } from "./fix-snapshot.js";
import { appendAudit } from "./audit.js";
import type { MyclConfig } from "./config.js";
import type { PhaseId, State } from "./types.js";
import { isAbsolute, relative } from "node:path";
import { managedAppInstruction } from "./tool-policy.js";
import { E2E_UNIQUE_DATA_RULES } from "./playwright-setup.js";
import { managedAppUrl } from "./process-utils.js";
import { loadProfile, resolveCommand } from "./profile-loader.js";
import { salientInstallError, tryInstallDeps } from "./service-provision.js";

/** Düzeltmenin sonucu: koştu mu + ajanın düzenlediği dosyalar (code-edit kayıtlarıyla aynı kaynak). */
export interface GateAutofixResult {
  ran: boolean;
  editedFiles: string[];
  /** Düzeltmeden ÖNCE alınan yedek (prompt 49: tutmayan mahkeme yönlendirmeli deneme bununla geri alınır). */
  snapshot?: FixSnapshot;
}

/**
 * Prompt 95 (koşu 74): düzeltme ruff BLE001 için hata kaydı yakalamasını `except sqlite3.Error`'a daralttı, şablonun testi
 * (h) ("recordError fırlatsa da istek bozulmaz") kırıldı; Faz 14 geri genişletti, Faz 10 yine daralttı (iki tur). Kuralı
 * susturmak değil (o yasak kalır), kuralın kabul ettiği biçime geçmek: yığın iziyle günlüğe yaz ya da yeniden fırlat.
 */
export const BROAD_CATCH_LINT_RULE: readonly string[] = [
  "- If a lint finding flags a deliberate broad catch that a test exercises (e.g. error recording that must never",
  "  break the request path), do NOT narrow the caught type or change the behavior; rewrite the handler into the form",
  "  the rule itself accepts — for ruff BLE001 log the exception with its traceback (`logger.exception(...)`) or re-raise.",
];

/**
 * Bağımlılık açığı düzeltme kuralları (yönergenin parçası; 2026-11-29 prompt 65). Koşu 57: düzeltme açıklı DOĞRUDAN
 * bağımlılıkları (`vite`, `vitest`) `overrides`'a koydu ama `devDependencies`'teki kendi aralıklarına dokunmadı; npm kurulumu
 * `EOVERRIDE — Override for vite@^5.4.0 conflicts with direct dependency` ile düştü, Faz 13 ~7,5 dk sürdü (koşu 55-56'da aynı
 * bulgular faz içinde 30-60 sn'de çözülmüştü). Stack bağımsız; npm örnekleri parantez içinde.
 */
export const DEPENDENCY_UPGRADE_RULES: readonly string[] = [
  "- If the vulnerable package is a DIRECT dependency (listed in the dependency manifest itself — e.g. `dependencies`,",
  "  `devDependencies` or the stack's equivalent sections), raise ITS OWN version range to the \"düzeltildiği sürüm\"",
  "  (fixed version) the finding line names. Do NOT put a direct dependency into a version-override field (e.g.",
  "  `overrides` / `resolutions` in npm/yarn) — npm rejects that with EOVERRIDE and the install fails.",
  "- For a vulnerable TRANSITIVE dependency you may upgrade the parent package or use the package manager's",
  "  version-override field (e.g. `overrides` in npm); target the \"düzeltildiği sürüm\" (fixed version) the",
  "  finding line names. The override field is ONLY for transitive packages.",
  // Prompt 134 (deneme 106): `overrides: { "react-router": "^7.18.3" }` → react-router-dom 6 altında react-router 7; uygulama
  // bozuldu, Faz 16'nın düzeltmesi override'ı geri alıp açığı geri getirdi.
  "- If the vulnerable package is TRANSITIVE and its fixed version is a MAJOR version jump from what the parent",
  "  expects, do NOT force it with `overrides` / `resolutions` — that breaks the parent (e.g. forcing react-router 7",
  "  under react-router-dom 6). Upgrade the DIRECT dependency that pulls it in (e.g. react-router-dom) to a version",
  "  that ships the fixed transitive package. If you can run the package manager's read-only",
  "  version query, read current versions with it; otherwise do not guess an old exact version from memory.",
];

/**
 * Mahkeme "escalate" (kuşkulu) dediğinde düzeltme ajanına giden bölüm (prompt 49). Mahkeme bazı bulguları
 * yanlış alarm, bazılarını gerçek sayıp kök nedeni yazmış olabilir; ajan kök nedeni düzeltir, yanlış alarmı
 * "düzeltmez" (ör. kullanılan import'u silmez). Kapı ayarı ÖLÇMEYİ DOĞRULTACAK biçimde düzeltilebilir
 * (ör. eksik `react/jsx-uses-vars`), ölçmeyi KAPATACAK biçimde değil — kapı bütünlüğü kuralı aynen geçerli.
 */
export function courtEscalatedGuidanceLines(courtSummary: string): string[] {
  return [
    "COURT ANALYSIS — an INDEPENDENT court (a skeptic separate from the orchestrator, judging from its own",
    "evidence) reviewed this gate failure and found it DOUBTFUL: some findings may be false alarms of a",
    "mis-measuring gate, others real. Its reasoning:",
    courtSummary.slice(0, 1500),
    "",
    "COURT-GUIDED FIX RULES:",
    "- Fix the REAL root cause the court names.",
    "- Do NOT \"fix\" a finding the court called a false alarm the way the gate reports it (e.g. do NOT delete an",
    "  import that is actually used just because the gate calls it unused). Fix the findings it called real.",
    "- You MAY fix the gate's configuration so that it MEASURES CORRECTLY (e.g. add a missing rule such as",
    "  `react/jsx-uses-vars` so used JSX components are not reported as unused). Making it measure correctly is",
    "  allowed; making it stop measuring is forbidden: never disable a rule, lower a threshold, exclude a file,",
    "  or add `eslint-disable`/`ts-ignore` (GATE INTEGRITY below still applies in full).",
    "- A config fix of that kind is the one exception to \"touch only the file:line each error points to\".",
    "",
  ];
}

/**
 * SAF (2026-11-28, prompt 38): düzeltmenin dokunduğu dosyalardan biri profilin `manifest_files` listesinde mi?
 * Öyleyse kapı yeniden koşmadan önce kurulum gerekir (kilit dosyası ve kurulu paketler manifestle eşleşsin; osv-scan
 * kilidi okur, gerileme koruması kurulu paketle koşar). Liste girdileri köke göredir; `*` joker (ör. `*.csproj`)
 * dosya adına uygulanır. Kök dışı ya da eşleşmeyen yollar sayılmaz.
 */
export function fixTouchedManifest(projectRoot: string, editedFiles: readonly string[], manifestFiles: readonly string[]): boolean {
  const escapeRe = (x: string): string => x.replace(/[.+?^$|()[\]{}\\]/g, (c) => "\\" + c);
  const patterns = manifestFiles.map((m) =>
    m.includes("*")
      ? { glob: new RegExp("^" + m.split("*").map(escapeRe).join("[^/]*") + "$") }
      : { exact: m.replace(/^\.\//, "") },
  );
  return editedFiles.some((f) => {
    const rel = (isAbsolute(f) ? relative(projectRoot, f) : f).replace(/^\.\//, "");
    if (!rel || rel.startsWith("..")) return false;
    return patterns.some((p) => ("exact" in p ? p.exact === rel : !rel.includes("/") && p.glob!.test(rel)));
  });
}

/** SAF: düzeltme tuttu mu (kapı yeniden koşsun mu)? Düzeltme koşmadıysa ya da sonrasındaki kurulum düştüyse hayır. */
export function fixHeld(fix: GateAutofixResult, install: PostFixInstall | null): boolean {
  return fix.ran && install?.kind !== "failed";
}

export type PostFixInstall =
  | { kind: "not-needed" }
  | { kind: "installed"; cmd: string }
  | { kind: "failed"; cmd: string; reason: string }
  | { kind: "no-install-command" }
  | { kind: "no-profile" };

/**
 * Düzeltme manifesti değiştirdiyse profilin `install` komutunu koş (prompt 38). Kurulum düşerse görünür ileti ve
 * `failed` (çağıran düzeltmeyi TUTMAMIŞ sayar, akış bugünkü yola düşer). Profilde `install` yoksa görünür not, devam.
 */
export async function installAfterFixIfNeeded(state: State, editedFiles: readonly string[]): Promise<PostFixInstall> {
  const profile = state.stack ? await loadProfile(state.stack).catch(() => null) : null;
  if (!profile) {
    // Profil çözülemedi (stack bilinmiyor ya da profil yüklenemedi) → manifest listesi yok; sessiz "gerek yok" deme
    // (inceleme bulgusu): düzeltme bir şey düzenlediyse kurulum kararının verilemediği görünür yazılır.
    if (editedFiles.length > 0) {
      emitChatMessage(
        "system",
        `ℹ️ Stack profili çözülemedi (${state.stack ?? "stack bilinmiyor"}) — düzeltme bağımlılık bildirim dosyasını değiştirdiyse kurulum yapılamadı; kapı kurulumsuz yeniden koşuyor.`,
      );
    }
    return { kind: "no-profile" };
  }
  if (!fixTouchedManifest(state.project_root, editedFiles, profile.manifest_files ?? [])) return { kind: "not-needed" };
  const cmd = resolveCommand(profile, "install");
  if (!cmd) {
    emitChatMessage(
      "system",
      "ℹ️ Düzeltme bağımlılık bildirim dosyasını değiştirdi ama bu stack'in profilinde kurulum komutu yok — kurulum yapılmadan kapı yeniden koşuyor.",
    );
    return { kind: "no-install-command" };
  }
  emitChatMessage("system", `📦 Düzeltme bağımlılık bildirim dosyasını değiştirdi — kapıyı yeniden koşmadan önce \`${cmd}\` çalıştırıyorum.`);
  const inst = await tryInstallDeps(state.project_root, cmd, { depsDir: profile.deps_dir ?? null });
  if (inst.ok) return { kind: "installed", cmd };
  const reason = salientInstallError(inst.outputTail ?? "") || "kurulum başarısız";
  emitChatMessage(
    "system",
    `⚠️ Düzeltme sonrası \`${cmd}\` başarısız oldu (${reason}) — düzeltme tutmamış sayılıyor, normal akışa düşülüyor.`,
  );
  return { kind: "failed", cmd, reason };
}

/**
 * Bildirilen gate hatalarını fazın içinde, odaklı + minimal düzeltir. true → düzeltme koştu (caller gate'i
 * yeniden koşup gerçekten geçtiğini DOĞRULAR — bu fonksiyon "geçti" demez, sadece "denedi/bitti" der).
 */
export async function runGateAutofix(
  state: State,
  config: MyclConfig,
  phaseId: PhaseId,
  gateLabel: string,
  errors: string,
  inspectorGuidance?: string, // B5 (YZLLM): mahkeme bu bulguyu GERÇEK ilan etti → müfettiş gerekçesi fix'i besler
  opts: {
    /** Çağıran fazın yazma kısıtları (ör. Faz 5'in arka uç yasağı + giriş istisnası) — düzeltme onları aşamaz. */
    toolContext?: Omit<ToolContext, "project_root">;
    /** Başlatılan düzeltme ajanını çağırana ver (durdurma için; prompt 39 inceleme bulgusu). */
    onBackend?: (backend: { abort(): void }) => void;
    /** Mahkeme "escalate" dedi; `inspectorGuidance` mahkemenin gerekçesidir (prompt 49). */
    courtEscalated?: boolean;
  } = {},
): Promise<GateAutofixResult> {
  const editedFiles = new Set<string>();
  let snapshot: FixSnapshot | undefined;
  const facts = await buildProjectFacts(state.project_root).catch(() => null);
  const systemPrompt = [
    `You are fixing ONLY the errors reported by the "${gateLabel}" static-check gate. This is the dedicated`,
    "gate phase doing its job: resolve the reported errors IN PLACE — do not defer, do not escalate.",
    "",
    ...(facts?.summary ? [facts.summary, ""] : []),
    "Reported errors:",
    errors.slice(0, 3000),
    "",
    ...(inspectorGuidance && opts.courtEscalated ? courtEscalatedGuidanceLines(inspectorGuidance) : []),
    ...(inspectorGuidance && !opts.courtEscalated
      ? [
          "INSPECTOR ANALYSIS — an INDEPENDENT court (a skeptic separate from the orchestrator, judging from",
          "its own evidence) reviewed this and ruled the finding REAL. Use its reasoning to SHAPE your fix:",
          inspectorGuidance.slice(0, 1500),
          "",
        ]
      : []),
    "RULES (strict):",
    "- Fix ONLY these exact errors, with the MINIMAL edit. Touch only the file:line each error points to.",
    "- If a finding names NO file:line (e.g. a vulnerable dependency, a missing security header, a weak policy),",
    "  edit only the files that finding requires — INCLUDING the dependency manifest (add a package or upgrade a",
    "  version to the fixed one). MyCL runs the stack's install command after you stop; do not run it yourself.",
    ...DEPENDENCY_UPGRADE_RULES,
    "- Do NOT refactor, rename, reformat, change behavior, or edit unrelated files.",
    ...BROAD_CATCH_LINT_RULE,
    "- Unused variable/import → remove it; BUT if it's a test that clearly intended to use it, add the missing",
    "  usage (e.g. an assertion) instead of deleting. Pick the change that keeps the test meaningful.",
    "",
    "GATE INTEGRITY — NEVER cheat the gate to make it green (this is the cardinal rule):",
    "- Do NOT weaken, skip, delete, or comment out tests; no `.skip`/`.only`/`xit`/`it.skip`; do NOT loosen",
    "  assertions just to pass. If a test catches a REAL bug, fix the CODE so the test passes honestly.",
    "- Do NOT disable lint rules, add `eslint-disable`/`ts-ignore`, or edit the gate/lint/tsconfig config to",
    "  ignore the failure. Do NOT lower thresholds or exclude files from the check.",
    "- The goal is a GENUINELY correct codebase, not a green checkmark. A suppressed/weakened gate is a failure.",
    "- After fixing, STOP (no further tool calls). Do not run the linter yourself — the gate re-runs automatically.",
    "",
    // Prompt 128 (inceleme bulgusu): Faz 16 (uçtan uca) kapısının oto düzeltmesi mycl-e2e/ testlerine dokunabilir.
    ...(phaseId === 16 ? ["END-TO-END TEST DATA (if you write or edit a test under mycl-e2e/):", E2E_UNIQUE_DATA_RULES, ""] : []),
    // 2026-11-29 (prompt 52): koşu 51'de odaklı düzeltme sunucuyu kendisi başlattı ve `pkill` koşturdu.
    managedAppInstruction(managedAppUrl()),
  ].join("\n");
  try {
    // Otomatik kod düzenlemesinden ÖNCE snapshot (git checkpoint veya .mycl/backups) → yanlışsa geri alınır.
    snapshot = await snapshotBeforeAutofix(state.project_root, Date.now());
    const backend = createCodegenBackend({
      tag: "gate-autofix",
      phaseId,
      state,
      config,
      systemPrompt,
      // Odaklı düzeltme — kullanıcının ana modeli yeter (kaliteli hız; trivial iş için strong-opus gereksiz).
      modelId: config.selected_models.main,
      apiKey: config.api_keys.main,
      initialUserMessage: "Fix the reported gate errors now, minimally. Then stop.",
      tools: TOOLS_CODEGEN as unknown as ToolDef[],
      toolContext: { ...(opts.toolContext ?? {}), project_root: state.project_root } as ToolContext,
      // Yalnız okuma + düzenleme; Write/Bash gerekmez (mevcut dosyada minimal edit).
      allowed_tool_names: ["Read", "Edit", "Grep", "Glob"],
      betas: config.claude_code_flags.betas,
      // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): SDK tur-bütçesi (CLI backend zaten wall-clock ile sınırlar). Odaklı
      // düzeltme → küçük bütçe. Cap sonrası gate ZATEN yeniden koşulup doğrular (arbiter) → capped false-green yapmaz.
      softTurnBudget: 25,
      maxTurns: 50,
      budgetNudge:
        "⚠ TURN BUDGET: Wrap up now — apply the minimal fix for the reported errors and stop; do not refactor or explore new directions.",
      // YAZMA İZİ (mahkeme bulgusu 2026-07-30): bu yol gözlemci bağlamadığı için ajanın yaptığı düzenlemeler
      // audit'e HİÇ düşmüyordu → "bu iterasyonda iş yapıldı mı?" sorusuna kanıt üretmiyordu (Faz 8'in
      // observeTool deseniyle asimetri). Artık her başarılı Edit `code-edit` olayı yazar — tamamlanma kanıtı
      // özel durumlara değil, gerçek yazma izine dayansın (kaynağında çözüm).
      observer: async (ctx) => {
        if (ctx.result.is_error) return;
        if (ctx.tool_use.name !== "Edit" && ctx.tool_use.name !== "MultiEdit") return;
        const path = String(ctx.tool_use.input.file_path ?? ctx.tool_use.input.path ?? "");
        if (!path) return;
        editedFiles.add(path);
        await appendAudit(state.project_root, {
          ts: Date.now(),
          phase: phaseId,
          event: "code-edit",
          caller: "mycl-orchestrator",
          detail: path,
        }).catch((e) => log.warn("gate-autofix", "code-edit audit yazılamadı", e));
      },
    });
    opts.onBackend?.(backend);
    const outcome = await backend.run();
    log.info("gate-autofix", "focused fix done", { phaseId, kind: outcome.kind });
    return { ran: outcome.kind === "done", editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };
  } catch (e) {
    log.warn("gate-autofix", "focused fix failed (non-fatal)", e);
    emitChatMessage("system", `⚠️ Faz ${phaseId} kendi içinde düzeltme denemesi hata verdi — normal akışa düşülüyor.`);
    return { ran: false, editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };
  }
}
