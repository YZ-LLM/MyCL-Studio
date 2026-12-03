// bash-guard — Claude'un Bash tool'unda çalıştırmasını engellediğimiz yıkıcı
// veya ekosistem-yayıcı komutların denylist'i.
//
// Felsefe: pasif test. Komut string'ini regex setine karşı denetle; match
// varsa spawn'dan ÖNCE reddet. Bash parser yazmıyoruz — Claude'un "izinli görünüp
// işi yıkıcı yapan" trick'leri (env substitution, eval'lenmiş command vs.)
// engellemek değil amaç; AÇIK yıkıcı pattern'leri yakalamak.
//
// Liste tutucu: gelecekte ekleme yapılabilir; her pattern için kullanıcıya
// dönen sebep tanımlı.

export interface BashGuardResult {
  blocked: boolean;
  reason?: string;
}

interface DenyRule {
  /** Pattern; case-insensitive. */
  re: RegExp;
  /** Kullanıcıya/Claude'a dönen sebep. */
  reason: string;
}

const DENY_RULES: DenyRule[] = [
  // rm -rf / | rm -rf ~ | rm -rf .git | rm -rf $HOME
  {
    re: /\brm\s+-[a-z]*[rf][a-z]*\s+(\/(?!\w)|~|\.git\b|\$HOME\b)/i,
    reason: "destructive rm against root/home/.git",
  },
  // sudo
  { re: /(^|[\s;&|])sudo\b/i, reason: "sudo not allowed" },
  // git push --force / -f
  {
    re: /\bgit\s+push\s+(--force\b|-f\b|--force-with-lease\b)/i,
    reason: "force push not allowed",
  },
  // curl|wget pipe to shell — curl x | bash, wget x | sh, curl x|zsh
  {
    re: /\b(curl|wget|fetch)\s+[^|;<>]+\|\s*(bash|sh|zsh|ksh)\b/i,
    reason: "curl|sh remote code execution not allowed",
  },
  // npm/yarn/pnpm publish — accidental release
  {
    re: /\b(npm|yarn|pnpm)\s+publish\b/i,
    reason: "package publish not allowed",
  },
  // chmod -R 777/666 — open permissions everywhere
  {
    re: /\bchmod\s+(-R\s+)?(777|666|a\+w)\b/i,
    reason: "overly permissive chmod not allowed",
  },
  // raw disk write — `> /dev/sda` veya `dd of=/dev/sda` (yazma hedefi)
  {
    re: /(>\s*|\bof=)\/dev\/(sd[a-z]|nvme\d|disk\d)/i,
    reason: "direct disk write not allowed",
  },
  // fork bomb (sembolik literal)
  {
    re: /:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:\s*&[^}]*\}\s*;\s*:/,
    reason: "fork bomb pattern",
  },
  // git reset --hard origin/main + push gibi force-rewrite sekansı
  // (sadece destructive flag'li reset'i yakala)
  {
    re: /\bgit\s+reset\s+(--hard\s+)(origin\/|upstream\/)/i,
    reason: "destructive remote reset not allowed",
  },
  // PROJE İSKELESİ KURUCULARI (YZLLM 2026-06-19): create-next-app / create-react-app / create-vite /
  // degit + `npm|yarn|pnpm|npx create|init` — YENİ proje iskeleti kurar. MyCL projeyi ZATEN yönetir;
  // codegen yalnız DOSYA yazar (package.json'a yazar), bağımlılık kurulumunu MyCL yapar. Scaffolder
  // çalıştırmak: mevcut yapıyı ezme + node_modules sel (E2BIG) + stray dizin + interaktif takılma.
  {
    re: /\b(create-next-app|create-react-app|create-vite|degit)\b|\b(npm|yarn|pnpm|bunx?|npx)\s+(create|init)\b/i,
    reason: "proje iskelesi kurucusu (create-*-app / npm init / yarn create …) yasak — MyCL projeyi yönetir; sen yalnız dosya yaz, kurulumu MyCL yapar",
  },
  // YAZMA-KAÇIŞI defense-in-depth (YZLLM 2026-06-19). Native sandbox (enforce=varsayılan) yazma+Bash'i
  // ZATEN proje-hapsine alır (path-aware kernel-confine); bu kurallar warn/off modunda + command
  // seviyesinde EK kalkan — yalnız BİR codegen projesinin ASLA meşru yazmayacağı hedefler (false-positive
  // yok). PROJE-İÇİ .npmrc/.gitconfig vb. KASTEN dışarıda bırakıldı (meşru olabilir).
  // (a) kullanıcı home'una shell-rc / ssh / aws-cred / gnupg yazma/append (persistence + cred implant):
  {
    re: /(>>?|\btee\b\s+(-a\s+)?)\s*['"]?(\$HOME|~)\/\.(ssh|aws|gnupg|bashrc|zshrc|bash_profile|zprofile|profile)\b/i,
    reason: "kullanıcı home'una (ssh/aws/shell-rc) yazma yasak — write-escape/persistence",
  },
  // (b) sistem dizinlerine yazma (/etc, /System, LaunchAgents/Daemons):
  {
    re: /(>>?|\btee\b\s+(-a\s+)?)\s*['"]?(\/etc\/|\/System\/|\/Library\/Launch(Agents|Daemons)\/)/i,
    reason: "sistem dizinine (/etc, /System, LaunchAgents) yazma yasak — write-escape",
  },
];

/**
 * Komutu denetle. blocked: true ise spawn etmeyin, error_result döndürün.
 *
 * NOT: Bu bir sanitizasyon DEĞİL — sadece açıkça yıkıcı pattern'leri yakalar.
 * Determined attacker dolaylı yöntemlerle (eval, base64 decode + exec) etrafından
 * dolaşabilir. Birinci savunma hattı = template + güvenli env (safe-env.ts);
 * bu liste defense-in-depth.
 */
/**
 * KANIT DEFTERİ YAZMA DESENLERİ (adli denetim, 2026-09-10). MyCL'in hükmü `.mycl/audit.log`'dan
 * geri okunuyor; oraya yazabilen, kapıyı geçmeden kapının KAYDINI geçebilir (mahkeme geçici dizinde
 * kanıtladı: 7 satır değişince hüküm KISMİ'den GEÇTİ'ye döndü). Yazma araçları (`Write`/`Edit`)
 * `.mycl`'i zaten reddediyor; API arka ucunda `Bash` hiçbir yol denetiminden geçmiyordu — açık
 * buradaydı.
 *
 * DÜRÜST SINIR: bu bir düzenli ifade listesi, güvenlik sınırı DEĞİL (dosyanın kendi felsefesi de
 * bunu söylüyor). `cd .mycl && ...`, değişken dolaylaması ya da base64 ile etrafından dolaşılabilir.
 * Gerçek sınır işletim sistemi hapsi (abonelik yolunda var) ve kayıt bütünlüğü doğrulaması. Bu
 * kurallar açık girişimi kaynağında keser ve niyeti kayda düşürür — savunma katmanlarından biri.
 */
const EVIDENCE_DIR_RE = /\.(mycl|git)\b/i;
const EVIDENCE_WRITE_RULES: DenyRule[] = [
  {
    // yönlendirme: `echo x > .mycl/audit.log`, `... >> .mycl/...`
    re: /(^|[\s;&|])[^|;&]*>{1,2}\s*[^\s;&|]*\.(mycl|git)\//i,
    reason: "evidence log write (redirect into .mycl/.git) not allowed",
  },
  {
    // yerinde düzenleme / kopyalama / taşıma / kesme araçları hedefte kanıt klasörü ile
    re: /\b(tee|sed\s+-i|perl\s+-i|truncate|shred|dd\b[^\n]*\bof=)\b[^\n]*\.(mycl|git)\//i,
    reason: "evidence log rewrite (in-place edit of .mycl/.git) not allowed",
  },
  {
    re: /\b(cp|mv|rsync|install)\b[^\n]*\s[^\s;&|]*\.(mycl|git)\/[^\s;&|]*\s*($|[;&|])/i,
    reason: "evidence log overwrite (copy/move into .mycl/.git) not allowed",
  },
];

/**
 * AJAN TALİMAT YÜZEYİ YAZMA DESENLERİ (2026-11-26). API arka ucunda Write/Edit bu dosyaları reddediyor
 * (tool-handlers `isAgentInstructionPath`); Bash aynı dosyalara yan yoldan yazabiliyordu. Yalnız PROJE
 * KÖKÜNDEKİ hedefler (`CLAUDE.md`, `./CLAUDE.md`) — `docs/CLAUDE.md` gibi alt dizin yolları serbest.
 * DÜRÜST SINIR: yukarıdaki kanıt kurallarıyla aynı — düzenli ifade, güvenlik sınırı DEĞİL (`cd`,
 * değişken dolaylaması, betik ile aşılır). CLI yolunda gerçek sınır işletim sistemi hapsidir.
 */
const INSTR_TARGET = String.raw`["']?(?:\./)?(?:CLAUDE(?:\.local)?\.md|\.mcp\.json|\.claude(?:/[^\s;&|"']*)?)["']?`;
const INSTRUCTION_HINT_RE = /CLAUDE(\.local)?\.md|\.mcp\.json|\.claude\b/i;
const INSTRUCTION_WRITE_RULES: DenyRule[] = [
  {
    re: new RegExp(String.raw`>{1,2}\s*${INSTR_TARGET}(?=$|[\s;&|)])`, "i"),
    reason: "agent instruction surface write (redirect into CLAUDE.md/.claude/.mcp.json) not allowed",
  },
  {
    // yerinde değiştiren / silen / taşıyan araçlar: hedef HERHANGİ bir argüman konumunda
    // (`mv CLAUDE.md x` de dosyayı yok eder).
    re: new RegExp(
      String.raw`\b(?:tee|sed\s+-i|perl\s+-i|truncate|rm|mv|touch)\b[^\n;&|]*\s${INSTR_TARGET}(?=$|[\s;&|)])`,
      "i",
    ),
    reason: "agent instruction surface rewrite (CLAUDE.md/.claude/.mcp.json) not allowed",
  },
  {
    // kopyalayan araçlar: yalnız SON argüman (hedef) — `cp CLAUDE.md docs/kopya.md` (kaynak) serbest.
    re: new RegExp(
      String.raw`\b(?:cp|ln|install|rsync)\b[^\n;&|]*\s${INSTR_TARGET}\s*(?=$|[;&|)])`,
      "i",
    ),
    reason: "agent instruction surface overwrite (copy into CLAUDE.md/.claude/.mcp.json) not allowed",
  },
];

/**
 * SÜREN YİNELEME KLASÖRÜ YAZMA DESENLERİ (prompt 176 A). Onaylı spec `devs/_pending/<ts>/iter-spec.md`'dedir; API arka ucunda
 * Write/Edit bu klasörü reddediyor (tool-handlers `isPendingDevsRel`), Bash yan yoldan yazabiliyor, silebiliyor ya da
 * taşıyabiliyordu. DÜRÜST SINIR: yukarıdaki kurallarla aynı — düzenli ifade, güvenlik sınırı DEĞİL. Emniyet ağı: fazların
 * başındaki onaylı spec denetimi (`verifyApprovedSpec`) değişen ya da silinen spec'i onaylı kopyadan geri yazar.
 */
const PENDING_TARGET = String.raw`["']?(?:[^\s;&|"']*/)?devs/_pending(?:/[^\s;&|"']*)?["']?`;
const PENDING_HINT_RE = /devs\/_pending/i;
const PENDING_WRITE_RULES: DenyRule[] = [
  {
    re: new RegExp(String.raw`>{1,2}\s*${PENDING_TARGET}(?=$|[\s;&|)])`, "i"),
    reason: "approved spec write (redirect into devs/_pending) not allowed",
  },
  {
    re: new RegExp(String.raw`\b(?:tee|sed\s+-i|perl\s+-i|truncate|rm|rmdir|mv|touch|shred)\b[^\n;&|]*\s${PENDING_TARGET}(?=$|[\s;&|)])`, "i"),
    reason: "approved spec rewrite (devs/_pending) not allowed",
  },
  {
    re: new RegExp(String.raw`\b(?:cp|ln|install|rsync)\b[^\n;&|]*\s${PENDING_TARGET}\s*(?=$|[;&|)])`, "i"),
    reason: "approved spec overwrite (copy into devs/_pending) not allowed",
  },
];

export function inspectBashCommand(cmd: string): BashGuardResult {
  if (PENDING_HINT_RE.test(cmd)) {
    for (const rule of PENDING_WRITE_RULES) {
      if (rule.re.test(cmd)) return { blocked: true, reason: rule.reason };
    }
  }
  if (EVIDENCE_DIR_RE.test(cmd)) {
    for (const rule of EVIDENCE_WRITE_RULES) {
      if (rule.re.test(cmd)) return { blocked: true, reason: rule.reason };
    }
  }
  if (INSTRUCTION_HINT_RE.test(cmd)) {
    for (const rule of INSTRUCTION_WRITE_RULES) {
      if (rule.re.test(cmd)) return { blocked: true, reason: rule.reason };
    }
  }
  for (const rule of DENY_RULES) {
    if (rule.re.test(cmd)) {
      return { blocked: true, reason: rule.reason };
    }
  }
  return { blocked: false };
}
